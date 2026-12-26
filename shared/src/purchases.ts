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
