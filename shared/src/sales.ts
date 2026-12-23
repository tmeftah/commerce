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

export const DOCUMENT_LABELS: Record<DocumentType, { one: string; many: string; prefix: string }> = {
  quote: { one: "Devis", many: "Devis", prefix: "DV" },
  order: { one: "Bon de commande", many: "Bons de commande", prefix: "BC" },
  delivery: { one: "Bon de livraison", many: "Bons de livraison", prefix: "BL" },
  invoice: { one: "Facture", many: "Factures", prefix: "FA" },
  credit_note: { one: "Avoir", many: "Avoirs", prefix: "AV" },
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
  invoice: { targets: ["credit_note"], stamped: true, hasDueDate: true, dueDateLabel: "Échéance" },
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
