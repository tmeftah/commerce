import type { Context } from "hono";
import { z } from "zod";
import { badRequest, notFound, validationError } from "./errors";

/** Parses and validates a JSON body; throws a 422 with per-field messages. */
export async function body<T extends z.ZodType>(c: Context, schema: T): Promise<z.infer<T>> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw badRequest("Corps de requête JSON invalide.");
  }
  return parse(schema, raw);
}

export function parse<T extends z.ZodType>(schema: T, raw: unknown): z.infer<T> {
  const r = schema.safeParse(raw);
  if (!r.success) {
    const fields: Record<string, string> = {};
    for (const issue of r.error.issues) {
      const key = issue.path.join(".") || "_";
      fields[key] ??= issue.message;
    }
    throw validationError(fields);
  }
  return r.data;
}

/** The `updatedAt` the client had on screen, when it sends one (validation of a draft). */
export async function sentVersion(c: Context): Promise<string | null> {
  const raw = (await c.req.json().catch(() => null)) as { updatedAt?: unknown } | null;
  return typeof raw?.updatedAt === "string" ? raw.updatedAt : null;
}

export function idParam(c: Context, name = "id"): number {
  const n = Number(c.req.param(name));
  if (!Number.isSafeInteger(n) || n <= 0) throw notFound();
  return n;
}

/** A whole number from 1 up; anything else in the address counts as not given. */
export function queryInt(c: Context, name: string, fallback: number): number {
  const n = Math.trunc(Number(c.req.query(name)));
  return Number.isSafeInteger(n) && n > 0 ? n : fallback;
}

/** A part of the address that must have a form (a month, a year): otherwise there is no such page. */
export function pathParam<T>(c: Context, name: string, schema: z.ZodType<T>): T {
  const r = schema.safeParse(c.req.param(name));
  if (!r.success) throw notFound();
  return r.data;
}

export interface PageQuery {
  q: string;
  page: number;
  pageSize: number;
  offset: number;
}

export function pageQuery(c: Context, defaultSize = 50): PageQuery {
  const q = (c.req.query("q") ?? "").trim();
  const page = Math.min(1e9, queryInt(c, "page", 1));
  const pageSize = Math.min(500, queryInt(c, "pageSize", defaultSize));
  return { q, page, pageSize, offset: (page - 1) * pageSize };
}

/** `sums`: totals of the whole selection, not only of this page, by column of the list on screen. `sorts`: see sort.ts. */
export const paged = <T>(items: T[], total: number, p: PageQuery, sums?: Record<string, number>, sorts?: string[]) => ({
  items,
  total,
  page: p.page,
  pageSize: p.pageSize,
  ...(sums ? { sums } : {}),
  ...(sorts ? { sorts } : {}),
});

/* ---------- shared zod helpers (French messages) ---------- */

export const zStr = (max = 200) => z.string({ error: "Requis." }).trim().min(1, "Requis.").max(max, `${max} caractères max.`);
export const zOptStr = (max = 2000) =>
  z
    .string()
    .trim()
    .max(max, `${max} caractères max.`)
    .nullish()
    .transform((v) => (v ? v : null));
export const zId = z.number({ error: "Requis." }).int().positive();
export const zOptId = zId.nullish().transform((v) => v ?? null);
/** Drafts ticked in a list, to delete at once. */
export const draftsInput = z.object({ ids: z.array(zId).min(1, "Choisissez au moins un brouillon.").max(100) });
/** Integer in the smallest unit (millimes / thousandths / bp). */
export const zInt = (min = 0) => z.number({ error: "Nombre requis." }).int("Nombre entier requis.").min(min, `Minimum ${min}.`);
/** Quantity in thousandths: 10 million units at most. A barcode typed as a quantity is far above. */
export const MAX_QUANTITY = 10_000_000_000;
const TOO_MANY = "Quantité trop grande : est-ce un code-barres ?";
export const zQuantity = z.number({ error: "Quantité requise." }).int().min(-MAX_QUANTITY, TOO_MANY).max(MAX_QUANTITY, TOO_MANY);
/** Unit price of a document line, in millimes: 100 million DT at most. */
export const zUnitPrice = zInt().max(100_000_000_000, "Prix trop élevé.");
/** Total of a document, in millimes: 10 billion DT at most, so that sums stay exact. */
export function assertTotal(total: number) {
  if (total > 10_000_000_000_000) throw validationError({}, "Le total du document est anormalement élevé : vérifiez les quantités et les prix.");
}
/** A date that exists in the calendar (no 31 February) in a plausible year. */
const isRealDate = (s: string) => {
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s && s >= "2000" && s < "2100";
};
export const zDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date invalide (AAAA-MM-JJ).").refine(isRealDate, "Cette date n'existe pas.");
export const zOptDate = zDate.nullish().transform((v) => v ?? null);

export const frDate = (iso: string) => iso.split("-").reverse().join("/");

/** Today's date (YYYY-MM-DD) in the server's time zone (TZ, e.g. Africa/Tunis). */
export const localToday = () => new Date().toLocaleDateString("sv-SE");
