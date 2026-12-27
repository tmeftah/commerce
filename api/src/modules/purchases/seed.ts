import { count, eq } from "drizzle-orm";
import type { DB } from "../../db/client";
import { localToday } from "../../lib/http";
import { runHook } from "../hooks";
import { products, suppliers, variants } from "../products/schema";
import { purchaseDocumentLines, purchaseDocuments } from "./schema";
import { convertPurchases, supplierTerms, validatePurchase, writePurchase } from "./service";

/** A purchase order partly received (stock and CMP updated through the usual hooks), and a draft. */
export function seedPurchasesDemo(db: DB) {
  if (db.select({ n: count() }).from(purchaseDocuments).get()!.n > 0) return;
  const sup = (code: string) => db.select({ id: suppliers.id }).from(suppliers).where(eq(suppliers.code, code)).get()?.id;
  const f1 = sup("F001");
  const f3 = sup("F003");
  if (!f1 || !f3) return;
  const line = (supplierId: number, sku: string, qty: number) => {
    const v = db.select({ id: variants.id, fodec: products.fodec }).from(variants).innerJoin(products, eq(products.id, variants.productId)).where(eq(variants.sku, sku)).get()!;
    const t = supplierTerms(db, supplierId, v.id);
    return { sourceLineId: null, variantId: v.id, sku: null, supplierSku: null, description: "", unit: null, quantity: qty * 1000, unitPrice: t?.unitPrice ?? 0, discountBp: t?.discountBp ?? 0, taxBp: 1900, fodec: v.fodec };
  };
  const date = localToday();
  const event = (tx: Parameters<Parameters<DB["transaction"]>[0]>[0], id: number) =>
    tx.select({ id: purchaseDocuments.id, type: purchaseDocuments.type, number: purchaseDocuments.number, date: purchaseDocuments.date, supplierId: purchaseDocuments.supplierId, ext: purchaseDocuments.ext }).from(purchaseDocuments).where(eq(purchaseDocuments.id, id)).get()!;

  db.transaction((tx) => {
    const order = writePurchase(
      tx,
      { type: "order", supplierId: f1, date, dueDate: null, receivedOn: null, supplierReference: "OFFRE-2026-118", notes: "Livraison au dépôt principal.", internalNotes: null, applyStamp: false, lines: [line(f1, "MART-500", 20), line(f1, "PERC-GSB13", 6)] },
      null,
    );
    validatePurchase(tx, order, null);
    runHook("purchases.document.validated", tx, event(tx, order), null, []);
    // first delivery from the supplier: 12 of the 20 hammers, all the drills
    const receipt = convertPurchases(tx, [order], "receipt", date, null);
    const lines = tx.select().from(purchaseDocumentLines).where(eq(purchaseDocumentLines.documentId, receipt)).orderBy(purchaseDocumentLines.position).all();
    writePurchase(
      tx,
      {
        type: "receipt", supplierId: f1, date, dueDate: null, receivedOn: null, supplierReference: "BL-55821", notes: null, internalNotes: null, applyStamp: false,
        lines: lines.map((l) => ({ ...l, quantity: l.sku === "MART-500" ? 12_000 : l.quantity })),
      },
      null,
      receipt,
    );
    validatePurchase(tx, receipt, null);
    runHook("purchases.document.validated", tx, event(tx, receipt), null, []);

    writePurchase(
      tx,
      { type: "order", supplierId: f3, date, dueDate: null, receivedOn: null, supplierReference: null, notes: null, internalNotes: null, applyStamp: false, lines: [line(f3, "PEINT-ACR-BLA", 10), line(f3, "PEINT-ACR-GRI", 10)] },
      null,
    );
  });
}
