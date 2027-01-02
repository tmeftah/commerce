import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import type { Declaration, DeclarationInputs, MonthFigures, TejChanges } from "@app/shared";
import { users } from "../../core/schema";
import { id, timestamps } from "../../db/columns";

/** What was declared, kept as it was: documents and settings may change afterwards. */
export interface FiledSnapshot {
  figures: MonthFigures;
  declaration: Declaration;
}

/** One monthly tax declaration. A month nobody has touched yet has no row. */
export const taxDeclarations = sqliteTable("tax_declarations", {
  id: id(),
  period: text("period").notNull().unique(), // YYYY-MM
  status: text("status", { enum: ["draft", "filed"] }).notNull().default("draft"),
  /** What the accountant typed: payroll, imports, corrections… */
  inputs: text("inputs", { mode: "json" }).$type<DeclarationInputs>().notNull(),
  /** With `filedOn` and `reference`, kept when the month is reopened: what was declared last. */
  snapshot: text("snapshot", { mode: "json" }).$type<FiledSnapshot>(),
  filedOn: text("filed_on"),
  reference: text("reference"), // n° de dépôt / quittance
  filedBy: integer("filed_by").references(() => users.id, { onDelete: "set null" }),
  /** Closing date before this declaration closed its month, to put it back if it is reopened. */
  previousClosedUntil: text("previous_closed_until"),
  /** How many times it was reopened after being filed (rectificatives). */
  reopened: integer("reopened").notNull().default(0),
  ...timestamps(),
});

/**
 * A file made for the TEJ platform. Its content is kept: the accepted files, one after the other,
 * say what TEJ knows of a month, and the next one only holds the differences.
 */
export const tejFiles = sqliteTable("tej_files", {
  id: id(),
  period: text("period").notNull(), // month of the payments, YYYY-MM
  act: integer("act").notNull().$type<0 | 1>(), // 0 initial, 1 rectificative
  name: text("name").notNull(),
  content: text("content").notNull(),
  changes: text("changes", { mode: "json" }).$type<TejChanges>().notNull(),
  status: text("status", { enum: ["prepared", "accepted"] }).notNull().default("prepared"),
  acceptedOn: text("accepted_on"),
  reference: text("reference"),
  createdBy: integer("created_by").references(() => users.id, { onDelete: "set null" }),
  ...timestamps(),
}, (t) => [index("tej_files_period_idx").on(t.period)]);
