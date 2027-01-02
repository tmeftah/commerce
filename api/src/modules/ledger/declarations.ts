import { and, eq, inArray } from "drizzle-orm";
import { periodEnd, periodLabel, shiftPeriod, type DeclarationInBooks, type TypedInBooks, type VatKind } from "@app/shared";
import { db, type Tx } from "../../db/client";
import { raw } from "../../db/raw";
import { conflict } from "../../lib/errors";
import { taxDeclarations } from "../accounting/schema";
import type { AuthUser } from "../types";
import { assertOpenEntryDate, currentAccount, ledgerSettings, vatKindOf } from "./settings";
import { declarationDebts, insertEntry, LineSet } from "./sync";

/**
 * Where the books meet the taxes. The table of the declarations is only read, and stays when the tax module is
 * off: what was filed keeps its entries and can still be paid.
 */
const filed = (periods: string[], tx: Tx) => tx.select().from(taxDeclarations).where(and(eq(taxDeclarations.status, "filed"), inArray(taxDeclarations.period, periods))).all();
const paidKey = (period: string) => `taxpaid:${period}`;

/** TVA credit left by the declaration of the month before, if it was filed. */
export const creditBefore = (period: string, tx: Tx) => filed([shiftPeriod(period, -1)], tx)[0]?.snapshot?.declaration.vat.credit ?? 0;

// a range and not `like`: only a range uses the index (";" comes after ":"). Below, `cross join` makes SQLite start there
const PAYMENTS = "(e.source_key = ? or (e.source_key > ? and e.source_key < ?))";
const paidArgs = (period: string) => [paidKey(period), `${paidKey(period)}:`, `${paidKey(period)};`];
/** What was paid of a declaration, account by account. */
const paidOf = (period: string) => new Map(raw().all<{ account: string; n: number }>(
  `select l.account, sum(l.debit) as n from ledger_entries e cross join ledger_lines l on l.entry_id = e.id where ${PAYMENTS} and l.debit > 0 group by 1`, ...paidArgs(period)).map((r) => [r.account, r.n]));
const lastPayment = (period: string) => raw().get<{ id: number; number: string | null; line: number | null; date: string; account: string }>(
  `select e.id, e.number, e.bank_line_id as line, e.date, a.label as account from ledger_entries e cross join ledger_lines l on l.entry_id = e.id and l.credit > 0 join ledger_accounts a on a.code = l.account
   where ${PAYMENTS} order by e.id desc, l.credit desc limit 1`, ...paidArgs(period)) ?? null;

export function declarationsInBooks(tx: Tx, periods: string[]): Map<string, DeclarationInBooks> {
  const s = ledgerSettings(tx);
  const start = s.startedOn?.slice(0, 7);
  if (!start) return new Map();
  return new Map(filed(periods.filter((p) => p >= start), tx).map((d) => {
    const amount = declarationDebts(s, d.snapshot!).reduce((n, x) => n + x.amount, 0);
    const paid = [...paidOf(d.period).values()].reduce((n, x) => n + x, 0);
    const last = lastPayment(d.period);
    return [d.period, { amount, payment: last && { date: last.date, amount: paid, account: last.account }, left: Math.max(0, amount - paid) }];
  }));
}

/** Filed declarations whose payment is not in the books, or not all of it, oldest first. */
export function unpaidDeclarations(tx: Tx = db) {
  const periods = tx.select({ period: taxDeclarations.period }).from(taxDeclarations).where(eq(taxDeclarations.status, "filed")).orderBy(taxDeclarations.period).all().map((d) => d.period);
  return [...declarationsInBooks(tx, periods)].filter(([, d]) => d.left > 0).map(([period, d]) => ({ period, amount: d.left })).sort((a, b) => a.period.localeCompare(b.period));
}

export function payDeclaration(period: string, input: { date: string; account: string }, user: AuthUser, tx: Tx = db): number {
  const s = ledgerSettings(tx);
  const [row] = filed([period], tx);
  if (!row) throw conflict("Cette déclaration n'est pas déposée.");
  const paid = paidOf(period);
  const debts = declarationDebts(s, row.snapshot!);
  const total = debts.reduce((n, d) => n + d.amount, 0);
  const left = total - [...paid.values()].reduce((n, x) => n + x, 0);
  if (paid.size && left <= 0) throw conflict("Le paiement de cette déclaration est déjà enregistré.");
  assertOpenEntryDate(input.date, tx);
  const set = new LineSet();
  for (const d of debts) set.add(d.account, d.amount);
  // an account replaced since the first payment: what it took was carried over
  for (const [account, n] of paid) set.add(currentAccount(s, account), -n);
  set.add(input.account, -left);
  const n = raw().get<{ n: number }>(`select count(*) as n from ledger_entries e where ${PAYMENTS}`, ...paidArgs(period))!.n;
  return insertEntry({ journal: input.account === s.accounts.cash ? "CA" : "BQ", date: input.date, label: `${n ? "Complément" : "Paiement"} de la déclaration de ${periodLabel(period)}`, piece: row.reference, url: `/accounting/declarations/${period}`, sourceKey: n ? `${paidKey(period)}:${n + 1}` : paidKey(period), createdBy: user.id }, set.lines);
}

/** Wrong day or wrong account: the last payment is taken out, to be entered again. */
export function unpayDeclaration(period: string, tx: Tx = db): number {
  const e = lastPayment(period);
  if (!e) throw conflict("Le paiement de cette déclaration n'est pas enregistré.");
  if (e.number) throw conflict(`L'écriture ${e.number} est validée : le paiement ne se retire plus.`);
  if (e.line) throw conflict("Ce paiement est rapproché du relevé de banque : détachez-le d'abord dans « Banque ».");
  raw().run("delete from ledger_lines where entry_id = ?", e.id);
  raw().run("delete from ledger_entries where id = ?", e.id);
  return e.id;
}

/** The entries of a declaration, to open them from its screen. */
export const declarationEntries = (period: string) => {
  const of = (key: string) => raw().get<{ id: number }>("select id from ledger_entries where source_key = ?", key)?.id ?? null;
  return { entry: of(`declaration:${period}`), payment: lastPayment(period)?.id ?? null };
};

/** Expenses, assets and salaries typed here: only the declaration still ignores them. An entry and its reversal cancel out. */
export function typedInBooks(tx: Tx, period: string): TypedInBooks | null {
  const s = ledgerSettings(tx);
  const [from, to] = [`${period}-01`, periodEnd(period)];
  if (!s.startedOn || from < s.startedOn) return null;
  const A = s.accounts;
  const codes = raw().all<{ code: string }>("select code from ledger_accounts where code like '4%'").map((a) => a.code);
  // one account, or one per rate
  const vatOf = (kind: VatKind) => JSON.stringify(codes.filter((c) => vatKindOf(s, c) === kind));
  const sum = (test: string, args: string[], sign = 1) => Math.max(0, sign * raw().get<{ n: number }>(
    `select coalesce(sum(l.debit - l.credit), 0) as n from ledger_lines l join ledger_entries e on e.id = l.entry_id where e.source_key is null and e.date between ? and ? and ${test}`, from, to, ...args)!.n);
  const taxed = (prefix: string, kind: VatKind, sign = 1) => ({
    base: sum("l.account like ? and exists (select 1 from ledger_lines x where x.entry_id = e.id and x.account in (select value from json_each(?)))", [prefix, vatOf(kind)], sign),
    vat: sum("l.account in (select value from json_each(?))", [vatOf(kind)], sign),
  });
  const css = raw().get<{ n: number }>(
    `select coalesce(sum(json_extract(e.inputs, '$.css')), 0) as n from ledger_entries e where e.source_key is null and e.operation = 'salaries' and e.date between ? and ?`, from, to)!.n;
  const withheld = raw().get<{ n: number }>(
    `select coalesce(sum(l.credit - l.debit), 0) as n from ledger_lines l join ledger_entries e on e.id = l.entry_id
     where e.source_key is null and e.date between ? and ? and l.account = ? and exists (select 1 from ledger_lines x where x.entry_id = e.id and x.account = ?)`, from, to, A.withheldByUs, A.salaries)!.n;
  const held = Math.max(0, withheld);
  return {
    income: taxed("7%", "vatCollected", -1),
    expenses: taxed("6%", "vatDeductible"),
    assets: taxed("2%", "vatAssets"),
    salaries: { gross: sum("l.account = ?", [A.salaries]), tax: Math.max(0, held - css), css: Math.min(css, held) },
    url: `/ledger/entries?origin=typed&from=${from}&to=${to}`,
  };
}
