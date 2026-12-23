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

export function idParam(c: Context, name = "id"): number {
  const n = Number(c.req.param(name));
  if (!Number.isInteger(n) || n <= 0) throw notFound();
  return n;
}

export interface PageQuery {
  q: string;
  page: number;
  pageSize: number;
  offset: number;
}

export function pageQuery(c: Context, defaultSize = 50): PageQuery {
  const q = (c.req.query("q") ?? "").trim();
  const page = Math.max(1, Number(c.req.query("page") ?? 1) || 1);
  const pageSize = Math.min(500, Math.max(1, Number(c.req.query("pageSize") ?? defaultSize) || defaultSize));
  return { q, page, pageSize, offset: (page - 1) * pageSize };
}

export const paged = <T>(items: T[], total: number, p: PageQuery) => ({
  items,
  total,
  page: p.page,
  pageSize: p.pageSize,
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
/** Integer in the smallest unit (millimes / thousandths / bp). */
export const zInt = (min = 0) => z.number({ error: "Nombre requis." }).int("Nombre entier requis.").min(min, `Minimum ${min}.`);
export const zDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date invalide (AAAA-MM-JJ).");
export const zOptDate = zDate.nullish().transform((v) => v ?? null);

/** Today's date (YYYY-MM-DD) in the server's time zone (TZ, e.g. Africa/Tunis). */
export const localToday = () => new Date().toLocaleDateString("sv-SE");
