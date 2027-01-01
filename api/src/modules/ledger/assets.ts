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
export function planOf(a: AssetRow, tx: Tx = db): AssetPlan {
  const { years } = depreciationPlan({ cost: a.cost, rateBp: a.rateBp, startDate: a.startDate, disposedOn: a.disposedOn, opening: a.openingDepreciation, keptFrom: ledgerSettings(tx).startedOn ?? a.startDate });
  const from = a.bookedFrom;
  const missed = from ? years.filter((y) => y.year < from).reduce((n, y) => n + y.amount, 0) : 0;
  if (!from || !missed) return { years };
  const rest = years.filter((y) => y.year > from);
  return { years: [{ year: from, amount: missed + (years.find((y) => y.year === from)?.amount ?? 0) }, ...rest] };
}

export function listAssets(year: string, tx: Tx = db) {
  const invoices = new Map(raw().all<{ id: number; doc: number; number: string }>(
    `select a.id, d.id as doc, coalesce(d.supplier_reference, d.number) as number from ledger_assets a left join purchase_document_lines l on l.id = a.purchase_line_id
     join purchase_documents d on d.id = coalesce(l.document_id, case when a.origin like 'purchases:%' then cast(substr(a.origin, 11) as integer) end)`).map((r) => [r.id, { id: r.doc, number: r.number }]));
  return tx.select().from(ledgerAssets).orderBy(ledgerAssets.startDate, ledgerAssets.id).all().map((a) => {
    const plan = planOf(a, tx);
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
