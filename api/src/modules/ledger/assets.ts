import { and, eq, isNull } from "drizzle-orm";
import { depreciationPlan, type AssetPlan } from "@app/shared";
import { db, type Tx } from "../../db/client";
import { raw } from "../../db/raw";
import { conflict, notFound, validationError } from "../../lib/errors";
import type { AuthUser } from "../types";
import { createEntry } from "./entries";
import { accountExists, assertAccounts, closedYears, ledgerSettings } from "./settings";
import { ledgerAssets, ledgerEntries } from "./schema";
import { LineSet } from "./sync";

export type AssetRow = typeof ledgerAssets.$inferSelect;
export interface AssetInput { label: string; account: string; startDate: string; cost: number; rateBp: number; openingDepreciation: number; entryId: number | null; notes: string | null; purchaseLineId?: number | null; quantity?: number | null }

/** 2244 → 28244, or the nearest account of depreciation that exists: 2824, 282. */
export function depreciationAccount(account: string, tx: Tx = db): string {
  for (let c = `28${account.slice(1)}`; c.length > 2; c = c.slice(0, -1)) if (accountExists(c, tx)) return c;
  return "28";
}
/** Closed years in which nothing was written off: what they missed goes to the next year that books it. */
function missedYears(tx: Tx): Set<string> {
  const booked = new Set(raw().all<{ y: string }>("select distinct substr(e.date, 1, 4) as y from ledger_entries e join ledger_lines l on l.entry_id = e.id where e.journal <> 'AN' and coalesce(e.source_key, '') not like 'disposal:%' and l.account like '28%' and l.credit > 0").map((r) => r.y));
  return new Set(closedYears(tx).map((c) => c.year).filter((y) => !booked.has(y)));
}
export function planOf(a: AssetRow, tx: Tx = db, missed = missedYears(tx)): AssetPlan {
  const { years } = depreciationPlan({ cost: a.cost, rateBp: a.rateBp, startDate: a.startDate, disposedOn: a.disposedOn, opening: a.openingDepreciation, keptFrom: ledgerSettings(tx).startedOn ?? a.startDate });
  // entered after its first years were closed, or closed without booking them. The year of the sale was booked with it
  const skipped = (y: string) => (a.bookedFrom != null && y < a.bookedFrom) || (missed.has(y) && y !== a.disposedOn?.slice(0, 4));
  if (!years.some((y) => skipped(y.year))) return { years };
  const out: AssetPlan["years"] = [];
  let late = 0;
  for (const y of years) {
    if (skipped(y.year)) late += y.amount;
    else { out.push({ year: y.year, amount: y.amount + late }); late = 0; }
  }
  if (late) {
    let y = Number(years.at(-1)!.year) + 1;
    while (skipped(String(y))) y++;
    out.push({ year: String(y), amount: late });
  }
  return { years: out };
}

export function listAssets(year: string, tx: Tx = db) {
  const invoices = new Map(raw().all<{ id: number; doc: number; number: string }>(
    `select a.id, d.id as doc, coalesce(d.supplier_reference, d.number) as number from ledger_assets a left join purchase_document_lines l on l.id = a.purchase_line_id
     join purchase_documents d on d.id = coalesce(l.document_id, case when a.origin like 'purchases:%' then cast(substr(a.origin, 11) as integer) end)`).map((r) => [r.id, { id: r.doc, number: r.number }]));
  const missed = missedYears(tx);
  return tx.select().from(ledgerAssets).orderBy(ledgerAssets.startDate, ledgerAssets.id).all().map((a) => {
    const plan = planOf(a, tx, missed);
    const row = plan.years.find((y) => y.year === year);
    const before = a.openingDepreciation + plan.years.filter((y) => y.year < year).reduce((n, y) => n + y.amount, 0);
    const amount = row?.amount ?? 0;
    return { ...a, invoice: invoices.get(a.id) ?? null, plan: plan.years, before, amount, net: a.disposedOn && a.disposedOn.slice(0, 4) <= year ? 0 : a.cost - before - amount };
  });
}

function check(input: AssetInput, tx: Tx) {
  assertAccounts([input.account], tx);
  if (!/^2[1-4]/.test(input.account)) throw validationError({ account: "Choisissez un compte d'immobilisation (21 à 24)." });
  if (input.openingDepreciation > input.cost) throw validationError({ openingDepreciation: "Plus que le prix du bien." });
}
const booked = (a: AssetRow) => raw().get<{ year: string }>("select substr(source_key, 14) as year from ledger_entries where source_key like 'depreciation:%' and substr(source_key, 14) >= ? order by 1 desc", a.bookedFrom ?? a.startDate.slice(0, 4))?.year ?? null;
const assetRow = (id: number, tx: Tx) => {
  const a = tx.select().from(ledgerAssets).where(eq(ledgerAssets.id, id)).get();
  if (!a) throw notFound("Immobilisation introuvable.");
  return a;
};
function assertNotBooked(a: AssetRow) {
  const year = booked(a);
  if (year) throw conflict(`Les amortissements de ${year} sont enregistrés avec ce bien : retirez d'abord cette écriture dans « Clôture ».`);
}

/** `moved`: the invoice line whose price changes account with the asset. */
export function saveAsset(input: AssetInput, id: number | null, tx: Tx = db): { id: number; moved: number | null } {
  check(input, tx);
  const last = closedYears(tx).at(-1)?.year;
  const more = {
    bookedFrom: last && last >= input.startDate.slice(0, 4) ? String(Number(last) + 1) : null,
    origin: input.entryId ? tx.select({ k: ledgerEntries.sourceKey }).from(ledgerEntries).where(eq(ledgerEntries.id, input.entryId)).get()?.k ?? null : null,
  };
  if (!id) return { id: tx.insert(ledgerAssets).values({ ...input, ...more }).returning({ id: ledgerAssets.id }).get().id, moved: null };
  const a = assetRow(id, tx);
  // the name and the notes may always change
  const changed = a.cost !== input.cost || a.rateBp !== input.rateBp || a.startDate !== input.startDate || a.account !== input.account || a.openingDepreciation !== input.openingDepreciation;
  if (changed && a.disposedOn) throw conflict("Ce bien a été cédé : annulez d'abord sa cession pour changer ses chiffres.");
  if (changed) assertNotBooked(a);
  tx.update(ledgerAssets).set(changed ? { ...input, bookedFrom: more.bookedFrom } : input).where(eq(ledgerAssets.id, id)).run();
  return { id, moved: a.account !== input.account ? a.purchaseLineId : null };
}
export function deleteAsset(id: number, tx: Tx = db) {
  const a = assetRow(id, tx);
  assertNotBooked(a);
  if (a.disposedOn) throw conflict("Ce bien a été cédé : il reste dans la liste.");
  tx.delete(ledgerAssets).where(eq(ledgerAssets.id, id)).run();
  return a;
}

/** Sold by mistake, on the wrong day or for another price: the asset comes back, and the entry of the sale goes. */
export function undoDisposal(id: number, tx: Tx = db) {
  const a = assetRow(id, tx);
  if (!a.disposedOn) throw conflict("Ce bien n'est pas cédé.");
  const e = raw().get<{ id: number; number: string | null; line: number | null }>("select id, number, bank_line_id as line from ledger_entries where source_key = ?", `disposal:${id}`);
  if (e?.number) throw conflict(`L'écriture ${e.number} de la cession est validée : rouvrez d'abord son mois dans « Clôture ».`);
  if (e?.line) throw conflict("L'argent de cette vente est rapproché du relevé de banque : détachez-le d'abord dans « Banque ».");
  if (e) tx.delete(ledgerEntries).where(eq(ledgerEntries.id, e.id)).run();
  tx.update(ledgerAssets).set({ disposedOn: null, salePrice: null }).where(eq(ledgerAssets.id, id)).run();
  return a;
}

/** Sold or scrapped: takes the asset and what was written off out of the books, and records the price. The year's part is booked with it. */
export function disposeAsset(id: number, input: { date: string; price: number; treasury: string }, user: AuthUser, tx: Tx = db) {
  const a = assetRow(id, tx);
  const A = ledgerSettings(tx).accounts;
  if (a.disposedOn) throw conflict("Ce bien est déjà cédé.");
  if (input.date < a.startDate) throw validationError({ date: "Avant la mise en service du bien." });
  if (input.price) assertAccounts([input.treasury], tx);
  const year = booked(a);
  if (year && year >= input.date.slice(0, 4)) assertNotBooked(a);
  const plan = planOf({ ...a, disposedOn: input.date }, tx);
  const current = plan.years.find((y) => y.year === input.date.slice(0, 4))?.amount ?? 0;
  const written = a.openingDepreciation + plan.years.reduce((n, y) => n + y.amount, 0);
  const dep = depreciationAccount(a.account, tx);
  const gain = input.price - (a.cost - written);
  const set = new LineSet().add(A.depreciation, current).add(dep, written - current).add(a.account, -a.cost).add(input.treasury, input.price).add(gain >= 0 ? A.disposalGain : A.disposalLoss, -gain);
  createEntry({ journal: "OD", date: input.date, label: `Cession : ${a.label}`, piece: null, lines: set.lines.map((l) => ({ account: l.account, partyKind: null, partyId: null, label: null, debit: l.debit, credit: l.credit })) }, user, tx, { sourceKey: `disposal:${id}` });
  tx.update(ledgerAssets).set({ disposedOn: input.date, salePrice: input.price }).where(and(eq(ledgerAssets.id, id), isNull(ledgerAssets.disposedOn))).run();
}
