import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import type { Carried, JournalCode, ModelLine, TaxInput } from "@app/shared";
import { users } from "../../core/schema";
import { bool, id, timestamps } from "../../db/columns";

/** Chart of accounts: the Tunisian nomenclature, plus what the company adds. */
export const ledgerAccounts = sqliteTable("ledger_accounts", {
  code: text("code").primaryKey(),
  label: text("label").notNull(),
  /** Added by the user: may be renamed or deleted. */
  isCustom: bool("is_custom").notNull().default(false),
  ...timestamps(),
});

/**
 * A balanced accounting entry. Those with a `sourceKey` ("sales:12", "payment:8"…) are written by sync.ts
 * from documents and payments, and follow them until their month is validated. A validated entry has a
 * `number` and never changes: a later change of its document is a reversal and a new entry.
 */
export const ledgerEntries = sqliteTable("ledger_entries", {
  id: id(),
  journal: text("journal").notNull().$type<JournalCode>(),
  date: text("date").notNull(),
  label: text("label").notNull(),
  piece: text("piece"), // number of the document behind it
  number: text("number"),
  sourceKey: text("source_key"),
  /** Screen of the application that explains the entry. */
  url: text("url"),
  /** What the entry says (accounts, amounts): it is rewritten when this changes. */
  hash: text("hash"),
  /** What its document says, whatever the accounts chosen: the only thing that counts once validated. */
  facts: text("facts"),
  /** Why the accountant should look at it: an account was guessed. */
  review: text("review"),
  /** Guided operation that made it (see shared/ledger-operations.ts), and what was typed. */
  operation: text("operation"),
  inputs: text("inputs", { mode: "json" }).$type<Record<string, unknown>>(),
  /** Entry model it was typed from. */
  modelId: integer("model_id").references(() => ledgerModels.id, { onDelete: "set null" }),
  /** Line of the bank statement it was found on. */
  bankLineId: integer("bank_line_id").references(() => ledgerBankLines.id, { onDelete: "set null" }),
  createdBy: integer("created_by").references(() => users.id, { onDelete: "set null" }),
  ...timestamps(),
}, (t) => [
  uniqueIndex("ledger_entries_source_uq").on(t.sourceKey),
  index("ledger_entries_date_idx").on(t.date),
  index("ledger_entries_bank_idx").on(t.bankLineId),
]);

export const ledgerLines = sqliteTable("ledger_lines", {
  id: id(),
  entryId: integer("entry_id").notNull().references(() => ledgerEntries.id, { onDelete: "cascade" }),
  position: integer("position").notNull(),
  account: text("account").notNull().references(() => ledgerAccounts.code, { onDelete: "restrict" }),
  /** Whose account it is, on the accounts of customers and suppliers. */
  partyKind: text("party_kind", { enum: ["customer", "supplier"] }),
  partyId: integer("party_id"),
  label: text("label"),
  debit: integer("debit").notNull().default(0),
  credit: integer("credit").notNull().default(0),
  /** Lettrage: lines with the same letter on the same account settle each other. */
  letter: text("letter"),
}, (t) => [
  index("ledger_lines_entry_idx").on(t.entryId),
  index("ledger_lines_account_idx").on(t.account),
  index("ledger_lines_party_idx").on(t.partyKind, t.partyId),
]);

/** Entries typed again and again: kept ready, with or without their amounts. */
export const ledgerModels = sqliteTable("ledger_models", {
  id: id(),
  name: text("name").notNull(),
  /** Expected every month: missing, it is proposed on the home page. */
  monthly: bool("monthly").notNull().default(false),
  journal: text("journal").notNull().$type<JournalCode>(),
  label: text("label").notNull(),
  lines: text("lines", { mode: "json" }).notNull().$type<ModelLine[]>(),
  ...timestamps(),
});

/** What the accountant taught: the account of a supplier, a product category, one document, one of its lines, or words of a bank statement. */
export const ledgerRules = sqliteTable("ledger_rules", {
  id: id(),
  kind: text("kind", { enum: ["supplier", "category", "document", "line", "bank"] }).notNull(),
  key: text("key").notNull(),
  account: text("account").notNull().references(() => ledgerAccounts.code, { onDelete: "restrict" }),
  ...timestamps(),
}, (t) => [uniqueIndex("ledger_rules_uq").on(t.kind, t.key)]);

/** A line of an imported bank statement. Settled when an entry points to it, or when it is set aside. */
export const ledgerBankLines = sqliteTable("ledger_bank_lines", {
  id: id(),
  account: text("account").notNull().references(() => ledgerAccounts.code, { onDelete: "restrict" }),
  date: text("date").notNull(),
  label: text("label").notNull(),
  amount: integer("amount").notNull(), // signed: money in is positive
  /** Same line in two overlapping files: imported once. */
  fingerprint: text("fingerprint").notNull(),
  ignored: text("ignored"), // why it needs no entry
  ...timestamps(),
}, (t) => [uniqueIndex("ledger_bank_lines_uq").on(t.account, t.fingerprint), index("ledger_bank_lines_date_idx").on(t.date)]);

/** Immobilisations, written off in equal parts over their life. */
export const ledgerAssets = sqliteTable("ledger_assets", {
  id: id(),
  label: text("label").notNull(),
  account: text("account").notNull().references(() => ledgerAccounts.code, { onDelete: "restrict" }),
  startDate: text("start_date").notNull(), // mise en service
  cost: integer("cost").notNull(), // HT
  rateBp: integer("rate_bp").notNull(), // per year; 0: not written off (land)
  /** Written off before the accounts were kept here. */
  openingDepreciation: integer("opening_depreciation").notNull().default(0),
  disposedOn: text("disposed_on"),
  salePrice: integer("sale_price"),
  /** Purchase it comes from, so that it is not proposed twice. */
  entryId: integer("entry_id").references(() => ledgerEntries.id, { onDelete: "set null" }),
  /** `sourceKey` of that entry: says when the invoice was cancelled since. */
  origin: text("origin"),
  /** Line of that invoice, and how much of it this asset is (thousandths): that part of the price goes to the account of the asset. */
  purchaseLineId: integer("purchase_line_id"),
  quantity: integer("quantity"),
  /** Entered after its first years were closed: what they missed is written off in this one. */
  bookedFrom: text("booked_from"),
  notes: text("notes"),
  ...timestamps(),
});

/** What the user said of the taxable result of a year: regime, amounts the tax does not accept, losses of before. */
export const ledgerTax = sqliteTable("ledger_tax", {
  year: text("year").primaryKey(),
  input: text("input", { mode: "json" }).$type<TaxInput>().notNull(),
  /** Losses and depreciation carried from years kept elsewhere: first year only. */
  before: text("before", { mode: "json" }).$type<Carried>().notNull(),
  ...timestamps(),
});

/** Closed years. A year without a row is open. */
export const ledgerYears = sqliteTable("ledger_years", {
  year: text("year").primaryKey(),
  closedAt: integer("closed_at", { mode: "timestamp_ms" }).notNull(),
  closedBy: integer("closed_by").references(() => users.id, { onDelete: "set null" }),
  result: integer("result").notNull(),
});
