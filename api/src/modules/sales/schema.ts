import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import type { TaxGroup } from "@app/shared";
import { users } from "../../core/schema";
import { bool, id, timestamps } from "../../db/columns";
import { priceLists, products, variants } from "../products/schema";

export const customers = sqliteTable("customers", {
  id: id(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  kind: text("kind", { enum: ["company", "individual"] }).notNull().default("company"),
  matriculeFiscal: text("matricule_fiscal"),
  contactName: text("contact_name"),
  phone: text("phone"),
  email: text("email"),
  address: text("address"),
  city: text("city"),
  postalCode: text("postal_code"),
  priceListId: integer("price_list_id").references(() => priceLists.id, { onDelete: "set null" }),
  paymentTermsDays: integer("payment_terms_days").notNull().default(0),
  discountBp: integer("discount_bp").notNull().default(0),
  creditLimit: integer("credit_limit"), // millimes
  vatExempt: bool("vat_exempt").notNull().default(false),
  exemptionRef: text("exemption_ref"), // n° attestation d'exonération / suspension
  stampExempt: bool("stamp_exempt").notNull().default(false),
  notes: text("notes"),
  isActive: bool("is_active").notNull().default(true),
  search: text("search").notNull().default(""),
  ...timestamps(),
});

export interface CustomerSnapshot {
  code: string;
  name: string;
  matriculeFiscal: string | null;
  address: string | null;
  city: string | null;
  postalCode: string | null;
  phone: string | null;
  email: string | null;
  vatExempt: boolean;
  exemptionRef: string | null;
}

export const salesDocuments = sqliteTable(
  "sales_documents",
  {
    id: id(),
    type: text("type", { enum: ["quote", "order", "delivery", "invoice", "credit_note"] }).notNull(),
    status: text("status", { enum: ["draft", "validated", "cancelled"] }).notNull().default("draft"),
    number: text("number"), // assigned at validation, gap-free per type & year
    customerId: integer("customer_id").notNull().references(() => customers.id, { onDelete: "restrict" }),
    customerSnapshot: text("customer_snapshot", { mode: "json" }).$type<CustomerSnapshot>(),
    date: text("date").notNull(), // YYYY-MM-DD
    dueDate: text("due_date"),
    reference: text("reference"), // customer's PO number
    priceListId: integer("price_list_id").references(() => priceLists.id, { onDelete: "set null" }),
    notes: text("notes"), // printed
    internalNotes: text("internal_notes"), // not printed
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
    /** Invoices corrected after validation, under the same number (what changed is in the audit log). */
    correctedAt: integer("corrected_at", { mode: "timestamp_ms" }),
    correctedBy: integer("corrected_by").references(() => users.id, { onDelete: "set null" }),
    correctReason: text("correct_reason"),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("sales_documents_number_uq").on(t.type, t.number),
    index("sales_documents_customer_idx").on(t.customerId),
    index("sales_documents_type_date_idx").on(t.type, t.date),
  ],
);

export const salesDocumentLines = sqliteTable(
  "sales_document_lines",
  {
    id: id(),
    documentId: integer("document_id").notNull().references(() => salesDocuments.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    /** Line of the document this one was transformed from (devis → BL → facture traceability). */
    sourceLineId: integer("source_line_id").references((): any => salesDocumentLines.id, { onDelete: "set null" }),
    productId: integer("product_id").references(() => products.id, { onDelete: "set null" }),
    variantId: integer("variant_id").references(() => variants.id, { onDelete: "set null" }),
    // snapshot, so documents never change when the catalogue does
    sku: text("sku"),
    description: text("description").notNull(),
    unit: text("unit"),
    quantity: integer("quantity").notNull(), // thousandths
    unitPrice: integer("unit_price").notNull(), // millimes HT
    /** Set when the unit price is a promotion: the usual price it replaces (millimes HT). */
    regularPrice: integer("regular_price"),
    /** Set when the price comes from a TTC list: the TTC price, kept exact in the total (millimes). */
    priceTtc: integer("price_ttc"),
    discountBp: integer("discount_bp").notNull().default(0),
    taxBp: integer("tax_bp").notNull().default(0),
    fodec: bool("fodec").notNull().default(false),
    // computed
    gross: integer("gross").notNull().default(0),
    discount: integer("discount").notNull().default(0),
    net: integer("net").notNull().default(0),
    fodecAmount: integer("fodec_amount").notNull().default(0),
    tax: integer("tax").notNull().default(0),
    total: integer("total").notNull().default(0),
  },
  (t) => [
    index("sales_lines_document_idx").on(t.documentId),
    index("sales_lines_variant_idx").on(t.variantId),
    index("sales_lines_source_idx").on(t.sourceLineId),
  ],
);

/** Document chain: which documents a document was generated from (many-to-many, e.g. 3 BL → 1 facture). */
export const salesDocumentLinks = sqliteTable(
  "sales_document_links",
  {
    sourceId: integer("source_id").notNull().references(() => salesDocuments.id, { onDelete: "cascade" }),
    targetId: integer("target_id").notNull().references(() => salesDocuments.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.sourceId, t.targetId] }), index("sales_links_target_idx").on(t.targetId)],
);
