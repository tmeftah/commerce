import { and, desc, eq, sql } from "drizzle-orm";
import { db, type Tx } from "../db/client";
import type { AuthUser } from "../modules/types";
import { AppError, conflict } from "../lib/errors";
import { frDate, localToday } from "../lib/http";
import { auditLog, listFilters, sequences, settings, users } from "./schema";

export function audit(
  user: AuthUser | null,
  action: string,
  entity: string,
  entityId: number | null,
  summary?: string,
  data?: unknown,
  tx: Tx = db,
) {
  tx.insert(auditLog)
    .values({ userId: user?.id ?? null, action, entity, entityId, summary: summary ?? null, data: data ?? null })
    .run();
}

/** Filters a user saved, for all their lists. */
export const userListFilters = (userId: number) =>
  db.select({ id: listFilters.id, listId: listFilters.listId, name: listFilters.name, params: listFilters.params, isDefault: listFilters.isDefault })
    .from(listFilters).where(eq(listFilters.userId, userId)).orderBy(listFilters.id).all();

export function getSetting<T>(key: string, fallback: T, tx: Tx = db): T {
  const row = tx.select().from(settings).where(eq(settings.key, key)).get();
  return row ? { ...fallback, ...(row.value as object) } as T : fallback;
}

export function setSetting(key: string, value: unknown, tx: Tx = db) {
  tx.insert(settings)
    .values({ key, value })
    .onConflictDoUpdate({ target: settings.key, set: { value } })
    .run();
}

/** Atomically increments and returns the next number of a sequence (call inside a transaction). */
export function nextSequence(key: string, tx: Tx = db): number {
  const row = tx
    .insert(sequences)
    .values({ key, value: 1 })
    .onConflictDoUpdate({ target: sequences.key, set: { value: sql`${sequences.value} + 1` } })
    .returning({ value: sequences.value })
    .get();
  return row.value;
}

/* ───────────────────────────── simultaneous edits ───────────────────────────── */

/**
 * Refuses to overwrite what someone else saved since the user opened the draft. `sent` is the
 * `updatedAt` the client loaded (absent: no check, e.g. scripts).
 */
export function assertFresh(tx: Tx, entity: string, id: number, current: Date, sent: string | null | undefined) {
  if (!sent || new Date(sent).getTime() === current.getTime()) return;
  const last = tx
    .select({ name: users.name })
    .from(auditLog)
    .innerJoin(users, eq(users.id, auditLog.userId))
    .where(and(eq(auditLog.entity, entity), eq(auditLog.entityId, id)))
    .orderBy(desc(auditLog.id))
    .limit(1)
    .get();
  throw new AppError(409, "stale", `Ce brouillon a été modifié entre-temps${last ? ` par ${last.name}` : ""}. Rechargez-le avant de continuer.`);
}

/** Timestamp of a save, always after the previous one so two saves never look the same. */
export const nextVersion = (previous: Date) => new Date(Math.max(Date.now(), previous.getTime() + 1));

/* ───────────────────────────── period closing ───────────────────────────── */

export interface ClosingSettings {
  /** Nothing dated on or before this day can be validated or cancelled any more. */
  closedUntil: string | null;
}
export const closingSettings = (tx: Tx = db) => getSetting<ClosingSettings>("closing", { closedUntil: null }, tx);

export function isClosed(date: string, tx: Tx = db) {
  const { closedUntil } = closingSettings(tx);
  return !!closedUntil && date <= closedUntil;
}

/** Refuses to post in (or take out of) a closed period. */
export function assertOpenPeriod(date: string, tx: Tx = db) {
  const { closedUntil } = closingSettings(tx);
  if (closedUntil && date <= closedUntil) {
    throw conflict(`La période est clôturée jusqu'au ${frDate(closedUntil)} : le document daté du ${frDate(date)} ne peut pas y être enregistré ou annulé.`);
  }
}

/** Date of something being recorded for good: not in the future, nor in a closed period. */
export function assertPostingDate(date: string, tx: Tx = db) {
  if (date > localToday()) throw conflict(`La date du ${frDate(date)} est dans le futur : corrigez-la avant d'enregistrer.`);
  assertOpenPeriod(date, tx);
}

export interface CompanySettings {
  name: string;
  legalName: string;
  matriculeFiscal: string;
  registreCommerce: string;
  address: string;
  city: string;
  postalCode: string;
  phone: string;
  email: string;
  website: string;
  bank: string;
  rib: string;
}

export const DEFAULT_COMPANY: CompanySettings = {
  name: "Ma Société",
  legalName: "",
  matriculeFiscal: "",
  registreCommerce: "",
  address: "",
  city: "Tunis",
  postalCode: "",
  phone: "",
  email: "",
  website: "",
  bank: "",
  rib: "",
};
