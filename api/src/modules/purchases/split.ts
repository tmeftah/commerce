import { and, eq, inArray } from "drizzle-orm";
import { rankOffers, type SupplierOffer } from "@app/shared";
import type { Tx } from "../../db/client";
import { productSuppliers, suppliers, variants } from "../products/schema";
import { writePurchase } from "./service";
import type { PurchaseInput, SplitOrdersInput } from "./validation";

/** What each supplier asks for these articles, the one to order from first. A supplier's terms for the variant replace those for the whole product. */
export function supplierOffers(tx: Tx, variantIds: number[]): Map<number, SupplierOffer[]> {
  const out = new Map<number, SupplierOffer[]>();
  if (!variantIds.length) return out;
  const rows = tx
    .select({
      variantId: variants.id, scope: productSuppliers.variantId, supplierId: productSuppliers.supplierId, name: suppliers.name, unitPrice: productSuppliers.purchasePrice, discountBp: productSuppliers.discountBp,
      supplierSku: productSuppliers.supplierSku, minQty: productSuppliers.minQty, leadTimeDays: productSuppliers.leadTimeDays, preferred: productSuppliers.isPreferred,
    })
    .from(variants)
    .innerJoin(productSuppliers, eq(productSuppliers.productId, variants.productId))
    .innerJoin(suppliers, eq(suppliers.id, productSuppliers.supplierId))
    .where(and(inArray(variants.id, variantIds), eq(suppliers.isActive, true)))
    .all();
  const found = new Map<string, (typeof rows)[number]>();
  for (const r of rows) {
    if (r.scope != null && r.scope !== r.variantId) continue;
    const key = `${r.variantId}:${r.supplierId}`;
    const other = found.get(key);
    const own = !other || (other.scope == null && r.scope != null) ? r : other;
    found.set(key, { ...own, preferred: r.preferred || !!other?.preferred });
  }
  for (const { variantId, scope: _, ...offer } of found.values()) out.set(variantId, [...(out.get(variantId) ?? []), offer]);
  for (const [id, offers] of out) out.set(id, rankOffers(offers));
  return out;
}

export interface CreatedOrder { id: number; supplierName: string; lines: number }

/** One draft order per supplier, in the order the suppliers appear in the list. */
export function createOrders(tx: Tx, { lines, ...header }: SplitOrdersInput, userId: number): CreatedOrder[] {
  const bySupplier = new Map<number, PurchaseInput["lines"]>();
  for (const { supplierId, ...line } of lines) bySupplier.set(supplierId, [...(bySupplier.get(supplierId) ?? []), { ...line, sourceLineId: null }]);
  return [...bySupplier].map(([supplierId, own]) => {
    const id = writePurchase(tx, { ...header, type: "order", supplierId, receivedOn: null, supplierReference: null, applyStamp: false, lines: own }, userId);
    return { id, supplierName: tx.select({ name: suppliers.name }).from(suppliers).where(eq(suppliers.id, supplierId)).get()!.name, lines: own.length };
  });
}
