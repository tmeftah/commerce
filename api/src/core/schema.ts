import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import type { NoteRepeat } from "@app/shared";
import { bool, id, timestamps } from "../db/columns";

export const users = sqliteTable("users", {
  id: id(),
  username: text("username").notNull().unique(),
  name: text("name").notNull(),
  email: text("email"),
  passwordHash: text("password_hash").notNull(),
  isActive: bool("is_active").notNull().default(true),
  isSuperadmin: bool("is_superadmin").notNull().default(false),
  /** Still on the default password of the installation: nothing else works until it is changed. */
  mustChangePassword: bool("must_change_password").notNull().default(false),
  lastLoginAt: integer("last_login_at", { mode: "timestamp_ms" }),
  ...timestamps(),
});

export const roles = sqliteTable("roles", {
  id: id(),
  name: text("name").notNull().unique(),
  description: text("description"),
  ...timestamps(),
});

export const rolePermissions = sqliteTable(
  "role_permissions",
  {
    roleId: integer("role_id").notNull().references(() => roles.id, { onDelete: "cascade" }),
    permission: text("permission").notNull(),
  },
  (t) => [primaryKey({ columns: [t.roleId, t.permission] })],
);

export const userRoles = sqliteTable(
  "user_roles",
  {
    userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    roleId: integer("role_id").notNull().references(() => roles.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.userId, t.roleId] })],
);

export const sessions = sqliteTable(
  "sessions",
  {
    id: text("id").primaryKey(), // sha256 of the cookie token
    userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
    ip: text("ip"),
    userAgent: text("user_agent"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

/** Columns of a list, as one user arranged them. A list left as it comes has no row. */
export const tableLayouts = sqliteTable(
  "user_table_layouts",
  {
    userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    /** Name the web app gives the list, e.g. "sales.invoice". */
    tableId: text("table_id").notNull(),
    layout: text("layout", { mode: "json" }).$type<{ order: string[]; hidden: string[] }>().notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.tableId] })],
);

/** Filters of a list that one user saved under a name. */
export const listFilters = sqliteTable(
  "user_list_filters",
  {
    id: id(),
    userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    /** Name the web app gives the list, e.g. "sales.invoice". */
    listId: text("list_id").notNull(),
    name: text("name").notNull(),
    /** Query string of the page: "tag=customer:12&tag=date:month&sort=-total". */
    params: text("params").notNull(),
    /** Applied when the user opens the list. One per list at most. */
    isDefault: integer("is_default", { mode: "boolean" }).notNull().default(false),
  },
  (t) => [uniqueIndex("user_list_filters_name").on(t.userId, t.listId, t.name)],
);

/** Key/value settings, value is JSON. Keys are namespaced: "company", "sales", ... */
export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value", { mode: "json" }).notNull(),
});

/** Gap-free counters used for legal document numbering. */
export const sequences = sqliteTable("sequences", {
  key: text("key").primaryKey(),
  value: integer("value").notNull().default(0),
});

export const auditLog = sqliteTable(
  "audit_log",
  {
    id: id(),
    userId: integer("user_id").references(() => users.id, { onDelete: "set null" }),
    action: text("action").notNull(), // create | update | delete | validate | login ...
    entity: text("entity").notNull(), // "products.product"
    entityId: integer("entity_id"),
    summary: text("summary"),
    data: text("data", { mode: "json" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
  },
  (t) => [index("audit_entity_idx").on(t.entity, t.entityId), index("audit_created_idx").on(t.createdAt)],
);

/** What the company wants to remember, and is found again when asking: see "ask" in @app/shared. */
export const helpNotes = sqliteTable(
  "help_notes",
  {
    id: id(),
    title: text("title").notNull(),
    body: text("body").notNull().default(""),
    /** Address of a screen ("/customers/12"), "case:<id>" or "article:<id>": offered there. */
    place: text("place"),
    /** Everyone reads it. Otherwise only its author. */
    shared: bool("shared").notNull().default(false),
    /** Next reminder (YYYY-MM-DD). `remindDay`: the one typed, whose day of the month comes back. */
    remindOn: text("remind_on"),
    remindDay: text("remind_day"),
    repeat: text("repeat").$type<NoteRepeat>().notNull().default("none"),
    createdBy: integer("created_by").references(() => users.id, { onDelete: "set null" }),
    ...timestamps(),
  },
  (t) => [index("help_notes_place_idx").on(t.place), index("help_notes_remind_idx").on(t.remindOn)],
);

/** Questions the handbook had no answer to: whoever keeps the notes sees what the team is looking for. */
export const helpQuestions = sqliteTable(
  "help_questions",
  {
    id: id(),
    /** As compared, so that the same question counts once. */
    key: text("key").notNull().unique(),
    text: text("text").notNull(),
    times: integer("times").notNull().default(1),
    askedBy: integer("asked_by").references(() => users.id, { onDelete: "set null" }),
    lastAt: integer("last_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
  },
);
