import { BP, htFromTtc, QTY_SCALE, roundHalfUp, ttcFromHt } from "./money";

/**
 * Tunisian sales document computation.
 *
 *  line gross    = qty × unit price (HT)
 *  line net (HT) = gross − discount
 *  FODEC         = 1 % of net HT for products subject to it
 *  TVA base      = net HT + FODEC, grouped by TVA rate
 *  TVA           = rounded per rate group (as printed on the invoice)
 *  Timbre fiscal = fixed amount added once to invoices (not to quotes)
 *  Total TTC     = HT + FODEC + TVA + timbre
 *
 *  A line whose price comes from a TTC list (`priceTtc`) goes the other way, so that 3 × 10,000 TTC makes
 *  30,000: TTC = qty × TTC price − discount, HT = TTC ÷ (1 + rates), TVA = the difference.
 */

export const DOCUMENT_TYPES = ["quote", "order", "delivery", "invoice", "credit_note"] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

export const DOCUMENT_LABELS: Record<DocumentType, { one: string; many: string; prefix: string; create: string; the: string }> = {
  quote: { one: "Devis", many: "Devis", prefix: "DV", create: "Nouveau devis", the: "le devis" },
  order: { one: "Bon de commande", many: "Bons de commande", prefix: "BC", create: "Nouveau bon de commande", the: "le bon de commande" },
  delivery: { one: "Bon de livraison", many: "Bons de livraison", prefix: "BL", create: "Nouveau bon de livraison", the: "le bon de livraison" },
  invoice: { one: "Facture", many: "Factures", prefix: "FA", create: "Nouvelle facture", the: "la facture" },
  credit_note: { one: "Avoir", many: "Avoirs", prefix: "AV", create: "Nouvel avoir", the: "l'avoir" },
};

export const DOCUMENT_STATUSES = ["draft", "validated", "cancelled"] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];
export const STATUS_LABELS: Record<DocumentStatus, string> = {
  draft: "Brouillon",
  validated: "Validé",
  cancelled: "Annulé",
};

/**
 * Document flow: every sales document is the same entity (header + lines) with a type.
 * A validated document can be transformed into the types listed in `targets`; several
 * sources of the same customer can be merged into one target (e.g. BL + BL → Facture).
 */
export interface DocumentTypeDef {
  targets: DocumentType[];
  stamped: boolean; // carries the timbre fiscal
  hasDueDate: boolean;
  dueDateLabel: string;
}

export const DOCUMENT_FLOW: Record<DocumentType, DocumentTypeDef> = {
  quote: { targets: ["order", "delivery", "invoice"], stamped: false, hasDueDate: true, dueDateLabel: "Valable jusqu'au" },
  order: { targets: ["delivery", "invoice"], stamped: false, hasDueDate: true, dueDateLabel: "Livraison prévue" },
  delivery: { targets: ["invoice"], stamped: false, hasDueDate: false, dueDateLabel: "" },
  // a BL made after a direct invoice moves nothing more: the invoice took the goods out
  invoice: { targets: ["credit_note", "delivery"], stamped: true, hasDueDate: true, dueDateLabel: "Échéance" },
  credit_note: { targets: [], stamped: false, hasDueDate: false, dueDateLabel: "" },
};

/** Document types that carry the timbre fiscal. */
export const STAMPED_TYPES: DocumentType[] = DOCUMENT_TYPES.filter((t) => DOCUMENT_FLOW[t].stamped);

export const DEFAULT_FODEC_BP = 100; // 1 %
export const DEFAULT_STAMP_MILLIMES = 1000; // 1,000 DT

export interface LineInput {
  quantity: number; // thousandths
  unitPrice: number; // millimes, HT
  discountBp: number;
  taxBp: number;
  fodec: boolean;
  /** TTC price that `unitPrice` was calculated from, to be kept exact. Ignored once they no longer match. */
  priceTtc?: number | null;
}

export interface LineTotals {
  gross: number;
  discount: number;
  net: number;
  fodec: number;
  tax: number; // indicative per-line TVA (the official figure is per rate group)
  total: number; // net + fodec + tax
}

export interface TaxGroup {
  rateBp: number;
  base: number;
  amount: number;
}

export interface DocumentTotals {
  lines: LineTotals[];
  gross: number;
  discount: number;
  net: number; // total HT
  fodec: number;
  taxGroups: TaxGroup[];
  tax: number;
  stamp: number;
  total: number; // TTC
}

export interface ComputeOptions {
  fodecBp?: number;
  stamp?: number; // millimes, 0 when not applicable
}

export function computeLine(line: LineInput, fodecBp = DEFAULT_FODEC_BP): LineTotals {
  const gross = roundHalfUp((line.quantity * line.unitPrice) / QTY_SCALE);
  const discount = roundHalfUp((gross * line.discountBp) / BP);
  const net = gross - discount;
  const fodec = line.fodec ? roundHalfUp((net * fodecBp) / BP) : 0;
  const tax = roundHalfUp(((net + fodec) * line.taxBp) / BP);
  return { gross, discount, net, fodec, tax, total: net + fodec + tax };
}

/** The TTC price of a line, or null when its HT price or its taxes were changed since. */
export function exactTtc(line: Pick<LineInput, "unitPrice" | "taxBp" | "fodec" | "priceTtc">, fodecBp = DEFAULT_FODEC_BP): number | null {
  if (line.priceTtc == null) return null;
  const bp = effectiveTaxBp(line.taxBp, line.fodec, fodecBp);
  return bp > 0 && htFromTtc(line.priceTtc, bp) === line.unitPrice ? line.priceTtc : null;
}

/**
 * Lines with an exact TTC price. HT is rounded on the running total of the lines with the same taxes, not on
 * each line: however long the document, its TVA stays within a millime or so of base × rate.
 */
function exactLines(fodecBp: number) {
  const running = new Map<string, { ttc: number; net: number; fodec: number }>();
  return (line: LineInput, priceTtc: number): LineTotals => {
    const fodecRate = line.fodec ? fodecBp / BP : 0;
    const toHt = (ttc: number) => roundHalfUp(ttc / ((1 + fodecRate) * (1 + line.taxBp / BP)));
    const full = roundHalfUp((line.quantity * priceTtc) / QTY_SCALE);
    const total = full - roundHalfUp((full * line.discountBp) / BP);
    const key = `${line.taxBp}:${line.fodec}`;
    const before = running.get(key) ?? { ttc: 0, net: 0, fodec: 0 };
    const ttc = before.ttc + total;
    const fodecSum = roundHalfUp(toHt(ttc) * fodecRate);
    // at 0 % the TVA can't take the rounding: the HT does
    const after = { ttc, net: line.taxBp ? toHt(ttc) : ttc - fodecSum, fodec: fodecSum };
    running.set(key, after);
    const net = after.net - before.net;
    const fodec = after.fodec - before.fodec;
    const gross = line.discountBp ? Math.max(net, toHt(full)) : net;
    return { gross, discount: gross - net, net, fodec, tax: total - net - fodec, total };
  };
}

export function computeDocument(lines: LineInput[], opts: ComputeOptions = {}): DocumentTotals {
  const fodecBp = opts.fodecBp ?? DEFAULT_FODEC_BP;
  const computeExact = exactLines(fodecBp);
  const ttcPrices = lines.map((l) => exactTtc(l, fodecBp));
  const computed = lines.map((l, i) => (ttcPrices[i] == null ? computeLine(l, fodecBp) : computeExact(l, ttcPrices[i])));
  /** Per rate: base of the lines priced HT, and TVA of the others. */
  const parts = new Map<number, { base: number; tax: number }>();
  const groups = new Map<number, TaxGroup>();
  let gross = 0, discount = 0, net = 0, fodec = 0;
  computed.forEach((c, i) => {
    gross += c.gross;
    discount += c.discount;
    net += c.net;
    fodec += c.fodec;
    const rate = lines[i].taxBp;
    const g = groups.get(rate) ?? { rateBp: rate, base: 0, amount: 0 };
    g.base += c.net + c.fodec;
    groups.set(rate, g);
    const p = parts.get(rate) ?? { base: 0, tax: 0 };
    if (ttcPrices[i] == null) p.base += c.net + c.fodec;
    else p.tax += c.tax;
    parts.set(rate, p);
  });
  const taxGroups = [...groups.values()]
    .map((g) => ({ ...g, amount: roundHalfUp((parts.get(g.rateBp)!.base * g.rateBp) / BP) + parts.get(g.rateBp)!.tax }))
    .sort((a, b) => a.rateBp - b.rateBp);
  const tax = taxGroups.reduce((s, g) => s + g.amount, 0);
  const stamp = opts.stamp ?? 0;
  return { lines: computed, gross, discount, net, fodec, taxGroups, tax, stamp, total: net + fodec + tax + stamp };
}

/**
 * Effective multiplier between HT and TTC, in bp: TVA applies on (HT + FODEC), so a product
 * subject to FODEC at 1 % and TVA 19 % has TTC = HT × 1.01 × 1.19.
 */
export function effectiveTaxBp(taxBp: number, fodec: boolean, fodecBp = DEFAULT_FODEC_BP): number {
  return fodec ? Math.round(((BP + fodecBp) * (BP + taxBp)) / BP) - BP : taxBp;
}

/* ───────────────────────────── cost price ───────────────────────────── */

/** Cost price (coût de revient) of an article: weighted average cost, else preferred supplier price. */
export interface UnitCost {
  cost: number; // millimes HT per unit
  source: "cmp" | "supplier";
}

export const COST_SOURCE_LABELS: Record<UnitCost["source"], string> = { cmp: "CMP", supplier: "prix fournisseur" };

/** "CMP 100,000 HT" */
export const describeCost = (c: UnitCost, format: (m: number) => string) => `${COST_SOURCE_LABELS[c.source]} ${format(c.cost)} HT`;

/**
 * Net purchase price from supplier lines, as the server picks it: lines for this variant first,
 * then the preferred one, then the cheapest; supplier discount deducted. No price (or 0) is not a cost.
 */
export function supplierNetCost(
  rows: { supplierId: number | null; variantSku: string | null; purchasePrice: number | null; discountBp: number | null; isPreferred: boolean }[],
  variantSku: string | null,
): number | null {
  const best = rows
    .filter((r) => r.supplierId && r.purchasePrice && (r.variantSku == null || r.variantSku === variantSku))
    .sort((a, b) => Number(a.variantSku == null) - Number(b.variantSku == null) || Number(b.isPreferred) - Number(a.isPreferred) || a.purchasePrice! - b.purchasePrice!)[0];
  return best ? roundHalfUp((best.purchasePrice! * (BP - (best.discountBp ?? 0))) / BP) : null;
}

/** Selling price (HT or TTC, as the price list) that adds `markupBp` to an HT cost: 10,000 + 30 % = 13,000. */
export function priceFromCost(cost: number, markupBp: number, effectiveBp: number, includesTax: boolean): number {
  const ht = roundHalfUp((cost * (BP + markupBp)) / BP);
  return includesTax ? ttcFromHt(ht, effectiveBp) : ht;
}

/** What a selling price adds to its HT cost, in bp. Null without a cost to compare with. */
export function markupOnCost(price: number, cost: number, effectiveBp: number, includesTax: boolean): number | null {
  if (cost <= 0) return null;
  const ht = includesTax ? htFromTtc(price, effectiveBp) : price;
  return roundHalfUp(((ht - cost) * BP) / cost);
}

/**
 * Loss on a line sold below its cost price: net HT (after discount) compared with quantity × cost.
 * Returns the loss in millimes, or 0 when the line covers its cost (or the cost is unknown).
 */
export function lossBelowCost(line: { quantity: number; net: number }, cost: number | null | undefined): number {
  if (!cost || cost <= 0 || line.quantity <= 0) return 0;
  const atCost = roundHalfUp((line.quantity * cost) / QTY_SCALE);
  return Math.max(0, atCost - line.net);
}
