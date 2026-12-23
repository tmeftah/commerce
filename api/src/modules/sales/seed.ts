import { count, eq } from "drizzle-orm";
import { normalizeSearch } from "@app/shared";
import type { DB } from "../../db/client";
import { priceLists, variants } from "../products/schema";
import { customers, salesDocuments } from "./schema";
import { convertDocuments, validateDocument, writeDocument } from "./service";

const c = (row: Omit<typeof customers.$inferInsert, "search">) => ({
  ...row,
  search: normalizeSearch([row.code, row.name, row.contactName, row.city, row.matriculeFiscal, row.phone].join(" ")),
});

/** Walk-in customer, required for counter sales. */
export function seedSales(db: DB) {
  if (db.select({ n: count() }).from(customers).get()!.n === 0) {
    db.insert(customers).values(c({ code: "C0000", name: "Client de passage", kind: "individual", city: "Tunis" })).run();
  }
}

export function seedSalesDemo(db: DB) {
  if (db.select({ n: count() }).from(salesDocuments).get()!.n > 0) return;
  const gros = db.select().from(priceLists).where(eq(priceLists.code, "GRO")).get()?.id ?? null;
  const rev = db.select().from(priceLists).where(eq(priceLists.code, "REV")).get()?.id ?? null;
  const [btp, hotel] = [
    c({ code: "C0001", name: "Entreprise Ben Salah BTP", city: "Sousse", matriculeFiscal: "1456789/D/M/000", phone: "73 000 000", paymentTermsDays: 30, priceListId: gros, address: "Zone industrielle, Route de Tunis" }),
    c({ code: "C0002", name: "Hôtel La Corniche", city: "Hammamet", matriculeFiscal: "0987654/A/M/000", paymentTermsDays: 60, priceListId: rev, discountBp: 500 }),
    c({ code: "C0003", name: "Ali Trabelsi", kind: "individual", city: "Tunis", phone: "98 000 000" }),
  ].map((row) => db.insert(customers).values(row).returning().get());

  const v = (sku: string) => db.select().from(variants).where(eq(variants.sku, sku)).get()!.id;
  const line = (sku: string, qty: number) => ({
    sourceLineId: null, variantId: v(sku), sku: null, description: "", unit: null, quantity: qty * 1000, unitPrice: 0, discountBp: 0, taxBp: 0, fodec: false,
  });
  const today = new Date().toLocaleDateString("sv-SE");

  db.transaction((tx) => {
    // quote → validated → order → partial delivery
    const quote = writeDocument(
      tx,
      { type: "quote", customerId: btp.id, date: today, dueDate: null, reference: "DA-2026-114", priceListId: null, notes: null, internalNotes: null,
        lines: [line("PERC-GSB13", 4), line("CABLE-H07-25", 250), line("PRISE-MOS-BLA", 40), line("SRV-POSE", 6)] },
      1, { canOverridePrices: false },
    );
    validateDocument(tx, quote, 1);
    const invoiceDraft = convertDocuments(tx, [quote], "invoice", today, 1);
    validateDocument(tx, invoiceDraft, 1);

    writeDocument(
      tx,
      { type: "quote", customerId: hotel.id, date: today, dueDate: null, reference: null, priceListId: null, notes: "Livraison sur site.", internalNotes: null,
        lines: [line("PEINT-ACR-BLA", 12), line("GILET-HV-ROU-L", 10)] },
      1, { canOverridePrices: false },
    );
  });
}
