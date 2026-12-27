import { and, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import type { Tx } from "../../db/client";
import { conflict } from "../../lib/errors";
import { localToday } from "../../lib/http";
import { isModuleEnabled } from "../hooks";
import { productSuppliers, products, suppliers, units, variants } from "../products/schema";
import { stockLevels } from "../stock/schema";
import { defaultWarehouseId, reservedFor, reservedQuantities } from "../stock/service";
import { onOrderQuantities, writePurchase } from "./service";

export interface ReplenishResult {
  created: { id: number; supplierName: string; lines: number }[];
  skipped: { sku: string; label: string; reason: string }[];
}

/**
 * Draft purchase orders for every article below its reorder threshold in a warehouse, grouped by
 * preferred supplier. Projected stock = on hand − reserved (sales orders) + already on order;
 * the suggested quantity brings it back to the threshold, at least the supplier's minimum.
 */
export function replenish(tx: Tx, opts: { warehouseId?: number | null; variantIds?: number[] }, userId: number): ReplenishResult {
  if (!isModuleEnabled("stock")) throw conflict("Le module Stock est nécessaire pour le réapprovisionnement.");
  const def = defaultWarehouseId(tx);
  const wh = opts.warehouseId || def;
  const rows = tx
    .select({
      variantId: stockLevels.variantId, quantity: stockLevels.quantity, minQty: stockLevels.minQty,
      productId: variants.productId, sku: variants.sku, productName: products.name, variantName: variants.name, hasVariants: products.hasVariants,
      allowDecimal: units.allowDecimal, taxBp: sql<number>`coalesce((select rate_bp from tax_rates t where t.id = ${products.taxRateId}), 0)`, fodec: products.fodec,
    })
    .from(stockLevels)
    .innerJoin(variants, eq(variants.id, stockLevels.variantId))
    .innerJoin(products, eq(products.id, variants.productId))
    .leftJoin(units, eq(units.id, products.unitId))
    .where(and(eq(stockLevels.warehouseId, wh), isNotNull(stockLevels.minQty), eq(products.type, "stock"), eq(products.isActive, true), opts.variantIds?.length ? inArray(stockLevels.variantId, opts.variantIds) : undefined))
    .all();
  const reserved = reservedQuantities(tx, rows.map((r) => r.variantId));
  const onOrder = onOrderQuantities(tx, def);

  const bySupplier = new Map<number, { name: string; lines: Parameters<typeof writePurchase>[1]["lines"] }>();
  const skipped: ReplenishResult["skipped"] = [];
  for (const r of rows) {
    const label = r.hasVariants && r.variantName ? `${r.productName} — ${r.variantName}` : r.productName;
    const projected = r.quantity - reservedFor(reserved, r.variantId, wh) + (onOrder.get(`${r.variantId}:${wh}`) ?? 0);
    if (projected >= r.minQty!) continue;
    const best = tx
      .select({ supplierId: productSuppliers.supplierId, name: suppliers.name, price: productSuppliers.purchasePrice, discountBp: productSuppliers.discountBp, supplierSku: productSuppliers.supplierSku, minQty: productSuppliers.minQty })
      .from(productSuppliers)
      .innerJoin(suppliers, eq(suppliers.id, productSuppliers.supplierId))
      .where(and(eq(productSuppliers.productId, r.productId), or(eq(productSuppliers.variantId, r.variantId), isNull(productSuppliers.variantId)), eq(suppliers.isActive, true)))
      .orderBy(sql`${productSuppliers.variantId} is null`, sql`${productSuppliers.isPreferred} desc`, productSuppliers.purchasePrice)
      .limit(1)
      .get();
    if (!best) {
      skipped.push({ sku: r.sku, label, reason: "Aucun fournisseur" });
      continue;
    }
    let qty = Math.max(r.minQty! - projected, best.minQty);
    if (!r.allowDecimal) qty = Math.ceil(qty / 1000) * 1000;
    const group = bySupplier.get(best.supplierId) ?? { name: best.name, lines: [] };
    group.lines.push({
      sourceLineId: null, variantId: r.variantId, sku: r.sku, supplierSku: best.supplierSku, description: "", unit: null,
      quantity: qty, unitPrice: best.price, discountBp: best.discountBp, taxBp: r.taxBp, fodec: r.fodec,
    });
    bySupplier.set(best.supplierId, group);
  }

  const created: ReplenishResult["created"] = [];
  for (const [supplierId, g] of bySupplier) {
    const id = writePurchase(
      tx,
      { type: "order", supplierId, date: localToday(), dueDate: null, receivedOn: null, supplierReference: null, notes: null, internalNotes: "Réapprovisionnement automatique (articles sous le seuil)", applyStamp: false, lines: g.lines, ext: { stock: { warehouseId: wh } } },
      userId,
    );
    created.push({ id, supplierName: g.name, lines: g.lines.length });
  }
  return { created, skipped };
}

