import { BP, roundHalfUp } from "../money";
import type { LedgerRole } from "./chart";

/** TVA accounts that can be split by rate. What is due, and the credit carried forward, have no rate. */
export const VAT_KINDS = ["vatCollected", "vatDeductible", "vatAssets"] as const;
export type VatKind = (typeof VAT_KINDS)[number];
export const VAT_KIND_LABELS: Record<VatKind, string> = { vatCollected: "TVA collectée", vatDeductible: "TVA déductible", vatAssets: "TVA déductible sur immobilisations" };
/** Account of each rate (basis points). */
export type VatAccounts = Record<VatKind, Record<string, string>>;
/** The split as it stands: from which day, and on which accounts. */
export interface VatSplit { from: string; accounts: VatAccounts }

/** Rates of the country, highest first. */
export const USUAL_VAT_RATES = [1900, 1300, 700] as const;

/**
 * The number ends with the rate: 4367119 for 19 %, 4367107 for 7 %. Not 436711 and 436712, which NC 01 keeps for
 * TVA « sur les débits » and « sur les encaissements ».
 * Number for every rate under its type's account. A number already given is kept while it still belongs there;
 * `taken`: numbers that mean something else.
 */
export function proposeVatAccounts(parents: Record<VatKind, string>, rates: number[], given: Partial<VatAccounts>, taken: (code: string) => boolean): VatAccounts {
  const all = [...USUAL_VAT_RATES, ...[...new Set(rates)].filter((r) => r > 0 && !USUAL_VAT_RATES.some((u) => u === r)).sort((a, b) => b - a)];
  const used = new Set<string>();
  const kept = (kind: VatKind, rate: number) => {
    const code = given[kind]?.[rate];
    return code && code !== parents[kind] && code.startsWith(parents[kind]) ? code : null;
  };
  for (const k of VAT_KINDS) for (const r of all) { const c = kept(k, r); if (c) used.add(c); }
  const out = { vatCollected: {}, vatDeductible: {}, vatAssets: {} } as VatAccounts;
  for (const k of VAT_KINDS) {
    all.forEach((r) => {
      let code = kept(k, r);
      const ending = r % 100 ? String(r).padStart(4, "0") : String(r / 100).padStart(2, "0");
      for (let n = 0; !code; n++) {
        const next = `${parents[k]}${ending}${n || ""}`;
        if (!used.has(next) && !taken(next)) code = next;
      }
      used.add(code);
      out[k][r] = code;
    });
  }
  return out;
}

/** The rate an amount of TVA was worked out with. Null: several rates on the same bill, or a stamp in the price. */
export function vatRateOf(net: number, vat: number, rates: number[]): number | null {
  if (net <= 0 || vat <= 0) return null;
  const near = rates.filter((r) => Math.abs(roundHalfUp((net * r) / BP) - vat) <= 5);
  return near.length === 1 ? near[0] : null;
}
/** TVA inside a price that includes it. */
export const vatWithin = (total: number, bp: number) => total - roundHalfUp((total * BP) / (BP + bp));
export const splitRates = (split: VatSplit) => Object.keys(split.accounts.vatDeductible).map(Number).sort((a, b) => b - a);

/** Account of an amount of TVA. Without a split, or without a known rate, the one of its type. */
export function vatAccountOf(accounts: Record<LedgerRole, string>, split: VatSplit | null | undefined, kind: VatKind, rateBp: number | null, date: string): string {
  return (split && rateBp && date >= split.from && split.accounts[kind][rateBp]) || accounts[kind];
}
