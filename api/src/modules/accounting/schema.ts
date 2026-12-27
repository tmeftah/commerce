import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import type { Declaration, DeclarationInputs, MonthFigures } from "@app/shared";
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
