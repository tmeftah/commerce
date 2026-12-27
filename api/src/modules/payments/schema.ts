import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { users } from "../../core/schema";
import { id, timestamps } from "../../db/columns";
import { suppliers } from "../products/schema";
import { customers } from "../sales/schema";

/**
 * A payment received from or made to one party (customer or supplier).
 * Settled value = amount + withholding. Cheques and traites (bills of exchange) stay "pending"
 * in the portfolio until cashed; a rejected one (impayé) no longer settles anything.
 */
export const payments = sqliteTable(
  "payments",
  {
    id: id(),
    partyKind: text("party_kind", { enum: ["customer", "supplier"] }).notNull(),
    direction: text("direction", { enum: ["in", "out"] }).notNull(),
    number: text("number").notNull(),
    status: text("status", { enum: ["validated", "cancelled"] }).notNull().default("validated"),
    customerId: integer("customer_id").references(() => customers.id, { onDelete: "restrict" }),
    supplierId: integer("supplier_id").references(() => suppliers.id, { onDelete: "restrict" }),
    date: text("date").notNull(),
    method: text("method", { enum: ["cash", "check", "draft", "transfer", "card", "other"] }).notNull(),
    amount: integer("amount").notNull(), // millimes actually paid
    // retenue à la source: withheld by the payer, settles the invoice like money
    withholdingBase: integer("withholding_base").notNull().default(0),
    withholdingBp: integer("withholding_bp").notNull().default(0),
    withholding: integer("withholding").notNull().default(0),
    withholdingRef: text("withholding_ref"), // n° du certificat
    withholdingCode: text("withholding_code"), // TEJ operation, suppliers only
    // cheque / traite
    instrumentNumber: text("instrument_number"),
    bank: text("bank"),
    drawer: text("drawer"), // tireur, when not the party itself
    dueDate: text("due_date"), // échéance (traite, chèque post-daté)
    instrumentStatus: text("instrument_status", { enum: ["pending", "deposited", "paid", "rejected"] }).notNull().default("paid"),
    depositId: integer("deposit_id").references(() => paymentDeposits.id, { onDelete: "set null" }),
    paidAt: text("paid_at"), // date encaissé / débité
    rejectedAt: text("rejected_at"),
    rejectReason: text("reject_reason"),
    reference: text("reference"), // virement reference, receipt…
    notes: text("notes"),
    createdBy: integer("created_by").references(() => users.id, { onDelete: "set null" }),
    cancelledAt: integer("cancelled_at", { mode: "timestamp_ms" }),
    cancelReason: text("cancel_reason"),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("payments_number_uq").on(t.partyKind, t.direction, t.number),
    index("payments_customer_idx").on(t.customerId),
    index("payments_supplier_idx").on(t.supplierId),
    index("payments_date_idx").on(t.date),
    index("payments_instrument_idx").on(t.instrumentStatus, t.dueDate),
  ],
);

/**
 * Lettrage: which document a payment (or a credit note) settles, and for how much.
 * `module` + `documentId` point to a sales or purchase document (invoice, or credit note for refunds).
 * Credit-note imputations (creditDocumentId) are created when a credit note made from an invoice is validated.
 */
export const paymentAllocations = sqliteTable(
  "payment_allocations",
  {
    id: id(),
    module: text("module", { enum: ["sales", "purchases"] }).notNull(),
    documentId: integer("document_id").notNull(),
    paymentId: integer("payment_id").references(() => payments.id, { onDelete: "cascade" }),
    creditDocumentId: integer("credit_document_id"),
    amount: integer("amount").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
  },
  (t) => [
    index("payment_alloc_document_idx").on(t.module, t.documentId),
    index("payment_alloc_payment_idx").on(t.paymentId),
    index("payment_alloc_credit_idx").on(t.module, t.creditDocumentId),
  ],
);

/** An advance given back: which refund returned the money of which payment. That money can't settle anything any more. */
export const paymentRefunds = sqliteTable(
  "payment_refunds",
  {
    id: id(),
    paymentId: integer("payment_id").notNull().references(() => payments.id, { onDelete: "cascade" }),
    refundId: integer("refund_id").notNull().references(() => payments.id, { onDelete: "cascade" }),
    amount: integer("amount").notNull(),
  },
  (t) => [index("payment_refunds_payment_idx").on(t.paymentId), index("payment_refunds_refund_idx").on(t.refundId)],
);

/** Bordereau de remise: cheques / traites handed to the bank together. */
export const paymentDeposits = sqliteTable(
  "payment_deposits",
  {
    id: id(),
    number: text("number").notNull().unique(),
    date: text("date").notNull(),
    bank: text("bank").notNull(),
    notes: text("notes"),
    createdBy: integer("created_by").references(() => users.id, { onDelete: "set null" }),
    ...timestamps(),
  },
);
