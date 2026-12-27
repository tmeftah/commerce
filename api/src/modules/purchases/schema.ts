import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import type { TaxGroup } from "@app/shared";
import { users } from "../../core/schema";
import { bool, id, timestamps } from "../../db/columns";
import { products, suppliers, variants } from "../products/schema";

export interface SupplierSnapshot {
  code: string;
  name: string;
  matriculeFiscal: string | null;
  address: string | null;
  city: string | null;
  phone: string | null;
  email: string | null;
}

export interface PriceChange {
  /** product_suppliers row */
  id: number;
  price: number;
  discountBp: number;
  /** Null when the document added the supplier to the article. */
  before: { price: number; discountBp: number } | null;
}

export const purchaseDocuments = sqliteTable(
  "purchase_documents",
  {
    id: id(),
    type: text("type", { enum: ["order", "receipt", "invoice", "credit_note"] }).notNull(),
    status: text("status", { enum: ["draft", "validated", "cancelled"] }).notNull().default("draft"),
    number: text("number"), // internal number, assigned at validation
    supplierId: integer("supplier_id").notNull().references(() => suppliers.id, { onDelete: "restrict" }),
    supplierSnapshot: text("supplier_snapshot", { mode: "json" }).$type<SupplierSnapshot>(),
    date: text("date").notNull(),
    dueDate: text("due_date"),
    /** Invoices: the day it arrived, when later than its date. Its TVA is deducted in that month. */
    receivedOn: text("received_on"),
    /** The supplier's own number (their invoice / delivery note / quotation). */
    supplierReference: text("supplier_reference"),
    notes: text("notes"), // printed (purchase order)
    internalNotes: text("internal_notes"),
    gross: integer("gross").notNull().default(0),
    discount: integer("discount").notNull().default(0),
    net: integer("net").notNull().default(0),
    fodec: integer("fodec").notNull().default(0),
    tax: integer("tax").notNull().default(0),
    stamp: integer("stamp").notNull().default(0),
    total: integer("total").notNull().default(0),
    taxGroups: text("tax_groups", { mode: "json" }).$type<TaxGroup[]>().notNull().default([]),
    /** Data owned by other modules, keyed by module id (e.g. { stock: { warehouseId: 2 } }). */
    ext: text("ext", { mode: "json" }).$type<Record<string, unknown>>().notNull().default({}),
    createdBy: integer("created_by").references(() => users.id, { onDelete: "set null" }),
    validatedBy: integer("validated_by").references(() => users.id, { onDelete: "set null" }),
    validatedAt: integer("validated_at", { mode: "timestamp_ms" }),
    cancelledAt: integer("cancelled_at", { mode: "timestamp_ms" }),
    cancelReason: text("cancel_reason"),
    /** Orders: what is left will not come ("soldée"). It is no longer reserved or awaited. */
    closedAt: integer("closed_at", { mode: "timestamp_ms" }),
    closeReason: text("close_reason"),
    /** Supplier prices this document wrote to the catalogue, to put the previous ones back if it is cancelled. */
    priceChanges: text("price_changes", { mode: "json" }).$type<PriceChange[]>(),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("purchase_documents_number_uq").on(t.type, t.number),
    index("purchase_documents_supplier_idx").on(t.supplierId),
    index("purchase_documents_type_date_idx").on(t.type, t.date),
  ],
);

export const purchaseDocumentLines = sqliteTable(
  "purchase_document_lines",
  {
    id: id(),
    documentId: integer("document_id").notNull().references(() => purchaseDocuments.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    sourceLineId: integer("source_line_id").references((): any => purchaseDocumentLines.id, { onDelete: "set null" }),
    productId: integer("product_id").references(() => products.id, { onDelete: "set null" }),
    variantId: integer("variant_id").references(() => variants.id, { onDelete: "set null" }),
    sku: text("sku"),
    supplierSku: text("supplier_sku"), // the supplier's reference, printed on orders
    description: text("description").notNull(),
    unit: text("unit"),
    quantity: integer("quantity").notNull(),
    unitPrice: integer("unit_price").notNull(), // millimes HT
    discountBp: integer("discount_bp").notNull().default(0),
    taxBp: integer("tax_bp").notNull().default(0),
    fodec: bool("fodec").notNull().default(false),
    gross: integer("gross").notNull().default(0),
    discount: integer("discount").notNull().default(0),
    net: integer("net").notNull().default(0),
    fodecAmount: integer("fodec_amount").notNull().default(0),
    tax: integer("tax").notNull().default(0),
    total: integer("total").notNull().default(0),
  },
  (t) => [
    index("purchase_lines_document_idx").on(t.documentId),
    index("purchase_lines_variant_idx").on(t.variantId),
    index("purchase_lines_source_idx").on(t.sourceLineId),
  ],
);

export const purchaseDocumentLinks = sqliteTable(
  "purchase_document_links",
  {
    sourceId: integer("source_id").notNull().references(() => purchaseDocuments.id, { onDelete: "cascade" }),
    targetId: integer("target_id").notNull().references(() => purchaseDocuments.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.sourceId, t.targetId] }), index("purchase_links_target_idx").on(t.targetId)],
);
