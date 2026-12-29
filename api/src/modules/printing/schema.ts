import { blob, index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import type { PrintKind, PrintTemplate } from "@app/shared";
import { users } from "../../core/schema";
import { bool, id, timestamps } from "../../db/columns";

/** Templates made by the user. The ones that come with the application are not here: see presets.ts in shared. */
export const printTemplates = sqliteTable("print_templates", {
  id: id(),
  kind: text("kind").notNull().$type<PrintKind>(), // "sales.invoice"
  name: text("name").notNull(),
  /** Used when nobody chooses. One per kind at most; none: the template that comes with the application. */
  isDefault: bool("is_default").notNull().default(false),
  content: text("content", { mode: "json" }).$type<PrintTemplate>().notNull(),
  updatedBy: integer("updated_by").references(() => users.id, { onDelete: "set null" }),
  ...timestamps(),
}, (t) => [index("print_templates_kind_idx").on(t.kind)]);

/** What a template was before its last changes: LIMITS.versions of them at most. */
export const printTemplateVersions = sqliteTable("print_template_versions", {
  id: id(),
  templateId: integer("template_id").notNull().references(() => printTemplates.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  content: text("content", { mode: "json" }).$type<PrintTemplate>().notNull(),
  /** By whom and when this version had been saved, not when it was replaced. */
  savedBy: integer("saved_by").references(() => users.id, { onDelete: "set null" }),
  savedAt: integer("saved_at", { mode: "timestamp_ms" }).notNull(),
}, (t) => [index("print_template_versions_template_idx").on(t.templateId)]);

/** Logos, stamps, signatures. In the database, so that a backup holds them. */
export const printImages = sqliteTable("print_images", {
  id: id(),
  name: text("name").notNull(),
  mime: text("mime").notNull(),
  data: blob("data", { mode: "buffer" }).notNull(),
  createdBy: integer("created_by").references(() => users.id, { onDelete: "set null" }),
  ...timestamps(),
});
