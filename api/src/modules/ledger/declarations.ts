import { and, eq, inArray } from "drizzle-orm";
import { periodEnd, periodLabel, shiftPeriod, type DeclarationInBooks, type TypedInBooks } from "@app/shared";
import { db, type Tx } from "../../db/client";
import { raw } from "../../db/raw";
import { conflict } from "../../lib/errors";
import { taxDeclarations } from "../accounting/schema";
import type { AuthUser } from "../types";
import { assertOpenEntryDate, ledgerSettings } from "./settings";
import { declarationDebts, insertEntry, LineSet } from "./sync";

/**
 * Where the books meet the taxes. The table of the declarations is only read, and stays when the tax module is
 * off: what was filed keeps its entries and can still be paid.
 */
const filed = (periods: string[], tx: Tx) => tx.select().from(taxDeclarations).where(and(eq(taxDeclarations.status, "filed"), inArray(taxDeclarations.period, periods))).all();
const paidKey = (period: string) => `taxpaid:${period}`;

/** TVA credit left by the declaration of the month before, if it was filed. */
export const creditBefore = (period: string, tx: Tx) => filed([shiftPeriod(period, -1)], tx)[0]?.snapshot?.declaration.vat.credit ?? 0;

export function declarationsInBooks(tx: Tx, periods: string[]): Map<string, DeclarationInBooks> {
  const s = ledgerSettings(tx);
  const start = s.startedOn?.slice(0, 7);
  if (!start) return new Map();
  return new Map(filed(periods.filter((p) => p >= start), tx).map((d) => {
    const amount = declarationDebts(s, d.snapshot!).reduce((n, x) => n + x.amount, 0);
    const payment = raw().get<{ date: string; amount: number; account: string }>(
      `select e.date, l.credit as amount, a.label as account from ledger_entries e join ledger_lines l on l.entry_id = e.id and l.credit > 0 join ledger_accounts a on a.code = l.account
       where e.source_key = ? order by l.credit desc limit 1`, paidKey(d.period)) ?? null;
    return [d.period, { amount, payment }];
  }));
}

/** Filed declarations whose payment is not in the books, oldest first. */
export function unpaidDeclarations(tx: Tx = db) {
  const periods = tx.select({ period: taxDeclarations.period }).from(taxDeclarations).where(eq(taxDeclarations.status, "filed")).orderBy(taxDeclarations.period).all().map((d) => d.period);
  return [...declarationsInBooks(tx, periods)].filter(([, d]) => d.amount > 0 && !d.payment).map(([period, d]) => ({ period, amount: d.amount })).sort((a, b) => a.period.localeCompare(b.period));
}

export function payDeclaration(period: string, input: { date: string; account: string }, user: AuthUser, tx: Tx = db): number {
  const s = ledgerSettings(tx);
  const [row] = filed([period], tx);
  if (!row) throw conflict("Cette déclaration n'est pas déposée.");
  if (raw().get("select 1 from ledger_entries where source_key = ?", paidKey(period))) throw conflict("Le paiement de cette déclaration est déjà enregistré.");
  assertOpenEntryDate(input.date, tx);
  const debts = declarationDebts(s, row.snapshot!);
  const set = new LineSet();
  for (const d of debts) set.add(d.account, d.amount);
  set.add(input.account, -debts.reduce((n, d) => n + d.amount, 0));
  return insertEntry({ journal: input.account === s.accounts.cash ? "CA" : "BQ", date: input.date, label: `Paiement de la déclaration de ${periodLabel(period)}`, piece: row.reference, url: `/accounting/declarations/${period}`, sourceKey: paidKey(period), createdBy: user.id }, set.lines);
}

/** Wrong day or wrong account: taken out, to be entered again. */
export function unpayDeclaration(period: string, tx: Tx = db): number {
  const e = raw().get<{ id: number; number: string | null; line: number | null }>("select id, number, bank_line_id as line from ledger_entries where source_key = ?", paidKey(period));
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
  return { entry: of(`declaration:${period}`), payment: of(paidKey(period)) };
};

/** Expenses, assets and salaries typed here: only the declaration still ignores them. An entry and its reversal cancel out. */
export function typedInBooks(tx: Tx, period: string): TypedInBooks | null {
  const s = ledgerSettings(tx);
  const [from, to] = [`${period}-01`, periodEnd(period)];
  if (!s.startedOn || from < s.startedOn) return null;
  const A = s.accounts;
  const net = (test: string, account: string, having = account) => Math.max(0, raw().get<{ n: number }>(
    `select coalesce(sum(l.debit - l.credit), 0) as n from ledger_lines l join ledger_entries e on e.id = l.entry_id
     where e.source_key is null and e.date between ? and ? and l.account ${test} ? and exists (select 1 from ledger_lines x where x.entry_id = e.id and x.account = ?)`, from, to, account, having)!.n);
  const css = raw().get<{ n: number }>(
    `select coalesce(sum(json_extract(e.inputs, '$.css')), 0) as n from ledger_entries e where e.source_key is null and e.operation = 'salaries' and e.date between ? and ?`, from, to)!.n;
  const withheld = raw().get<{ n: number }>(
    `select coalesce(sum(l.credit - l.debit), 0) as n from ledger_lines l join ledger_entries e on e.id = l.entry_id
     where e.source_key is null and e.date between ? and ? and l.account = ? and exists (select 1 from ledger_lines x where x.entry_id = e.id and x.account = ?)`, from, to, A.withheldByUs, A.salaries)!.n;
  const held = Math.max(0, withheld);
  return {
    expenses: { base: net("like", "6%", A.vatDeductible), vat: net("=", A.vatDeductible) },
    assets: { base: net("like", "2%", A.vatAssets), vat: net("=", A.vatAssets) },
    salaries: { gross: net("=", A.salaries), tax: Math.max(0, held - css), css: Math.min(css, held) },
    url: `/ledger/entries?origin=typed&from=${from}&to=${to}`,
  };
}
