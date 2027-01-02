import { useQuery, type QueryClient } from "@tanstack/react-query";
import type { AgingKey, InstrumentStatus, PartyKind, PaymentDirection, PaymentMethod, SettlementState, WithholdingRate } from "@app/shared";
import { api } from "@/lib/api";

/** URL segment per party kind. */
export const KIND_SLUGS: Record<PartyKind, string> = { customer: "clients", supplier: "fournisseurs" };
export const kindFromSlug = (slug?: string): PartyKind | null => (slug === "clients" ? "customer" : slug === "fournisseurs" ? "supplier" : null);

export const payPerm = (kind: PartyKind, action: "view" | "edit") => `payments.${kind}.${action}`;
/** Either right lets you see the screens of that side. */
export const viewPerms = (kind: PartyKind) => [payPerm(kind, "view"), payPerm(kind, "edit")];
export const DOC_MODULE: Record<PartyKind, "sales" | "purchases"> = { customer: "sales", supplier: "purchases" };
export const MODULE_KIND: Record<"sales" | "purchases", PartyKind> = { sales: "customer", purchases: "supplier" };

export interface PaymentSettings {
  numberFormat: string;
  prefixes: Record<"customer_in" | "customer_out" | "supplier_out" | "supplier_in" | "deposit", string>;
  withholdingThreshold: number;
  withholdingRates: WithholdingRate[];
  withholdingOnStamp: boolean;
  creditLimitMode: "off" | "warn" | "block";
  banks: string[];
}
export const usePaymentSettings = () => useQuery({ queryKey: ["/payments/settings"], queryFn: () => api.get<PaymentSettings>("/payments/settings"), staleTime: 60_000 });

export interface PaymentRow {
  id: number;
  partyKind: PartyKind;
  direction: PaymentDirection;
  number: string;
  status: "validated" | "cancelled";
  date: string;
  method: PaymentMethod;
  amount: number;
  withholding: number;
  instrumentNumber: string | null;
  bank: string | null;
  dueDate: string | null;
  instrumentStatus: InstrumentStatus;
  reference: string | null;
  depositId: number | null;
  partyId: number;
  partyName: string;
  partyCode: string;
  allocated: number;
  createdBy: number | null;
  createdByName: string | null;
}

export interface Payment {
  id: number;
  partyKind: PartyKind;
  direction: PaymentDirection;
  number: string;
  status: "validated" | "cancelled";
  partyId: number;
  party: { id: number; code: string; name: string; matriculeFiscal: string | null; address: string | null; city: string | null } | null;
  date: string;
  method: PaymentMethod;
  amount: number;
  withholdingBase: number;
  withholdingBp: number;
  withholding: number;
  withholdingRef: string | null;
  withholdingCode: string | null;
  instrumentNumber: string | null;
  bank: string | null;
  drawer: string | null;
  dueDate: string | null;
  instrumentStatus: InstrumentStatus;
  depositId: number | null;
  deposit: { id: number; number: string; date: string; bank: string } | null;
  paidAt: string | null;
  rejectedAt: string | null;
  rejectReason: string | null;
  reference: string | null;
  notes: string | null;
  createdByName: string | null;
  createdAt: string;
  cancelledAt: string | null;
  cancelReason: string | null;
  allocations: { id: number; documentId: number; amount: number; type: string; number: string; supplierReference: string | null; date: string; dueDate: string | null; total: number; status: string }[];
  allocated: number;
  unallocated: number;
  /** Part given back to the party (or, on a refund, the advances it gives back). */
  refunded: number;
  refunds: { id: number; number: string; date: string; amount: number }[];
}

export interface OpenDocument {
  id: number;
  partyId: number;
  type: "invoice" | "credit_note";
  number: string;
  date: string;
  dueDate: string | null;
  total: number;
  settled: number;
  remaining: number;
  /** Timbre fiscal not yet taken out of the base of a retenue. */
  stamp: number;
}

export interface BalanceRow {
  id: number;
  code: string;
  name: string;
  city: string | null;
  creditLimit: number | null;
  invoiced: number;
  credited: number;
  paid: number;
  refunded: number;
  balance: number;
  pending: number;
  overdue: number;
  aging: Record<AgingKey, number>;
  unallocated: number;
}

export interface PartySummary extends BalanceRow {
  exposure: number;
  /** Delivered to the customer, not invoiced yet (TTC). */
  unbilled: number;
  creditLimitMode: PaymentSettings["creditLimitMode"];
}

export interface DocumentSettlement {
  documentId: number;
  type: string;
  status: string;
  partyId: number;
  total: number;
  settled: number;
  remaining: number;
  state: SettlementState;
  allocations: {
    id: number;
    amount: number;
    active: boolean;
    payment: { id: number; number: string; date: string; method: PaymentMethod; status: string; instrumentStatus: InstrumentStatus; direction: PaymentDirection } | null;
    credit: { id: number; number: string | null; type: "invoice" | "credit_note"; date?: string | null } | null;
  }[];
}

/** Every query that shows money owed: refresh them all after a payment changes. */
export function invalidateMoney(qc: QueryClient) {
  qc.invalidateQueries({ predicate: (q) => typeof q.queryKey[0] === "string" && /^\/(payments|sales\/documents|purchases\/documents)/.test(q.queryKey[0]) });
}
