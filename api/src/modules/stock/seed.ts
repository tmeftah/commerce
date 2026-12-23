import { and, asc, count, eq } from "drizzle-orm";
import type { DB } from "../../db/client";
import { localToday } from "../../lib/http";
import { products, variants } from "../products/schema";
import { stockLevels, stockMovements, warehouses } from "./schema";
import { validateOperation, writeOperation } from "./service";

/** A default warehouse must always exist: documents move stock there unless told otherwise. */
export function seedStock(db: DB) {
  if (db.select({ n: count() }).from(warehouses).get()!.n === 0) {
    db.insert(warehouses).values({ code: "PRINC", name: "Dépôt principal", isDefault: true }).run();
  }
}

export function seedStockDemo(db: DB) {
  if (db.select({ n: count() }).from(stockMovements).get()!.n > 0) return;
  const main = db.select().from(warehouses).where(eq(warehouses.isDefault, true)).get()!;
  const shop = db.insert(warehouses).values({ code: "SOUS", name: "Magasin Sousse", address: "Avenue Habib Bourguiba, Sousse" }).returning().get();
  const stocked = db
    .select({ id: variants.id, sku: variants.sku })
    .from(variants)
    .innerJoin(products, eq(products.id, variants.productId))
    .where(and(eq(products.type, "stock"), eq(products.isActive, true)))
    .orderBy(asc(variants.id))
    .all();
  if (!stocked.length) return;
  const date = localToday();
  // deterministic quantities: cable by the metre, the rest by the piece
  const qty = (sku: string, i: number) => (sku.startsWith("CABLE") ? 500_000 : ((i * 7) % 23 + 3) * 1000);

  db.transaction((tx) => {
    const initial = writeOperation(
      tx,
      { type: "adjustment", date, warehouseId: main.id, targetWarehouseId: null, reason: "Stock initial", notes: null, fullCount: false, lines: stocked.map((v, i) => ({ variantId: v.id, quantity: qty(v.sku, i) })) },
      null,
    );
    validateOperation(tx, initial, null);
    const transfer = writeOperation(
      tx,
      { type: "transfer", date, warehouseId: main.id, targetWarehouseId: shop.id, reason: "Réassort magasin", notes: null, fullCount: false, lines: stocked.slice(0, 4).map((v) => ({ variantId: v.id, quantity: 2000 })) },
      null,
    );
    validateOperation(tx, transfer, null);
    // a few reorder thresholds, two of them above the current quantity
    stocked.slice(0, 6).forEach((v, i) => {
      tx.update(stockLevels)
        .set({ minQty: i < 2 ? qty(v.sku, i) + 5000 : 2000 })
        .where(and(eq(stockLevels.variantId, v.id), eq(stockLevels.warehouseId, main.id)))
        .run();
    });
  });
}
