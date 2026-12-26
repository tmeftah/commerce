/**
 * Payments (règlements). A payment settles documents of one party:
 *   customer + in  → encaissement of sales invoices
 *   customer + out → remboursement of sales credit notes
 *   supplier + out → règlement of supplier invoices
 *   supplier + in  → remboursement of supplier credit notes
 * The settled value of a payment is amount + withholding (retenue à la source).
 */
export const PAYMENT_METHODS = ["cash", "check", "draft", "transfer", "card", "other"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: "Espèces",
  check: "Chèque",
  draft: "Traite",
  transfer: "Virement",
  card: "Carte bancaire",
  other: "Autre",
};

/** Methods whose money arrives later: they go through the portfolio (en portefeuille → remis → encaissé / impayé). */
export const INSTRUMENT_METHODS: PaymentMethod[] = ["check", "draft"];

export const INSTRUMENT_STATUSES = ["pending", "deposited", "paid", "rejected"] as const;
export type InstrumentStatus = (typeof INSTRUMENT_STATUSES)[number];

export const INSTRUMENT_STATUS_LABELS: Record<InstrumentStatus, string> = {
  pending: "En portefeuille",
  deposited: "Remis en banque",
  paid: "Encaissé",
  rejected: "Impayé",
};
/** Supplier side: the effect was handed over and is waiting to be debited. */
export const OUT_INSTRUMENT_STATUS_LABELS: Record<InstrumentStatus, string> = {
  pending: "Émis",
  deposited: "Émis",
  paid: "Débité",
  rejected: "Rejeté",
};

export type PartyKind = "customer" | "supplier";
export type PaymentDirection = "in" | "out";

/** The usual direction for a party: we receive from customers and pay suppliers. */
export const NORMAL_DIRECTION: Record<PartyKind, PaymentDirection> = { customer: "in", supplier: "out" };

export const PAYMENT_LABELS: Record<PartyKind, Record<PaymentDirection, { one: string; many: string; action: string }>> = {
  customer: {
    in: { one: "Encaissement", many: "Encaissements", action: "Encaisser" },
    out: { one: "Remboursement client", many: "Remboursements clients", action: "Rembourser" },
  },
  supplier: {
    out: { one: "Règlement fournisseur", many: "Règlements fournisseurs", action: "Régler" },
    in: { one: "Remboursement fournisseur", many: "Remboursements fournisseurs", action: "Encaisser le remboursement" },
  },
};

/** Payment state of an invoice or credit note, from what is left to settle. */
export type SettlementState = "unpaid" | "partial" | "paid" | "overdue";
export const SETTLEMENT_LABELS: Record<SettlementState, string> = {
  unpaid: "Non réglé",
  partial: "Partiel",
  paid: "Réglé",
  overdue: "Échu",
};

export function settlementState(total: number, settled: number, dueDate: string | null, today: string): SettlementState {
  const remaining = total - settled;
  if (remaining <= 0) return "paid";
  if (dueDate && dueDate < today) return "overdue";
  return settled > 0 ? "partial" : "unpaid";
}

/** Aging buckets of overdue amounts, in days past the due date. */
export const AGING_BUCKETS = [
  { key: "current", label: "Non échu", min: -Infinity, max: 0 },
  { key: "d30", label: "1–30 j", min: 1, max: 30 },
  { key: "d60", label: "31–60 j", min: 31, max: 60 },
  { key: "d90", label: "61–90 j", min: 61, max: 90 },
  { key: "older", label: "> 90 j", min: 91, max: Infinity },
] as const;
export type AgingKey = (typeof AGING_BUCKETS)[number]["key"];

export function agingBucket(dueDate: string | null, today: string): AgingKey {
  if (!dueDate) return "current";
  const days = Math.round((Date.parse(today) - Date.parse(dueDate)) / 86_400_000);
  return AGING_BUCKETS.find((b) => days >= b.min && days <= b.max)!.key;
}

/**
 * Base of the retenue à la source proposed for a payment: what it settles, without the timbre
 * fiscal of the invoices it pays when the company leaves it out. `stamp` is the timbre not yet
 * taken out by an earlier withholding on that invoice.
 */
export function withholdingBase(value: number, docs: { id: number; stamp: number }[], allocated: Record<number, number>, includeStamp: boolean): number {
  if (includeStamp) return value;
  return Math.max(0, value - docs.reduce((s, d) => s + ((allocated[d.id] ?? 0) > 0 ? d.stamp : 0), 0));
}
