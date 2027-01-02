// Cross-module extension points. A module emits a hook; any enabled module may handle it,
// so modules never import each other's internals (e.g. sales doesn't know about stock).
import type { SQL } from "drizzle-orm";
import type { AskFact, DeclarationInBooks, DeclarationMonth, DocumentType, PayTag, PurchaseType, Question, RadarPart, RadarRange, RadarSettings, StoryPart, StorySubject, TypedInBooks } from "@app/shared";
import type { Tx } from "../db/client";
import type { Issue } from "./issues";
import { enabledModules } from "./state";
import type { AuthUser } from "./types";

export interface SalesDocumentEvent {
  id: number;
  type: DocumentType;
  number: string | null;
  date: string;
  customerId: number;
  /** Per-module data stored on the document (e.g. ext.stock.warehouseId). */
  ext: Record<string, unknown>;
}

export interface PurchaseDocumentEvent {
  id: number;
  type: PurchaseType;
  number: string | null;
  date: string;
  supplierId: number;
  ext: Record<string, unknown>;
}

export interface DocumentListRow {
  id: number;
  type: string;
  status: string;
  total: number;
  dueDate: string | null;
}

/** Merges the extra fields that list hooks return into the rows. */
export function enrichRows<T extends DocumentListRow>(rows: T[], maps: Map<number, Record<string, unknown>>[]): T[] {
  if (!maps.length) return rows;
  return rows.map((r) => Object.assign({}, r, ...maps.map((m) => m.get(r.id) ?? {})));
}

export interface HookMap {
  /**
   * Runs inside the validation transaction, after numbering. Throw to refuse the validation, or add
   * to `issues` what the user should confirm (or may not override). Also run for a dry run.
   */
  "sales.document.validated": (tx: Tx, doc: SalesDocumentEvent, user: AuthUser | null, issues: Issue[]) => void;
  /** Runs inside the cancellation transaction. Throw to refuse the cancellation. */
  "sales.document.cancelled": (tx: Tx, doc: SalesDocumentEvent, user: AuthUser | null) => void;
  /** Runs before a validated invoice is corrected under its number. Throw to refuse the correction. */
  "sales.document.correcting": (tx: Tx, doc: SalesDocumentEvent) => void;
  /** Same as the sales hooks, for purchase documents. */
  "purchases.document.validated": (tx: Tx, doc: PurchaseDocumentEvent, user: AuthUser | null, issues: Issue[]) => void;
  "purchases.document.cancelled": (tx: Tx, doc: PurchaseDocumentEvent, user: AuthUser | null) => void;
  /** Adds fields to rows of the sales / purchase document lists (e.g. payment state). Returns extra fields per document id. */
  "sales.documents.list": (rows: DocumentListRow[]) => Map<number, Record<string, unknown>>;
  "purchases.documents.list": (rows: DocumentListRow[]) => Map<number, Record<string, unknown>>;
  /** Condition on `sales_documents` / `purchase_documents`: the payment state of the row is `state`. */
  "sales.documents.payState": (state: PayTag) => SQL;
  "purchases.documents.payState": (state: PayTag) => SQL;
  /**
   * Adds fields to product lookup rows (document line entry). Returns extra fields per variant id.
   * `query` is the lookup's query string, so handlers can read their own parameters (warehouseId…).
   */
  "products.lookup": (variantIds: number[], ctx: { query: Record<string, string | undefined>; user: AuthUser }) => Map<number, Record<string, unknown>>;
  /**
   * Actual unit cost HT (millimes) per variant id, e.g. the stock module's weighted average cost (CMP).
   * Variants left out fall back to the preferred supplier's net price.
   */
  "products.costs": (tx: Tx, variantIds: number[]) => Map<number, number>;
  /** How many documents / operations use any of these variants (they can then only be archived). */
  "products.usage": (tx: Tx, variantIds: number[]) => number;
  /**
   * Taxes and books don't know each other: each shows what the other says, and does without it when it is off.
   * What was typed in the accounts for this month and belongs in its declaration. Null: no accounts kept for it.
   */
  "declaration.typedInBooks": (tx: Tx, period: string) => TypedInBooks | null;
  /** Filed declarations among these months: what is owed, and whether the payment is in the accounts. */
  "declaration.inBooks": (tx: Tx, periods: string[]) => Map<string, DeclarationInBooks>;
  /** Where the declarations of these months stand. Empty when `user` may not see them. */
  "declaration.months": (tx: Tx, periods: string[], user: AuthUser) => DeclarationMonth[];
  /**
   * What the module reports on the dashboard. It must keep to what `user` may see: the dashboard does
   * not open anything else. Report a check that finds nothing too, as "ok". `range` is for the figures
   * only: signals keep to their own delays, whatever period is on screen.
   */
  "radar.report": (ctx: { user: AuthUser; today: string; settings: RadarSettings; range: RadarRange }) => RadarPart;
  /**
   * « Demander » : answers to a question from the module's own data. Nothing when the question is about something else,
   * or when `user` may not see what would be told. It only reads.
   */
  "ask.facts": (ctx: { user: AuthUser; today: string; question: Question }) => AskFact[];
  /**
   * What the module knows of the life of a document or payment: what happened, where it stands, what can be done.
   * The module that owns it answers first and gives its title, or null when it doesn't exist or `user` may not see it.
   */
  "ask.story": (ctx: { user: AuthUser; today: string; module: StorySubject; id: number }) => (StoryPart & { title?: string }) | null;
}

export type HookHandlers = { [K in keyof HookMap]?: HookMap[K] };

/** Calls every enabled module's handler for `name`, in module order. */
export function runHook<K extends keyof HookMap>(name: K, ...args: Parameters<HookMap[K]>): ReturnType<HookMap[K]>[] {
  const out: ReturnType<HookMap[K]>[] = [];
  for (const m of enabledModules()) {
    const fn = m.hooks?.[name] as ((...a: Parameters<HookMap[K]>) => ReturnType<HookMap[K]>) | undefined;
    if (fn) out.push(fn(...args));
  }
  return out;
}

export const isModuleEnabled = (id: string) => enabledModules().some((m) => m.id === id);
