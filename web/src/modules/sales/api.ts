import { useQuery } from "@tanstack/react-query";
import { DOCUMENT_TYPES, type DocumentStatus, type DocumentType, type TaxGroup } from "@app/shared";
import { api } from "@/lib/api";

export type ControlMode = "off" | "warn" | "block";

/** URL segment per document type. */
export const TYPE_SLUGS: Record<DocumentType, string> = {
  quote: "devis",
  order: "commandes",
  delivery: "livraisons",
  invoice: "factures",
  credit_note: "avoirs",
};
export const typeFromSlug = (slug?: string) => DOCUMENT_TYPES.find((t) => TYPE_SLUGS[t] === slug) ?? null;

export const docPerm = (type: DocumentType, action: "view" | "edit" | "validate") => `sales.${type}.${action}`;

export interface CustomerSnapshot {
  id: number;
  code: string;
  name: string;
  matriculeFiscal: string | null;
  address: string | null;
  city: string | null;
  postalCode: string | null;
  phone: string | null;
  email: string | null;
  vatExempt: boolean;
  exemptionRef: string | null;
}

export interface DocLine {
  id?: number;
  sourceLineId: number | null;
  variantId: number | null;
  sku: string | null;
  description: string;
  unit: string | null;
  quantity: number;
  unitPrice: number;
  /** The unit price is a promotion: the usual price it replaces (set by the server). */
  regularPrice?: number | null;
  /** The price comes from a TTC list: its TTC price, kept exact in the total (set by the server). */
  priceTtc?: number | null;
  discountBp: number;
  taxBp: number;
  fodec: boolean;
  transformed?: Partial<Record<DocumentType, number>>;
}

export interface LinkedDoc {
  id: number;
  type: DocumentType;
  number: string | null;
  status: DocumentStatus;
  date: string;
  total: number;
}

export interface SalesDocument {
  id: number;
  type: DocumentType;
  status: DocumentStatus;
  number: string | null;
  customerId: number;
  ext?: Record<string, unknown>;
  date: string;
  dueDate: string | null;
  reference: string | null;
  priceListId: number | null;
  notes: string | null;
  internalNotes: string | null;
  gross: number;
  discount: number;
  net: number;
  fodec: number;
  tax: number;
  stamp: number;
  total: number;
  taxGroups: TaxGroup[];
  lines: DocLine[];
  customer: CustomerSnapshot | null;
  customerDefaults: { discountBp: number; vatExempt: boolean; stampExempt: boolean; priceListId: number | null } | null;
  sources: LinkedDoc[];
  derived: LinkedDoc[];
  targets: DocumentType[];
  createdByName: string | null;
  validatedByName: string | null;
  validatedAt: string | null;
  cancelReason: string | null;
  closedAt: string | null;
  closeReason: string | null;
  correctedAt: string | null;
  correctedByName: string | null;
  correctReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SalesSettings {
  stampMillimes: number;
  fodecBp: number;
  quoteValidityDays: number;
  numberFormat: string;
  prefixes: Record<DocumentType, string>;
  footer: string;
  invoiceTerms: string;
  belowCostMode: ControlMode;
  freeMode: ControlMode;
  exactTtc: boolean;
}

export const useSalesSettings = () => useQuery({ queryKey: ["/sales/settings"], queryFn: () => api.get<SalesSettings>("/sales/settings"), staleTime: 60_000 });

export interface CustomerRow {
  id: number;
  code: string;
  name: string;
  kind: "company" | "individual";
  city: string | null;
  phone: string | null;
  email: string | null;
  matriculeFiscal: string | null;
  isActive: boolean;
  vatExempt: boolean;
  priceListId: number | null;
  discountBp: number;
  invoiced: number;
}
