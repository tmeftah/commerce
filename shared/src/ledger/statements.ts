import { BP, roundHalfUp } from "../money";

/**
 * Bilan and état de résultat, in the order of the models of NC 01 (annexes 1 and 3, by nature). Which account
 * goes on which line is our reading of the standard: see docs/fiscalite/COMPTABILITE.md.
 */
export interface AccountBalance {
  account: string;
  label: string;
  /** Debit above zero. Customers and suppliers one by one: a credit of one never hides the debt of another. */
  closing: number;
}
export interface StatementRow {
  key: string;
  label: string;
  /** title: no amount; total: sum of the lines above. */
  kind: "title" | "line" | "total";
  bold: boolean;
  amount: number | null;
  previous: number | null;
  /** Assets: before what was written off, and what was. */
  gross?: number | null;
  less?: number | null;
  accounts: { account: string; label: string; amount: number }[];
}
export interface Statements {
  assets: StatementRow[];
  liabilities: StatementRow[];
  income: StatementRow[];
  result: number;
  /** Assets less liabilities: always 0 when the entries balance. */
  gap: number;
}

type Test = (r: AccountBalance) => boolean;
const on = (...prefixes: string[]): Test => (r) => prefixes.some((p) => r.account.startsWith(p));
const debit = (t: Test): Test => (r) => r.closing > 0 && t(r);
const credit = (t: Test): Test => (r) => r.closing < 0 && t(r);
const but = (t: Test, no: Test): Test => (r) => t(r) && !no(r);

interface Def { key: string; label: string; kind?: "title" | "total"; test?: Test; less?: Test; sum?: string[] }

const CUSTOMERS = on("411", "413", "416", "417", "418");
const SUPPLIERS = on("401", "403", "404", "405", "408");
// 56, 57 and 76 are not in the standard: an account opened there is still counted
const TREASURY = on("53", "54", "55", "56", "57", "58");
const ASSETS: Def[] = [
  { key: "nca", label: "Actifs non courants", kind: "title" },
  { key: "intangible", label: "Immobilisations incorporelles", test: on("21", "231", "237"), less: on("281", "291") },
  { key: "tangible", label: "Immobilisations corporelles", test: but(on("22", "23", "24"), on("231", "237")), less: but(on("28", "29"), on("281", "291", "295", "296")) },
  { key: "financial", label: "Immobilisations financières", test: on("25", "26"), less: on("295", "296") },
  { key: "totalFixed", label: "Total des actifs immobilisés", kind: "total", sum: ["intangible", "tangible", "financial"] },
  { key: "otherNca", label: "Autres actifs non courants", test: on("27", "20") },
  { key: "totalNca", label: "Total des actifs non courants", kind: "total", sum: ["intangible", "tangible", "financial", "otherNca"] },
  { key: "ca", label: "Actifs courants", kind: "title" },
  { key: "stock", label: "Stocks", test: but(on("3"), on("39")), less: on("39") },
  { key: "customers", label: "Clients et comptes rattachés", test: debit(CUSTOMERS), less: on("491") },
  { key: "otherCa", label: "Autres actifs courants", test: debit(but(on("4"), (r) => CUSTOMERS(r) || r.account.startsWith("49"))), less: but(on("49"), on("491")) },
  { key: "investments", label: "Placements et autres actifs financiers", test: on("51", "52"), less: on("59") },
  { key: "cash", label: "Liquidités et équivalents de liquidités", test: debit(TREASURY) },
  { key: "totalCa", label: "Total des actifs courants", kind: "total", sum: ["stock", "customers", "otherCa", "investments", "cash"] },
  { key: "total", label: "Total des actifs", kind: "total", sum: ["totalNca", "totalCa"] },
];
const LIABILITIES: Def[] = [
  { key: "equity", label: "Capitaux propres", kind: "title" },
  { key: "capital", label: "Capital social", test: on("10") },
  { key: "reserves", label: "Réserves", test: on("11") },
  { key: "otherEquity", label: "Autres capitaux propres", test: on("14") },
  { key: "carried", label: "Résultats reportés", test: on("12", "13") },
  { key: "beforeResult", label: "Total des capitaux propres avant résultat de l'exercice", kind: "total", sum: ["capital", "reserves", "otherEquity", "carried"] },
  { key: "result", label: "Résultat de l'exercice", test: on("6", "7") },
  { key: "totalEquity", label: "Total des capitaux propres avant affectation", kind: "total", sum: ["beforeResult", "result"] },
  { key: "ncl", label: "Passifs non courants", kind: "title" },
  { key: "loans", label: "Emprunts", test: but(on("16"), on("167")) },
  { key: "otherNcl", label: "Autres passifs financiers", test: on("167", "17", "18", "19") },
  { key: "provisions", label: "Provisions", test: on("15") },
  { key: "totalNcl", label: "Total des passifs non courants", kind: "total", sum: ["loans", "otherNcl", "provisions"] },
  { key: "cl", label: "Passifs courants", kind: "title" },
  { key: "suppliers", label: "Fournisseurs et comptes rattachés", test: credit(SUPPLIERS) },
  { key: "otherCl", label: "Autres passifs courants", test: credit(but(on("4"), (r) => SUPPLIERS(r) || r.account.startsWith("49"))) },
  { key: "overdraft", label: "Concours bancaires et autres passifs financiers", test: (r) => on("50")(r) || credit(TREASURY)(r) },
  { key: "totalCl", label: "Total des passifs courants", kind: "total", sum: ["suppliers", "otherCl", "overdraft"] },
  { key: "totalDebts", label: "Total des passifs", kind: "total", sum: ["totalNcl", "totalCl"] },
  { key: "total", label: "Total des capitaux propres et des passifs", kind: "total", sum: ["totalEquity", "totalNcl", "totalCl"] },
];
// amounts of the income statement: income above zero, charges below
const INCOME: Def[] = [
  { key: "operating", label: "Produits d'exploitation", kind: "title" },
  { key: "revenue", label: "Revenus", test: on("70") },
  { key: "otherIncome", label: "Autres produits d'exploitation", test: but(on("73", "74", "76", "78", "79"), on("736", "786")) },
  { key: "capitalised", label: "Production immobilisée", test: on("72") },
  { key: "totalIncome", label: "Total des produits d'exploitation", kind: "total", sum: ["revenue", "otherIncome", "capitalised"] },
  { key: "costs", label: "Charges d'exploitation", kind: "title" },
  { key: "production", label: "Variation des stocks de produits finis et des encours", test: on("71") },
  { key: "goods", label: "Achats de marchandises consommés", test: on("607", "6037", "609") },
  { key: "supplies", label: "Achats d'approvisionnements consommés", test: but(on("60"), on("607", "6037", "609")) },
  { key: "staff", label: "Charges de personnel", test: on("64") },
  { key: "depreciation", label: "Dotations aux amortissements et aux provisions", test: but(on("68"), on("686")) },
  { key: "otherCosts", label: "Autres charges d'exploitation", test: but(on("61", "62", "63", "66"), on("636")) },
  { key: "totalCosts", label: "Total des charges d'exploitation", kind: "total", sum: ["production", "goods", "supplies", "staff", "depreciation", "otherCosts"] },
  { key: "operatingResult", label: "Résultat d'exploitation", kind: "total", sum: ["totalIncome", "totalCosts"] },
  { key: "finance", label: "Charges financières nettes", test: on("65", "686", "755", "756", "786") },
  { key: "placements", label: "Produits des placements", test: but(on("75"), on("755", "756")) },
  { key: "gains", label: "Autres gains ordinaires", test: on("736") },
  { key: "losses", label: "Autres pertes ordinaires", test: on("636") },
  { key: "beforeTax", label: "Résultat des activités ordinaires avant impôt", kind: "total", sum: ["operatingResult", "finance", "placements", "gains", "losses"] },
  { key: "tax", label: "Impôt sur les bénéfices", test: but(on("69"), on("697")) },
  { key: "afterTax", label: "Résultat des activités ordinaires après impôt", kind: "total", sum: ["beforeTax", "tax"] },
  { key: "extraordinary", label: "Éléments extraordinaires", test: on("67", "77", "697") },
  { key: "net", label: "Résultat net de l'exercice", kind: "total", sum: ["afterTax", "extraordinary"] },
];

function fill(defs: Def[], now: AccountBalance[], before: AccountBalance[] | null, sign: 1 | -1): StatementRow[] {
  const values = (rows: AccountBalance[] | null) => {
    const out = new Map<string, { gross: number; less: number; accounts: StatementRow["accounts"] }>();
    if (!rows) return out;
    for (const d of defs) {
      if (d.sum) {
        const parts = d.sum.map((k) => out.get(k)!);
        out.set(d.key, { gross: parts.reduce((n, p) => n + p.gross, 0), less: parts.reduce((n, p) => n + p.less, 0), accounts: [] });
      } else if (d.test) {
        const accounts = new Map<string, StatementRow["accounts"][number]>();
        const total = (t: Test | undefined) => (t ? rows.filter(t) : []).reduce((n, r) => {
          const a = accounts.get(r.account) ?? { account: r.account, label: r.label, amount: 0 };
          a.amount += sign * r.closing;
          accounts.set(r.account, a);
          return n + sign * r.closing;
        }, 0);
        const [gross, less] = [total(d.test), total(d.less)];
        out.set(d.key, { gross, less, accounts: [...accounts.values()].filter((a) => a.amount).sort((a, b) => a.account.localeCompare(b.account)) });
      }
    }
    return out;
  };
  const [a, b] = [values(now), values(before)];
  return defs.map((d) => {
    const [x, y] = [a.get(d.key), b.get(d.key)];
    return { key: d.key, label: d.label, kind: d.kind ?? "line", bold: !!d.kind, amount: x ? x.gross + x.less : null, previous: y ? y.gross + y.less : null, gross: x?.gross ?? null, less: x?.less ?? null, accounts: x?.accounts ?? [] };
  });
}

export function computeStatements(now: AccountBalance[], before: AccountBalance[] | null): Statements {
  const assets = fill(ASSETS, now, before, 1);
  const liabilities = fill(LIABILITIES, now, before, -1);
  const income = fill(INCOME, now, before, -1);
  const total = (rows: StatementRow[], key: string) => rows.find((r) => r.key === key)!.amount ?? 0;
  return { assets, liabilities, income, result: total(income, "net"), gap: total(assets, "total") - total(liabilities, "total") };
}
export const statementRows = (s: Statements, part: "assets" | "liabilities" | "income") => s[part];

/* ───────────────────────────── immobilisations ───────────────────────────── */

export interface AssetPlan { years: { year: string; amount: number }[] }
const DAY = 86_400_000;
const daysFrom = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY) + 1;

/**
 * Equal parts over the life of the asset, by the day in the first year and the last (365 days a year). What was
 * written off elsewhere (`opening`) is not counted again: the plan goes on from the first day kept here.
 */
export function depreciationPlan(a: { cost: number; rateBp: number; startDate: string; disposedOn?: string | null; opening?: number; keptFrom?: string }): AssetPlan {
  const years: AssetPlan["years"] = [];
  if (!a.rateBp) return { years };
  const from = a.keptFrom && a.keptFrom > a.startDate ? a.keptFrom : a.startDate;
  const annual = roundHalfUp((a.cost * a.rateBp) / BP);
  let left = a.cost - (a.opening ?? 0);
  for (let y = Number(from.slice(0, 4)); left > 0; y++) {
    const [first, last] = [y === Number(from.slice(0, 4)) ? from : `${y}-01-01`, a.disposedOn && a.disposedOn < `${y}-12-31` ? a.disposedOn : `${y}-12-31`];
    if (a.disposedOn && first > a.disposedOn) break;
    const share = Math.min(365, daysFrom(first, last));
    let amount = Math.min(left, share === 365 ? annual : roundHalfUp((annual * share) / 365));
    // 33.33 % three times leaves a few millimes
    if (share === 365 && left - amount < annual / 1000) amount = left;
    if (amount > 0) years.push({ year: String(y), amount });
    left -= amount;
    if (years.length > 120) break;
  }
  return { years };
}
/** What should have been written off before the accounts were kept here: proposed when entering an old asset. */
export function writtenOffBefore(cost: number, rateBp: number, startDate: string, keptFrom: string): number {
  if (startDate >= keptFrom) return 0;
  return depreciationPlan({ cost, rateBp, startDate }).years.filter((y) => y.year < keptFrom.slice(0, 4)).reduce((n, y) => n + y.amount, 0);
}

/* ───────────────────────────── income tax ───────────────────────────── */

/**
 * A first idea of the tax of a trading company: 20 % of the profit, never less than 0.2 % of the turnover TTC
 * (500 DT), plus the contribution sociale de solidarité (1 %, 400 DT at least for a company taxed at 20 %). The taxable profit differs from
 * the accounting one (fines, gifts, private car…): the expert-comptable has the last word.
 */
export function estimateIncomeTax(profit: number, turnover: number): { estimate: number; minimum: boolean; solidarity: number } {
  const base = Math.max(0, profit);
  const least = Math.max(500_000, roundHalfUp(turnover * 0.002));
  const tax = roundHalfUp(base * 0.2);
  const solidarity = Math.max(400_000, roundHalfUp(base * 0.01));
  return { estimate: Math.max(tax, least) + solidarity, minimum: tax < least, solidarity };
}
