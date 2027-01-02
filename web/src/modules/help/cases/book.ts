// The entries of the situations. Each function gives what the application writes for the same event, with the accounts it
// starts with: api/src/cases.test.ts records the event for real and compares.
import { BP, buildOperation, chartLabel, computeDocument, DEFAULT_LEDGER_ACCOUNTS as A, formatRate, roundHalfUp, type OperationId, type OperationInput, type PaymentMethod } from "@app/shared";

export interface CaseLine { account: string; label: string; debit: number; credit: number }
export interface CaseEntry { journal: string; title: string; lines: CaseLine[] }
/** [account, amount, precision]: above zero in debit, below in credit. */
export type Move = readonly [account: string, amount: number, note?: string];

export function entry(journal: string, title: string, moves: readonly Move[]): CaseEntry {
  const sums = new Map<string, { account: string; note: string; n: number }>();
  for (const [account, amount, note = ""] of moves) {
    const k = `${account}|${note}`;
    const s = sums.get(k) ?? { account, note, n: 0 };
    s.n += amount;
    sums.set(k, s);
  }
  const lines = [...sums.values()].filter((s) => s.n).map((s) => ({ account: s.account, label: s.note || chartLabel(s.account), debit: Math.max(0, s.n), credit: Math.max(0, -s.n) }));
  return { journal, title, lines: lines.sort((a, b) => Number(b.debit > 0) - Number(a.debit > 0)) };
}

/* ───────────── sales and purchases ───────────── */

export interface SoldLine { ht: number; vatBp: number; service?: boolean; fodec?: boolean }
const totals = (lines: readonly { ht: number; vatBp: number; fodec?: boolean }[], stamp: number) =>
  computeDocument(lines.map((l) => ({ quantity: 1000, unitPrice: l.ht, discountBp: 0, taxBp: l.vatBp, fodec: !!l.fodec })), { stamp });
const STAMP = 1000;

/** What a sale comes to, timbre included: the figure written at the bottom of the invoice. */
export const saleTotal = (lines: readonly SoldLine[], stamp = STAMP) => totals(lines, stamp).total;

function sold(sign: 1 | -1, title: string, lines: readonly SoldLine[], stamp: number): CaseEntry {
  const t = totals(lines, stamp);
  return entry("VT", title, [
    [A.customers, sign * t.total],
    ...lines.map((l): Move => [l.service ? A.salesServices : A.salesGoods, -sign * l.ht]),
    ...t.taxGroups.map((g): Move => [A.vatCollected, -sign * g.amount, `TVA ${formatRate(g.rateBp)}`]),
    [A.fodecCollected, -sign * t.fodec], [A.stampCollected, -sign * t.stamp],
  ]);
}
/** A validated invoice. */
export const sale = (title: string, lines: readonly SoldLine[], stamp = STAMP) => sold(1, title, lines, stamp);
/** A validated credit note: no timbre on it, unless said. */
export const saleCredit = (title: string, lines: readonly SoldLine[], stamp = 0) => sold(-1, title, lines, stamp);

/** `account`: what it is, goods unless said. One of an immobilisation (2…) has its TVA on its own account. */
export interface BoughtLine { ht: number; vatBp: number; account?: string; fodec?: boolean }
export const purchaseTotal = (lines: readonly BoughtLine[], stamp = 0) => totals(lines, stamp).total;
function bought(sign: 1 | -1, title: string, lines: readonly BoughtLine[], stamp: number): CaseEntry {
  const t = totals(lines, stamp);
  const moves: Move[] = lines.map((l) => [l.account ?? A.purchasesGoods, sign * (l.ht + (l.fodec ? roundHalfUp(l.ht / 100) : 0))]);
  for (const g of t.taxGroups) {
    const same = lines.filter((l) => l.vatBp === g.rateBp);
    const cost = (x: readonly BoughtLine[]) => x.reduce((n, l) => n + l.ht + (l.fodec ? roundHalfUp(l.ht / 100) : 0), 0);
    const fixed = cost(same) ? Math.round((g.amount * cost(same.filter((l) => l.account?.startsWith("2")))) / cost(same)) : 0;
    moves.push([A.vatAssets, sign * fixed, `TVA ${formatRate(g.rateBp)}`], [A.vatDeductible, sign * (g.amount - fixed), `TVA ${formatRate(g.rateBp)}`]);
  }
  return entry("AC", title, [...moves, [A.stampPaid, sign * t.stamp], [A.suppliers, -sign * t.total]]);
}
/** A validated supplier invoice. `stamp`: the timbre written on it. */
export const purchase = (title: string, lines: readonly BoughtLine[], stamp = 0) => bought(1, title, lines, stamp);
export const purchaseCredit = (title: string, lines: readonly BoughtLine[], stamp = 0) => bought(-1, title, lines, stamp);

/* ───────────── payments ───────────── */

/** Where the money is once a customer has paid. A cheque or a traite is not money yet. */
const receivedIn = (by: PaymentMethod) => (by === "cash" ? A.cash : by === "check" ? A.checksReceived : by === "draft" ? A.draftsReceived : A.bank);
const journalOf = (by: PaymentMethod, waits: boolean) => (by === "cash" ? "CA" : waits ? "EF" : "BQ");
const paper = (by: PaymentMethod) => by === "check" || by === "draft";

/** A customer pays. `withheld`: the retenue à la source they kept. */
export const collect = (title: string, x: { amount: number; by: PaymentMethod; withheld?: number }) =>
  entry(journalOf(x.by, paper(x.by)), title, [[receivedIn(x.by), x.amount], [A.withheldFromUs, x.withheld ?? 0], [A.customers, -(x.amount + (x.withheld ?? 0))]]);
/** The bank has credited the cheque or the traite. */
export const cashed = (title: string, x: { amount: number; by: "check" | "draft" }) => entry("BQ", title, [[A.bank, x.amount], [receivedIn(x.by), -x.amount]]);
/** It comes back unpaid. `cashed`: the bank had already credited it. */
export const bounced = (title: string, x: { amount: number; by: "check" | "draft"; withheld?: number; cashed?: boolean }) =>
  entry(x.cashed ? "BQ" : "EF", title, [[A.customers, x.amount + (x.withheld ?? 0)], [x.cashed ? A.bank : receivedIn(x.by), -x.amount], [A.withheldFromUs, -(x.withheld ?? 0)]]);
/** The company gives money back to a customer. */
export const refund = (title: string, x: { amount: number; by: PaymentMethod }) => entry(x.by === "cash" ? "CA" : "BQ", title, [[A.customers, x.amount], [x.by === "cash" ? A.cash : A.bank, -x.amount]]);

/** The company pays a supplier. `later`: a traite, or a cheque dated after today. `withheld`: what it keeps for the State. */
export const pay = (title: string, x: { amount: number; by: PaymentMethod; withheld?: number; later?: boolean }) => {
  const waits = x.by === "draft" || (x.by === "check" && !!x.later);
  return entry(journalOf(x.by, waits), title, [[A.suppliers, x.amount + (x.withheld ?? 0)], [x.by === "cash" ? A.cash : waits ? A.draftsPayable : A.bank, -x.amount], [A.withheldByUs, -(x.withheld ?? 0)]]);
};
/** The day it leaves the bank. */
export const debited = (title: string, amount: number) => entry("BQ", title, [[A.draftsPayable, amount], [A.bank, -amount]]);

/* ───────────── what is typed with a guided operation, or by the accountant ───────────── */

/** « Que s'est-il passé ? »: the very function of that screen. `treasury` is the bank unless said. */
export function operation(id: OperationId, input: Partial<OperationInput>, title?: string): CaseEntry {
  const needsMoney = !["salaries", "accrued-charge", "accrued-income", "prepaid", "deferred"].includes(id);
  const built = buildOperation(id, { date: "2027-01-15", ...(needsMoney && { treasury: A.bank }), ...input }, A);
  if (built.error) throw new Error(`${id}.${built.error.field}: ${built.error.message}`);
  return { journal: built.entry.journal, title: title ?? built.entry.label, lines: built.entry.lines.map((l) => ({ account: l.account, label: l.label || chartLabel(l.account), debit: l.debit, credit: l.credit })) };
}
/** An « Écriture libre ». */
export const free = (title: string, moves: readonly Move[]) => entry("OD", title, moves);

/** The monthly declaration, once filed: the TVA of the month meets that of the purchases. */
export function filed(title: string, x: { collected: number; deductible: number; /** Credit of the month before. */ credit?: number; tcl?: number }): CaseEntry {
  const balance = x.collected - x.deductible - (x.credit ?? 0);
  return entry("OD", title, [
    [A.vatCollected, x.collected], [A.vatDeductible, -x.deductible], [A.vatCredit, Math.max(0, -balance) - (x.credit ?? 0)], [A.vatDue, -Math.max(0, balance)],
    [A.tclExpense, x.tcl ?? 0], [A.taxesDue, -(x.tcl ?? 0)],
  ]);
}

export const ACCOUNTS = A;
/** TVA inside an amount TTC. */
export const vatIn = (ttc: number, bp: number) => roundHalfUp((ttc * bp) / (BP + bp));
export const part = (amount: number, bp: number) => roundHalfUp((amount * bp) / BP);

/* ───────────── what it changes, for who doesn't read accounts ───────────── */

export const METERS = [
  { id: "cash", label: "Argent en banque et en caisse", short: "Argent", match: /^(532|534|54|58)/, sign: 1, good: 1 },
  { id: "paper", label: "Chèques et traites à encaisser", short: "Chèques en attente", match: /^(531[234]|413)/, sign: 1, good: 1 },
  { id: "customers", label: "Ce que les clients vous doivent", short: "Dû par les clients", match: /^41[1689]/, sign: 1, good: 0 },
  { id: "suppliers", label: "Ce que vous devez aux fournisseurs", short: "Dû aux fournisseurs", match: /^40/, sign: -1, good: -1 },
  { id: "vat", label: "TVA que vous devez à l'État", short: "TVA à payer", match: /^(4365|4366|43671|4368)/, sign: -1, good: -1 },
  { id: "state", label: "Autres impôts et CNSS à payer", short: "Impôts et CNSS", match: /^(43[1247]|43678|453)/, sign: -1, good: -1 },
  { id: "staff", label: "Ce que vous devez au personnel", short: "Dû au personnel", match: /^42/, sign: -1, good: -1 },
  { id: "debts", label: "Emprunts et argent des associés", short: "Emprunts, associés", match: /^(1[06]|50|44)/, sign: -1, good: 0 },
  { id: "assets", label: "Biens durables", short: "Biens durables", match: /^2/, sign: 1, good: 0 },
  { id: "stock", label: "Valeur du stock", short: "Stock", match: /^3/, sign: 1, good: 0 },
  { id: "result", label: "Bénéfice de l'année", short: "Bénéfice", match: /^[67]/, sign: -1, good: 1 },
] as const;
export type MeterId = (typeof METERS)[number]["id"];

/** What entries change, in everyday words. Only what moves. */
export function impact(entries: readonly CaseEntry[]): Partial<Record<MeterId, number>> {
  const out: Partial<Record<MeterId, number>> = {};
  for (const l of entries.flatMap((e) => e.lines)) {
    const m = METERS.find((x) => x.match.test(l.account));
    if (m) out[m.id] = (out[m.id] ?? 0) + m.sign * (l.debit - l.credit);
  }
  return out;
}
export const entriesOf = (m: { entry?: CaseEntry | CaseEntry[] }): CaseEntry[] => (!m.entry ? [] : Array.isArray(m.entry) ? m.entry : [m.entry]);
