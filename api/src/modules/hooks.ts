// Cross-module extension points. A module emits a hook; any enabled module may handle it,
// so modules never import each other's internals (e.g. sales doesn't know about stock).
import type { DocumentType, PurchaseType } from "@app/shared";
import type { Tx } from "../db/client";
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

export interface HookMap {
  /** Runs inside the validation transaction, after numbering. Throw to refuse the validation. */
  "sales.document.validated": (tx: Tx, doc: SalesDocumentEvent, user: AuthUser | null) => void;
  /** Runs inside the cancellation transaction. Throw to refuse the cancellation. */
  "sales.document.cancelled": (tx: Tx, doc: SalesDocumentEvent, user: AuthUser | null) => void;
  /** Same as the sales hooks, for purchase documents. */
  "purchases.document.validated": (tx: Tx, doc: PurchaseDocumentEvent, user: AuthUser | null) => void;
  "purchases.document.cancelled": (tx: Tx, doc: PurchaseDocumentEvent, user: AuthUser | null) => void;
  /**
   * Adds fields to product lookup rows (document line entry). Returns extra fields per variant id.
   * `query` is the lookup's query string, so handlers can read their own parameters (warehouseId…).
   */
  "products.lookup": (variantIds: number[], ctx: { query: Record<string, string | undefined>; user: AuthUser }) => Map<number, Record<string, unknown>>;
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
