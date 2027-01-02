import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import {
  normalizeSearch, parseAmount, parseQty, parseRate, PRODUCT_IMPORT_FIELDS, type ImportJob, type ImportMode, type ImportPhase, type ImportResult, type ImportRowResult,
} from "@app/shared";
import { db, sqlite, type DB } from "../../db/client";
import { b, raw, type RawSql } from "../../db/raw";
import * as schema from "../../db/schema";
import { attributeValues, attributes, brands, categories, priceLists, suppliers, taxRates, units } from "./schema";
import { MAX_QUANTITY } from "../../lib/http";
import { rebuildProductSearch } from "./service";

export interface ImportRow {
  line: number;
  values: Record<string, string | number | boolean | null>;
}

export interface ImportOptions {
  mode: ImportMode;
  /** Create unknown categories, brands, suppliers and attributes instead of reporting an error. */
  createMissing: boolean;
  dryRun: boolean;
}

/** What the importing user may do; checked per row so the preview tells exactly what is refused. */
export interface ImportRights {
  create: boolean;
  edit: boolean;
  prices: boolean;
  costs: boolean;
  catalog: boolean;
  suppliers: boolean;
}

class RowError extends Error {}

/** As on a document line: 100 million DT at most. A barcode in a price column is far above. */
const MAX_PRICE = 100_000_000_000;

const norm = (s: string) => normalizeSearch(s);
const skuOf = (s: string) => s.trim().toUpperCase().replace(/\s+/g, "-");

/* ───────────────────────────── cell parsing ───────────────────────────── */

const text = (v: unknown): string => (v == null ? "" : String(v)).trim();

function money(v: unknown, label: string): number | null {
  if (v == null || text(v) === "") return null;
  const n = typeof v === "number" ? Math.round(v * 1000) : parseAmount(String(v));
  if (n == null || n < 0 || n > MAX_PRICE) throw new RowError(`${label} invalide : « ${text(v)} »`);
  return n;
}

function qty(v: unknown, label: string): number | null {
  if (v == null || text(v) === "") return null;
  const n = typeof v === "number" ? Math.round(v * 1000) : parseQty(String(v));
  if (n == null || n < 0 || n > MAX_QUANTITY) throw new RowError(`${label} invalide : « ${text(v)} »`);
  return n;
}

/** 19, "19 %", "19,0" or 0.19 → 1900 basis points. `fraction` = false: below 1, "0,5" could be 0,5 % or 50 %. */
function rate(v: unknown, label: string, fraction = true): number | null {
  if (v == null || text(v) === "") return null;
  let n = typeof v === "number" ? Math.round(v * 100) : parseRate(String(v));
  if (n == null || n < 0) throw new RowError(`${label} invalide : « ${text(v)} »`);
  if (n > 0 && n < 100 && !String(v).includes("%")) {
    if (!fraction) throw new RowError(`${label} ambiguë : « ${text(v)} ». Écrivez-la avec le signe %, dans une cellule au format Texte (0,5 % ou 50 %).`);
    n *= 100; // 0.19 → 19 %
  }
  if (n > 10000) throw new RowError(`${label} invalide : « ${text(v)} »`);
  return n;
}

/** A code Excel has shortened to 6,19E+12: its digits are lost. */
function code(v: unknown, label: string): string {
  const s = text(v);
  if (/^\d+(?:[.,]\d+)?E\+\d+$/i.test(s)) throw new RowError(`${label} abrégé par Excel : « ${s} ». Mettez la colonne au format Texte dans Excel, puis saisissez le code en entier.`);
  return s;
}

function int(v: unknown, label: string): number | null {
  if (v == null || text(v) === "") return null;
  const n = typeof v === "number" ? v : Number(text(v).replace(/\s/g, "").replace(",", "."));
  if (!Number.isFinite(n) || n < 0) throw new RowError(`${label} invalide : « ${text(v)} »`);
  return Math.round(n);
}

function bool(v: unknown, label: string): boolean | null {
  if (v == null || text(v) === "") return null;
  if (typeof v === "boolean") return v;
  const s = norm(text(v));
  if (["oui", "o", "yes", "y", "1", "x", "vrai", "true", "actif", "active"].includes(s)) return true;
  if (["non", "n", "no", "0", "faux", "false", "inactif", "inactive", "archive"].includes(s)) return false;
  throw new RowError(`${label} : « ${text(v)} » n'est ni oui ni non.`);
}

function productType(v: unknown): "stock" | "service" | "consumable" | null {
  if (v == null || text(v) === "") return null;
  const s = norm(text(v));
  if (["stock", "stocke", "article", "produit", "marchandise", "bien"].some((k) => s.startsWith(k))) return "stock";
  if (["service", "prestation", "main d oeuvre", "main d'oeuvre"].some((k) => s.startsWith(k))) return "service";
  if (s.startsWith("consom")) return "consumable";
  throw new RowError(`Type inconnu : « ${text(v)} » (stock, service ou consommable).`);
}

/* ───────────────────────────── reference data ───────────────────────────── */

/**
 * Looks up (and, when allowed, creates) categories, brands, units… with caches shared by all rows.
 * Only called while parsing rows, outside the per-product savepoints, so the caches never point
 * at rows that a failed product rolled back.
 */
class Refs {
  private cats: { id: number; name: string; parentId: number | null }[];
  private brands: Map<string, number>;
  private units: { id: number; name: string; symbol: string }[];
  private taxes: { id: number; rateBp: number; isDefault: boolean }[];
  private sups: { id: number; code: string; name: string }[];
  private attrs: Map<string, number>;
  private values = new Map<string, number>();
  readonly priceLists: Set<number>;
  created: ImportResult["created"] = { categories: [], brands: [], suppliers: [], attributes: [] };
  /** Ids of what this import created, in order, with its name in `created`. */
  private news: { kind: keyof ImportResult["created"] | "values"; id: number; label: string }[] = [];

  constructor(private tx: DB, private opts: ImportOptions, private rights: ImportRights) {
    this.cats = tx.select({ id: categories.id, name: categories.name, parentId: categories.parentId }).from(categories).all();
    this.brands = new Map(tx.select().from(brands).all().map((b) => [norm(b.name), b.id]));
    this.units = tx.select({ id: units.id, name: units.name, symbol: units.symbol }).from(units).all();
    this.taxes = tx.select({ id: taxRates.id, rateBp: taxRates.rateBp, isDefault: taxRates.isDefault }).from(taxRates).where(eq(taxRates.isActive, true)).all();
    this.sups = tx.select({ id: suppliers.id, code: suppliers.code, name: suppliers.name }).from(suppliers).all();
    this.attrs = new Map(tx.select().from(attributes).all().map((a) => [norm(a.name), a.id]));
    this.priceLists = new Set(tx.select({ id: priceLists.id }).from(priceLists).all().map((p) => p.id));
  }

  private canCreate(kind: "catalog" | "suppliers") {
    return this.opts.createMissing && (kind === "catalog" ? this.rights.catalog : this.rights.suppliers);
  }

  category(path: string): number {
    const parts = path.split(/\s*[>›]\s*/).map((p) => p.trim()).filter(Boolean);
    let parentId: number | null = null;
    for (const name of parts) {
      const hit = this.cats.find((c) => c.parentId === parentId && norm(c.name) === norm(name));
      if (hit) {
        parentId = hit.id;
        continue;
      }
      if (!this.canCreate("catalog")) throw new RowError(`Catégorie inconnue : « ${path} ».`);
      const id: number = this.tx.insert(categories).values({ name, parentId }).returning({ id: categories.id }).get().id;
      this.cats.push({ id, name, parentId });
      this.news.push({ kind: "categories", id, label: parts.slice(0, parts.indexOf(name) + 1).join(" › ") });
      parentId = id;
    }
    return parentId!;
  }

  brand(name: string): number {
    const hit = this.brands.get(norm(name));
    if (hit) return hit;
    if (!this.canCreate("catalog")) throw new RowError(`Marque inconnue : « ${name} ».`);
    const id = this.tx.insert(brands).values({ name }).returning({ id: brands.id }).get().id;
    this.brands.set(norm(name), id);
    this.news.push({ kind: "brands", id, label: name });
    return id;
  }

  unit(name: string): number {
    const n = norm(name);
    const hit = this.units.find((u) => norm(u.name) === n || norm(u.symbol) === n);
    if (!hit) throw new RowError(`Unité inconnue : « ${name} » (créez-la dans Paramètres → Catalogue).`);
    return hit.id;
  }

  tax(bp: number): number {
    const hit = this.taxes.find((t) => t.rateBp === bp);
    if (!hit) throw new RowError(`Aucun taux de TVA de ${bp / 100} % (Paramètres → Catalogue).`);
    return hit.id;
  }

  defaultTax(): number | null {
    return (this.taxes.find((t) => t.isDefault) ?? this.taxes[0])?.id ?? null;
  }

  supplier(ref: string): number {
    const hit = this.sups.find((s) => s.code.toUpperCase() === ref.toUpperCase()) ?? this.sups.find((s) => norm(s.name) === norm(ref));
    if (hit) return hit.id;
    if (!this.canCreate("suppliers")) throw new RowError(`Fournisseur inconnu : « ${ref} ».`);
    const max = this.sups.reduce((m, s) => Math.max(m, Number(/^F(\d+)$/i.exec(s.code)?.[1] ?? 0)), 0);
    const code = `F${String(max + 1).padStart(3, "0")}`;
    const id = this.tx.insert(suppliers).values({ code, name: ref, search: normalizeSearch(`${code} ${ref}`) }).returning({ id: suppliers.id }).get().id;
    this.sups.push({ id, code, name: ref });
    this.news.push({ kind: "suppliers", id, label: `${ref} (${code})` });
    return id;
  }

  attributeValue(attrName: string, value: string): { attributeId: number; valueId: number } {
    let attributeId = this.attrs.get(norm(attrName));
    if (!attributeId) {
      if (!this.canCreate("catalog")) throw new RowError(`Attribut inconnu : « ${attrName} ».`);
      attributeId = this.tx.insert(attributes).values({ name: attrName, position: this.attrs.size }).returning({ id: attributes.id }).get().id;
      this.attrs.set(norm(attrName), attributeId);
      this.news.push({ kind: "attributes", id: attributeId, label: attrName });
    }
    const key = `${attributeId}:${norm(value)}`;
    let valueId = this.values.get(key);
    if (!valueId) {
      const existing = this.tx.select({ id: attributeValues.id, value: attributeValues.value }).from(attributeValues).where(eq(attributeValues.attributeId, attributeId)).all();
      valueId = existing.find((e) => norm(e.value) === norm(value))?.id;
      if (!valueId) {
        if (!this.canCreate("catalog")) throw new RowError(`Valeur inconnue pour « ${attrName} » : « ${value} ».`);
        valueId = this.tx.insert(attributeValues).values({ attributeId, value, position: existing.length }).returning({ id: attributeValues.id }).get().id;
        this.news.push({ kind: "values", id: valueId, label: value });
      }
      this.values.set(key, valueId);
    }
    return { attributeId, valueId };
  }

  /** At the end: takes back what was created for rows that ended up in error, and says what stays. */
  settle(q: RawSql) {
    const unused: Record<(typeof this.news)[number]["kind"], [table: string, where: string]> = {
      categories: ["categories", "not exists (select 1 from products where category_id = t.id) and not exists (select 1 from categories c where c.parent_id = t.id)"],
      brands: ["brands", "not exists (select 1 from products where brand_id = t.id)"],
      suppliers: ["suppliers", "not exists (select 1 from product_suppliers where supplier_id = t.id)"],
      values: ["attribute_values", "not exists (select 1 from variant_attribute_values where attribute_value_id = t.id)"],
      attributes: ["attributes", "not exists (select 1 from product_attributes where attribute_id = t.id) and not exists (select 1 from attribute_values where attribute_id = t.id)"],
    };
    // last created first: a sub-category before its parent, the values before their attribute
    for (const { kind, id, label } of this.news.reverse()) {
      const [table, where] = unused[kind];
      const idle = q.get<{ id: number }>(`select t.id from ${table} t where t.id = ? and ${where}`, id);
      if (idle) q.run(`delete from ${table} where id = ?`, id);
      else if (kind !== "values") this.created[kind].unshift(label);
    }
  }
}

/* ───────────────────────────── one row ───────────────────────────── */

interface Parsed {
  line: number;
  sku: string;
  parentSku: string | null;
  product: Partial<{ name: string; description: string; type: "stock" | "service" | "consumable"; categoryId: number; brandId: number; unitId: number; taxRateId: number; fodec: boolean; tags: string[]; notes: string; isActive: boolean }>;
  variantName: string | null;
  weight: number | null;
  barcodes: string[];
  attrs: { attributeId: number; valueId: number; value: string }[];
  supplier: { supplierId: number; supplierSku: string | null; purchasePrice: number | null; discountBp: number | null; minQty: number | null; leadTimeDays: number | null } | null;
  prices: { priceListId: number; price: number }[];
}

function parseRow(row: ImportRow, refs: Refs, rights: ImportRights): Parsed {
  const v = row.values;
  const has = (k: string) => v[k] != null && text(v[k]) !== "";
  const sku = skuOf(code(v.sku, "Référence"));
  if (!sku) throw new RowError("Référence manquante.");
  if (sku.length > 64) throw new RowError("Référence trop longue (64 caractères max).");
  const p: Parsed["product"] = {};
  if (has("name")) p.name = long(v.name, "Désignation", 200);
  if (has("description")) p.description = long(v.description, "Description");
  const type = productType(v.type);
  if (type) p.type = type;
  if (has("category")) p.categoryId = refs.category(text(v.category));
  if (has("brand")) p.brandId = refs.brand(text(v.brand));
  if (has("unit")) p.unitId = refs.unit(text(v.unit));
  const tax = rate(v.tax, "TVA");
  if (tax != null) p.taxRateId = refs.tax(tax);
  const fodec = bool(v.fodec, "FODEC");
  if (fodec != null) p.fodec = fodec;
  if (has("tags")) p.tags = text(v.tags).split(/[,;]/).map((t) => t.trim().slice(0, 50)).filter(Boolean).slice(0, 30);
  if (has("notes")) p.notes = long(v.notes, "Notes");
  const active = bool(v.active, "Actif");
  if (active != null) p.isActive = active;

  const attrs = Object.keys(v)
    .filter((k) => k.startsWith("attr:") && has(k))
    .map((k) => ({ ...refs.attributeValue(k.slice(5).trim(), text(v[k])), value: text(v[k]) }));

  const supplierFields = ["supplierSku", "purchasePrice", "supplierDiscount", "supplierMinQty", "leadTime"].some(has);
  let supplier: Parsed["supplier"] = null;
  if (has("supplier") || supplierFields) {
    if (!rights.costs) throw new RowError("Vous n'avez pas le droit de modifier les fournisseurs et prix d'achat des articles.");
    if (!has("supplier")) throw new RowError("Fournisseur manquant pour le prix d'achat ou la référence fournisseur.");
    supplier = {
      supplierId: refs.supplier(text(v.supplier)),
      supplierSku: has("supplierSku") ? long(code(v.supplierSku, "Réf. fournisseur"), "Réf. fournisseur", 64) : null,
      purchasePrice: money(v.purchasePrice, "Prix d'achat"),
      discountBp: rate(v.supplierDiscount, "Remise fournisseur", false),
      minQty: qty(v.supplierMinQty, "Quantité minimum"),
      leadTimeDays: int(v.leadTime, "Délai"),
    };
  }

  const prices: Parsed["prices"] = [];
  for (const k of Object.keys(v).filter((k) => k.startsWith("price:") && has(k))) {
    if (!rights.prices) throw new RowError("Vous n'avez pas le droit de modifier les prix de vente.");
    const id = Number(k.slice(6));
    if (!refs.priceLists.has(id)) throw new RowError("Liste de prix inconnue.");
    prices.push({ priceListId: id, price: money(v[k], "Prix de vente")! });
  }

  return {
    line: row.line,
    sku,
    parentSku: has("parentSku") ? skuOf(code(v.parentSku, "Référence du modèle")) : null,
    product: p,
    variantName: has("variantName") ? long(v.variantName, "Désignation de la variante", 200) : null,
    weight: int(v.weight, "Poids"),
    barcodes: has("barcode") ? barcodesOf(v.barcode) : [],
    attrs,
    supplier,
    prices,
  };
}

/** Several codes in a cell, unless Excel has shortened the only one ("6,19E+12" has a comma too). */
function barcodesOf(v: unknown): string[] {
  const codes = [...new Set(code(v, "Code-barres").split(/[;,\s]+/).filter(Boolean))];
  for (const c of codes) if (code(c, "Code-barres").length > 64) throw new RowError(`Code-barres trop long : « ${c.slice(0, 20)}… » (64 caractères max).`);
  return codes;
}

/** As on the product sheet: too long is refused, never cut without a word. */
function long(v: unknown, label: string, max = 5000): string {
  const s = text(v);
  if (s.length > max) throw new RowError(`${label} : texte trop long (${max === 5000 ? "5 000" : max} caractères max).`);
  return s;
}

/* ───────────────────────────── one product (group of rows) ───────────────────────────── */

/** Product fields as columns, for partial updates. */
const PRODUCT_COLUMNS: Record<keyof Parsed["product"], [string, (v: never) => unknown]> = {
  name: ["name", (v: string) => v],
  description: ["description", (v: string) => v],
  type: ["type", (v: string) => v],
  categoryId: ["category_id", (v: number) => v],
  brandId: ["brand_id", (v: number) => v],
  unitId: ["unit_id", (v: number) => v],
  taxRateId: ["tax_rate_id", (v: number) => v],
  fodec: ["fodec", (v: boolean) => b(v)],
  tags: ["tags", (v: string[]) => JSON.stringify(v)],
  notes: ["notes", (v: string) => v],
  isActive: ["is_active", (v: boolean) => b(v)],
};

const PRODUCT_LABELS: Partial<Record<keyof Parsed["product"], string>> = Object.fromEntries(
  PRODUCT_IMPORT_FIELDS.map((f) => [({ category: "categoryId", brand: "brandId", unit: "unitId", tax: "taxRateId", active: "isActive" } as Record<string, string>)[f.key] ?? f.key, f.label]),
);

/** Reference of the product itself (of the model, when it has variants). */
const modelSku = (q: RawSql, productId: number) => q.get<{ sku: string }>("select sku from products where id = ?", productId)!.sku;

/** `update <table> set a = ?, b = ?, updated_at = ? where id = ?` for the given columns. */
function patch(q: RawSql, table: string, id: number, cols: [string, unknown][]) {
  if (!cols.length) return;
  q.run(`update ${table} set ${cols.map(([c]) => `${c} = ?`).join(", ")}, updated_at = ? where id = ?`, ...cols.map(([, v]) => v), Date.now(), id);
}

/**
 * Writes one product and its variants. Plain SQL with cached statements: this runs for every
 * product of the file, and building the queries through drizzle cost more than running them.
 */
function writeGroup(q: RawSql, key: string, rows: Parsed[], refs: Refs, opts: ImportOptions, rights: ImportRights): { action: "create" | "update" | "skip"; reason?: string }[] {
  const isGroup = rows.some((r) => r.parentSku);
  // find the product: by the model reference, else through the variant reference
  let productId = q.get<{ id: number }>("select id from products where sku = ?", key)?.id;
  if (productId == null && !isGroup) productId = q.get<{ productId: number }>("select product_id as productId from product_variants where sku = ?", rows[0].sku)?.productId;
  const exists = productId != null;
  if (exists && opts.mode === "create") return rows.map(() => ({ action: "skip", reason: "Référence existante, ignorée (mode création)." }));
  if (!exists && opts.mode === "update") return rows.map(() => ({ action: "skip", reason: "Référence inconnue, ignorée (mode mise à jour)." }));
  if (exists && !rights.edit) throw new RowError("Vous n'avez pas le droit de modifier les produits.");
  if (!exists && !rights.create) throw new RowError("Vous n'avez pas le droit de créer des produits.");

  // product-level fields: the first row that gives each one
  const fields: Parsed["product"] = {};
  for (const r of rows) for (const [k, val] of Object.entries(r.product)) if (!(k in fields)) (fields as Record<string, unknown>)[k] = val;

  const variantCount = () => q.get<{ n: number }>("select count(*) as n from product_variants where product_id = ?", productId)!.n;
  // « Actif » is said of the variant its row names, once the product has several
  const perVariant = isGroup || (exists && rows[0].sku !== modelSku(q, productId!) && variantCount() > 1);
  if (perVariant) delete fields.isActive;
  // a row that names one variant does not rename or move the others with it
  let ignored: string[] = [];
  if (perVariant && !isGroup) {
    const now = q.get<Record<string, unknown>>("select * from products where id = ?", productId)!;
    ignored = (Object.keys(fields) as (keyof Parsed["product"])[]).filter((k) => {
      const [col, conv] = PRODUCT_COLUMNS[k];
      return now[col] !== conv(fields[k] as never);
    }).map((k) => PRODUCT_LABELS[k]!);
    for (const k of Object.keys(fields)) delete (fields as Record<string, unknown>)[k];
  }

  const now = Date.now();
  if (productId == null) {
    if (!fields.name) throw new RowError("Désignation manquante pour créer le produit.");
    productId = q.insert(
      `insert into products (sku, name, description, type, category_id, brand_id, unit_id, tax_rate_id, fodec, has_variants, specs, tags, notes, is_active, search, created_at, updated_at)
       values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', ?, ?, ?, '', ?, ?)`,
      key, fields.name, fields.description ?? null, fields.type ?? "stock", fields.categoryId ?? null, fields.brandId ?? null, fields.unitId ?? null,
      fields.taxRateId ?? refs.defaultTax(), b(fields.fodec ?? false), b(isGroup), JSON.stringify(fields.tags ?? []), fields.notes ?? null,
      b(fields.isActive ?? true), now, now,
    );
  } else {
    patch(q, "products", productId, (Object.keys(fields) as (keyof Parsed["product"])[]).map((k) => {
      const [col, conv] = PRODUCT_COLUMNS[k];
      return [col, conv(fields[k] as never)];
    }));
  }

  const results: { action: "create" | "update"; reason?: string }[] = [];
  const attrIds = new Set<number>();
  for (const r of rows) {
    // variant: by reference; a simple product's single variant carries the product reference
    const existing = q.get<{ id: number; productId: number }>("select id, product_id as productId from product_variants where sku = ?", r.sku);
    if (existing && existing.productId !== productId) throw new RowError(`La référence ${r.sku} appartient déjà à un autre produit.`);
    // the reference of the product itself: its fields and common prices, never a new variant
    const model = exists && !existing && !r.parentSku && r.sku === key;
    const own = model ? q.all<{ id: number }>("select id from product_variants where product_id = ?", productId) : [];
    let variantId: number;
    const name = r.variantName ?? (r.attrs.length ? r.attrs.map((a) => a.value).join(" / ") : null);
    if (existing) {
      variantId = existing.id;
      const cols: [string, unknown][] = [];
      if (name) cols.push(["name", name]);
      if (r.weight != null) cols.push(["weight_grams", r.weight]);
      patch(q, "product_variants", variantId, cols);
      results.push({ action: "update", reason: ignored.length ? `${ignored.join(", ")} : commun à toutes les variantes, à changer sur la ligne du modèle (${modelSku(q, productId)}).` : undefined });
    } else if (own.length) {
      if (own.length > 1 && (r.barcodes.length || r.attrs.length || r.weight != null)) {
        throw new RowError(`${r.sku} est la référence du modèle, qui a ${own.length} variantes : donnez le code-barres, le poids et les attributs sur la ligne de chaque variante.`);
      }
      variantId = own[0].id;
      const kept = own.length > 1 && r.prices.length
        ? q.get<{ n: number }>(`select count(distinct pp.variant_id) as n from product_prices pp where pp.product_id = ? and pp.variant_id is not null and pp.price_list_id in (${r.prices.map(() => "?").join()})`, productId, ...r.prices.map((p) => p.priceListId))!.n
        : 0;
      results.push({ action: "update", reason: kept ? `Prix commun mis à jour ; ${kept} variante(s) gardent leur propre prix.` : undefined });
    } else {
      const count = variantCount();
      variantId = q.insert(
        `insert into product_variants (product_id, sku, name, is_default, is_active, weight_grams, position, search, created_at, updated_at)
         values (?, ?, ?, ?, 1, ?, ?, '', ?, ?)`,
        productId, r.sku, isGroup ? name : null, b(count === 0), r.weight, count, now, now,
      );
      if (count > 0) q.run("update products set has_variants = 1, updated_at = ? where id = ?", now, productId);
      results.push({ action: exists ? "update" : "create" });
    }
    if (perVariant && r.product.isActive != null) q.run("update product_variants set is_active = ?, updated_at = ? where id = ?", b(r.product.isActive), now, variantId);
    for (const { attributeId, valueId } of r.attrs) {
      attrIds.add(attributeId);
      // one value per attribute: replace the variant's previous value of that attribute
      q.run(
        "delete from variant_attribute_values where variant_id = ? and attribute_value_id in (select id from attribute_values where attribute_id = ?)",
        variantId, attributeId,
      );
      q.run("insert into variant_attribute_values (variant_id, attribute_value_id) values (?, ?)", variantId, valueId);
    }
    for (const code of r.barcodes) {
      const owner = q.get<{ variantId: number }>("select variant_id as variantId from product_barcodes where code = ?", code);
      if (owner && owner.variantId !== variantId) throw new RowError(`Le code-barres ${code} est déjà utilisé par un autre article.`);
      if (!owner) q.run("insert into product_barcodes (variant_id, code, kind) values (?, ?, ?)", variantId, code, /^\d{13}$/.test(code) ? "EAN13" : /^\d{8}$/.test(code) ? "EAN8" : "CODE128");
    }

    // supplier terms and prices go on the variant once the product has several
    const scopeVariant = !own.length && (isGroup || variantCount() > 1) ? variantId : null;
    if (r.supplier) {
      const s = r.supplier;
      const cur = q.get<{ id: number }>("select id from product_suppliers where product_id = ? and supplier_id = ? and variant_id is ?", productId, s.supplierId, scopeVariant);
      if (cur) {
        const cols: [string, unknown][] = [];
        if (s.supplierSku != null) cols.push(["supplier_sku", s.supplierSku]);
        if (s.purchasePrice != null) cols.push(["purchase_price", s.purchasePrice]);
        if (s.discountBp != null) cols.push(["discount_bp", s.discountBp]);
        if (s.minQty != null) cols.push(["min_qty", s.minQty]);
        if (s.leadTimeDays != null) cols.push(["lead_time_days", s.leadTimeDays]);
        patch(q, "product_suppliers", cur.id, cols);
      } else {
        const preferred = !q.get("select id from product_suppliers where product_id = ? and is_preferred = 1 limit 1", productId);
        q.run(
          `insert into product_suppliers (product_id, variant_id, supplier_id, supplier_sku, purchase_price, discount_bp, min_qty, lead_time_days, is_preferred, created_at, updated_at)
           values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          productId, scopeVariant, s.supplierId, s.supplierSku, s.purchasePrice ?? 0, s.discountBp ?? 0, s.minQty ?? 1000, s.leadTimeDays, b(preferred), now, now,
        );
      }
    }
    for (const pr of r.prices) {
      const cur = q.get<{ id: number }>(
        "select id from product_prices where product_id = ? and price_list_id = ? and min_qty = 0 and valid_from is null and valid_to is null and variant_id is ?",
        productId, pr.priceListId, scopeVariant,
      );
      if (cur) q.run("update product_prices set price = ?, updated_at = ? where id = ?", pr.price, now, cur.id);
      else q.run(
        "insert into product_prices (product_id, variant_id, price_list_id, price, min_qty, created_at, updated_at) values (?, ?, ?, ?, 0, ?, ?)",
        productId, scopeVariant, pr.priceListId, pr.price, now, now,
      );
    }
  }
  // a product is on sale as long as one of its variants is
  if (perVariant && rows.some((r) => r.product.isActive != null)) {
    q.run("update products set is_active = exists (select 1 from product_variants where product_id = products.id and is_active = 1) where id = ?", productId);
  }
  for (const attributeId of attrIds) {
    q.run("insert into product_attributes (product_id, attribute_id, position) values (?, ?, ?) on conflict do nothing", productId, attributeId, attributeId);
  }
  rebuildProductSearch(productId, q.conn);
  return results;
}

/* ───────────────────────────── entry point ───────────────────────────── */

export interface ImportProgress {
  phase: ImportPhase;
  done: number;
  total: number;
}

/** Work slices: each one is a transaction, then the event loop gets a turn. */
const SLICE_MS = 40;
const yieldToEventLoop = () => new Promise<void>((resolve) => setImmediate(resolve));

/**
 * Validates and imports rows, a slice at a time so the server keeps answering other requests,
 * reporting progress as it goes. Rows with errors are left out; every product is written in its
 * own savepoint, so a failing product never leaves half of itself behind.
 *
 * A dry run performs the very same import on a snapshot copy of the database, which is then
 * thrown away: the preview tells exactly what the import will do (duplicates, conflicts…).
 * A rollback cannot do that across slices, as other requests write in between.
 */
export async function importProducts(rows: ImportRow[], opts: ImportOptions, rights: ImportRights, onProgress?: (p: ImportProgress) => void): Promise<ImportResult> {
  if (!opts.dryRun) return importInto(sqlite, db, rows, opts, rights, onProgress);
  const file = path.join(os.tmpdir(), `commerce-import-${randomUUID()}.db`);
  try {
    await sqlite.backup(file);
    const conn = new Database(file);
    try {
      conn.pragma("journal_mode = MEMORY"); // savepoints still roll back; nothing to keep anyway
      conn.pragma("synchronous = OFF");
      conn.pragma("foreign_keys = ON");
      return await importInto(conn, drizzle(conn, { schema }), rows, opts, rights, onProgress);
    } finally {
      conn.close();
    }
  } finally {
    for (const f of [file, `${file}-wal`, `${file}-shm`, `${file}-journal`]) fs.rmSync(f, { force: true });
  }
}

async function importInto(conn: Database.Database, d: DB, rows: ImportRow[], opts: ImportOptions, rights: ImportRights, onProgress?: (p: ImportProgress) => void): Promise<ImportResult> {
  const q = raw(conn);
  const out = new Map<number, ImportRowResult>();
  const total = rows.length;
  /** Runs `step(i)` for i in [0, n) in timed slices, each one a transaction. */
  const sliced = async (phase: ImportPhase, n: number, step: (i: number) => void, weight: (i: number) => number = () => 1) => {
    let i = 0;
    let done = 0;
    onProgress?.({ phase, done, total });
    while (i < n) {
      const until = performance.now() + SLICE_MS;
      conn.transaction(() => {
        do {
          step(i);
          done += weight(i);
          i++;
        } while (i < n && performance.now() < until);
      })();
      onProgress?.({ phase, done, total });
      if (i < n) await yieldToEventLoop();
    }
  };

  // 1. parse every row; reference data (categories, brands…) is looked up or created here
  const refs = conn.transaction(() => new Refs(d, opts, rights))();
  const parsed: Parsed[] = [];
  await sliced("parse", rows.length, (i) => {
    const row = rows[i];
    try {
      const p = parseRow(row, refs, rights);
      parsed.push(p);
      out.set(row.line, { line: row.line, sku: p.sku, action: "skip", messages: [] });
    } catch (e) {
      out.set(row.line, { line: row.line, sku: skuOf(text(row.values.sku)), action: "error", messages: [message(e)] });
    }
  });

  // duplicated references in the file: keep the first
  const seen = new Map<string, number>();
  const unique = parsed.filter((p) => {
    const first = seen.get(p.sku);
    if (first != null) {
      out.set(p.line, { line: p.line, sku: p.sku, action: "error", messages: [`Référence en double dans le fichier (déjà ligne ${first}).`] });
      return false;
    }
    seen.set(p.sku, p.line);
    return true;
  });
  // group variants by model reference, keeping file order
  const byKey = new Map<string, Parsed[]>();
  for (const p of unique) {
    const key = p.parentSku ?? p.sku;
    const g = byKey.get(key);
    if (g) g.push(p);
    else byKey.set(key, [p]);
  }
  const groups = [...byKey];

  // 2. write, one savepoint per product
  const writeOne = conn.transaction((key: string, group: Parsed[]) => writeGroup(q, key, group, refs, opts, rights));
  await sliced("write", groups.length, (i) => {
    const [key, group] = groups[i];
    try {
      const res = writeOne(key, group);
      group.forEach((p, k) => {
        const r = res[k];
        out.set(p.line, { line: p.line, sku: p.sku, action: r.action, messages: r.reason ? [r.reason] : [] });
      });
    } catch (e) {
      for (const p of group) out.set(p.line, { line: p.line, sku: p.sku, action: "error", messages: [message(e)] });
    }
  }, (i) => groups[i][1].length);
  conn.transaction(() => refs.settle(q))();
  onProgress?.({ phase: "write", done: total, total });

  const list = rows.map((r) => out.get(r.line)!);
  const count = (a: ImportRowResult["action"]) => list.filter((r) => r.action === a).length;
  return {
    dryRun: opts.dryRun,
    summary: { create: count("create"), update: count("update"), skip: count("skip"), error: count("error") },
    rows: list,
    created: refs.created,
  };
}

/* ───────────────────────────── background jobs ───────────────────────────── */

interface Job extends ImportJob {
  userId: number;
  finished: Promise<void>;
}

const jobs = new Map<string, Job>();
const JOB_TTL_MS = 15 * 60_000;
/** Real imports run one after the other: their reference caches stay right. */
let writeQueue: Promise<void> = Promise.resolve();

/** Starts an import in the background. `onDone` runs once it has succeeded. */
export function startImportJob(userId: number, rows: ImportRow[], opts: ImportOptions, rights: ImportRights, onDone?: (r: ImportResult) => void): Job {
  const job = { id: randomUUID(), userId, status: "running", phase: "parse", done: 0, total: rows.length } as Job;
  const run = async () => {
    try {
      job.result = await importProducts(rows, opts, rights, (p) => Object.assign(job, p));
      job.status = "done";
      onDone?.(job.result);
    } catch (e) {
      console.error("product import:", e);
      job.status = "failed";
      job.error = "L'import a échoué : erreur inattendue du serveur.";
    }
    setTimeout(() => jobs.delete(job.id), JOB_TTL_MS).unref();
  };
  job.finished = opts.dryRun ? run() : (writeQueue = writeQueue.then(run));
  jobs.set(job.id, job);
  return job;
}

/** A job of this user, or undefined. */
export function getImportJob(id: string, userId: number): Job | undefined {
  const job = jobs.get(id);
  return job && job.userId === userId ? job : undefined;
}

export function jobView(job: Job): ImportJob {
  const { id, status, phase, done, total, result, error } = job;
  return { id, status, phase, done, total, result, error };
}

function message(e: unknown): string {
  if (e instanceof RowError) return e.message;
  const m = e instanceof Error ? e.message : String(e);
  if (/UNIQUE constraint failed: products\.sku/.test(m)) return "Cette référence de modèle est déjà utilisée.";
  if (/UNIQUE constraint failed: product_variants\.sku/.test(m)) return "Référence déjà utilisée par une autre variante.";
  if (/UNIQUE constraint failed: product_barcodes\.code/.test(m)) return "Code-barres déjà utilisé.";
  console.error("product import:", e);
  return "Erreur inattendue sur cette ligne.";
}
