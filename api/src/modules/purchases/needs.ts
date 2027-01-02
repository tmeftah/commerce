import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import type { SupplierOffer } from "@app/shared";
import type { Tx } from "../../db/client";
import { products, units, variants } from "../products/schema";
import { stockLevels } from "../stock/schema";
import { defaultWarehouseId, documentWarehouseSql, reservedFor, reservedQuantities } from "../stock/service";
import { onOrderQuantities } from "./service";
import { supplierOffers } from "./split";

/** An article to order, and who sells it. */
export interface Need {
  variantId: number;
  sku: string;
  description: string;
  unit: string | null;
  quantity: number;
  taxBp: number;
  fodec: boolean;
  offers: SupplierOffer[];
  /** Already on an order, draft or awaited, for this warehouse. */
  ordered: boolean;
}

/**
 * Lines of an order for a warehouse: the articles ticked by the user, or else those below their reorder threshold and on
 * no draft order. Projected stock = on hand − reserved (sales orders) + already on order; the quantity brings it back to
 * the threshold, at least the minimum of the first supplier. Nothing is missing: that minimum, or one.
 */
export function needs(tx: Tx, { warehouseId, variantIds }: { warehouseId: number | null; variantIds?: number[] }): Need[] {
  const def = defaultWarehouseId(tx);
  const wh = warehouseId || def;
  const rows = tx
    .select({
      variantId: variants.id, quantity: sql<number>`coalesce(${stockLevels.quantity}, 0)`, minQty: stockLevels.minQty,
      sku: variants.sku, productName: products.name, variantName: variants.name, hasVariants: products.hasVariants,
      unit: units.symbol, allowDecimal: units.allowDecimal, taxBp: sql<number>`coalesce((select rate_bp from tax_rates t where t.id = ${products.taxRateId}), 0)`, fodec: products.fodec,
    })
    .from(variants)
    .innerJoin(products, eq(products.id, variants.productId))
    .leftJoin(units, eq(units.id, products.unitId))
    .leftJoin(stockLevels, and(eq(stockLevels.variantId, variants.id), eq(stockLevels.warehouseId, wh)))
    .where(and(eq(products.type, "stock"), eq(products.isActive, true), eq(variants.isActive, true), variantIds ? inArray(variants.id, variantIds) : isNotNull(stockLevels.minQty)))
    .orderBy(products.name, variants.position)
    .all();
  const reserved = reservedQuantities(tx, rows.map((r) => r.variantId));
  const onOrder = onOrderQuantities(tx, def);
  const drafted = new Set(tx.all<{ id: number }>(sql`
    select distinct l.variant_id as id from purchase_document_lines l join purchase_documents d on d.id = l.document_id
    where d.type = 'order' and d.status = 'draft' and l.variant_id is not null and ${documentWarehouseSql(def)} = ${wh}`).map((r) => r.id));
  const wanted = rows
    .map((r) => {
      const awaited = onOrder.get(`${r.variantId}:${wh}`) ?? 0;
      const missing = Math.max(0, (r.minQty ?? 0) - (r.quantity - reservedFor(reserved, r.variantId, wh) + awaited));
      return { ...r, missing: r.minQty == null ? 0 : missing, ordered: awaited > 0 || drafted.has(r.variantId) };
    })
    .filter((r) => variantIds || (r.missing > 0 && !drafted.has(r.variantId)));
  const offers = supplierOffers(tx, wanted.map((r) => r.variantId));
  return wanted.map((r) => {
    const own = offers.get(r.variantId) ?? [];
    const quantity = Math.max(r.missing, own[0]?.minQty ?? 0) || 1000;
    return {
      variantId: r.variantId, sku: r.sku, description: r.hasVariants && r.variantName ? `${r.productName} — ${r.variantName}` : r.productName, unit: r.unit,
      quantity: r.allowDecimal ? quantity : Math.ceil(quantity / 1000) * 1000, taxBp: r.taxBp, fodec: r.fodec, offers: own, ordered: r.ordered,
    };
  });
}
