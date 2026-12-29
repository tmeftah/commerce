import { and, asc, desc, eq, inArray, ne } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { BANDS, BORDER_STYLES, CELL_FORMATS, coveredBy, isPrintKind, LIMITS, PAGE_RULES, PAPER, PRINT_FONTS, PRINT_KIND_IDS, PRINT_KINDS, type PrintKind, type PrintTemplate } from "@app/shared";
import { requirePerm } from "../../core/auth";
import { users } from "../../core/schema";
import { audit, nextVersion } from "../../core/services";
import { db, type Tx } from "../../db/client";
import { AppError, conflict, notFound, validationError } from "../../lib/errors";
import { body, idParam, zId, zStr } from "../../lib/http";
import type { ApiModule, AppEnv } from "../types";
import { printImages, printTemplates, printTemplateVersions } from "./schema";

const MANAGE = "printing.templates.manage";
const ENTITY = "printing.template";

/* ───────────────────────────── a template that can be trusted ───────────────────────────── */

const keys = <T extends object>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Couleur invalide.");
const border = z.strictObject({ w: z.union([z.literal(1), z.literal(2), z.literal(3)]), s: z.enum(BORDER_STYLES), c: color }).optional();
const flag = z.boolean().optional();
const mm = (max: number, min = 0) => z.number().min(min).max(max);
const style = z.strictObject({
  font: z.enum(keys(PRINT_FONTS)).optional(), size: mm(96, 3).optional(), b: flag, i: flag, u: flag, up: flag, color: color.optional(), fill: color.optional(),
  align: z.enum(["left", "center", "right", "justify"]).optional(), valign: z.enum(["top", "middle", "bottom"]).optional(), nowrap: flag, fmt: z.enum(keys(CELL_FORMATS)).optional(), noZero: flag,
  bt: border, br: border, bb: border, bl: border,
});
const cell = z.strictObject({ t: z.string().max(LIMITS.text).optional(), s: style.optional(), cs: z.number().int().min(1).max(LIMITS.cols).optional(), rs: z.number().int().min(1).max(LIMITS.rows).optional(), img: zId.optional() });
const row = z.strictObject({
  h: mm(400, 1), band: z.enum(keys(BANDS)), on: z.enum(keys(PAGE_RULES)).optional(), hideEmpty: flag, if: z.string().max(500).optional(), keep: flag, cells: z.array(cell.nullable()).max(LIMITS.cols),
});
const content = z.strictObject({
  v: z.literal(1),
  page: z.strictObject({ size: z.enum(keys(PAPER)), landscape: z.boolean(), margins: z.tuple([mm(80), mm(80), mm(80), mm(80)]) }),
  font: z.enum(keys(PRINT_FONTS)), size: mm(48, 4),
  cols: z.array(mm(400, 1)).min(1).max(LIMITS.cols), rows: z.array(row).min(1).max(LIMITS.rows), fill: flag,
  copies: z.array(z.string().trim().min(1).max(40)).max(LIMITS.copies),
}).superRefine((t, ctx) => {
  const wrong = (message: string) => ctx.addIssue({ code: "custom", path: ["content"], message });
  const seen = new Set<string>();
  for (const [r, x] of t.rows.entries()) {
    if (x.cells.length !== t.cols.length) return wrong(`La ligne ${r + 1} n'a pas autant de cellules que de colonnes.`);
    for (const [c, k] of x.cells.entries()) {
      if (!k) continue;
      if (seen.has(`${r}:${c}`) || r + (k.rs ?? 1) > t.rows.length || c + (k.cs ?? 1) > t.cols.length) return wrong("Des cellules fusionnées se chevauchent.");
      for (let y = r; y < r + (k.rs ?? 1); y++) for (let z = c; z < c + (k.cs ?? 1); z++) if (y !== r || z !== c) {
        if (seen.has(`${y}:${z}`)) return wrong("Des cellules fusionnées se chevauchent.");
        seen.add(`${y}:${z}`);
      }
    }
  }
  if (coveredBy(t as PrintTemplate).size !== seen.size) wrong("Des cellules fusionnées se chevauchent.");
});
const input = z.object({ name: zStr(80), content });

/* ───────────────────────────── templates ───────────────────────────── */

const summary = { id: printTemplates.id, kind: printTemplates.kind, name: printTemplates.name, isDefault: printTemplates.isDefault, updatedAt: printTemplates.updatedAt, updatedByName: users.name };
const load = (id: number, tx: Tx = db) => {
  const t = tx.select().from(printTemplates).where(eq(printTemplates.id, id)).get();
  if (!t) throw notFound("Modèle introuvable.");
  return t;
};
const kindOf = (k: string | undefined): PrintKind => {
  if (!isPrintKind(k)) throw notFound("Type de document inconnu.");
  return k;
};
/** Two templates of one kind with the same name could not be told apart when printing. */
function assertName(tx: Tx, kind: PrintKind, name: string, id = 0) {
  const same = tx.select({ name: printTemplates.name }).from(printTemplates).where(and(eq(printTemplates.kind, kind), ne(printTemplates.id, id))).all();
  const lower = name.toLocaleLowerCase("fr");
  if (same.some((x) => x.name.toLocaleLowerCase("fr") === lower)) throw validationError({ name: "Un autre modèle de ce document porte déjà ce nom." });
}
function assertImages(tx: Tx, t: PrintTemplate) {
  const wanted = new Set(t.rows.flatMap((r) => r.cells.flatMap((c) => (c?.img ? [c.img] : []))));
  if (!wanted.size) return;
  const known = new Set(tx.select({ id: printImages.id }).from(printImages).all().map((x) => x.id));
  if ([...wanted].some((id) => !known.has(id))) throw validationError({ content: "Une image du modèle n'existe plus : choisissez-en une autre." });
}
/** Keeps what a save is about to replace, and lets go of the oldest. */
function keepVersion(tx: Tx, t: typeof printTemplates.$inferSelect) {
  const of = eq(printTemplateVersions.templateId, t.id);
  tx.insert(printTemplateVersions).values({ templateId: t.id, name: t.name, content: t.content, savedBy: t.updatedBy, savedAt: t.updatedAt }).run();
  const old = tx.select({ id: printTemplateVersions.id }).from(printTemplateVersions).where(of).orderBy(desc(printTemplateVersions.id)).all().slice(LIMITS.versions);
  if (old.length) tx.delete(printTemplateVersions).where(inArray(printTemplateVersions.id, old.map((x) => x.id))).run();
}
/** An old version doesn't hold its images back: those deleted since leave their cell empty. */
function withoutLostImages(t: PrintTemplate, known: Set<number>) {
  let lostImages = 0;
  const rows = t.rows.map((r) => ({ ...r, cells: r.cells.map((c) => { if (!c?.img || known.has(c.img)) return c; lostImages++; const { img: _, ...rest } = c; return rest; }) }));
  return { content: lostImages ? { ...t, rows } : t, lostImages };
}
const label = (kind: PrintKind, name: string) => `${PRINT_KINDS[kind].label} — ${name}`;

const templates = new Hono<AppEnv>()
  // everyone prints, so everyone reads them
  .get("/", (c) => c.json({ items: db.select(summary).from(printTemplates).leftJoin(users, eq(users.id, printTemplates.updatedBy)).orderBy(asc(printTemplates.kind), asc(printTemplates.id)).all() }))
  .get("/:id", (c) => c.json(load(idParam(c))))
  /** The versions before the one in use, newest first. */
  .get("/:id/versions", requirePerm(MANAGE), (c) => {
    const { id } = load(idParam(c));
    const known = new Set(db.select({ id: printImages.id }).from(printImages).all().map((x) => x.id));
    const v = printTemplateVersions;
    const items = db.select({ id: v.id, name: v.name, content: v.content, savedAt: v.savedAt, savedByName: users.name }).from(v).leftJoin(users, eq(users.id, v.savedBy)).where(eq(v.templateId, id)).orderBy(desc(v.id)).all();
    return c.json({ items: items.map((x) => ({ ...x, ...withoutLostImages(x.content, known) })) });
  })
  .post("/", requirePerm(MANAGE), async (c) => {
    const x = await body(c, input.extend({ kind: z.enum(PRINT_KIND_IDS as [PrintKind, ...PrintKind[]]), isDefault: z.boolean().default(false) }));
    const user = c.get("user");
    const id = db.transaction((tx) => {
      assertName(tx, x.kind, x.name);
      assertImages(tx, x.content as PrintTemplate);
      if (x.isDefault) tx.update(printTemplates).set({ isDefault: false, updatedAt: printTemplates.updatedAt }).where(eq(printTemplates.kind, x.kind)).run();
      const { id } = tx.insert(printTemplates).values({ kind: x.kind, name: x.name, isDefault: x.isDefault, content: x.content as PrintTemplate, updatedBy: user.id }).returning({ id: printTemplates.id }).get();
      audit(user, "create", ENTITY, id, label(x.kind, x.name), undefined, tx);
      return id;
    });
    return c.json(load(id), 201);
  })
  .put("/:id", requirePerm(MANAGE), async (c) => {
    const id = idParam(c);
    const x = await body(c, input.extend({ updatedAt: z.string().nullish() }));
    const user = c.get("user");
    db.transaction((tx) => {
      const t = load(id, tx);
      if (x.updatedAt && new Date(x.updatedAt).getTime() !== t.updatedAt.getTime()) throw new AppError(409, "stale", "Ce modèle a été modifié entre-temps par quelqu'un d'autre. Rechargez-le avant de continuer.");
      assertName(tx, t.kind, x.name, id);
      assertImages(tx, x.content as PrintTemplate);
      // another name alone is not another version
      if (JSON.stringify(t.content) !== JSON.stringify(x.content)) keepVersion(tx, t);
      tx.update(printTemplates).set({ name: x.name, content: x.content as PrintTemplate, updatedBy: user.id, updatedAt: nextVersion(t.updatedAt) }).where(eq(printTemplates.id, id)).run();
      audit(user, "update", ENTITY, id, label(t.kind, x.name), undefined, tx);
    });
    return c.json(load(id));
  })
  .delete("/:id", requirePerm(MANAGE), (c) => {
    const t = load(idParam(c));
    db.transaction((tx) => {
      tx.delete(printTemplates).where(eq(printTemplates.id, t.id)).run();
      // kept in the log: a template takes time to make
      audit(c.get("user"), "delete", ENTITY, t.id, label(t.kind, t.name), { content: t.content }, tx);
    });
    return c.json({ ok: true });
  });

/* ───────────────────────────── images ───────────────────────────── */

/** From the first bytes, not from the name. No SVG: it can hold a script. */
function imageType(data: Buffer): string | null {
  if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return "image/jpeg";
  if (data.toString("latin1", 0, 4) === "RIFF" && data.toString("latin1", 8, 12) === "WEBP") return "image/webp";
  return null;
}

const images = new Hono<AppEnv>()
  .get("/", (c) => c.json({ items: db.select({ id: printImages.id, name: printImages.name, createdAt: printImages.createdAt }).from(printImages).orderBy(desc(printImages.id)).all() }))
  .get("/:id", (c) => {
    const x = db.select().from(printImages).where(eq(printImages.id, idParam(c))).get();
    if (!x) throw notFound("Image introuvable.");
    // an image never changes: another one gets another id
    return c.body(new Uint8Array(x.data), 200, { "Content-Type": x.mime, "Cache-Control": "private, max-age=31536000, immutable", "Content-Disposition": "inline" });
  })
  .post("/", requirePerm(MANAGE), async (c) => {
    const x = await body(c, z.object({ name: zStr(120), data: z.string().max(Math.ceil((LIMITS.imageBytes * 4) / 3) + 4, "Image trop lourde.").regex(/^[A-Za-z0-9+/]+={0,2}$/, "Image illisible.") }));
    const data = Buffer.from(x.data, "base64");
    const mime = imageType(data);
    if (!mime) throw validationError({ data: "Choisissez une image PNG, JPEG ou WebP." });
    const { id } = db.insert(printImages).values({ name: x.name, mime, data, createdBy: c.get("user").id }).returning({ id: printImages.id }).get();
    audit(c.get("user"), "create", "printing.image", id, x.name);
    return c.json({ id, name: x.name }, 201);
  })
  .delete("/:id", requirePerm(MANAGE), (c) => {
    const id = idParam(c);
    const used = db.select().from(printTemplates).all().find((t) => t.content.rows.some((r) => r.cells.some((k) => k?.img === id)));
    if (used) throw conflict(`Cette image est utilisée par le modèle « ${label(used.kind, used.name)} » : retirez-la d'abord.`);
    if (!db.delete(printImages).where(eq(printImages.id, id)).run().changes) throw notFound("Image introuvable.");
    audit(c.get("user"), "delete", "printing.image", id);
    return c.json({ ok: true });
  });

export const printingModule: ApiModule = {
  id: "printing",
  name: "Impression",
  description: "Modèles des documents imprimés : mise en page, logo, champs.",
  permissions: [{ key: MANAGE, label: "Créer et modifier les modèles d'impression", group: "Modèles" }],
  routes: () =>
    new Hono<AppEnv>()
      .route("/templates", templates)
      .route("/images", images)
      /** Which template prints a kind of document when nobody chooses. Null: the one that comes with the application. */
      .put("/defaults/:kind", requirePerm(MANAGE), async (c) => {
        const kind = kindOf(c.req.param("kind"));
        const { id } = await body(c, z.object({ id: zId.nullable() }));
        db.transaction((tx) => {
          const t = id ? load(id, tx) : null;
          if (t && t.kind !== kind) throw validationError({ id: "Ce modèle est celui d'un autre document." });
          tx.update(printTemplates).set({ isDefault: false, updatedAt: printTemplates.updatedAt }).where(eq(printTemplates.kind, kind)).run();
          if (t) tx.update(printTemplates).set({ isDefault: true, updatedAt: t.updatedAt }).where(eq(printTemplates.id, t.id)).run();
          audit(c.get("user"), "update", ENTITY, id, `${PRINT_KINDS[kind].label} — modèle par défaut : ${t?.name ?? "Classique"}`, undefined, tx);
        });
        return c.json({ ok: true });
      }),
};
