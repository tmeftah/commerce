import { eq } from "drizzle-orm";
import { computeTaxResult, DEFAULT_TAX_INPUT, type Carried, type TaxFacts, type TaxInput } from "@app/shared";
import { db, type Tx } from "../../db/client";
import { raw } from "../../db/raw";
import { trialBalance } from "./reports";
import { ledgerTax } from "./schema";
import { ledgerSettings, startedOn } from "./settings";

const DAY = 86_400_000;
const NOTHING: Carried = { losses: [], depreciation: 0 };

/** 8 % a year on what the partners owe the company, day by day. */
function partnerInterest(year: string, tx: Tx): number {
  const A = ledgerSettings(tx).accounts;
  const [from, end] = [`${year}-01-01`, `${year}-12-31`];
  const opening = trialBalance(from, end, false, tx).filter((r) => r.account.startsWith("442") || r.account === A.partner);
  let total = 0;
  for (const a of opening) {
    let [balance, since] = [a.opening, Date.parse(from)];
    const until = (day: number) => { total += (Math.max(0, balance) * Math.round((day - since) / DAY) * 8) / 36_500; since = day; };
    for (const m of raw().all<{ date: string; n: number }>("select e.date, sum(l.debit - l.credit) as n from ledger_lines l join ledger_entries e on e.id = l.entry_id where l.account = ? and e.journal <> 'AN' and e.date between ? and ? group by 1 order by 1", a.account, from, end)) {
      until(Date.parse(m.date));
      balance += m.n;
    }
    until(Date.parse(end) + DAY);
  }
  return Math.round(total);
}

/** The taxable result of a year: what the books say, what the user added, and what the years before left. */
export function taxResult(year: string, tx: Tx = db) {
  const [from, end] = [`${year}-01-01`, `${year}-12-31`];
  const A = ledgerSettings(tx).accounts;
  const first = startedOn(tx).slice(0, 4);
  const saved = tx.select().from(ledgerTax).where(eq(ledgerTax.year, year)).get();
  const rows = trialBalance(from, end, false, tx);
  const sum = (test: (code: string) => boolean) => rows.filter((r) => test(r.account)).reduce((n, r) => n + r.closing, 0);
  const provision = (c: string) => /^(6817|686)/.test(c);
  const turnover = raw().get<{ n: number }>("select coalesce(sum(case when type = 'invoice' then total - stamp else -total end), 0) as n from sales_documents where type in ('invoice', 'credit_note') and status = 'validated' and date between ? and ?", from, end)!.n;
  const facts: TaxFacts = {
    year, turnover,
    profit: -sum((c) => /^[67]/.test(c) && !c.startsWith("69") && c !== A.incomeTax) || 0,
    depreciation: Math.max(0, sum((c) => (c.startsWith("68") || c === A.depreciation) && !provision(c))),
    proposed: Object.fromEntries(Object.entries({ provisions: sum(provision), reversals: -sum((c) => c.startsWith("78")), partnerLoans: partnerInterest(year, tx) }).filter(([, n]) => n > 0)),
    carried: year <= first ? saved?.before ?? NOTHING : taxResult(String(Number(year) - 1), tx).result.next,
  };
  // the regime rarely changes: the one of the year before, until said otherwise
  const earlier = saved || year <= first ? null : taxInput(String(Number(year) - 1), first, tx);
  const input: TaxInput = saved?.input ?? { ...DEFAULT_TAX_INPUT, ...(earlier && { regime: earlier.regime }) };
  return { facts, input, first: year <= first, saved: !!saved, /** Read on the lines they help with. */ receptions: sum((c) => /^62[35]/.test(c)), vehicles: sum((c) => /^(6655|6063)/.test(c)), result: computeTaxResult(facts, input) };
}
function taxInput(year: string, first: string, tx: Tx): TaxInput | null {
  return tx.select().from(ledgerTax).where(eq(ledgerTax.year, year)).get()?.input ?? (year > first ? taxInput(String(Number(year) - 1), first, tx) : null);
}

export function saveTaxResult(year: string, input: TaxInput, before: Carried | undefined, tx: Tx = db) {
  const row = { input, before: before ?? tx.select().from(ledgerTax).where(eq(ledgerTax.year, year)).get()?.before ?? NOTHING };
  tx.insert(ledgerTax).values({ year, ...row }).onConflictDoUpdate({ target: ledgerTax.year, set: row }).run();
}
