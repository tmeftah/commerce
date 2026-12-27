import { useQuery } from "@tanstack/react-query";
import { PURCHASE_TYPES, type DocumentStatus, type PurchaseType, type TaxGroup } from "@app/shared";
import { api } from "@/lib/api";

/** URL segment per purchase document type. */
export const PURCHASE_SLUGS: Record<PurchaseType, string> = {
  order: "commandes",
  receipt: "receptions",
  invoice: "factures",
  credit_note: "avoirs",
};
export const purchaseTypeFromSlug = (slug?: string) => PURCHASE_TYPES.find((t) => PURCHASE_SLUGS[t] === slug) ?? null;

export const purchasePerm = (type: PurchaseType, action: "view" | "edit" | "validate") => `purchases.${type}.${action}`;

export interface SupplierSnapshot {
  id: number;
  code: string;
  name: string;
  matriculeFiscal: string | null;
  address: string | null;
  city: string | null;
  phone: string | null;
  email: string | null;
}

export interface SupplierOption {
  id: number;
  code: string;
  name: string;
  city: string | null;
  matriculeFiscal: string | null;
  paymentTermsDays: number;
}

export interface PurchaseLine {
  id?: number;
  sourceLineId: number | null;
  variantId: number | null;
  sku: string | null;
  supplierSku: string | null;
  description: string;
  unit: string | null;
  quantity: number;
  unitPrice: number;
  discountBp: number;
  taxBp: number;
  fodec: boolean;
  net?: number;
  transformed?: Partial<Record<PurchaseType, number>>;
}

export interface LinkedPurchase {
  id: number;
  type: PurchaseType;
  number: string | null;
  status: DocumentStatus;
  date: string;
  total: number;
}

export interface PurchaseDocument {
  id: number;
  type: PurchaseType;
  status: DocumentStatus;
  number: string | null;
  supplierId: number;
  ext?: Record<string, unknown>;
  date: string;
  dueDate: string | null;
  receivedOn: string | null;
  supplierReference: string | null;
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
  lines: PurchaseLine[];
  supplier: SupplierSnapshot | null;
  sources: LinkedPurchase[];
  derived: LinkedPurchase[];
  targets: PurchaseType[];
  createdByName: string | null;
  validatedByName: string | null;
  validatedAt: string | null;
  cancelReason: string | null;
  closedAt: string | null;
  closeReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PurchaseSettings {
  updateSupplierPrices: boolean;
  numberFormat: string;
  prefixes: Record<PurchaseType, string>;
  orderFooter: string;
}

export const usePurchaseSettings = () =>
  useQuery({ queryKey: ["/purchases/settings"], queryFn: () => api.get<PurchaseSettings>("/purchases/settings"), staleTime: 60_000 });
