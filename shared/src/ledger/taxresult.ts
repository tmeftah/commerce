import { roundHalfUp } from "../money";

/**
 * From the accounting result to the taxable one, in the order of the official table (F6005), then the tax.
 * Rates and minimums: code de l'IRPP et de l'IS, art. 44, 48 and 49; contribution sociale de solidarité: recueil
 * des textes, section 37. See docs/fiscalite/COMPTABILITE.md.
 */
export type TaxRegime = "is20" | "is10" | "is35" | "individual";
export const TAX_REGIMES: Record<TaxRegime, { label: string; rate: number; /** Least tax: of the turnover, in parts of 10 000, and in millimes. */ least: [number, number]; solidarity: number }> = {
  is20: { label: "Société à 20 %, cas général", rate: 20, least: [20, 500_000], solidarity: 400_000 },
  is10: { label: "Société à 10 %", rate: 10, least: [10, 300_000], solidarity: 200_000 },
  is35: { label: "Société à 35 % : grande surface, concessionnaire, franchise étrangère", rate: 35, least: [20, 500_000], solidarity: 500_000 },
  individual: { label: "Personne physique, au barème", rate: 0, least: [20, 300_000], solidarity: 0 },
};
/** Barème of the personal income tax: from (DT), rate. */
const SCALE: [number, number][] = [[0, 0], [5_000, 15], [10_000, 25], [20_000, 30], [30_000, 33], [40_000, 36], [50_000, 38], [70_000, 40]];

export interface TaxLine { id: string; kind: "add" | "deduct" | "provision" | "exempt"; label: string; hint?: string; /** Shown even without an amount. */ usual?: boolean }
export const TAX_LINES: readonly TaxLine[] = [
  { id: "fines", kind: "add", usual: true, label: "Amendes et pénalités", hint: "Contraventions, pénalités de retard des impôts et de la CNSS." },
  { id: "cars", kind: "add", usual: true, label: "Voitures de tourisme de plus de 9 CV", hint: "Carburant, entretien, loyer et vignette de ces voitures." },
  { id: "gifts", kind: "add", usual: true, label: "Cadeaux et réceptions au-delà de la limite", hint: "La limite : 1 % du chiffre d'affaires brut, et 20 000 DT au plus." },
  { id: "donations", kind: "add", label: "Dons non admis", hint: "Pour la plupart des associations, la part au-delà de 0,2 % du chiffre d'affaires." },
  { id: "owner", kind: "add", label: "Salaire de l'exploitant ou des associés en nom" },
  { id: "undeclared", kind: "add", label: "Honoraires et commissions non déclarés", hint: "Absents de la déclaration de l'employeur." },
  { id: "waived", kind: "add", label: "Créances abandonnées", hint: "Sauf les cas prévus par la loi." },
  { id: "partnerInterest", kind: "add", label: "Intérêts versés aux associés, part non admise", hint: "Au-delà de 8 %, ou sur des sommes qui dépassent la moitié du capital." },
  { id: "exchange", kind: "add", label: "Pertes de change pas encore réalisées" },
  { id: "depreciation", kind: "add", usual: true, label: "Amortissements non admis", hint: "Voitures de plus de 9 CV, terrains, fonds de commerce, taux au-dessus du maximum." },
  { id: "provisions", kind: "add", usual: true, label: "Provisions de l'année", hint: "D'abord ajoutées en entier ; la part admise se retire plus bas." },
  { id: "partnerLoans", kind: "add", usual: true, label: "Intérêts sur l'argent prêté aux associés", hint: "8 % par an sur ce qu'ils doivent à la société, si elle ne les compte pas." },
  { id: "otherAdd", kind: "add", usual: true, label: "Autres montants à ajouter" },
  { id: "reversals", kind: "deduct", usual: true, label: "Reprises de provisions déjà taxées" },
  { id: "pastDepreciation", kind: "deduct", label: "Amortissements ajoutés une autre année, admis maintenant" },
  { id: "otherDeduct", kind: "deduct", usual: true, label: "Autres montants à retirer" },
  { id: "allowed", kind: "provision", usual: true, label: "Provisions admises", hint: "Clients en justice et stocks. La moitié du bénéfice au plus." },
  { id: "dividends", kind: "exempt", label: "Dividendes de sociétés tunisiennes" },
  { id: "incentives", kind: "exempt", label: "Bénéfices exonérés ou réinvestis", hint: "Développement régional, agriculture, réinvestissement… selon votre dossier." },
];

export interface TaxInput {
  regime: TaxRegime;
  /** A new company, for three years at most: no least tax. */
  exempt: boolean;
  /** Amounts typed. A line that is not there keeps what the books propose. */
  amounts: Record<string, number>;
  note: string | null;
}
export const DEFAULT_TAX_INPUT: TaxInput = { regime: "is20", exempt: false, amounts: {}, note: null };
/** Carried from one year to the next: losses, for five years, and what was written off in years of loss, without limit. */
export interface Carried { losses: { year: string; amount: number }[]; depreciation: number }
export interface TaxFacts {
  year: string;
  /** Accounting result before the tax on profits. */
  profit: number;
  turnover: number;
  depreciation: number;
  proposed: Record<string, number>;
  carried: Carried;
}
export interface TaxResult {
  amounts: Record<string, number>;
  added: number; deducted: number;
  beforeProvisions: number; allowed: number;
  lossesUsed: number; depreciationUsed: number; exempted: number;
  /** What the tax is counted on; 0 in a year of loss. */
  taxable: number;
  /** Loss of this very year, without its depreciation. */
  loss: number;
  tax: number; least: number; minimum: boolean; solidarity: number; total: number;
  next: Carried;
}

const scaleTax = (base: number, more = 0) => SCALE.reduce((n, [from, rate], i) => n + (Math.max(0, Math.min(base, (SCALE[i + 1]?.[0] ?? Infinity) * 1000) - from * 1000) * (rate + more)) / 100, 0);

export function computeTaxResult(f: TaxFacts, x: TaxInput): TaxResult {
  const amounts = Object.fromEntries(TAX_LINES.map((l) => [l.id, x.amounts[l.id] ?? f.proposed[l.id] ?? 0]));
  const sum = (kind: TaxLine["kind"]) => TAX_LINES.filter((l) => l.kind === kind).reduce((n, l) => n + amounts[l.id]!, 0);
  const [added, deducted] = [sum("add"), sum("deduct")];
  const beforeProvisions = f.profit + added - deducted;
  const allowed = Math.min(sum("provision"), Math.floor(Math.max(0, beforeProvisions) / 2));
  // the law counts the past losses first, then the depreciation of the year, then the one put off
  const own = Math.max(0, f.depreciation - amounts.depreciation!);
  let left = beforeProvisions - allowed + own;
  const loss = Math.max(0, -left);
  left = Math.max(0, left);
  const losses = f.carried.losses.filter((l) => l.amount > 0 && Number(f.year) - Number(l.year) <= 5).sort((a, b) => a.year.localeCompare(b.year)).map((l) => {
    const used = Math.min(left, l.amount);
    left -= used;
    return { year: l.year, amount: l.amount - used, used };
  });
  const ownUsed = Math.min(left, own);
  left -= ownUsed;
  const putOff = Math.min(left, f.carried.depreciation);
  left -= putOff;
  const exempted = Math.min(left, sum("exempt"));
  const taxable = left - exempted;
  const next: Carried = {
    losses: [...losses.map(({ year, amount }) => ({ year, amount })), { year: f.year, amount: loss }].filter((l) => l.amount > 0 && Number(f.year) + 1 - Number(l.year) <= 5),
    depreciation: f.carried.depreciation - putOff + own - ownUsed,
  };

  const r = TAX_REGIMES[x.regime];
  const base = Math.floor(taxable / 1000) * 1000;
  const individual = x.regime === "individual";
  const due = roundHalfUp(individual ? scaleTax(base) : (base * r.rate) / 100);
  const least = x.exempt ? 0 : Math.max(r.least[1], roundHalfUp((f.turnover * r.least[0]) / 10_000));
  // returns filed until 2026 had more points for the companies, and half a point for the others
  const old = f.year <= "2025";
  const points = individual ? (old ? 0.5 : 1) : old ? (r.rate === 35 ? 4 : 3) : 1;
  const solidarity = individual ? roundHalfUp(scaleTax(base, points) - scaleTax(base)) : Math.max(r.solidarity, roundHalfUp((base * points) / 100));
  const tax = Math.max(due, least);
  return { amounts, added, deducted, beforeProvisions, allowed, lossesUsed: losses.reduce((n, l) => n + l.used, 0), depreciationUsed: putOff, exempted, taxable, loss, tax, least, minimum: due < least, solidarity, total: tax + solidarity, next };
}
