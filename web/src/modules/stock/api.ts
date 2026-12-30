import { useQuery } from "@tanstack/react-query";
import type { AbcClass } from "@app/shared";
import { api } from "@/lib/api";

export type OperationType = "adjustment" | "transfer" | "count";
export type MovementKind = "adjustment" | "count" | "transfer_out" | "transfer_in" | "sale" | "sale_cancel" | "return" | "return_cancel"
  | "receipt" | "receipt_cancel" | "purchase_return" | "purchase_return_cancel";

export const OPERATION_LABELS: Record<OperationType, { one: string; many: string; newLabel: string }> = {
  adjustment: { one: "Ajustement", many: "Ajustements", newLabel: "Nouvel ajustement" },
  transfer: { one: "Transfert", many: "Transferts", newLabel: "Nouveau transfert" },
  count: { one: "Inventaire", many: "Inventaires", newLabel: "Nouvel inventaire" },
};
export const OPERATION_TYPES = Object.keys(OPERATION_LABELS) as OperationType[];
export const editPerm = (t: OperationType) => (t === "count" ? "stock.counts.manage" : "stock.adjustments.manage");

export const MOVEMENT_LABELS: Record<MovementKind, string> = {
  adjustment: "Ajustement",
  count: "Inventaire",
  transfer_out: "Transfert sortant",
  transfer_in: "Transfert entrant",
  sale: "Vente",
  sale_cancel: "Annulation vente",
  return: "Retour client",
  return_cancel: "Annulation retour",
  receipt: "Réception",
  receipt_cancel: "Annulation réception",
  purchase_return: "Retour fournisseur",
  purchase_return_cancel: "Annulation retour fourn.",
};

export const ADJUSTMENT_REASONS = ["Stock initial", "Casse", "Perte / vol", "Péremption", "Consommation interne", "Erreur de saisie", "Échantillon"];

export interface WarehouseOption {
  id: number;
  code: string;
  name: string;
  isDefault: boolean;
}

export interface Warehouse extends WarehouseOption {
  address: string | null;
  isActive: boolean;
}

export interface StockSettings {
  negativeStock: "off" | "warn" | "block";
  invoiceMovesStock: boolean;
  supplierInvoiceMovesStock: boolean;
}

export interface LevelRow {
  variantId: number;
  productId: number;
  sku: string;
  label: string;
  unit: string | null;
  onHand: number;
  reserved: number;
  available: number;
  minQty: number | null;
  /** By value sold over a year. null: nothing sold. */
  abc: AbcClass | null;
  /** Sales in the last 90 days. */
  sales: number;
  fast: boolean;
  /** Days the stock lasts at the pace of the last 90 days. */
  cover: number | null;
  unitCost?: number | null;
  value?: number | null;
}

export interface OperationLine {
  id?: number;
  variantId: number;
  sku: string;
  label: string;
  unit: string | null;
  quantity: number;
  /** Count: stock when the article was counted. */
  expectedQty: number | null;
}

export interface StockOperation {
  id: number;
  type: OperationType;
  status: "draft" | "validated";
  number: string | null;
  date: string;
  warehouseId: number;
  targetWarehouseId: number | null;
  warehouseName: string | null;
  targetWarehouseName: string | null;
  reason: string | null;
  notes: string | null;
  fullCount: boolean;
  createdByName: string | null;
  validatedByName: string | null;
  createdAt: string;
  updatedAt: string;
  validatedAt: string | null;
  lines: OperationLine[];
}

export const useWarehouses = () =>
  useQuery({ queryKey: ["/stock/warehouses/options"], queryFn: () => api.get<WarehouseOption[]>("/stock/warehouses/options"), staleTime: 60_000 });

export const useStockSettings = () => useQuery({ queryKey: ["/stock/settings"], queryFn: () => api.get<StockSettings>("/stock/settings"), staleTime: 60_000 });
