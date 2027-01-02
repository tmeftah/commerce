import { createHash } from "node:crypto";
import { formatRate, guessAccount, LOW_VALUE_ASSET, periodEnd, QTY_SCALE, periodLabel, shiftDate, type JournalCode, type PaymentMethod, type VatKind, journalFor } from "@app/shared";
import { db, type Tx } from "../../db/client";
import { raw } from "../../db/raw";
import type { FiledSnapshot } from "../accounting/schema";
import { DEDUCTED_ON } from "../purchases/service";
import { bankAccount, currentAccount, ensureBankAccounts, firstOpenDay, ensureVatAccounts, ledgerSettings, vatAccount, vatKindOf, vatRateOfAccount, type LedgerSettings } from "./settings";

/**
 * Writes the entries of what the application already knows: invoices, credit notes, payments, cheques and
 * traites, filed declarations. Nobody types them, and they follow their document:
 *
 *  - in an open month, the entry is rewritten when its document changes, and goes with it
 *  - in a validated month it stays, and the change is a reversal plus a new entry, on the first open day
 *
 * `syncLedger` compares everything, but only when something has changed since the last time (`fingerprint`).
 */
export interface DraftLine {
  account: string;
  partyKind?: "customer" | "supplier" | null;
  partyId?: number | null;
  label?: string | null;
  debit: number;
  credit: number;
}
interface Draft {
  key: string;
  journal: JournalCode;
  date: string;
  label: string;
  piece: string | null;
  url: string;
  lines: DraftLine[];
  facts: string;
  review: string | null;
}

/** Adds up signed amounts (debit above zero) per account and party: always balanced by construction or refused. */
export class LineSet {
  private map = new Map<string, DraftLine>();
  add(account: string, amount: number, party?: { kind: "customer" | "supplier"; id: number }, label?: string) {
    if (!amount) return this;
    const k = `${account}|${party?.kind ?? ""}|${party?.id ?? ""}|${label ?? ""}`;
    const l = this.map.get(k) ?? { account, partyKind: party?.kind ?? null, partyId: party?.id ?? null, label: label ?? null, debit: 0, credit: 0 };
    const net = l.debit - l.credit + amount;
    l.debit = Math.max(0, net);
    l.credit = Math.max(0, -net);
    this.map.set(k, l);
    return this;
  }
  get lines() {
    return [...this.map.values()].filter((l) => l.debit || l.credit).sort((a, b) => Number(b.debit > 0) - Number(a.debit > 0));
  }
}

const sha = (x: unknown) => createHash("sha1").update(JSON.stringify(x)).digest("base64");
const balance = (lines: DraftLine[]) => lines.reduce((n, l) => n + l.debit - l.credit, 0);

/* ───────────────────────────── invoices and credit notes ───────────────────────────── */

type Rules = Map<string, string>;
export const loadRules = (): Rules => new Map(raw().all<{ kind: string; key: string; account: string }>("select kind, key, account from ledger_rules").map((r) => [`${r.kind}:${r.key}`, r.account]));

interface DocRow { id: number; type: string; number: string; date: string; partyId: number; name: string; ref: string | null; net: number; fodec: number; tax: number; stamp: number; total: number; taxGroups: string }
/** What the lines of a document say, whatever the accounts: another article at the same price is another fact. */
const contentOf = (table: "sales" | "purchase", from: string) => new Map(raw().all<{ id: number; content: string }>(
  `select id, group_concat(part, ' ') as content from (select l.document_id as id, coalesce(l.product_id, 0) || ':' || l.net as part from ${table}_document_lines l join ${table}_documents d on d.id = l.document_id
   where d.type in ('invoice', 'credit_note') and d.status = 'validated' and ${table === "purchase" ? DEDUCTED_ON : "d.date"} >= ? order by l.document_id, l.position) group by id`, from).map((r) => [r.id, r.content]));
/** Invoice behind each supplier credit note: its goods go back where they came from. */
const creditedInvoices = () => new Map(raw().all<{ id: number; source: number }>(
  `select distinct l.document_id as id, x.document_id as source from purchase_document_lines l join purchase_documents d on d.id = l.document_id join purchase_document_lines x on x.id = l.source_line_id
   where d.type = 'credit_note'`).map((r) => [r.id, r.source]));

interface PartRow { taxBp: number; id: number; productType: string | null; categoryId: number | null; description: string; net: number; fodec: number }

const partsOf = (from: string) => {
  const out = new Map<number, PartRow[]>();
  for (const r of raw().all<PartRow>(
    `select l.document_id as id, l.tax_bp as taxBp, p.type as productType, p.category_id as categoryId, case when l.product_id is null then l.description else '' end as description, sum(l.net) as net, sum(l.fodec_amount) as fodec
     from sales_document_lines l join sales_documents d on d.id = l.document_id left join products p on p.id = l.product_id
     where d.type in ('invoice', 'credit_note') and d.status = 'validated' and d.date >= ?
     group by 1, 2, 3, 4, 5 order by l.document_id, min(l.position)`, from)) (out.get(r.id) ?? out.set(r.id, []).get(r.id)!).push(r);
  return out;
};

/** A line of a supplier invoice or credit note, with the account its price goes to. */
export interface PurchaseLine { id: number; documentId: number; sourceLineId: number | null; taxBp: number; productType: string | null; categoryId: number | null; description: string; quantity: number; cost: number; vat: number; supplierId: number; supplier: string; account: string; /** The account comes from the words of the line: to confirm. */ guessed: boolean }

/** Lines of validated invoices and credit notes: since a day, or of some documents. */
export function purchaseLines(s: LedgerSettings, rules: Rules, where: { from: string } | { ids: number[] }): PurchaseLine[] {
  const A = s.accounts;
  const credited = creditedInvoices();
  const [cond, args] = "from" in where ? [`${DEDUCTED_ON} >= ?`, [where.from]] : [`d.id in (select value from json_each(?))`, [JSON.stringify(where.ids)]];
  // a reseller does not recover the FODEC: it is part of the cost
  return raw().all<Omit<PurchaseLine, "account" | "guessed"> & { free: number }>(
    `select l.id, l.document_id as documentId, l.source_line_id as sourceLineId, l.tax_bp as taxBp, p.type as productType, p.category_id as categoryId, l.product_id is null as free, l.description, l.quantity,
       l.net + l.fodec_amount as cost, l.tax as vat, d.supplier_id as supplierId, coalesce(json_extract(d.supplier_snapshot, '$.name'), s.name) as supplier
     from purchase_document_lines l join purchase_documents d on d.id = l.document_id join suppliers s on s.id = d.supplier_id left join products p on p.id = l.product_id
     where d.type in ('invoice', 'credit_note') and d.status = 'validated' and ${cond} order by l.document_id, l.position`, ...args).map(({ free, ...p }) => {
    const known = rules.get(`line:${p.id}`) ?? rules.get(`line:${p.sourceLineId}`)
      ?? rules.get(`document:${p.documentId}`) ?? rules.get(`document:${credited.get(p.documentId)}`) ?? rules.get(`supplier:${p.supplierId}`) ?? rules.get(`category:${p.categoryId}:purchases`)
      ?? (p.productType === "service" ? A.purchasesServices : p.productType === "consumable" ? A.purchasesConsumables : p.productType ? A.purchasesGoods : null);
    if (known) return { ...p, account: known, guessed: false };
    // a line typed by hand: its words say what it is, the accountant confirms once per supplier
    let account: string = guessAccount(`${free ? p.description : ""} ${p.supplier}`)?.account ?? A.purchasesGoods;
    // too cheap to be written off over years
    if (account.startsWith("2") && p.cost * QTY_SCALE < LOW_VALUE_ASSET * p.quantity) account = A.purchasesConsumables;
    return { ...p, account, guessed: true };
  });
}

/** A credit note at the price of its invoice line gives goods back; at another price, it is a discount. */
export const isReturn = (credit: { cost: number; quantity: number }, source: { cost: number; quantity: number }) =>
  !!credit.quantity && !!source.quantity && Math.abs(credit.cost / credit.quantity - source.cost / source.quantity) < 0.002;

/**
 * Lines of which a part, or all, was entered as immobilisations: that part goes to the account of the asset, the rest
 * stays where it was. Ten computers bought, one kept for the office. What is given back comes from the rest first.
 */
function splitLines(lines: PurchaseLine[]): PurchaseLine[] {
  const kept = new Map<number, { account: string; quantity: number }[]>();
  for (const a of raw().all<{ line: number; account: string; quantity: number }>("select purchase_line_id as line, account, sum(quantity) as quantity from ledger_assets where purchase_line_id is not null group by 1, 2 order by 1, min(id)"))
    (kept.get(a.line) ?? kept.set(a.line, []).get(a.line)!).push(a);
  if (!kept.size) return lines;
  const ids = JSON.stringify([...kept.keys()]);
  const total = (line: number) => kept.get(line)!.reduce((n, a) => n + a.quantity, 0);
  const sources = new Map(raw().all<{ id: number; cost: number; quantity: number }>("select id, net + fodec_amount as cost, quantity from purchase_document_lines where id in (select value from json_each(?))", ids).map((r) => [r.id, r]));
  /** Of each line, the units that are immobilisations. */
  const units = new Map([...sources.values()].map((x) => [x.id, Math.min(total(x.id), x.quantity)]));
  const before = new Map<number, number>();
  for (const c of raw().all<{ id: number; source: number; cost: number; quantity: number }>(
    `select l.id, l.source_line_id as source, l.net + l.fodec_amount as cost, l.quantity from purchase_document_lines l join purchase_documents d on d.id = l.document_id
     where d.type = 'credit_note' and d.status = 'validated' and l.source_line_id in (select value from json_each(?)) order by l.document_id, l.position`, ids)) {
    const x = sources.get(c.source)!;
    const mine = units.get(c.source)!;
    if (!isReturn(c, x)) {
      units.set(c.id, x.quantity ? (c.quantity * mine) / x.quantity : 0);
      continue;
    }
    const done = before.get(c.source) ?? 0;
    before.set(c.source, done + c.quantity);
    units.set(c.id, c.quantity - Math.min(c.quantity, Math.max(0, x.quantity - mine - done)));
  }
  return lines.flatMap((l) => {
    const n = units.get(l.id);
    if (!n || !l.quantity) return [l];
    const parts = kept.get(l.id) ?? kept.get(l.sourceLineId!)!;
    const all = parts.reduce((sum, a) => sum + a.quantity, 0);
    let rest = l.cost;
    const out = parts.map((a) => {
      const quantity = (n * a.quantity) / all;
      const cost = Math.round((l.cost * quantity) / l.quantity);
      rest -= cost;
      return { ...l, account: a.account, guessed: false, quantity, cost };
    });
    if (n >= l.quantity) out.at(-1)!.cost += rest;
    else out.push({ ...l, quantity: l.quantity - n, cost: rest });
    return out;
  });
}

function salesDrafts(s: LedgerSettings, rules: Rules, from: string): Draft[] {
  const A = s.accounts;
  const parts = partsOf(from);
  const contents = contentOf("sales", from);
  return raw().all<DocRow>(
    `select d.id, d.type, d.number, d.date, d.customer_id as partyId, coalesce(json_extract(d.customer_snapshot, '$.name'), c.name) as name, null as ref, d.net, d.fodec, d.tax, d.stamp, d.total, d.tax_groups as taxGroups
     from sales_documents d join customers c on c.id = d.customer_id where d.type in ('invoice', 'credit_note') and d.status = 'validated' and d.date >= ?`, from).map((d) => {
    const sign = d.type === "invoice" ? 1 : -1;
    const set = new LineSet().add(A.customers, sign * d.total, { kind: "customer", id: d.partyId });
    let left = d.net;
    let main: string = A.salesGoods;
    let largest = 0;
    for (const p of parts.get(d.id) ?? []) {
      const account = rules.get(`category:${p.categoryId}:sales`) ?? (p.productType === "service" ? A.salesServices : A.salesGoods);
      set.add(account, -sign * p.net);
      left -= p.net;
      if (p.net > largest) [largest, main] = [p.net, account];
    }
    set.add(main, -sign * left);
    for (const g of JSON.parse(d.taxGroups) as { rateBp: number; amount: number }[]) set.add(vatAccount(s, "vatCollected", g.rateBp, d.date), -sign * g.amount, undefined, `TVA ${formatRate(g.rateBp)}`);
    set.add(A.fodecCollected, -sign * d.fodec).add(A.stampCollected, -sign * d.stamp);
    const what = d.type === "invoice" ? "Facture" : "Avoir";
    return {
      key: `sales:${d.id}`, journal: "VT", date: d.date, label: `${what} ${d.number} · ${d.name}`, piece: d.number, url: `/sales/${d.id}`, lines: set.lines, review: null,
      facts: JSON.stringify([d.date, d.type, d.partyId, d.net, d.fodec, d.taxGroups, d.stamp, d.total, contents.get(d.id) ?? ""]),
    };
  });
}

function purchaseDrafts(s: LedgerSettings, rules: Rules, from: string): Draft[] {
  const A = s.accounts;
  const parts = new Map<number, PurchaseLine[]>();
  for (const l of splitLines(purchaseLines(s, rules, { from }))) (parts.get(l.documentId) ?? parts.set(l.documentId, []).get(l.documentId)!).push(l);
  const contents = contentOf("purchase", from);
  return raw().all<DocRow>(
    `select d.id, d.type, d.number, ${DEDUCTED_ON} as date, d.supplier_id as partyId, coalesce(json_extract(d.supplier_snapshot, '$.name'), s.name) as name, d.supplier_reference as ref, d.net, d.fodec, d.tax, d.stamp, d.total, d.tax_groups as taxGroups
     from purchase_documents d join suppliers s on s.id = d.supplier_id where d.type in ('invoice', 'credit_note') and d.status = 'validated' and ${DEDUCTED_ON} >= ?`, from).map((d) => {
    const sign = d.type === "invoice" ? 1 : -1;
    const set = new LineSet();
    const guessed: string[] = [];
    let left = d.net + d.fodec;
    let main: string = A.purchasesGoods;
    let largest = 0;
    const base = new Map<number, { all: number; fixed: number }>(); // immobilisations: their TVA has its own account
    for (const { account, cost, taxBp, guessed: unsure, description } of parts.get(d.id) ?? []) {
      if (unsure) guessed.push(description);
      set.add(account, sign * cost);
      left -= cost;
      const b = base.get(taxBp) ?? base.set(taxBp, { all: 0, fixed: 0 }).get(taxBp)!;
      b.all += cost;
      if (account.startsWith("2")) b.fixed += cost;
      if (cost > largest) [largest, main] = [cost, account];
    }
    set.add(main, sign * left);
    for (const g of JSON.parse(d.taxGroups) as { rateBp: number; amount: number }[]) {
      const b = base.get(g.rateBp);
      const fixed = b?.all ? Math.round((g.amount * b.fixed) / b.all) : 0;
      for (const [kind, n] of [["vatAssets", fixed], ["vatDeductible", g.amount - fixed]] as const) set.add(vatAccount(s, kind, g.rateBp, d.date), sign * n, undefined, `TVA ${formatRate(g.rateBp)}`);
    }
    set.add(A.stampPaid, sign * d.stamp);
    set.add(A.suppliers, -sign * d.total, { kind: "supplier", id: d.partyId });
    const what = d.type === "invoice" ? "Facture" : "Avoir";
    return {
      key: `purchases:${d.id}`, journal: "AC", date: d.date, label: `${what} ${d.ref ?? d.number} · ${d.name}`, piece: d.ref ?? d.number, url: `/purchases/${d.id}`, lines: set.lines,
      review: guessed.length ? `Compte choisi d'après « ${guessed[0]} »${guessed.length > 1 ? ` et ${guessed.length - 1} autre(s) ligne(s)` : ""}. Confirmez-le ou changez-le.` : null,
      facts: JSON.stringify([d.date, d.type, d.partyId, d.net, d.fodec, d.taxGroups, d.stamp, d.total, contents.get(d.id) ?? ""]),
    };
  });
}

/* ───────────────────────────── payments ───────────────────────────── */

interface PayRow {
  id: number; kind: "customer" | "supplier"; direction: "in" | "out"; number: string; date: string; partyId: number; name: string; method: PaymentMethod; amount: number; withholding: number;
  instrument: string | null; bank: string | null; dueDate: string | null; status: string; paidAt: string | null; rejectedAt: string | null; depositBank: string | null; depositNumber: string | null;
}

function paymentDrafts(s: LedgerSettings, from: string): Draft[] {
  const A = s.accounts;
  const out: Draft[] = [];
  const rows = raw().all<PayRow>(
    `select p.id, p.party_kind as kind, p.direction, p.number, p.date, coalesce(p.customer_id, p.supplier_id) as partyId, coalesce(c.name, s.name) as name, p.method, p.amount, p.withholding, p.instrument_number as instrument,
       p.bank, p.due_date as dueDate, p.instrument_status as status, p.paid_at as paidAt, p.rejected_at as rejectedAt, b.bank as depositBank, b.number as depositNumber
     from payments p left join customers c on c.id = p.customer_id left join suppliers s on s.id = p.supplier_id left join payment_deposits b on b.id = p.deposit_id
     where p.status = 'validated' and (p.date >= ? or p.paid_at >= ? or p.rejected_at >= ?)`, from, from, from);
  for (const p of rows) {
    const party = { kind: p.kind, id: p.partyId };
    const partyAccount = p.kind === "customer" ? A.customers : A.suppliers;
    const sign = p.direction === "in" ? 1 : -1; // money in: debit of the treasury
    // the bank written on a cheque we receive is the drawer's, not ours
    const bank = bankAccount(s, p.direction === "in" ? p.depositBank : p.bank);
    const paper = p.method === "check" || p.method === "draft";
    // a cheque we sign leaves the bank at once; a traite or a post-dated cheque is a debt until its day
    const waits = paper && (p.direction === "in" || p.method === "draft" || (p.dueDate ?? p.date) > p.date);
    const waiting = p.direction === "out" ? A.draftsPayable : p.method === "check" ? A.checksReceived : A.draftsReceived;
    const treasury = p.method === "cash" ? A.cash : waits ? waiting : bank;
    const named = `${p.name}${p.instrument ? ` · ${p.method === "draft" ? "traite" : p.method === "check" ? "chèque" : "réf."} ${p.instrument}` : ""}`;
    const base = { piece: p.number, url: `/payments/${p.id}`, review: null };
    const facts = (step: string, date: string) => JSON.stringify([step, date, p.partyId, p.direction, p.method, p.amount, p.withholding, (p.direction === "in" ? p.depositBank : p.bank) ?? ""]);
    const withheld = p.kind === "customer" ? A.withheldFromUs : A.withheldByUs;
    const settle = (dir: number, where = treasury) => new LineSet().add(where, dir * sign * p.amount).add(withheld, dir * sign * p.withholding).add(partyAccount, -dir * sign * (p.amount + p.withholding), party).lines;

    if (p.date >= from) {
      const label = `${p.kind === "customer" ? (p.direction === "in" ? "Encaissement" : "Remboursement") : p.direction === "out" ? "Règlement" : "Remboursement"} ${named}`;
      out.push({
        ...base, key: `payment:${p.id}`, journal: p.method === "cash" ? "CA" : waits ? "EF" : "BQ", date: p.date, label, lines: settle(1), facts: facts("payment", p.date),
        review: p.method === "other" ? "Mode de règlement « Autre » : l'argent a été mis en banque. Vérifiez le compte." : null,
      });
    }
    // cashed, then sent back: the bank shows both movements
    const cashed = waits && !!p.paidAt && (p.status === "paid" || p.status === "rejected");
    if (cashed && p.paidAt && p.paidAt >= from) {
      const what = p.direction === "in" ? `Encaissé ${named}${p.depositNumber ? ` · remise ${p.depositNumber}` : ""}` : `Débité ${named}`;
      out.push({ ...base, key: `paid:${p.id}`, journal: "BQ", date: p.paidAt, label: what, lines: new LineSet().add(bank, sign * p.amount).add(waiting, -sign * p.amount).lines, facts: facts("paid", p.paidAt) });
    }
    if (p.status === "rejected" && p.rejectedAt && p.rejectedAt >= from) {
      out.push({ ...base, key: `rejected:${p.id}`, journal: waits && !cashed ? "EF" : "BQ", date: p.rejectedAt, label: `Impayé ${named}`, lines: settle(-1, cashed ? bank : treasury), facts: facts(cashed ? "returned" : "rejected", p.rejectedAt) });
    }
  }
  return out;
}

/* ───────────────────────────── declarations ───────────────────────────── */

/** What a filed declaration owes, account by account: also what its payment settles. */
export function declarationDebts(s: LedgerSettings, { declaration: d }: FiledSnapshot): { account: string; amount: number }[] {
  const A = s.accounts;
  const due = Object.fromEntries(d.sections.map((x) => [x.key, x.due]));
  const taxes = (due.tfp ?? 0) + (due.foprolos ?? 0) + (due.tcl ?? 0) + (due.other ?? 0) + d.minimumTopUp;
  return [
    { account: A.vatDue, amount: d.vat.due },
    { account: A.withheldByUs, amount: due.withholding ?? 0 },
    { account: A.fodecCollected, amount: due.fodec ?? 0 },
    { account: A.stampCollected, amount: due.stamp ?? 0 },
    { account: A.taxesDue, amount: taxes },
  ].filter((x) => x.amount);
}

/** TVA typed here during a month, account by account: a declaration takes it from where it was put. Collected: what is owed. */
const typedVat = (s: LedgerSettings, kind: VatKind, period: string) => raw().all<{ account: string; amount: number }>(
  `select l.account, ${kind === "vatCollected" ? -1 : 1} * sum(l.debit - l.credit) as amount from ledger_lines l join ledger_entries e on e.id = l.entry_id
   where e.source_key is null and e.date between ? and ? and l.account like '4%' group by 1 having amount > 0 order by amount desc`, `${period}-01`, periodEnd(period)).filter((x) => vatKindOf(s, x.account) === kind);

function declarationDrafts(s: LedgerSettings, from: string, purchases: Draft[]): Draft[] {
  const A = s.accounts;
  return raw().all<{ period: string; snapshot: string; inputs: string }>("select period, snapshot, inputs from tax_declarations where status = 'filed' and period >= ?", from.slice(0, 7)).flatMap((row): Draft[] => {
    const { figures: f, declaration: d } = JSON.parse(row.snapshot) as FiledSnapshot;
    const i = JSON.parse(row.inputs) as Record<string, any>;
    const typed = (...keys: string[]) => keys.reduce((n, k) => n + (i[k]?.vat ?? 0), 0);
    const due = Object.fromEntries(d.sections.map((x) => [x.key, x.due]));
    const set = new LineSet();
    const day = `${row.period}-01`;
    const take = (kind: VatKind, rateBp: number, amount: number) => {
      const account = vatAccount(s, kind, rateBp, day);
      set.add(account, amount, undefined, account === A[kind] ? undefined : `TVA ${formatRate(rateBp)}`);
    };
    for (const g of f.sales.invoiced) take("vatCollected", g.rateBp, g.vat);
    for (const g of f.sales.credited) take("vatCollected", g.rateBp, -g.vat);
    for (const g of f.purchases.invoiced) take("vatDeductible", g.rateBp, -g.vat);
    for (const g of f.purchases.credited) take("vatDeductible", g.rateBp, g.vat);
    // the declaration has the invoices of an immobilisation with the other purchases, the books on their own account
    for (const p of purchases) if (p.date.startsWith(row.period)) for (const l of p.lines) {
      if (vatKindOf(s, l.account) !== "vatAssets") continue;
      const rate = vatRateOfAccount(s, l.account);
      set.add(l.account, l.credit - l.debit, undefined, rate ? `TVA ${formatRate(rate)}` : undefined);
      take("vatDeductible", rate ?? 0, l.debit - l.credit);
    }
    const takeTyped = (kind: VatKind, amount: number, rest: string = A[kind]) => {
      const sign = kind === "vatCollected" ? 1 : -1;
      for (const x of typedVat(s, kind, row.period)) {
        const n = Math.min(x.amount, amount);
        const rate = vatRateOfAccount(s, x.account);
        set.add(x.account, sign * n, undefined, rate ? `TVA ${formatRate(rate)}` : undefined);
        amount -= n;
      }
      set.add(rest, sign * amount);
    };
    takeTyped("vatCollected", i.vatRepayOther ?? 0, A.vatAdjust);
    takeTyped("vatDeductible", typed("otherLocal", "otherImport"));
    takeTyped("vatAssets", typed("realEstate", "equipmentLocal", "equipmentImport"));
    set
      .add(A.vatCredit, d.vat.credit - d.vat.opening)
      .add(A.vatAdjust, -(i.vatDeductionOther ?? 0) - (i.vatWithheld ?? 0))
      .add(A.vatDue, -d.vat.due)
      .add(A.tclExpense, due.tcl ?? 0).add(A.tfpExpense, due.tfp ?? 0).add(A.foprolosExpense, due.foprolos ?? 0).add(A.otherTaxes, (due.other ?? 0) + d.minimumTopUp);
    set.add(A.taxesDue, -((due.tcl ?? 0) + (due.tfp ?? 0) + (due.foprolos ?? 0) + (due.other ?? 0) + d.minimumTopUp));
    const lines = set.lines;
    if (!lines.length) return [];
    return [{
      key: `declaration:${row.period}`, journal: "OD", date: periodEnd(row.period), label: `Déclaration de ${periodLabel(row.period)}`, piece: row.period, url: `/accounting/declarations/${row.period}`, lines,
      facts: JSON.stringify([row.period, d.vat, d.total]), review: balance(lines) ? "La déclaration ne tombe pas juste : complétez l'écriture à la main." : null,
    }];
  });
}

/* ───────────────────────────── comparison ───────────────────────────── */

let seen: string | null = null;
/** After a change the fingerprint can't see (settings), or a rollback. */
export const forgetSync = () => void (seen = null);

/** Dates of change are added up, not compared: a clock once ahead would hide what came after it. */
function fingerprint(): string {
  const one = (sql: string) => Object.values(raw().get<Record<string, unknown>>(sql)!).join("/");
  return [
    one("select count(*) a, cast(sum(updated_at) as text) b, sum(status = 'validated') c from sales_documents"),
    one("select count(*) a, cast(sum(updated_at) as text) b, sum(status = 'validated') c from purchase_documents"),
    one("select count(*) a, cast(sum(updated_at) as text) b from payments"),
    one("select count(*) a, max(id) b, sum(amount) c from payment_allocations"),
    one("select count(*) a, cast(sum(updated_at) as text) b from tax_declarations"),
    one("select count(*) a, cast(sum(updated_at) as text) b, max(id) c from ledger_rules"),
    one("select count(*) a, cast(sum(updated_at) as text) b, sum(quantity) c from ledger_assets where purchase_line_id is not null"),
    one("select count(*) a, cast(sum(updated_at) as text) b from products"),
    one("select count(*) a, cast(sum(updated_at) as text) b from ledger_entries where source_key is null"),
    one("select coalesce(max(value), '') a from settings where key = 'payments'"),
  ].join("|");
}

/**
 * The account of purchases already in a validated month has changed: their entries, and those of the declarations
 * that took their TVA, are to be compared again. Where the accounts differ, a reversal and a new entry follow.
 */
export function recheckPurchases(documentId: number) {
  // the credit notes of an invoice follow its accounts
  const docs = `select ?1 union select c.document_id from purchase_document_lines c join purchase_document_lines x on x.id = c.source_line_id join purchase_documents d on d.id = c.document_id where x.document_id = ?1 and d.type = 'credit_note'`.replaceAll("?1", "cast(? as integer)");
  raw().run(`update ledger_entries set facts = null where number is not null and source_key in (select 'purchases:' || d.id from purchase_documents d where d.id in (${docs}))`, documentId, documentId);
  raw().run(`update ledger_entries set facts = null where number is not null and source_key in (select 'declaration:' || substr(${DEDUCTED_ON}, 1, 7) from purchase_documents d where d.id in (${docs}))`, documentId, documentId);
  forgetSync();
}

interface Stored { id: number; key: string; number: string | null; hash: string | null; facts: string | null; review: string | null; date: string; label: string }

/** What a document says now, against what it said. A version that knows less says nothing of the rest. */
function sameFacts(old: string | null, now: string): boolean {
  if (!old || old === now) return old === now;
  const [a, b] = [JSON.parse(old) as unknown[], JSON.parse(now) as unknown[]];
  return JSON.stringify(a) === JSON.stringify(b.slice(0, a.length));
}

function writeLines(entryId: number, lines: DraftLine[]) {
  lines.forEach((l, i) => raw().run("insert into ledger_lines (entry_id, position, account, party_kind, party_id, label, debit, credit) values (?, ?, ?, ?, ?, ?, ?, ?)", entryId, i, l.account, l.partyKind ?? null, l.partyId ?? null, l.label ?? null, l.debit, l.credit));
}
export function insertEntry(e: { journal: JournalCode; date: string; label: string; piece?: string | null; sourceKey?: string | null; url?: string | null; hash?: string | null; facts?: string | null; review?: string | null; operation?: string | null; inputs?: unknown; bankLineId?: number | null; modelId?: number | null; createdBy?: number | null }, lines: DraftLine[]): number {
  const now = Date.now();
  const id = raw().insert(
    "insert into ledger_entries (journal, date, label, piece, source_key, url, hash, facts, review, operation, inputs, bank_line_id, model_id, created_by, created_at, updated_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    e.journal, e.date, e.label, e.piece ?? null, e.sourceKey ?? null, e.url ?? null, e.hash ?? null, e.facts ?? null, e.review ?? null, e.operation ?? null, e.inputs ? JSON.stringify(e.inputs) : null, e.bankLineId ?? null, e.modelId ?? null, e.createdBy ?? null, now, now);
  writeLines(id, lines);
  return id;
}

/** Brings the entries up to date with the documents. Cheap when nothing moved. */
export function syncLedger(tx: Tx = db): void {
  if (!ledgerSettings(tx).startedOn) return;
  if (seen === fingerprint()) return;
  tx.transaction((t) => {
    ensureBankAccounts(t);
    const s = ensureVatAccounts(t);
    const from = s.startedOn!;
    const rules = loadRules();
    const purchases = purchaseDrafts(s, rules, from);
    const drafts = [...salesDrafts(s, rules, from), ...purchases, ...paymentDrafts(s, from), ...declarationDrafts(s, from, purchases)].filter((d) => d.lines.length);
    // `#` marks the entries that a later change of the document has reversed: they are history
    const stored = new Map(raw().all<Stored>("select id, source_key as key, number, hash, facts, review, date, label from ledger_entries where source_key is not null and source_key not like '%#%' and hash is not null").map((e) => [e.key, e]));
    const firstOpen = s.lockedUntil ? firstOpenDay(s) : from;

    /** Too late for its month: on the first open day, saying so. */
    const placed = (d: Draft) => (d.date < firstOpen ? { date: firstOpen, label: `${d.label} (du ${d.date.split("-").reverse().join("/")}, enregistré après validation)` } : { date: d.date, label: d.label });
    const write = (d: Draft, hash: string) => insertEntry({ ...d, ...placed(d), sourceKey: d.key, hash }, d.lines);
    const reverse = (e: Stored, why: string) => {
      const old = raw().get<{ journal: JournalCode; label: string; piece: string | null; url: string | null }>("select journal, label, piece, url from ledger_entries where id = ?", e.id)!;
      const lines = raw().all<DraftLine>("select account, party_kind as partyKind, party_id as partyId, label, credit as debit, debit as credit from ledger_lines where entry_id = ? order by position", e.id).map((l) => ({ ...l, account: currentAccount(s, l.account) }));
      raw().run("update ledger_entries set source_key = ? where id = ?", `${e.key}#${e.id}`, e.id);
      insertEntry({ journal: old.journal, date: firstOpen, label: `${why} : ${old.label}`, piece: old.piece, url: old.url, sourceKey: `${e.key}#${e.id}#x` }, lines);
    };

    for (const d of drafts) {
      d.journal = journalFor(s.journals, d.journal, d.lines.map((l) => l.account));
      const hash = sha([d.date, d.journal, d.lines]);
      const e = stored.get(d.key);
      stored.delete(d.key);
      if (!e) write(d, hash);
      else if (e.number) {
        // the same entry in the end: nothing to correct
        if (sameFacts(e.facts, d.facts) || e.hash === hash) {
          if (e.facts !== d.facts) raw().run("update ledger_entries set facts = ? where id = ?", d.facts, e.id);
        } else {
          reverse(e, "Correction");
          write(d, hash);
        }
      } else if (e.hash !== hash || e.facts !== d.facts || e.date !== placed(d).date || e.label !== placed(d).label) {
        raw().run("update ledger_entries set journal = ?, date = ?, label = ?, piece = ?, hash = ?, facts = ?, review = ?, updated_at = ? where id = ?", d.journal, placed(d).date, placed(d).label, d.piece, hash, d.facts, d.review, Date.now(), e.id);
        raw().run("delete from ledger_lines where entry_id = ?", e.id);
        writeLines(e.id, d.lines);
      } else if (e.review && !d.review) raw().run("update ledger_entries set review = null where id = ?", e.id);
    }
    for (const e of stored.values()) {
      if (e.number) reverse(e, "Annulation");
      else raw().run("delete from ledger_entries where id = ?", e.id);
    }
    letterAll();
  });
  seen = fingerprint();
}

/* ───────────────────────────── lettrage ───────────────────────────── */

/** 1 → A, 27 → AA. */
export function letters(n: number): string {
  let out = "";
  for (; n > 0; n = Math.floor((n - 1) / 26)) out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
  return out;
}
/** Lettered by hand: "M-AB". The others follow the lettrage of the payments. */
export const MANUAL = "M-";

/** An invoice and what settles it get the same letter once nothing is left, as the payments screen says. */
function letterAll() {
  const lines = raw().all<{ id: number; entryId: number; key: string; account: string; kind: string; party: number; amount: number; letter: string | null }>(
    `select l.id, l.entry_id as entryId, e.source_key as key, l.account, l.party_kind as kind, l.party_id as party, l.debit - l.credit as amount, l.letter
     from ledger_lines l join ledger_entries e on e.id = l.entry_id where l.party_id is not null`);
  const parent = new Map<string, string>();
  const find = (k: string): string => {
    const p = parent.get(k);
    if (p === undefined || p === k) return k;
    const root = find(p);
    parent.set(k, root);
    return root;
  };
  const join = (a: string, b: string) => void parent.set(find(a), find(b));
  for (const a of raw().all<{ module: string; doc: number; pay: number | null; credit: number | null }>(
    `select a.module, a.document_id as doc, a.payment_id as pay, a.credit_document_id as credit from payment_allocations a left join payments p on p.id = a.payment_id
     where a.payment_id is null or (p.status = 'validated' and p.instrument_status <> 'rejected')`)) {
    if (a.pay) join(`payment:${a.pay}`, `${a.module}:${a.doc}`);
    if (a.credit) join(`${a.module}:${a.credit}`, `${a.module}:${a.doc}`);
  }
  for (const r of raw().all<{ a: number; b: number }>("select payment_id as a, refund_id as b from payment_refunds")) join(`payment:${r.a}`, `payment:${r.b}`);
  // a bounced cheque settles nothing: it is lettered with its own return. A reversal, with what it reverses
  const node = (key: string) => {
    if (key.includes("#")) return key.replace(/#x$/, "");
    return find(key.replace(/^rejected:/, "payment:"));
  };
  const groups = new Map<string, { sum: number; first: number; lines: typeof lines }>();
  const manual = new Map<string, { sum: number; lines: typeof lines }>();
  const s = ledgerSettings();
  for (const l of lines) {
    if (l.letter?.startsWith(MANUAL)) {
      const k = `${l.account}|${l.letter}`;
      const g = manual.get(k) ?? manual.set(k, { sum: 0, lines: [] }).get(k)!;
      g.sum += l.amount;
      g.lines.push(l);
      continue;
    }
    if (!l.key) continue;
    const k = `${currentAccount(s, l.account)}|${l.kind}|${l.party}|${node(l.key)}`;
    const g = groups.get(k) ?? groups.set(k, { sum: 0, first: l.entryId, lines: [] }).get(k)!;
    g.sum += l.amount;
    g.first = Math.min(g.first, l.entryId);
    g.lines.push(l);
  }
  const put = (l: { id: number; letter: string | null }, letter: string | null) => {
    if (l.letter !== letter) raw().run("update ledger_lines set letter = ? where id = ?", letter, l.id);
  };
  for (const g of groups.values()) for (const l of g.lines) put(l, g.sum === 0 && g.lines.length > 1 ? letters(g.first) : null);
  // one of its lines was rewritten since: it no longer adds up
  for (const g of manual.values()) if (g.sum !== 0) for (const l of g.lines) put(l, null);
}

/* ───────────────────────────── before the first day ───────────────────────────── */

/** What the application knows of the balances the day before: what customers and suppliers owe, cheques not cashed. */
export function balancesBefore(start: string, tx: Tx = db): DraftLine[] {
  const s = ledgerSettings(tx);
  const rules = loadRules();
  const kept = new Set([s.accounts.customers, s.accounts.suppliers, s.accounts.checksReceived, s.accounts.draftsReceived, s.accounts.draftsPayable]);
  const set = new LineSet();
  for (const d of [...salesDrafts(s, rules, "0000"), ...purchaseDrafts(s, rules, "0000"), ...paymentDrafts(s, "0000")]) {
    if (d.date >= start) continue;
    for (const l of d.lines) if (kept.has(l.account)) set.add(l.account, l.debit - l.credit, l.partyId ? { kind: l.partyKind!, id: l.partyId } : undefined);
  }
  return set.lines;
}
