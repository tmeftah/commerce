import { BP, QTY_SCALE, roundHalfUp } from "./money";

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

export function computeDocument(lines: LineInput[], opts: ComputeOptions = {}): DocumentTotals {
  const fodecBp = opts.fodecBp ?? DEFAULT_FODEC_BP;
  const computed = lines.map((l) => computeLine(l, fodecBp));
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
  });
  const taxGroups = [...groups.values()]
    .map((g) => ({ ...g, amount: roundHalfUp((g.base * g.rateBp) / BP) }))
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
 * then the preferred one, then the cheapest; supplier discount deducted.
 */
export function supplierNetCost(
  rows: { supplierId: number | null; variantSku: string | null; purchasePrice: number | null; discountBp: number | null; isPreferred: boolean }[],
  variantSku: string | null,
): number | null {
  const best = rows
    .filter((r) => r.supplierId && r.purchasePrice != null && (r.variantSku == null || r.variantSku === variantSku))
    .sort((a, b) => Number(a.variantSku == null) - Number(b.variantSku == null) || Number(b.isPreferred) - Number(a.isPreferred) || a.purchasePrice! - b.purchasePrice!)[0];
  return best ? roundHalfUp((best.purchasePrice! * (BP - (best.discountBp ?? 0))) / BP) : null;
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
