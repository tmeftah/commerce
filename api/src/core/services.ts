import { eq, sql } from "drizzle-orm";
import { db, type Tx } from "../db/client";
import type { AuthUser } from "../modules/types";
import { auditLog, sequences, settings } from "./schema";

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
