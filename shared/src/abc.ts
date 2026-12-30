/*
 * ABC analysis of the stock: which few articles make most of what goes out, and deserve the attention.
 * The class follows the value sold over a year, the speed how often it sells: a cheap screw can sell every
 * day and stay in C, an expensive machine is in A with one sale a month.
 */

export const ABC_CLASSES = ["A", "B", "C"] as const;
export type AbcClass = (typeof ABC_CLASSES)[number];
/** "none": nothing sold in the period. */
export type AbcFilter = AbcClass | "none";
export const ABC_DAYS = 365;
export const PACE_DAYS = 90;
/** Sales in PACE_DAYS that make a fast mover: about one a week. */
export const FAST_SALES = 12;

/** A: the articles that make the first 80 % of the value; B: up to 95 %; C: the rest. Largest first; without a sale: left out. */
export function classifyAbc<T extends { id: number; value: number; sales: number }>(rows: T[]): (T & { abc: AbcClass })[] {
  const sold = rows.filter((r) => r.sales > 0).sort((a, b) => b.value - a.value || b.sales - a.sales || a.id - b.id);
  const total = sold.reduce((n, r) => n + Math.max(0, r.value), 0);
  let before = 0;
  return sold.map((r) => {
    // by what comes before it: the article that crosses 80 % is still in A, even when it makes everything alone
    const abc: AbcClass = r.value <= 0 || !total ? "C" : before < total * 0.8 ? "A" : before < total * 0.95 ? "B" : "C";
    before += Math.max(0, r.value);
    return { ...r, abc };
  });
}

/** Days the stock lasts at the pace of the last PACE_DAYS. null: nothing sold, it lasts for ever. */
export const coverDays = (onHand: number, sold: number) => (sold > 0 ? Math.max(0, Math.floor((onHand * PACE_DAYS) / sold)) : null);

/** In plain words, everywhere: the letter alone says nothing to someone who never heard of ABC. */
export const ABC_GROUPS: Record<AbcFilter, { name: string; advice: string }> = {
  A: { name: "Meilleures ventes", advice: "À ne jamais manquer" },
  B: { name: "Ventes moyennes", advice: "À suivre de temps en temps" },
  C: { name: "Petites ventes", advice: "Peu de stock suffit" },
  none: { name: "Sans vente", advice: "Rien vendu depuis un an : à écouler" },
};

export interface AbcGroup {
  key: AbcFilter;
  count: number;
  /** Below their threshold. */
  low: number;
  /** Basis points of the value sold in a year. */
  sold: number;
  /** Basis points of the money in stock, with the right to the costs only. */
  tied?: number;
}
