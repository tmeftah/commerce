import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { users } from "../../core/schema";
import { bool, id, timestamps } from "../../db/columns";
import { variants } from "../products/schema";

export const warehouses = sqliteTable("warehouses", {
  id: id(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  address: text("address"),
  isDefault: bool("is_default").notNull().default(false),
  isActive: bool("is_active").notNull().default(true),
  ...timestamps(),
});

export const MOVEMENT_KINDS = [
  "adjustment", // ajustement manuel (+/-)
  "count", // écart d'inventaire
  "transfer_out",
  "transfer_in",
  "sale", // sortie sur BL / facture
  "sale_cancel", // annulation d'une sortie
  "return", // retour client sur avoir
  "return_cancel",
  "receipt", // entrée sur réception / facture fournisseur
  "receipt_cancel",
  "purchase_return", // retour fournisseur sur avoir fournisseur
  "purchase_return_cancel",
] as const;
export type MovementKind = (typeof MOVEMENT_KINDS)[number];

/**
 * The stock ledger: every change of quantity is a row, never an update.
 * `stock_levels` is a cache of its running sum per variant and warehouse.
 */
export const stockMovements = sqliteTable(
  "stock_movements",
  {
    id: id(),
    date: text("date").notNull(), // YYYY-MM-DD (business date)
    variantId: integer("variant_id").notNull().references(() => variants.id, { onDelete: "restrict" }),
    warehouseId: integer("warehouse_id").notNull().references(() => warehouses.id, { onDelete: "restrict" }),
    quantity: integer("quantity").notNull(), // thousandths, signed
    unitCost: integer("unit_cost"), // millimes HT at the time (reference cost), for valuation
    kind: text("kind", { enum: MOVEMENT_KINDS }).notNull(),
    /** What caused it: a sales or purchase document, or a stock operation. */
    sourceType: text("source_type", { enum: ["sales", "purchases", "operation"] }).notNull(),
    sourceId: integer("source_id").notNull(),
    sourceLineId: integer("source_line_id"),
    reference: text("reference"), // document number shown in the ledger
    userId: integer("user_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
  },
  (t) => [
    index("stock_movements_variant_idx").on(t.variantId, t.warehouseId),
    index("stock_movements_source_idx").on(t.sourceType, t.sourceId),
    index("stock_movements_source_line_idx").on(t.sourceType, t.sourceLineId),
    index("stock_movements_date_idx").on(t.date),
  ],
);

/** Current quantity per variant and warehouse (kept in sync with the ledger) and reorder threshold. */
export const stockLevels = sqliteTable(
  "stock_levels",
  {
    variantId: integer("variant_id").notNull().references(() => variants.id, { onDelete: "cascade" }),
    warehouseId: integer("warehouse_id").notNull().references(() => warehouses.id, { onDelete: "cascade" }),
    quantity: integer("quantity").notNull().default(0),
    minQty: integer("min_qty"), // alert below this quantity
  },
  (t) => [primaryKey({ columns: [t.variantId, t.warehouseId] })],
);

/** Adjustments, transfers and inventory counts: drafts that post movements when validated. */
export const stockOperations = sqliteTable(
  "stock_operations",
  {
    id: id(),
    type: text("type", { enum: ["adjustment", "transfer", "count"] }).notNull(),
    status: text("status", { enum: ["draft", "validated"] }).notNull().default("draft"),
    number: text("number"),
    date: text("date").notNull(),
    warehouseId: integer("warehouse_id").notNull().references(() => warehouses.id, { onDelete: "restrict" }),
    targetWarehouseId: integer("target_warehouse_id").references(() => warehouses.id, { onDelete: "restrict" }),
    reason: text("reason"),
    notes: text("notes"),
    /** Inventory only: items of the warehouse that were not counted are set to zero. */
    fullCount: bool("full_count").notNull().default(false),
    createdBy: integer("created_by").references(() => users.id, { onDelete: "set null" }),
    validatedBy: integer("validated_by").references(() => users.id, { onDelete: "set null" }),
    validatedAt: integer("validated_at", { mode: "timestamp_ms" }),
    ...timestamps(),
  },
  (t) => [uniqueIndex("stock_operations_number_uq").on(t.type, t.number), index("stock_operations_type_date_idx").on(t.type, t.date)],
);

export const stockOperationLines = sqliteTable(
  "stock_operation_lines",
  {
    id: id(),
    operationId: integer("operation_id").notNull().references(() => stockOperations.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    variantId: integer("variant_id").notNull().references(() => variants.id, { onDelete: "restrict" }),
    /** adjustment: signed change · transfer: quantity moved · count: quantity counted */
    quantity: integer("quantity").notNull(),
    /** count: quantity on hand when the article was counted (filled in at validation) */
    expectedQty: integer("expected_qty"),
    /** count: last stock movement when the article was counted; those after it are not part of the difference */
    countedAfter: integer("counted_after"),
  },
  (t) => [index("stock_operation_lines_op_idx").on(t.operationId)],
);

/**
 * Weighted average cost (CMP) per article, all warehouses together. Recomputed on every
 * receipt: (stock × CMP + received × cost) / (stock + received). Used for valuation.
 */
export const stockCosts = sqliteTable("stock_costs", {
  variantId: integer("variant_id").primaryKey().references(() => variants.id, { onDelete: "cascade" }),
  avgCost: integer("avg_cost").notNull(), // millimes HT per unit
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});
