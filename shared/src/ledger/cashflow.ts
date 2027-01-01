import type { StatementRow } from "./statements";

/**
 * État des flux de trésorerie, indirect model of NC 01 (annexe 5). Every account outside the cash goes on exactly
 * one line, so the total is the movement of the cash by construction: `gap` stays 0 when the entries balance.
 */
export interface CashMovement { account: string; label: string; opening: number; closing: number }
/** What the balances alone don't tell: read from the entries of the period. Debits above zero. */
export interface CashDetail {
  /** Fixed assets bought, by account. */
  bought: { account: string; label: string; amount: number }[];
  /** Losses less gains on the assets sold. */
  disposals: number;
  /** Charges moved to the balance sheet (79). */
  transferred: number;
  loansIn: number;
  loansOut: number;
}
export interface CashFlow { rows: StatementRow[]; change: number; opening: number; closing: number; gap: number }

type Part = { amount: number; accounts: StatementRow["accounts"] };
const is = (code: string, ...prefixes: string[]) => prefixes.some((p) => code.startsWith(p));
export const isCash = (code: string) => is(code, "53", "54", "55", "56", "57", "58", "506");
export const isLoan = (code: string) => is(code, "16", "501", "505");

function flows(rows: CashMovement[], d: CashDetail, partner: string) {
  const parts = new Map<string, Part>();
  const put = (key: string, amount: number, r?: { account: string; label: string }) => {
    const p = parts.get(key) ?? parts.set(key, { amount: 0, accounts: [] }).get(key)!;
    p.amount += amount;
    if (r && amount) p.accounts.push({ account: r.account, label: r.label, amount });
  };
  let [opening, closing, assets] = [0, 0, 0];
  for (const r of rows) {
    const c = r.account;
    const f = r.opening - r.closing;
    if (isCash(c)) { opening += r.opening; closing += r.closing; }
    else if (is(c, "6", "7")) {
      put("result", f);
      if (is(c, "68", "78")) { put("writtenOff", -f, r); assets += f; }
    } else if (is(c, "25", "26", "51", "52")) put(f < 0 ? "financialOut" : "financialIn", f, r);
    else if (is(c, "2", "15", "39", "49", "59")) assets += f;
    else if (is(c, "3")) put("stock", f, r);
    else if (is(c, "404", "405")) put("bought", f, r);
    else if (is(c, "452")) put("sold", f, r);
    else if (is(c, "41") && !is(c, "419")) put("customers", f, r);
    else if (is(c, "447", "11", "12", "13") && !is(c, "117")) put("dividends", f, r);
    else if (is(c, "442", "108") || c === partner) put("partners", f, r);
    else if (is(c, "10", "117")) put("capital", f, r);
    else if (is(c, "14")) put("grants", f, r);
    else if (isLoan(c)) continue;
    else if (is(c, "40", "419") && !is(c, "409")) put("debts", f, r);
    else {
      // an account may owe one day and be owed the next (TVA, staff…): each side on its line
      const [owed, owing] = [Math.max(0, r.opening) - Math.max(0, r.closing), Math.min(0, r.opening) - Math.min(0, r.closing)];
      put("otherAssets", owed, r);
      put("debts", owing, r);
    }
  }
  for (const b of d.bought) put("bought", -b.amount, b);
  put("disposals", d.disposals);
  put("transfers", -d.transferred);
  put("loansIn", d.loansIn);
  put("loansOut", -d.loansOut);
  // assets and what was written off them, less what is already said above: what the sales brought
  put("sold", assets + d.bought.reduce((n, b) => n + b.amount, 0) - d.disposals + d.transferred);
  return { parts, opening, closing };
}

const LINES: { key: string; label: string; kind?: "title" | "total"; sum?: string[]; /** Shown only with an amount. */ rare?: boolean }[] = [
  { key: "operating", label: "Flux liés à l'exploitation", kind: "title" },
  { key: "result", label: "Résultat net" },
  { key: "writtenOff", label: "Ajustement : amortissements et provisions" },
  { key: "stock", label: "Variation des stocks" },
  { key: "customers", label: "Variation des créances clients" },
  { key: "otherAssets", label: "Variation des autres actifs" },
  { key: "debts", label: "Variation des fournisseurs et autres dettes" },
  { key: "disposals", label: "Plus ou moins-values de cession", rare: true },
  { key: "transfers", label: "Transfert de charges", rare: true },
  { key: "totalOperating", label: "Flux provenant de l'exploitation", kind: "total", sum: ["result", "writtenOff", "stock", "customers", "otherAssets", "debts", "disposals", "transfers"] },
  { key: "investing", label: "Flux liés aux investissements", kind: "title" },
  { key: "bought", label: "Décaissements : achat d'immobilisations" },
  { key: "sold", label: "Encaissements : cession d'immobilisations" },
  { key: "financialOut", label: "Décaissements : cautions, prêts et placements", rare: true },
  { key: "financialIn", label: "Encaissements : cautions, prêts et placements", rare: true },
  { key: "totalInvesting", label: "Flux provenant des investissements", kind: "total", sum: ["bought", "sold", "financialOut", "financialIn"] },
  { key: "financing", label: "Flux liés au financement", kind: "title" },
  { key: "capital", label: "Apports en capital" },
  { key: "grants", label: "Subventions d'investissement", rare: true },
  { key: "partners", label: "Comptes courants des associés, compte de l'exploitant", rare: true },
  { key: "dividends", label: "Dividendes et autres distributions" },
  { key: "loansIn", label: "Encaissements provenant des emprunts" },
  { key: "loansOut", label: "Remboursement d'emprunts" },
  { key: "totalFinancing", label: "Flux provenant du financement", kind: "total", sum: ["capital", "grants", "partners", "dividends", "loansIn", "loansOut"] },
];

export interface CashYear { rows: CashMovement[]; detail: CashDetail }
export function computeCashFlow(now: CashYear, before: CashYear | null, partner = "442"): CashFlow {
  const a = flows(now.rows, now.detail, partner);
  const b = before && flows(before.rows, before.detail, partner);
  const of = (x: typeof a | null, l: (typeof LINES)[number]) => (!x ? null : l.sum ? l.sum.reduce((n, k) => n + (x.parts.get(k)?.amount ?? 0), 0) : x.parts.get(l.key)?.amount ?? 0);
  const sumOf = (x: typeof a | null) => (x ? LINES.filter((l) => l.sum).reduce((n, l) => n + of(x, l)!, 0) : null);
  const rows: StatementRow[] = LINES.map((l) => ({ key: l.key, label: l.label, kind: l.kind ?? "line", bold: !!l.kind, amount: l.kind === "title" ? null : of(a, l), previous: l.kind === "title" ? null : of(b, l), accounts: (a.parts.get(l.key)?.accounts ?? []).sort((x, y) => x.account.localeCompare(y.account)) }));
  const change = sumOf(a)!;
  return {
    rows: [
      ...rows.filter((r) => r.amount || r.previous || !LINES.find((l) => l.key === r.key)!.rare),
      { key: "change", label: "Variation de trésorerie", kind: "total", bold: true, amount: change, previous: sumOf(b), accounts: [] },
      { key: "opening", label: "Trésorerie au début de l'exercice", kind: "line", bold: false, amount: a.opening, previous: b?.opening ?? null, accounts: [] },
      { key: "closing", label: "Trésorerie à la clôture", kind: "total", bold: true, amount: a.closing, previous: b?.closing ?? null, accounts: now.rows.filter((r) => isCash(r.account) && r.closing).map((r) => ({ account: r.account, label: r.label, amount: r.closing })) },
    ],
    change, opening: a.opening, closing: a.closing, gap: a.closing - a.opening - change,
  };
}
