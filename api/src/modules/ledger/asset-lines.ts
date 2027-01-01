import { formatQty, guessAsset, LOW_VALUE_ASSET, QTY_SCALE, writtenOffBefore } from "@app/shared";
import { db, type Tx } from "../../db/client";
import { raw } from "../../db/raw";
import { conflict, notFound, validationError } from "../../lib/errors";
import { isModuleEnabled } from "../hooks";
import { setRule } from "./entries";
import { saveAsset } from "./assets";
import { firstOpenDay, ledgerSettings } from "./settings";
import { isReturn, loadRules, purchaseLines, recheckPurchases, type PurchaseLine } from "./sync";

/**
 * Where supplier invoices meet the immobilisations: an invoice holds a computer for the office and goods to sell,
 * and each line goes its own way, or a part of it. The invoice, its total and what is owed never change: the entry
 * reads the assets made from its lines (`splitLines`).
 */
const isAsset = (account: string) => /^2[1-4]/.test(account);
const NO_LINE = "Cette ligne n'est pas celle d'une facture d'achat validée.";

interface Left { /** Not given back to the supplier. */ cost: number; quantity: number; /** Of these, not in the list of assets yet. */ open: number; assets: { id: number; label: string; quantity: number; disposedOn: string | null }[] }

/** What is left of the lines of invoices, once the credit notes and the assets already made are taken away. */
function leftOf(lines: PurchaseLine[]): Map<number, Left> {
  const ids = JSON.stringify(lines.map((l) => l.id));
  const source = new Map(lines.map((l) => [l.id, l]));
  const back = new Map<number, { cost: number; quantity: number }>();
  for (const c of raw().all<{ source: number; cost: number; quantity: number }>(
    `select l.source_line_id as source, l.net + l.fodec_amount as cost, l.quantity from purchase_document_lines l join purchase_documents d on d.id = l.document_id
     where d.type = 'credit_note' and d.status = 'validated' and l.source_line_id in (select value from json_each(?))`, ids)) {
    const b = back.get(c.source) ?? back.set(c.source, { cost: 0, quantity: 0 }).get(c.source)!;
    b.cost += c.cost;
    if (isReturn(c, source.get(c.source)!)) b.quantity += c.quantity;
  }
  const made = raw().all<Left["assets"][number] & { lineId: number }>("select id, label, quantity, disposed_on as disposedOn, purchase_line_id as lineId from ledger_assets where purchase_line_id in (select value from json_each(?)) order by id", ids);
  return new Map(lines.map((l) => {
    const assets = made.filter((a) => a.lineId === l.id).map(({ lineId: _, ...a }) => a);
    const quantity = l.quantity - (back.get(l.id)?.quantity ?? 0);
    return [l.id, { cost: l.cost - (back.get(l.id)?.cost ?? 0), quantity, open: Math.max(0, quantity - assets.reduce((n, a) => n + a.quantity, 0)), assets }];
  }));
}
const costOf = (left: Left, quantity: number) => (left.quantity > 0 ? Math.round((left.cost * quantity) / left.quantity) : 0);

/* ───────────────────────────── what is waiting ───────────────────────────── */

export interface ProposedAsset { entryId: number; date: string; label: string; account: string; cost: number; url: string | null; /** From an invoice: its line, and what is left of it. */ lineId: number | null; documentId: number | null; quantity: number | null; from: string | null }

/** Purchases on an account of immobilisation that no asset covers yet: line by line for the invoices. */
export function assetsToCreate(tx: Tx = db): ProposedAsset[] {
  const typed = raw().all<ProposedAsset>(
    `select e.id as entryId, e.date, e.label, l.account, sum(l.debit) as cost, e.url, null as lineId, null as documentId, null as quantity, null as "from" from ledger_entries e join ledger_lines l on l.entry_id = e.id
     where e.journal <> 'AN' and l.debit > 0 and l.account between '21' and '25' and (e.source_key is null or (e.source_key not like '%#%' and e.source_key not like 'disposal:%' and e.source_key not like 'purchases:%'))
       and not exists (select 1 from ledger_assets a where a.entry_id = e.id) group by e.id, l.account`);
  const invoices = new Map(raw().all<{ entryId: number; doc: number; date: string; label: string; url: string }>(
    `select distinct e.id as entryId, cast(substr(e.source_key, 11) as integer) as doc, d.date, e.label, e.url from ledger_entries e join ledger_lines l on l.entry_id = e.id join purchase_documents d on d.id = cast(substr(e.source_key, 11) as integer)
     where e.source_key like 'purchases:%' and e.source_key not like '%#%' and l.debit > 0 and l.account between '21' and '25'`).map((r) => [r.doc, r]));
  if (!invoices.size) return typed.sort((a, b) => a.date.localeCompare(b.date));
  // entered for the whole invoice, before its lines were told apart
  const whole = new Set(raw().all<{ k: string }>("select origin || '|' || account as k from ledger_assets where purchase_line_id is null and origin like 'purchases:%'").map((r) => r.k));
  const lines = purchaseLines(ledgerSettings(tx), loadRules(), { ids: [...invoices.keys()] }).filter((l) => isAsset(l.account) && !whole.has(`purchases:${l.documentId}|${l.account}`));
  const left = leftOf(lines);
  const bought = lines.flatMap((l): ProposedAsset[] => {
    const e = invoices.get(l.documentId)!;
    const x = left.get(l.id)!;
    const cost = costOf(x, x.open);
    return cost > 0 ? [{ entryId: e.entryId, date: e.date, label: l.description, account: l.account, cost, url: e.url, lineId: l.id, documentId: l.documentId, quantity: x.open, from: e.label }] : [];
  });
  return [...typed, ...bought].sort((a, b) => a.date.localeCompare(b.date));
}

/** Assets whose purchase was cancelled, or given back, since: they would go on being written off. */
export function assetsWithoutPurchase(): { id: number; label: string; returned: boolean }[] {
  const cancelled = raw().all<{ id: number; label: string }>(
    `select a.id, a.label from ledger_assets a where a.disposed_on is null and ((a.origin is not null and not exists (select 1 from ledger_entries e where e.source_key = a.origin))
       or (a.origin is null and a.purchase_line_id is not null and not exists (select 1 from purchase_document_lines l join purchase_documents d on d.id = l.document_id where l.id = a.purchase_line_id and d.status = 'validated')))`);
  const gone = new Set(cancelled.map((a) => a.id));
  const docs = raw().all<{ doc: number }>(
    `select distinct l.document_id as doc from ledger_assets a join purchase_document_lines l on l.id = a.purchase_line_id
     where a.disposed_on is null and exists (select 1 from purchase_document_lines c join purchase_documents d on d.id = c.document_id where c.source_line_id = l.id and d.type = 'credit_note' and d.status = 'validated')`).map((r) => r.doc);
  const left = docs.length ? [...leftOf(purchaseLines(ledgerSettings(), loadRules(), { ids: docs })).values()] : [];
  const returned = left.flatMap((x) => {
    const kept = x.assets.filter((a) => !a.disposedOn && !gone.has(a.id));
    return kept.length && kept.reduce((n, a) => n + a.quantity, 0) > x.quantity ? [kept.at(-1)!] : [];
  });
  return [...cancelled.map((a) => ({ ...a, returned: false })), ...returned.map(({ id, label }) => ({ id, label, returned: true }))];
}

/* ───────────────────────────── choosing in the invoices ───────────────────────────── */

const like = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** Latest validated supplier invoices, or the ones of a search: number, supplier, or what they hold. */
export function purchasesForAssets({ q, id }: { q: string; id: number | null }, tx: Tx = db) {
  const s = ledgerSettings(tx);
  const docs = raw().all<{ id: number; number: string; reference: string | null; supplier: string; date: string; total: number; entry: string | null }>(
    `select d.id, d.number, d.supplier_reference as reference, coalesce(json_extract(d.supplier_snapshot, '$.name'), s.name) as supplier, d.date, d.total, e.number as entry
     from purchase_documents d join suppliers s on s.id = d.supplier_id left join ledger_entries e on e.source_key = 'purchases:' || d.id
     where d.type = 'invoice' and d.status = 'validated' and (? is null or d.id = ?)
       and (? = '%%' or d.number like ? escape '\\' or d.supplier_reference like ? escape '\\' or s.name like ? escape '\\' or exists (select 1 from purchase_document_lines l where l.document_id = d.id and l.description like ? escape '\\'))
     order by d.date desc, d.id desc limit 20`, id, id, ...Array(5).fill(like(q)));
  const lines = purchaseLines(s, loadRules(), { ids: docs.map((d) => d.id) });
  const left = leftOf(lines);
  const whole = raw().all<{ origin: string; account: string; id: number; label: string }>("select origin, account, id, label from ledger_assets where purchase_line_id is null and origin like 'purchases:%'");
  return docs.map(({ entry, ...d }) => ({
    ...d,
    /** Validated month: the change is written on the first open day. */
    correctedOn: entry ? firstOpenDay(s) : null,
    lines: lines.filter((l) => l.documentId === d.id && l.cost > 0 && l.quantity > 0).map((l) => {
      const x = left.get(l.id)!;
      const old = whole.filter((a) => a.origin === `purchases:${d.id}` && a.account === l.account);
      const guess = guessAsset(l.description);
      return {
        id: l.id, description: l.description, quantity: l.quantity, cost: l.cost, vat: l.vat, account: l.account, open: old.length ? 0 : x.open, openCost: old.length ? 0 : costOf(x, x.open),
        assets: old.length ? old.map((a) => ({ id: a.id, label: a.label })) : x.assets.map((a) => ({ id: a.id, label: a.label })),
        kind: guess?.id ?? null, small: l.cost * QTY_SCALE < LOW_VALUE_ASSET * l.quantity, stocked: l.productType === "stock" && isModuleEnabled("stock"),
      };
    }),
  }));
}

/** The line of a validated invoice, or a refusal. */
function invoiceLine(id: number, tx: Tx): PurchaseLine {
  const doc = raw().get<{ id: number }>("select d.id from purchase_document_lines l join purchase_documents d on d.id = l.document_id where l.id = ? and d.type = 'invoice' and d.status = 'validated'", id);
  const line = doc && purchaseLines(ledgerSettings(tx), loadRules(), { ids: [doc.id] }).find((l) => l.id === id);
  if (!line) throw notFound(NO_LINE);
  return line;
}
/** The assets of an invoice line have changed. In a validated month, a reversal and a new entry follow. */
export function recheckLine(lineId: number | null) {
  const doc = lineId && raw().get<{ id: number }>("select document_id as id from purchase_document_lines where id = ?", lineId);
  if (doc) recheckPurchases(doc.id);
}

export interface FromPurchase { lineId: number; label: string; account: string; rateBp: number; startDate: string; quantity: number; /** One asset for each unit: sold or scrapped one at a time. */ each: boolean }

/** Makes assets of lines of invoices: the price and the TVA of these lines change account, nothing else moves. */
export function assetsFromPurchase(input: FromPurchase[], tx: Tx = db): { id: number; label: string; cost: number; lineId: number }[] {
  const start = ledgerSettings(tx).startedOn!;
  if (new Set(input.map((x) => x.lineId)).size !== input.length) throw validationError({ lines: "La même ligne est cochée deux fois." });
  return input.flatMap((x) => {
    const line = invoiceLine(x.lineId, tx);
    const left = leftOf([line]).get(line.id)!;
    const old = raw().get("select 1 from ledger_assets where purchase_line_id is null and origin = ? and account = ?", `purchases:${line.documentId}`, line.account);
    if (old || !left.open) throw conflict(`« ${line.description} » est déjà dans la liste des immobilisations.`);
    if (x.quantity > left.open) throw conflict(`« ${line.description} » : il en reste ${formatQty(left.open)} à inscrire sur cette facture.`);
    const units = x.each ? x.quantity / QTY_SCALE : 1;
    if (!Number.isInteger(units) || units > 100) throw validationError({ lines: "Un par un : il faut une quantité entière, 100 au plus." });
    const entry = raw().get<{ id: number }>("select id from ledger_entries where source_key = ?", `purchases:${line.documentId}`);
    const total = costOf(left, x.quantity);
    const made = Array.from({ length: units }, (_, i) => {
      // the last millimes go somewhere: the parts add up to the price
      const cost = Math.round((total * (i + 1)) / units) - Math.round((total * i) / units);
      const label = units > 1 ? `${x.label.slice(0, 190)} (${i + 1}/${units})` : x.label;
      const { id } = saveAsset({
        label, account: x.account, rateBp: x.rateBp, startDate: x.startDate, cost, openingDepreciation: writtenOffBefore(cost, x.rateBp, x.startDate, start), notes: null,
        entryId: entry?.id ?? null, purchaseLineId: line.id, quantity: x.quantity / units,
      }, null, tx);
      return { id, label, cost, lineId: line.id };
    });
    recheckPurchases(line.documentId);
    return made;
  });
}

/** What is left of a line was proposed by mistake, or is too small to last: an expense of the year, or goods to sell. */
export function notAnAsset(lineId: number, as: "expense" | "goods", tx: Tx = db): PurchaseLine {
  const line = invoiceLine(lineId, tx);
  const A = ledgerSettings(tx).accounts;
  setRule("line", String(line.id), as === "goods" ? A.purchasesGoods : A.purchasesConsumables, tx);
  recheckPurchases(line.documentId);
  return line;
}
