import { roundHalfUp } from "./money";

/**
 * Purchase documents: same model as sales (header + lines, typed, transformable),
 * with the supplier on the other side. Amounts use the same computation (computeDocument).
 */
export const PURCHASE_TYPES = ["order", "receipt", "invoice", "credit_note"] as const;
export type PurchaseType = (typeof PURCHASE_TYPES)[number];

export const PURCHASE_LABELS: Record<PurchaseType, { one: string; many: string; prefix: string; short: string; create: string; the: string }> = {
  order: { one: "Commande fournisseur", many: "Commandes fournisseurs", prefix: "CF", short: "Commande", create: "Nouvelle commande fournisseur", the: "la commande" },
  receipt: { one: "Bon de réception", many: "Réceptions", prefix: "BR", short: "Réception", create: "Nouvelle réception", the: "la réception" },
  invoice: { one: "Facture fournisseur", many: "Factures fournisseurs", prefix: "FF", short: "Facture", create: "Nouvelle facture fournisseur", the: "la facture" },
  credit_note: { one: "Avoir fournisseur", many: "Avoirs fournisseurs", prefix: "AF", short: "Avoir", create: "Nouvel avoir fournisseur", the: "l'avoir" },
};

export interface PurchaseTypeDef {
  targets: PurchaseType[];
  /** Supplier invoices carry the timbre fiscal (by default; it can be removed per document). */
  stamped: boolean;
  hasDueDate: boolean;
  dueDateLabel: string;
  /** Label of the supplier's own document number. */
  supplierRefLabel: string;
}

export const PURCHASE_FLOW: Record<PurchaseType, PurchaseTypeDef> = {
  order: { targets: ["receipt", "invoice"], stamped: false, hasDueDate: true, dueDateLabel: "Livraison prévue", supplierRefLabel: "Réf. offre fournisseur" },
  receipt: { targets: ["invoice"], stamped: false, hasDueDate: false, dueDateLabel: "", supplierRefLabel: "N° BL fournisseur" },
  invoice: { targets: ["credit_note", "receipt"], stamped: true, hasDueDate: true, dueDateLabel: "Échéance", supplierRefLabel: "N° facture fournisseur" },
  credit_note: { targets: [], stamped: false, hasDueDate: false, dueDateLabel: "", supplierRefLabel: "N° avoir fournisseur" },
};

/* ───────────────────────────── one list, several suppliers ───────────────────────────── */

/** What a supplier asks for an article. A price of 0 means that it isn't known. */
export interface SupplierOffer {
  supplierId: number;
  name: string;
  unitPrice: number; // millimes HT, before discount
  discountBp: number;
  supplierSku: string | null;
  minQty: number;
  leadTimeDays: number | null;
  preferred: boolean;
}

/** Price really paid: two suppliers are compared after their discounts. */
export const offerNet = (o: Pick<SupplierOffer, "unitPrice" | "discountBp">) => roundHalfUp((o.unitPrice * (10_000 - o.discountBp)) / 10_000);

/** Who to order from first: the preferred supplier, then the cheapest; those without a price come last. */
export const rankOffers = (offers: SupplierOffer[]): SupplierOffer[] =>
  [...offers].sort((a, b) => Number(b.preferred) - Number(a.preferred) || Number(!a.unitPrice) - Number(!b.unitPrice) || offerNet(a) - offerNet(b) || a.name.localeCompare(b.name));

/** The cheapest offer below the net price of a line, among the suppliers who sell that quantity. */
export function cheaperOffer(offers: SupplierOffer[], line: { quantity: number; unitPrice: number; discountBp: number }): SupplierOffer | null {
  if (!line.unitPrice) return null; // nothing to compare with
  return offers
    .filter((o) => o.unitPrice > 0 && o.minQty <= line.quantity && offerNet(o) < offerNet(line))
    .sort((a, b) => offerNet(a) - offerNet(b))[0] ?? null;
}
