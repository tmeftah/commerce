import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";

export interface TaxRate { id: number; name: string; rateBp: number; isDefault: boolean; isActive: boolean }
export interface Unit { id: number; name: string; symbol: string; allowDecimal: boolean }
export interface Category { id: number; name: string; parentId: number | null; code: string | null }
export interface Brand { id: number; name: string }
export interface AttributeValue { id: number; attributeId: number; value: string; position: number }
export interface Attribute { id: number; name: string; position: number; values: AttributeValue[] }
export interface PriceList {
  id: number; name: string; code: string; pricesIncludeTax: boolean; basis: "manual" | "list" | "cost";
  baseListId: number | null; adjustmentBp: number; isDefault: boolean; isActive: boolean; position: number;
  /** Calculated prices never go below cost price × (1 + floorMarginBp). */
  floorAtCost: boolean; floorMarginBp: number;
}
export interface SupplierLite { id: number; code: string; name: string }

/** How the price is calculated is null for a user who may not see costs. */
export type PriceListOption = Omit<PriceList, "basis" | "adjustmentBp" | "floorAtCost" | "floorMarginBp"> & { [K in "basis" | "adjustmentBp" | "floorAtCost" | "floorMarginBp"]: PriceList[K] | null };

export interface CatalogOptions {
  categories: Category[];
  brands: Brand[];
  units: Unit[];
  taxRates: TaxRate[];
  attributes: Attribute[];
  priceLists: PriceListOption[];
  suppliers: SupplierLite[];
}

export const useCatalogOptions = () =>
  useQuery({ queryKey: ["/products/options"], queryFn: () => api.get<CatalogOptions>("/products/options"), staleTime: 60_000 });

/** "Outillage › Électroportatif" */
export function categoryPath(categories: Category[], id: number | null | undefined): string {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const parts: string[] = [];
  let cur = id ? byId.get(id) : undefined;
  for (let i = 0; cur && i < 10; i++) {
    parts.unshift(cur.name);
    cur = cur.parentId ? byId.get(cur.parentId) : undefined;
  }
  return parts.join(" › ");
}

export interface VariantForm {
  id?: number;
  sku: string;
  name: string | null;
  isActive: boolean;
  weightGrams: number | null;
  valueIds: number[];
  barcodes: { code: string; kind: string }[];
  cost?: number | null;
  /** Weighted average cost (CMP), read only. */
  avgCost?: number | null;
}
export interface PriceForm {
  priceListId: number;
  variantSku: string | null;
  price: number | null;
  minQty: number | null;
  validFrom: string | null;
  validTo: string | null;
}
export interface SupplierLineForm {
  supplierId: number | null;
  supplierLabel?: string;
  variantSku: string | null;
  supplierSku: string | null;
  supplierName: string | null;
  purchasePrice: number | null;
  discountBp: number | null;
  minQty: number | null;
  leadTimeDays: number | null;
  isPreferred: boolean;
  notes: string | null;
}

export interface ProductForm {
  sku: string;
  name: string;
  description: string | null;
  type: "stock" | "service" | "consumable";
  categoryId: number | null;
  brandId: number | null;
  unitId: number | null;
  taxRateId: number | null;
  fodec: boolean;
  specs: Record<string, string>;
  tags: string[];
  notes: string | null;
  isActive: boolean;
  attributes: { attributeId: number }[];
  variants: VariantForm[];
  prices: PriceForm[];
  suppliers?: SupplierLineForm[];
  updatedAt?: string | null;
}

export interface ProductDetail extends ProductForm {
  id: number;
  hasVariants: boolean;
  updatedAt: string;
  createdAt: string;
  resolvedPrices: { variantId: number; priceListId: number; ht: number; ttc: number; taxBp: number; source?: string; floored?: boolean }[];
}
