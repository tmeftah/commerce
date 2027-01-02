import { and, asc, count, desc, eq, inArray, or, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { DOCUMENT_TYPES, NO_WITHHOLDING, normalizeSearch, PURCHASE_TYPES, tejOperation } from "@app/shared";
import { can, requirePerm } from "../../core/auth";
import { audit } from "../../core/services";
import { db, type Tx } from "../../db/client";
import { raw } from "../../db/raw";
import { nextCode } from "../../lib/codes";
import { crud } from "../../lib/crud";
import { conflict, fromSqliteError, notFound } from "../../lib/errors";
import { body, idParam, localToday, pageQuery, paged, queryInt, zDate, zInt, zOptId, zOptStr, zStr } from "../../lib/http";
import { escapeLike } from "../../lib/search";
import { byText, sorting } from "../../lib/sort";
import type { ApiModule, AppEnv } from "../types";
import {
  attributeValues, attributes, barcodes, brands, categories, priceLists, products, suppliers, taxRates, units, variants,
} from "./schema";
import { bestCost, currentPromotions, defaultPriceListId, loadProduct, priceChanges, publicPrice, rebuildProductSearch, resolvePrice, saveProduct, searchWords, unitCosts, variantUsage } from "./service";
import { importInput, productInput, resolvePricesInput, unitCostsInput } from "./validation";
import { productsFacts } from "./ask";
import { getImportJob, jobView, startImportJob } from "./import";
import { seedProducts, seedProductsDemo } from "./seed";
import { runHook } from "../hooks";

export const PP = {
  view: "products.items.view",
  create: "products.items.create",
  edit: "products.items.edit",
  archive: "products.items.archive",
  costs: "products.costs.view",
  prices: "products.prices.manage",
  suppliersView: "products.suppliers.view",
  suppliersManage: "products.suppliers.manage",
  catalog: "products.catalog.manage",
};

/** Deleting any of these would silently blank or erase data elsewhere. */
function refuseInUse(what: string, uses: [n: number, one: string, many: string][], advice: string) {
  const found = uses.filter(([n]) => n).map(([n, one, many]) => `${n} ${n > 1 ? many : one}`);
  if (found.length) throw conflict(`${what} : ${found.join(", ")}. ${advice}`);
}
const rows = (query: string, id: number) => raw().get<{ n: number }>(`select count(*) as n from ${query}`, id)!.n;

function refusePriceListInUse(id: number) {
  const list = db.select().from(priceLists).where(eq(priceLists.id, id)).get();
  if (list?.isDefault) throw conflict("C'est la liste par défaut : choisissez-en d'abord une autre.");
  refuseInUse("Cette liste est utilisée", [
    [rows("product_prices where price_list_id = ?", id), "prix saisi", "prix saisis"],
    [rows("customers where price_list_id = ?", id), "client", "clients"],
    [rows("price_lists where base_list_id = ?", id), "liste calculée depuis celle-ci", "listes calculées depuis celle-ci"],
  ], "La supprimer effacerait ces données. Pour ne plus la proposer, décochez « Active ».");
}
const refuseIfOnProducts = (column: "unit_id" | "brand_id" | "category_id", what: string) => (id: number) =>
  refuseInUse(what, [[rows(`products where ${column} = ?`, id), "produit", "produits"]], "Choisissez-en d'abord un autre sur ces produits.");

/* ───────────────────────────── products ───────────────────────────── */

const itemsRoutes = new Hono<AppEnv>()
  .get("/", requirePerm(PP.view), (c) => {
    const user = c.get("user");
    const p = pageQuery(c);
    const qs = c.req.query();
    const categoryId = Number(qs.categoryId) || null;
    const listId = Number(qs.priceListId) || defaultPriceListId();
    const onPromo = qs.promo === "true" ? [...(listId ? currentPromotions(listId) : new Map<number, unknown>()).keys()] : null;
    const where = and(
      onPromo ? sql`${products.id} in (select value from json_each(${JSON.stringify(onPromo)}))` : undefined,
      searchWords(products.search, p.q),
      qs.active === "all" ? undefined : eq(products.isActive, qs.active !== "false"),
      categoryId
        ? sql`${products.categoryId} in (with recursive t(id) as (select ${categoryId} union all select c.id from categories c join t on c.parent_id = t.id) select id from t)`
        : undefined,
      Number(qs.brandId) ? eq(products.brandId, Number(qs.brandId)) : undefined,
      Number(qs.supplierId)
        ? sql`exists (select 1 from product_suppliers ps where ps.product_id = ${products.id} and ps.supplier_id = ${Number(qs.supplierId)})`
        : undefined,
      qs.type ? eq(products.type, qs.type as "stock") : undefined,
    );
    // not by price, cost or margin: they are worked out product by product, too slow for a whole catalogue
    const order = sorting(qs.sort, {
      sku: byText(products.sku), name: byText(products.name), category: byText(categories.name), brand: byText(brands.name), tva: taxRates.rateBp,
    }, [asc(products.name), asc(products.id)]);
    const rows = db
      .select({
        id: products.id, sku: products.sku, name: products.name, type: products.type, isActive: products.isActive,
        hasVariants: products.hasVariants, updatedAt: products.updatedAt,
        category: categories.name, brand: brands.name, unit: units.symbol, taxBp: taxRates.rateBp,
        variantCount: sql<number>`(select count(*) from product_variants v where v.product_id = ${products.id})`,
        supplierCount: sql<number>`(select count(distinct supplier_id) from product_suppliers ps where ps.product_id = ${products.id})`,
        defaultVariantId: sql<number>`(select id from product_variants v where v.product_id = ${products.id} order by v.is_default desc, v.position limit 1)`,
      })
      .from(products)
      .leftJoin(categories, eq(categories.id, products.categoryId))
      .leftJoin(brands, eq(brands.id, products.brandId))
      .leftJoin(units, eq(units.id, products.unitId))
      .leftJoin(taxRates, eq(taxRates.id, products.taxRateId))
      .where(where)
      .orderBy(...order.orderBy)
      .limit(p.pageSize)
      .offset(p.offset)
      .all();
    const total = db.select({ n: count() }).from(products).where(where).get()!.n;
    const costs = can(user, PP.costs);
    const promos = listId ? currentPromotions(listId, rows.map((r) => r.id)) : null;
    const items = rows.map((r) => {
      const price = listId && r.defaultVariantId ? resolvePrice(r.defaultVariantId, listId) : null;
      return {
        ...r,
        priceHt: price?.ht ?? null,
        priceTtc: price?.ttc ?? null,
        promo: promos?.get(r.id) ?? null,
        cost: costs && r.defaultVariantId ? bestCost(r.defaultVariantId, r.id) : undefined,
      };
    });
    return c.json({ ...paged(items, total, p, undefined, order.sorts), priceListId: listId });
  })
  .get("/:id", requirePerm(PP.view), (c) => {
    const p = loadProduct(idParam(c), { costs: can(c.get("user"), PP.costs) });
    if (!p) throw notFound("Produit introuvable.");
    return c.json(p);
  })
  .post("/", requirePerm(PP.create), async (c) => {
    const user = c.get("user");
    const input = await body(c, productInput);
    if (!can(user, PP.costs)) input.suppliers = undefined;
    if (!can(user, PP.prices)) input.prices = undefined;
    try {
      const id = db.transaction((tx) => {
        const id = saveProduct(tx, input);
        audit(user, "create", "products.product", id, `${input.sku} · ${input.name}`, undefined, tx);
        return id;
      });
      return c.json(loadProduct(id, { costs: can(user, PP.costs) }), 201);
    } catch (e) {
      throw fromSqliteError(e) ?? e;
    }
  })
  .put("/:id", requirePerm(PP.edit), async (c) => {
    const user = c.get("user");
    const id = idParam(c);
    const input = await body(c, productInput);
    if (!can(user, PP.costs)) input.suppliers = undefined;
    if (!can(user, PP.prices)) input.prices = undefined;
    // archiving has its own right: without it, the article stays as it is
    if (!can(user, PP.archive)) input.isActive = db.select({ on: products.isActive }).from(products).where(eq(products.id, id)).get()?.on ?? true;
    try {
      db.transaction((tx) => {
        const before = priceChanges(id, tx);
        saveProduct(tx, input, id);
        const changed = before();
        audit(user, "update", "products.product", id, [`${input.sku} · ${input.name}`, ...changed.slice(0, 3), ...(changed.length > 3 ? [`et ${changed.length - 3} autres prix`] : [])].join(" · "), changed.length ? { prices: changed } : undefined, tx);
      });
    } catch (e) {
      throw fromSqliteError(e) ?? e;
    }
    return c.json(loadProduct(id, { costs: can(user, PP.costs) }));
  })
  .post("/:id/archive", requirePerm(PP.archive), async (c) => {
    const id = idParam(c);
    const { active } = await body(c, z.object({ active: z.boolean() }));
    const r = db.update(products).set({ isActive: active }).where(eq(products.id, id)).returning({ sku: products.sku, name: products.name }).get();
    if (!r) throw notFound();
    audit(c.get("user"), active ? "restore" : "archive", "products.product", id, `${r.sku} · ${r.name}`);
    return c.json({ ok: true });
  })
  .delete("/:id", requirePerm(PP.archive), (c) => {
    const id = idParam(c);
    // documents would lose the link to their article: once used, it can only be archived
    const ids = db.select({ id: variants.id }).from(variants).where(eq(variants.productId, id)).all().map((v) => v.id);
    if (variantUsage(ids)) throw conflict("Ce produit est utilisé dans des documents : archivez-le plutôt.");
    let gone: { sku: string; name: string } | undefined;
    try {
      gone = db.delete(products).where(eq(products.id, id)).returning({ sku: products.sku, name: products.name }).get();
    } catch (e) {
      throw fromSqliteError(e) ? conflict("Ce produit est utilisé dans des documents : archivez-le plutôt.") : e;
    }
    if (!gone) throw notFound();
    audit(c.get("user"), "delete", "products.product", id, `${gone.sku} · ${gone.name}`);
    return c.json({ ok: true });
  });

/* ───────────────── lookup (used by document line entry) ───────────────── */

const lookupRoutes = new Hono<AppEnv>().get("/", requirePerm(PP.view, "sales.documents.create"), (c) => {
  const q = (c.req.query("q") ?? "").trim();
  const limit = Math.min(50, queryInt(c, "limit", 15));
  const priceListId = Number(c.req.query("priceListId")) || defaultPriceListId();
  const qty = queryInt(c, "qty", 1000);
  const date = zDate.safeParse(c.req.query("date")).data; // the document's date; default today
  const base = db
    .select({
      variantId: variants.id, productId: products.id, sku: variants.sku, productName: products.name, variantName: variants.name,
      hasVariants: products.hasVariants, unit: units.symbol, allowDecimal: units.allowDecimal, taxBp: taxRates.rateBp, fodec: products.fodec,
      type: products.type,
    })
    .from(variants)
    .innerJoin(products, eq(products.id, variants.productId))
    .leftJoin(units, eq(units.id, products.unitId))
    .leftJoin(taxRates, eq(taxRates.id, products.taxRateId));

  // exact barcode / sku hit first (scanner input)
  let rows = q
    ? base
        .where(
          and(
            eq(variants.isActive, true),
            or(eq(variants.sku, q.toUpperCase()), sql`${variants.id} in (select variant_id from product_barcodes where code = ${q})`),
          ),
        )
        .limit(limit)
        .all()
    : [];
  const exact = rows.length > 0;
  if (!exact) {
    const text = escapeLike(normalizeSearch(q));
    const words = text.split(" ").filter(Boolean);
    // "vis": the screws (name or reference starting with it) before the "haute visibilité" vests
    const spaced = sql`' ' || replace(${variants.search}, '-', ' ')`;
    const rank = sql`case
      when ${variants.sku} like ${text + "%"} escape '\\' or ${products.name} like ${text + "%"} escape '\\' or ${products.name} like ${escapeLike(q) + "%"} escape '\\' then 0
      when ${words.length ? and(...words.map((w) => sql`${spaced} like ${"% " + w.replace(/-/g, " ") + "%"} escape '\\'`)) : sql`1`} then 1
      else 2 end`;
    rows = base
      .where(
        and(
          eq(products.isActive, true),
          eq(variants.isActive, true),
          searchWords(variants.search, q),
        ),
      )
      .orderBy(rank, asc(products.name), asc(variants.position))
      .limit(limit)
      .all();
  }
  // other modules may add fields per variant (e.g. stock levels)
  const extra = runHook("products.lookup", rows.map((r) => r.variantId), { query: c.req.query(), user: c.get("user") });
  const items = rows.map((r) => {
    const price = priceListId ? resolvePrice(r.variantId, priceListId, qty, date) : null;
    return {
      ...Object.assign({}, ...extra.map((m) => m.get(r.variantId) ?? {})),
      ...r,
      label: r.hasVariants && r.variantName ? `${r.productName} — ${r.variantName}` : r.productName,
      taxBp: r.taxBp ?? 0,
      priceHt: price?.ht ?? null,
      priceTtc: price?.ttc ?? null,
      regularHt: price?.regularHt ?? null,
    };
  });
  return c.json({ items, exact, priceListId });
});

/* ───────────────────────────── suppliers ───────────────────────────── */

const isBirthDate = (s: string) => /^(19|20)\d{2}-\d{2}-\d{2}$/.test(s) && s < localToday() && new Date(`${s}T00:00:00Z`).toJSON()?.slice(0, 10) === s;
/** What the tax office wants to know of a supplier. The accountant may fill it in without managing suppliers. */
export const supplierFiscalFields = {
  matriculeFiscal: zOptStr(32),
  phone: zOptStr(50),
  email: zOptStr(200),
  address: zOptStr(500),
  city: zOptStr(100),
  withholdingCode: zOptStr(20).refine((c) => !c || c === NO_WITHHOLDING || !!tejOperation(c), "Retenue inconnue."),
  taxCategory: z.enum(["PM", "PP", ""]).nullish().transform((v) => v || null),
  cin: zOptStr(20).refine((v) => !v || /^\d{8}$/.test(v), "8 chiffres."),
  birthDate: zOptStr(10).refine((v) => !v || isBirthDate(v), "Date invalide."),
};
const supplierInput = z.object({
  code: zStr(32).transform((s) => s.toUpperCase()),
  name: zStr(200),
  contactName: zOptStr(100),
  ...supplierFiscalFields,
  paymentTermsDays: zInt().default(0),
  notes: zOptStr(5000),
  isActive: z.boolean().default(true),
});

type SupplierWords = { [K in "code" | "name" | "contactName" | "city" | "matriculeFiscal" | "phone"]?: string | null };
export const supplierSearch = (s: SupplierWords) => normalizeSearch([s.code, s.name, s.contactName, s.city, s.matriculeFiscal, s.phone].join(" "));

const suppliersRoutes = new Hono<AppEnv>()
  .get("/", requirePerm(PP.suppliersView, PP.suppliersManage, PP.costs), (c) => {
    const p = pageQuery(c);
    const where = and(searchWords(suppliers.search, p.q), c.req.query("active") === "all" ? undefined : eq(suppliers.isActive, true));
    // written out: in a select on one table, `${suppliers.id}` becomes a bare "id", which the subquery takes for its own
    const productCount = sql<number>`(select count(distinct product_id) from product_suppliers where supplier_id = suppliers.id)`;
    const order = sorting(c.req.query("sort"), {
      code: byText(suppliers.code), name: byText(suppliers.name), city: byText(suppliers.city), phone: byText(suppliers.phone), mf: byText(suppliers.matriculeFiscal), products: productCount,
    }, [asc(suppliers.name), asc(suppliers.id)]);
    const items = db
      .select({
        id: suppliers.id, code: suppliers.code, name: suppliers.name, city: suppliers.city, phone: suppliers.phone,
        email: suppliers.email, matriculeFiscal: suppliers.matriculeFiscal, isActive: suppliers.isActive,
        productCount,
      })
      .from(suppliers).where(where).orderBy(...order.orderBy).limit(p.pageSize).offset(p.offset).all();
    const total = db.select({ n: count() }).from(suppliers).where(where).get()!.n;
    return c.json(paged(items, total, p, undefined, order.sorts));
  })
  .get("/next-code", requirePerm(PP.suppliersManage), (c) =>
    c.json({ code: nextCode("F", db.select({ code: suppliers.code }).from(suppliers).all().map((r) => r.code), 3) }))
  .route(
    "/",
    crud({
      table: suppliers,
      entity: "products.supplier",
      input: supplierInput,
      viewPerm: [PP.suppliersView, PP.costs],
      managePerm: PP.suppliersManage,
      label: (r) => `${r.code} · ${r.name}`,
      toRow: (i) => ({ ...i, search: supplierSearch(i) }),
    }),
  );

/* ───────────────────────────── catalog ───────────────────────────── */

const taxInput = z.object({
  name: zStr(50),
  rateBp: zInt().max(10000),
  isDefault: z.boolean().default(false),
  isActive: z.boolean().default(true),
});
const unitInput = z.object({ name: zStr(50), symbol: zStr(10), allowDecimal: z.boolean().default(false) });
const brandInput = z.object({ name: zStr(100) });
const categoryInput = z.object({ name: zStr(100), parentId: zOptId, code: zOptStr(32) });
const attributeInput = z.object({
  name: zStr(50),
  position: zInt().default(0),
  values: z.array(z.object({ id: z.number().int().optional(), value: zStr(100) })).default([]),
});
const priceListInput = z
  .object({
    name: zStr(80),
    code: zStr(20).transform((s) => s.toUpperCase()),
    pricesIncludeTax: z.boolean().default(false),
    basis: z.enum(["manual", "list", "cost"]).default("manual"),
    baseListId: zOptId,
    adjustmentBp: z.number().int().min(-10000).max(100000).default(0),
    floorAtCost: z.boolean().default(true),
    floorMarginBp: z.number().int().min(0).max(100000).default(0),
    isDefault: z.boolean().default(false),
    isActive: z.boolean().default(true),
    position: zInt().default(0),
  })
  .refine((v) => v.basis !== "list" || v.baseListId, { message: "Choisissez la liste de base.", path: ["baseListId"] })
  .refine((v) => v.basis !== "cost" || v.adjustmentBp >= 0, {
    message: "Sur le coût d'achat, l'ajustement ne peut pas être négatif : tous les articles seraient vendus à perte.",
    path: ["adjustmentBp"],
  });

/** Ensures only one row carries isDefault. */
const singleDefault = (table: typeof taxRates | typeof priceLists) => (tx: any, id: number, input: { isDefault: boolean }) => {
  if (input.isDefault) tx.update(table).set({ isDefault: false }).where(sql`${table.id} <> ${id}`).run();
};

function loadAttribute(id: number) {
  const a = db.select().from(attributes).where(eq(attributes.id, id)).get();
  if (!a) return null;
  const values = db.select().from(attributeValues).where(eq(attributeValues.attributeId, id)).orderBy(asc(attributeValues.position)).all();
  return { ...a, values };
}

/** The search text of the products holds the name of their brand and category. */
function renameInSearch(tx: Tx, column: "brand_id" | "category_id", id: number) {
  for (const p of tx.all<{ id: number }>(sql`select id from products where ${sql.identifier(column)} = ${id}`)) rebuildProductSearch(p.id, undefined, false);
}

/** Whoever opens a sales or purchase document, or a client's card. */
const DOCUMENT_PERMS = [
  "sales.customers.view",
  ...DOCUMENT_TYPES.flatMap((t) => [`sales.${t}.view`, `sales.${t}.edit`]),
  ...PURCHASE_TYPES.flatMap((t) => [`purchases.${t}.view`, `purchases.${t}.edit`]),
];

const catalogRoutes = new Hono<AppEnv>()
  /** Everything a product form needs, in one request. Document screens need it too (TVA, units, price lists). */
  .get("/options", requirePerm(PP.view, ...DOCUMENT_PERMS), (c) => {
    const user = c.get("user");
    const attrs = db.select().from(attributes).orderBy(asc(attributes.position), asc(attributes.name)).all();
    const vals = db.select().from(attributeValues).orderBy(asc(attributeValues.position), asc(attributeValues.id)).all();
    return c.json({
      categories: db.select().from(categories).orderBy(asc(categories.name)).all(),
      brands: db.select().from(brands).orderBy(asc(brands.name)).all(),
      units: db.select().from(units).orderBy(asc(units.name)).all(),
      taxRates: db.select().from(taxRates).where(eq(taxRates.isActive, true)).orderBy(asc(taxRates.rateBp)).all(),
      attributes: attrs.map((a) => ({ ...a, values: vals.filter((v) => v.attributeId === a.id) })),
      priceLists: db.select().from(priceLists).where(eq(priceLists.isActive, true)).orderBy(desc(priceLists.isDefault), asc(priceLists.position), asc(priceLists.name)).all()
        // price − margin = cost: how a list is calculated is for those who may see costs
        .map((l) => (can(user, PP.costs) || can(user, PP.catalog) ? l : { ...l, basis: null, baseListId: null, adjustmentBp: null, floorAtCost: null, floorMarginBp: null })),
      suppliers: can(user, PP.costs)
        ? db.select({ id: suppliers.id, code: suppliers.code, name: suppliers.name }).from(suppliers).where(eq(suppliers.isActive, true)).orderBy(asc(suppliers.name)).all()
        : [],
    });
  })
  .route("/tax-rates", crud({
    table: taxRates, entity: "products.tax_rate", input: taxInput, viewPerm: PP.view, managePerm: PP.catalog,
    orderBy: [taxRates.rateBp], label: (r) => r.name, afterWrite: singleDefault(taxRates),
  }))
  .route("/units", crud({
    beforeDelete: refuseIfOnProducts("unit_id", "Cette unité est utilisée"),
    table: units, entity: "products.unit", input: unitInput, viewPerm: PP.view, managePerm: PP.catalog,
    orderBy: [units.name], searchColumns: [units.name, units.symbol], label: (r) => r.name,
  }))
  .route("/brands", crud({
    beforeDelete: refuseIfOnProducts("brand_id", "Cette marque est utilisée"),
    table: brands, entity: "products.brand", input: brandInput, viewPerm: PP.view, managePerm: PP.catalog,
    orderBy: [brands.name], searchColumns: [brands.name], label: (r) => r.name, afterWrite: (tx, id) => renameInSearch(tx, "brand_id", id),
  }))
  .route("/categories", crud({
    beforeDelete: refuseIfOnProducts("category_id", "Cette catégorie est utilisée"),
    table: categories, entity: "products.category", input: categoryInput, viewPerm: PP.view, managePerm: PP.catalog,
    orderBy: [categories.name], searchColumns: [categories.name, categories.code], label: (r) => r.name,
    afterWrite: (tx, id, input) => {
      // forbid cycles: walk up from the new parent
      let cur = input.parentId;
      for (let i = 0; cur && i < 50; i++) {
        if (cur === id) throw conflict("Une catégorie ne peut pas être son propre parent.", { parentId: "Boucle détectée." });
        cur = tx.select({ p: categories.parentId }).from(categories).where(eq(categories.id, cur)).get()?.p ?? null;
      }
      renameInSearch(tx, "category_id", id);
    },
  }))
  .route("/attributes", crud({
    table: attributes, entity: "products.attribute", input: attributeInput, viewPerm: PP.view, managePerm: PP.catalog,
    orderBy: [attributes.position, attributes.name], label: (r) => r.name,
    toRow: ({ values, ...row }) => row,
    load: loadAttribute,
    withAll: true,
    afterWrite: (tx, id, input) => {
      const existing = tx.select().from(attributeValues).where(eq(attributeValues.attributeId, id)).all();
      const keep = new Set<number>();
      input.values.forEach((v, position) => {
        const match = existing.find((e) => e.id === v.id) ?? existing.find((e) => e.value.toLowerCase() === v.value.toLowerCase());
        if (match) {
          tx.update(attributeValues).set({ value: v.value, position }).where(eq(attributeValues.id, match.id)).run();
          keep.add(match.id);
        } else {
          keep.add(tx.insert(attributeValues).values({ attributeId: id, value: v.value, position }).returning({ id: attributeValues.id }).get().id);
        }
      });
      const removed = existing.filter((e) => !keep.has(e.id)).map((e) => e.id);
      if (removed.length) {
        try {
          tx.delete(attributeValues).where(inArray(attributeValues.id, removed)).run();
        } catch {
          throw conflict("Certaines valeurs sont utilisées par des variantes et ne peuvent pas être supprimées.", { values: "Valeur utilisée." });
        }
      }
    },
  }))
  .route("/price-lists", crud({
    beforeDelete: refusePriceListInUse,
    table: priceLists, entity: "products.price_list", input: priceListInput, viewPerm: PP.costs, managePerm: PP.catalog,
    orderBy: [priceLists.position, priceLists.name], label: (r) => r.name,
    afterWrite: (tx, id, input) => {
      singleDefault(priceLists)(tx, id, input);
      // lists calculated from one another in a circle would give no price at all
      let cur = input.basis === "list" ? input.baseListId : null;
      for (let i = 0; cur && i < 50; i++) {
        if (cur === id) throw conflict("Cette liste se calculerait depuis elle-même : choisissez une autre liste de base.", { baseListId: "Boucle détectée." });
        const next = tx.select({ basis: priceLists.basis, base: priceLists.baseListId }).from(priceLists).where(eq(priceLists.id, cur)).get();
        cur = next?.basis === "list" ? next.base : null;
      }
    },
  }));

/* ───────────────────────────── module ───────────────────────────── */

export const productsModule: ApiModule = {
  id: "products",
  name: "Produits",
  description: "Catalogue : articles, variantes, codes-barres, fournisseurs, listes de prix.",
  permissions: [
    { key: PP.view, label: "Consulter les produits", group: "Articles" },
    { key: PP.create, label: "Créer des produits", group: "Articles" },
    { key: PP.edit, label: "Modifier des produits", group: "Articles" },
    { key: PP.archive, label: "Archiver / supprimer des produits", group: "Articles" },
    { key: PP.prices, label: "Modifier les prix de vente", group: "Prix" },
    { key: PP.costs, label: "Voir les prix d'achat et les fournisseurs des articles", group: "Prix" },
    { key: PP.suppliersView, label: "Consulter les fournisseurs", group: "Fournisseurs" },
    { key: PP.suppliersManage, label: "Gérer les fournisseurs", group: "Fournisseurs" },
    { key: PP.catalog, label: "Gérer catégories, marques, unités, attributs, TVA et listes de prix", group: "Paramètres" },
  ],
  routes: () =>
    new Hono<AppEnv>()
      .route("/items", itemsRoutes)
      /**
       * CSV / Excel import, run in the background a slice at a time. Answers with the job once it
       * is done, or after a short wait with its progress: then poll GET /import/:id.
       * `dryRun` performs the import on a throwaway copy of the database (exact preview).
       */
      .post("/import", requirePerm(PP.create, PP.edit), async (c) => {
        const user = c.get("user");
        const input = await body(c, importInput);
        const rights = {
          create: can(user, PP.create), edit: can(user, PP.edit), prices: can(user, PP.prices), costs: can(user, PP.costs),
          catalog: can(user, PP.catalog), suppliers: can(user, PP.suppliersManage),
        };
        const job = startImportJob(user.id, input.rows, input.options, rights, (result) => {
          if (!input.options.dryRun && (result.summary.create || result.summary.update)) {
            audit(user, "import", "products.item", null, `Import : ${result.summary.create} créé(s), ${result.summary.update} mis à jour`, { file: input.fileName, summary: result.summary, created: result.created });
          }
        });
        await Promise.race([job.finished, new Promise((r) => setTimeout(r, 1500))]);
        return c.json(jobView(job));
      })
      .get("/import/:job", requirePerm(PP.create, PP.edit), (c) => {
        const job = getImportJob(c.req.param("job"), c.get("user").id);
        if (!job) throw notFound("Import introuvable ou expiré.");
        return c.json(jobView(job));
      })
      .route("/lookup", lookupRoutes)
      .route("/suppliers", suppliersRoutes)
      .route("/", catalogRoutes)
      /** Prices of several lines at once, e.g. to re-price a document when its price list changes. */
      .post("/prices/resolve", requirePerm(PP.view, "sales.documents.create"), async (c) => {
        const input = await body(c, resolvePricesInput);
        const taxes = new Map(db.select({ id: variants.id, bp: taxRates.rateBp }).from(variants).innerJoin(products, eq(products.id, variants.productId)).innerJoin(taxRates, eq(taxRates.id, products.taxRateId)).where(inArray(variants.id, input.items.map((it) => it.variantId))).all().map((r) => [r.id, r.bp]));
        return c.json(input.items.map((it) => {
          const p = resolvePrice(it.variantId, input.priceListId, it.qty, input.date ?? undefined);
          return { ...it, ht: p?.ht ?? null, regularHt: p?.regularHt ?? null, exactTtc: p?.exactTtc ?? null, taxBp: taxes.get(it.variantId) ?? 0 };
        }));
      })
      /** Cost price of several articles (CMP, else supplier price), e.g. to flag sales lines sold below cost. */
      .post("/costs", requirePerm(PP.costs), async (c) => {
        const input = await body(c, unitCostsInput);
        const costs = unitCosts(input.variantIds);
        return c.json([...costs].map(([variantId, x]) => ({ variantId, ...x })));
      })
      /** The article of document lines, for the links to it. */
      .get("/variants/refs", requirePerm(PP.view), (c) => {
        const ids = (c.req.query("ids") ?? "").split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 500);
        if (!ids.length) return c.json([]);
        return c.json(db.select({ variantId: variants.id, productId: products.id, type: products.type }).from(variants).innerJoin(products, eq(products.id, variants.productId)).where(inArray(variants.id, ids)).all());
      })
      .get("/variants/:id/price", requirePerm(PP.view, "sales.documents.create"), (c) => {
        const id = idParam(c);
        const listId = Number(c.req.query("priceListId")) || defaultPriceListId();
        if (!listId) return c.json(null);
        return c.json(publicPrice(resolvePrice(id, listId, queryInt(c, "qty", 1000)), can(c.get("user"), PP.costs)));
      }),
  hooks: {
    "ask.facts": ({ user, question }) => (can(user, PP.view) ? productsFacts(can(user, PP.costs), question) : []),
  },
  search: (database, q, user) => {
    const hits = [];
    if (can(user, PP.view)) {
      const exactVariant = database
        .select({ productId: variants.productId })
        .from(barcodes)
        .innerJoin(variants, eq(variants.id, barcodes.variantId))
        .where(eq(barcodes.code, q))
        .get();
      const rows = database
        .select({ id: products.id, sku: products.sku, name: products.name, isActive: products.isActive })
        .from(products)
        .where(exactVariant ? eq(products.id, exactVariant.productId) : searchWords(products.search, q))
        .orderBy(desc(products.isActive), asc(products.name))
        .limit(8)
        .all();
      hits.push(...rows.map((r) => ({ type: "product", id: r.id, title: r.name, subtitle: r.sku + (r.isActive ? "" : " · archivé"), url: `/products/${r.id}` })));
    }
    if (can(user, PP.suppliersView) || can(user, PP.suppliersManage)) {
      const rows = database.select({ id: suppliers.id, code: suppliers.code, name: suppliers.name }).from(suppliers).where(searchWords(suppliers.search, q)).limit(4).all();
      hits.push(...rows.map((r) => ({ type: "supplier", id: r.id, title: r.name, subtitle: r.code, url: `/suppliers/${r.id}` })));
    }
    return hits;
  },
  seed: seedProducts,
  seedDemo: seedProductsDemo,
};

