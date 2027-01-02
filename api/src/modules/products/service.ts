import { and, asc, desc, eq, gt, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { BP, effectiveTaxBp, formatAmount, formatQty, normalizeSearch, roundHalfUp, htFromTtc, ttcFromHt, type UnitCost } from "@app/shared";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import type Database from "better-sqlite3";
import { db, sqlite, type Tx } from "../../db/client";
import { raw } from "../../db/raw";
import { closest } from "../../lib/ask";
import { AppError, conflict, validationError } from "../../lib/errors";
import { escapeLike } from "../../lib/search";
import {
  attributeValues, attributes, barcodes, brands, categories, priceLists, productAttributes, productPrices,
  productSuppliers, products, suppliers, taxRates, variantAttributeValues, variants,
} from "./schema";
import type { ProductInput } from "./validation";
import { runHook } from "../hooks";

export { localToday as today } from "../../lib/http";
import { frDate, localToday as today } from "../../lib/http";

/* ───────────────────────────── pricing ───────────────────────────── */

export interface ResolvedPrice {
  priceListId: number;
  ht: number;
  ttc: number;
  taxBp: number;
  source: "explicit" | "list" | "cost";
  /** The TTC price itself, when the list is TTC: `ht` is only its rounding. */
  exactTtc?: number;
  /** The calculated price was raised to the list's floor (cost price + minimum margin). */
  floored?: boolean;
  /** The price is a promotion: the usual HT price it replaces. */
  regularHt?: number;
  regularTtc?: number;
  /** Last day of the promotion. */
  promoUntil?: string;
}

/** TVA rate of a product and its effective HT → TTC multiplier (see effectiveTaxBp). */
function productTax(tx: Tx, productId: number): { taxBp: number; effectiveBp: number } {
  const r = tx
    .select({ bp: taxRates.rateBp, fodec: products.fodec })
    .from(products)
    .leftJoin(taxRates, eq(taxRates.id, products.taxRateId))
    .where(eq(products.id, productId))
    .get();
  const taxBp = r?.bp ?? 0;
  return { taxBp, effectiveBp: effectiveTaxBp(taxBp, !!r?.fodec) };
}

/** Net purchase cost from the best supplier line (variant-specific first, preferred first, then cheapest). A price of 0 is one not known yet. */
export function bestCost(variantId: number, productId: number, tx: Tx = db): number | null {
  const r = tx
    .select({ price: productSuppliers.purchasePrice, disc: productSuppliers.discountBp })
    .from(productSuppliers)
    .where(and(eq(productSuppliers.productId, productId), or(eq(productSuppliers.variantId, variantId), isNull(productSuppliers.variantId)), gt(productSuppliers.purchasePrice, 0)))
    .orderBy(sql`${productSuppliers.variantId} is null`, desc(productSuppliers.isPreferred), asc(productSuppliers.purchasePrice))
    .limit(1)
    .get();
  return r ? roundHalfUp((r.price * (BP - r.disc)) / BP) : null;
}

/**
 * Cost price (coût de revient) of each variant: the weighted average cost when another module
 * knows it (stock), else the best supplier line. Variants with neither are left out.
 */
export function unitCosts(variantIds: number[], tx: Tx = db): Map<number, UnitCost> {
  const out = new Map<number, UnitCost>();
  const ids = [...new Set(variantIds)];
  if (!ids.length) return out;
  for (const m of runHook("products.costs", tx, ids)) {
    for (const [id, cost] of m) if (!out.has(id)) out.set(id, { cost, source: "cmp" });
  }
  const rest = ids.filter((id) => !out.has(id));
  if (rest.length) {
    const owners = tx.select({ id: variants.id, productId: variants.productId }).from(variants).where(inArray(variants.id, rest)).all();
    for (const v of owners) {
      const cost = bestCost(v.id, v.productId, tx);
      if (cost != null) out.set(v.id, { cost, source: "supplier" });
    }
  }
  return out;
}

/**
 * Resolves the unit price of a variant in a price list for a quantity at a date.
 * Explicit prices win (variant-specific over product-wide, highest qty break that applies, a lower promotion over the usual price);
 * otherwise falls back to the list's basis (another list or the purchase cost) with its adjustment.
 *
 * A promotion is a price with an end date that is lower than the usual one, directly or through the
 * base list; `regularHt` then gives the usual price. A price with only a start date is a new tariff.
 */
export function resolvePrice(variantId: number, priceListId: number, qty = 1000, date = today(), tx: Tx = db): ResolvedPrice | null {
  const found = findPrice(variantId, priceListId, qty, date, tx, true);
  if (!found) return null;
  const { until, ...price } = found;
  const regular = until ? findPrice(variantId, priceListId, qty, date, tx, false) : null;
  return regular && regular.ht > price.ht ? { ...price, regularHt: regular.ht, regularTtc: regular.ttc, promoUntil: until! } : price;
}

/** A price raised to the floor can be the cost itself: only those who may see costs are told where a price comes from. */
export function publicPrice<T extends Partial<ResolvedPrice> | null>(price: T, costs: boolean): T {
  if (!price || costs) return price;
  const { source: _s, floored: _f, ...rest } = price;
  return rest as T;
}

export interface Promotion {
  regularHt: number;
  regularTtc: number;
  until: string;
  /** The promotion starts at this quantity (thousandths); 0 = from the first unit. */
  minQty: number;
  /** Only some variants are on promotion. */
  someVariants: boolean;
}

/** Products on promotion today in a price list, among `productIds` or all of them. */
export function currentPromotions(priceListId: number, productIds?: number[], tx: Tx = db): Map<number, Promotion> {
  const date = today();
  const candidates = tx
    .selectDistinct({ productId: productPrices.productId, minQty: productPrices.minQty })
    .from(productPrices)
    .where(
      and(
        gte(productPrices.validTo, date),
        or(isNull(productPrices.validFrom), lte(productPrices.validFrom, date)),
        productIds ? inArray(productPrices.productId, productIds) : undefined,
      ),
    )
    .orderBy(asc(productPrices.minQty))
    .all();
  const out = new Map<number, Promotion>();
  for (const { productId, minQty } of candidates) {
    if (out.has(productId)) continue; // the lowest quantity is enough
    const ids = tx.select({ id: variants.id }).from(variants).where(and(eq(variants.productId, productId), eq(variants.isActive, true))).orderBy(desc(variants.isDefault), asc(variants.position)).all();
    const promos = ids.map((v) => resolvePrice(v.id, priceListId, Math.max(minQty, 1000), date, tx)).filter((p) => p?.regularHt != null);
    const p = promos[0];
    if (p) out.set(productId, { regularHt: p.regularHt!, regularTtc: p.regularTtc!, until: p.promoUntil!, minQty: minQty > 1000 ? minQty : 0, someVariants: promos.length < ids.length });
  }
  return out;
}

/** `until` (in the result): the end date of the price used, if it has one. `withTemporary` = false ignores those. */
function findPrice(
  variantId: number,
  priceListId: number,
  qty: number,
  date: string,
  tx: Tx,
  withTemporary: boolean,
  depth = 0,
): (ResolvedPrice & { until?: string | null }) | null {
  const v = tx.select({ productId: variants.productId }).from(variants).where(eq(variants.id, variantId)).get();
  const list = tx.select().from(priceLists).where(eq(priceLists.id, priceListId)).get();
  if (!v || !list || depth > 20) return null; // lists can't turn in circles (see the routes): only a guard
  const { taxBp, effectiveBp } = productTax(tx, v.productId);
  const make = (amount: number, includesTax: boolean, source: ResolvedPrice["source"]): ResolvedPrice => {
    const ht = includesTax ? htFromTtc(amount, effectiveBp) : amount;
    const ttc = includesTax ? amount : ttcFromHt(amount, effectiveBp);
    return { priceListId, ht, ttc, taxBp, source, ...(includesTax && effectiveBp ? { exactTtc: amount } : {}) };
  };

  const applicable = tx
    .select({ price: productPrices.price, validTo: productPrices.validTo, variantId: productPrices.variantId })
    .from(productPrices)
    .where(
      and(
        eq(productPrices.productId, v.productId),
        eq(productPrices.priceListId, priceListId),
        or(eq(productPrices.variantId, variantId), isNull(productPrices.variantId)),
        lte(productPrices.minQty, qty),
        or(isNull(productPrices.validFrom), lte(productPrices.validFrom, date)),
        withTemporary ? or(isNull(productPrices.validTo), gte(productPrices.validTo, date)) : isNull(productPrices.validTo),
      ),
    )
    .orderBy(
      sql`${productPrices.variantId} is null`, desc(productPrices.minQty),
      // a promotion (dated) beats the usual price, whichever was entered first; then the latest one to start
      sql`${productPrices.validFrom} is null and ${productPrices.validTo} is null`, desc(productPrices.validFrom), asc(productPrices.id),
    )
    .all();
  const usual = applicable[0];
  // a promotion counts whatever the quantity or the start date of the usual price: the lowest one of the same scope
  const promo = applicable.filter((p) => p.validTo && p.variantId === usual.variantId && p.price < usual.price).sort((a, b) => a.price - b.price)[0];
  const explicit = promo ?? usual;
  if (explicit) return { ...make(explicit.price, list.pricesIncludeTax, "explicit"), until: explicit.validTo };

  const factor = (n: number) => roundHalfUp((n * (BP + list.adjustmentBp)) / BP);
  let calculated: ReturnType<typeof findPrice> = null;
  if (list.basis === "list" && list.baseListId) {
    const base = findPrice(variantId, list.baseListId, qty, date, tx, withTemporary, depth + 1);
    if (!base) return null;
    calculated = { ...make(factor(list.pricesIncludeTax ? base.ttc : base.ht), list.pricesIncludeTax, "list"), until: base.until };
  } else if (list.basis === "cost") {
    const cost = bestCost(variantId, v.productId, tx);
    if (cost == null) return null;
    const ht = factor(cost);
    calculated = make(list.pricesIncludeTax ? ttcFromHt(ht, effectiveBp) : ht, list.pricesIncludeTax, "cost");
  }
  if (!calculated || !list.floorAtCost) return calculated;
  // never below the cost price (+ minimum margin): compared HT, as the cost is HT
  const cost = unitCosts([variantId], tx).get(variantId)?.cost;
  const floor = cost != null ? roundHalfUp((cost * (BP + list.floorMarginBp)) / BP) : null;
  if (floor == null || calculated.ht >= floor) return calculated;
  return { ...calculated, exactTtc: undefined, ht: floor, ttc: ttcFromHt(floor, effectiveBp), floored: true };
}

export function defaultPriceListId(tx: Tx = db): number | null {
  const r = tx
    .select({ id: priceLists.id })
    .from(priceLists)
    .where(eq(priceLists.isActive, true))
    .orderBy(desc(priceLists.isDefault), asc(priceLists.position), asc(priceLists.id))
    .limit(1)
    .get();
  return r?.id ?? null;
}

export interface AskedArticle { id: number; productId: number; sku: string; name: string; product: string; type: string; unit: string | null }
/**
 * Articles named in a question, each variant being one; `product` when they are all of the same product.
 * Not with the search text: it holds the names of the suppliers.
 */
export function askedArticles(words: string[]): { product: string | null; rows: AskedArticle[] } {
  if (!words.length) return { product: null, rows: [] };
  const all = raw().all<AskedArticle & { also: string }>(
    `select v.id, p.id as productId, v.sku, case when p.has_variants and v.name is not null then p.name || ' — ' || v.name else p.name end as name, p.name as product, p.type, u.symbol as unit, v.sku || ' ' || p.sku as also
     from product_variants v join products p on p.id = v.product_id left join units u on u.id = p.unit_id where p.is_active = 1 and v.is_active = 1 order by p.name, v.id`);
  const { rows } = closest(words, all, all.length);
  return { product: rows.length && rows.every((r) => r.productId === rows[0].productId) ? rows[0].product : null, rows };
}

/* ───────────────────────────── search text ───────────────────────────── */

/**
 * Rewrites the normalized search text of a product and of each of its variants. Plain SQL on the
 * connection (inside whatever transaction is open on it): imports call this for every product.
 * `touch` = false: the product itself has not changed (its category was renamed), open sheets stay valid.
 */
export function rebuildProductSearch(productId: number, conn: Database.Database = sqlite, touch = true) {
  const q = raw(conn);
  const p = q.get<{ sku: string; name: string; tags: string | null; brand: string | null; category: string | null }>(
    `select p.sku, p.name, p.tags, b.name as brand, c.name as category from products p
     left join brands b on b.id = p.brand_id left join categories c on c.id = p.category_id where p.id = ?`,
    productId,
  );
  if (!p) return;
  const tags: string[] = p.tags ? JSON.parse(p.tags) : [];
  const vs = q.all<{ id: number; sku: string; name: string | null }>("select id, sku, name from product_variants where product_id = ?", productId);
  const codes = q.all<{ variantId: number; code: string }>(
    "select variant_id as variantId, code from product_barcodes where variant_id in (select id from product_variants where product_id = ?)",
    productId,
  );
  const sups = q.all<{ variantId: number | null; sku: string | null; name: string | null }>(
    "select variant_id as variantId, supplier_sku as sku, supplier_name as name from product_suppliers where product_id = ?",
    productId,
  );
  const now = Date.now();
  const base = [p.sku, p.name, p.brand, p.category, ...tags].filter(Boolean).join(" ");
  const text = [base, ...vs.flatMap((v) => [v.sku, v.name]), ...codes.map((c) => c.code), ...sups.flatMap((s) => [s.sku, s.name])]
    .filter(Boolean)
    .join(" ");
  q.run("update products set search = ?, updated_at = case when ? then ? else updated_at end where id = ?", normalizeSearch(text), touch ? 1 : 0, now, productId);

  // per-variant text: shared product words + only this variant's own refs
  for (const v of vs) {
    const own = [
      v.sku, v.name,
      ...codes.filter((c) => c.variantId === v.id).map((c) => c.code),
      ...sups.filter((x) => x.variantId === v.id || x.variantId == null).map((x) => x.sku),
    ].filter(Boolean).join(" ");
    q.run("update product_variants set search = ?, updated_at = ? where id = ?", normalizeSearch(`${base} ${own}`), now, v.id);
  }
}

/** `%` and `_` typed in a search are characters like the others. To use with `escape '\\'`. */
/**
 * Builds a WHERE fragment matching every search word (accent-insensitive). Sizes and measures are
 * found however they are spaced: "4x40" = "4 × 40", "600w" = "600 W".
 */
export function searchWords(column: SQLiteColumn, q: string) {
  const text = normalizeSearch(q).replace(/(\d)\s*[x×]\s*(?=\d)/g, "$1x");
  const words = text.split(" ").filter(Boolean).slice(0, 8);
  if (!words.length) return undefined;
  const has = (w: string, size: boolean) =>
    size ? sql`replace(replace(${column}, '×', 'x'), ' x ', 'x') like ${`%${escapeLike(w)}%`} escape '\\'` : sql`${column} like ${`%${escapeLike(w)}%`} escape '\\'`;
  return and(...words.map((w) => {
    const measure = /^(\d+(?:[.,]\d+)?)([a-z]{1,3})$/.exec(w);
    return measure ? or(has(w, false), has(`${measure[1]} ${measure[2]}`, false)) : has(w, /\dx\d/.test(w));
  }));
}

/* ───────────────────────────── load ───────────────────────────── */

/** When the sheet last changed: the product itself, its prices, or a supplier price written by a receipt. */
function sheetVersion(id: number, tx: Tx = db): Date | null {
  const r = tx.all<{ at: number | null }>(sql`select max(at) as at from (
    select updated_at as at from products where id = ${id} union all select updated_at from product_prices where product_id = ${id} union all select updated_at from product_suppliers where product_id = ${id})`)[0];
  return r?.at ? new Date(r.at) : null;
}

export function loadProduct(id: number, opts: { costs: boolean }) {
  const p = db.select().from(products).where(eq(products.id, id)).get();
  if (!p) return null;
  const attrs = db
    .select({ attributeId: productAttributes.attributeId, position: productAttributes.position, name: attributes.name })
    .from(productAttributes)
    .innerJoin(attributes, eq(attributes.id, productAttributes.attributeId))
    .where(eq(productAttributes.productId, id))
    .orderBy(asc(productAttributes.position))
    .all();
  const vs = db.select().from(variants).where(eq(variants.productId, id)).orderBy(asc(variants.position), asc(variants.id)).all();
  const vIds = vs.map((v) => v.id);
  const vals = vIds.length
    ? db
        .select({ variantId: variantAttributeValues.variantId, valueId: attributeValues.id, value: attributeValues.value, attributeId: attributeValues.attributeId })
        .from(variantAttributeValues)
        .innerJoin(attributeValues, eq(attributeValues.id, variantAttributeValues.attributeValueId))
        .where(inArray(variantAttributeValues.variantId, vIds))
        .all()
    : [];
  const codes = vIds.length ? db.select().from(barcodes).where(inArray(barcodes.variantId, vIds)).all() : [];
  const skuById = new Map(vs.map((v) => [v.id, v.sku]));

  const prices = db
    .select()
    .from(productPrices)
    .where(eq(productPrices.productId, id))
    .orderBy(asc(productPrices.priceListId), asc(productPrices.variantId), asc(productPrices.minQty))
    .all()
    .map((r) => ({
      id: r.id, priceListId: r.priceListId, variantSku: r.variantId ? skuById.get(r.variantId) ?? null : null,
      price: r.price, minQty: r.minQty, validFrom: r.validFrom, validTo: r.validTo,
    }));

  const sups = opts.costs
    ? db
        .select({ ps: productSuppliers, supplierName: suppliers.name, supplierCode: suppliers.code })
        .from(productSuppliers)
        .innerJoin(suppliers, eq(suppliers.id, productSuppliers.supplierId))
        .where(eq(productSuppliers.productId, id))
        .orderBy(desc(productSuppliers.isPreferred), asc(suppliers.name))
        .all()
        .map(({ ps, supplierName, supplierCode }) => ({
          id: ps.id, supplierId: ps.supplierId, supplierLabel: `${supplierCode} · ${supplierName}`,
          variantSku: ps.variantId ? skuById.get(ps.variantId) ?? null : null,
          supplierSku: ps.supplierSku, supplierName: ps.supplierName, purchasePrice: ps.purchasePrice,
          discountBp: ps.discountBp, minQty: ps.minQty, leadTimeDays: ps.leadTimeDays, isPreferred: ps.isPreferred, notes: ps.notes,
        }))
    : undefined;

  // resolved prices of every variant in every active list, for the overview
  const lists = db.select({ id: priceLists.id }).from(priceLists).where(eq(priceLists.isActive, true)).all();
  const resolved = vs.flatMap((v) => lists.map((l) => ({ variantId: v.id, ...publicPrice(resolvePrice(v.id, l.id), !!opts.costs) })).filter((r) => r.ht != null));
  const actual = opts.costs ? unitCosts(vs.map((v) => v.id)) : null;

  const { search: _search, ...product } = p; // holds the names and references of the suppliers
  return {
    ...product,
    updatedAt: sheetVersion(id) ?? product.updatedAt,
    attributes: attrs,
    variants: vs.map((v) => ({
      id: v.id, sku: v.sku, name: v.name, isDefault: v.isDefault, isActive: v.isActive, weightGrams: v.weightGrams,
      valueIds: vals.filter((x) => x.variantId === v.id).map((x) => x.valueId),
      values: vals.filter((x) => x.variantId === v.id).map((x) => ({ attributeId: x.attributeId, valueId: x.valueId, value: x.value })),
      barcodes: codes.filter((b) => b.variantId === v.id).map((b) => ({ code: b.code, kind: b.kind })),
      cost: opts.costs ? bestCost(v.id, id) : undefined,
      /** Weighted average cost (CMP) when the stock module knows it. */
      avgCost: actual ? (actual.get(v.id)?.source === "cmp" ? actual.get(v.id)!.cost : null) : undefined,
    })),
    prices,
    suppliers: sups,
    resolvedPrices: resolved,
  };
}

/** Documents and stock operations using these variants, across modules. */
export const variantUsage = (variantIds: number[], tx: Tx = db): number =>
  variantIds.length ? runHook("products.usage", tx, variantIds).reduce((a, b) => a + b, 0) : 0;

/**
 * Selling prices of a product now; the function returned compares them with those after a change,
 * in the words of the activity log: "Détail : 10,000 → 12,000".
 */
export function priceChanges(productId: number, tx: Tx): () => string[] {
  const read = () =>
    new Map(
      tx.select({ p: productPrices, list: priceLists.name, variant: variants.name, sku: variants.sku }).from(productPrices)
        .innerJoin(priceLists, eq(priceLists.id, productPrices.priceListId)).leftJoin(variants, eq(variants.id, productPrices.variantId))
        .where(eq(productPrices.productId, productId)).orderBy(asc(productPrices.priceListId), asc(productPrices.id)).all()
        .map(({ p, list, variant, sku }) => [
          [list, sku && (variant ?? sku), p.minQty && `dès ${formatQty(p.minQty)}`, p.validFrom && `du ${frDate(p.validFrom)}`, p.validTo && `au ${frDate(p.validTo)}`].filter(Boolean).join(" "), p.price,
        ]),
    );
  const before = read();
  return () => {
    const after = read();
    const say = (n: number | undefined) => (n == null ? "aucun" : formatAmount(n));
    return [...new Set([...before.keys(), ...after.keys()])].filter((k) => before.get(k) !== after.get(k)).map((k) => `${k} : ${say(before.get(k))} → ${say(after.get(k))}`);
  };
}

/* ───────────────────────────── save ───────────────────────────── */

/**
 * Creates or fully updates a product with its variants, barcodes, suppliers and prices.
 * `suppliers` / `prices` left undefined are not touched (user lacks the permission or didn't edit them).
 */
export function saveProduct(tx: Tx, input: ProductInput, existingId?: number): number {
  const variantsIn = input.variants.length
    ? input.variants
    : [{ sku: input.sku, name: null, isActive: true, weightGrams: null, valueIds: [], barcodes: [] }];

  // ---- validations that need the whole payload
  const skus = variantsIn.map((v) => v.sku.toUpperCase());
  const dup = skus.find((s, i) => skus.indexOf(s) !== i);
  if (dup) throw validationError({ variants: `Référence de variante en double : ${dup}` });
  const allCodes = variantsIn.flatMap((v) => v.barcodes.map((b) => b.code));
  const dupCode = allCodes.find((c, i) => allCodes.indexOf(c) !== i);
  if (dupCode) throw validationError({ variants: `Code-barres en double : ${dupCode}` });
  const hasVariants = input.attributes.length > 0 || variantsIn.length > 1;
  if (hasVariants) {
    const combos = variantsIn.map((v) => [...v.valueIds].sort().join(","));
    const dupCombo = combos.findIndex((c, i) => c && combos.indexOf(c) !== i);
    if (dupCombo >= 0) throw validationError({ variants: `Deux variantes ont la même combinaison (${variantsIn[dupCombo].sku}).` });
  }

  const row = {
    sku: input.sku, name: input.name, description: input.description, type: input.type,
    categoryId: input.categoryId, brandId: input.brandId, unitId: input.unitId, taxRateId: input.taxRateId,
    fodec: input.fodec, hasVariants, specs: input.specs, tags: input.tags, notes: input.notes, isActive: input.isActive,
  };

  let productId: number;
  if (existingId) {
    const version = sheetVersion(existingId, tx);
    if (!version) throw conflict("Produit introuvable.");
    if (input.updatedAt && new Date(input.updatedAt).getTime() !== version.getTime()) {
      throw new AppError(409, "stale", "Cet article a changé depuis l'ouverture de la fiche (autre utilisateur, import ou réception). Rechargez-le avant de continuer.");
    }
    tx.update(products).set(row).where(eq(products.id, existingId)).run();
    productId = existingId;
  } else {
    productId = tx.insert(products).values(row).returning({ id: products.id }).get().id;
  }

  // ---- attributes
  tx.delete(productAttributes).where(eq(productAttributes.productId, productId)).run();
  if (input.attributes.length) {
    tx.insert(productAttributes)
      .values(input.attributes.map((a, i) => ({ productId, attributeId: a.attributeId, position: i })))
      .run();
  }

  // ---- variants (matched by id, so ids stay stable for documents)
  const existing = tx.select({ id: variants.id, sku: variants.sku, name: variants.name }).from(variants).where(eq(variants.productId, productId)).all();
  const links = existing.length ? tx.select().from(variantAttributeValues).where(inArray(variantAttributeValues.variantId, existing.map((e) => e.id))).all() : [];
  const combo = (ids: number[]) => [...ids].sort((a, b) => a - b).join(",");
  const claimed = new Set(variantsIn.map((v) => v.id).filter((x) => existing.some((e) => e.id === x)));
  // without an id: the same reference is the same variant, unless it now stands for something else ("Vert" in place of "Noir")
  const matches = variantsIn.map((v) =>
    existing.find((e) => e.id === v.id) ??
    existing.find((e) => !claimed.has(e.id) && e.sku.toUpperCase() === v.sku.toUpperCase()
      && (!claimed.size || (combo(links.filter((l) => l.variantId === e.id).map((l) => l.attributeValueId)) === combo(v.valueIds) && (v.valueIds.length > 0 || e.name === v.name)))));
  const removed = existing.filter((e) => !matches.includes(e));
  if (removed.length && variantUsage(removed.map((e) => e.id), tx)) {
    throw conflict(`Variante déjà utilisée (${removed.map((e) => e.sku).join(", ")}) : désactivez-la au lieu de la supprimer.`);
  }
  if (removed.length) tx.delete(variants).where(inArray(variants.id, removed.map((e) => e.id))).run();
  // references and barcodes may be swapped: free them all before giving them again
  if (existing.length) tx.delete(barcodes).where(inArray(barcodes.variantId, existing.map((e) => e.id))).run();
  matches.forEach((m, i) => m && m.sku !== variantsIn[i].sku && tx.update(variants).set({ sku: `~${m.id}` }).where(eq(variants.id, m.id)).run());

  const idBySku = new Map<string, number>();
  variantsIn.forEach((v, i) => {
    const match = matches[i];
    const values = { productId, sku: v.sku, name: v.name, isActive: v.isActive, weightGrams: v.weightGrams, position: i, isDefault: i === 0 };
    let vid: number;
    if (match) {
      tx.update(variants).set(values).where(eq(variants.id, match.id)).run();
      vid = match.id;
    } else {
      vid = tx.insert(variants).values(values).returning({ id: variants.id }).get().id;
    }
    idBySku.set(v.sku.toUpperCase(), vid);
    tx.delete(variantAttributeValues).where(eq(variantAttributeValues.variantId, vid)).run();
    if (v.valueIds.length) {
      tx.insert(variantAttributeValues).values(v.valueIds.map((attributeValueId) => ({ variantId: vid, attributeValueId }))).run();
    }
    if (v.barcodes.length) tx.insert(barcodes).values(v.barcodes.map((b) => ({ variantId: vid, code: b.code, kind: b.kind }))).run();
  });

  const variantRef = (sku: string | null | undefined, field: string) => {
    if (!sku) return null;
    const id = idBySku.get(sku.toUpperCase());
    if (!id) throw validationError({ [field]: `Variante inconnue : ${sku}` });
    return id;
  };

  // ---- suppliers
  if (input.suppliers) {
    // the rows keep their id: a receipt remembers the one whose price it changed, to give it back when it is cancelled
    const rows = tx.select({ id: productSuppliers.id, supplierId: productSuppliers.supplierId, variantId: productSuppliers.variantId }).from(productSuppliers).where(eq(productSuppliers.productId, productId)).all();
    for (const s of input.suppliers) {
      const values = {
        productId, variantId: variantRef(s.variantSku, "suppliers"), supplierId: s.supplierId, supplierSku: s.supplierSku,
        supplierName: s.supplierName, purchasePrice: s.purchasePrice, discountBp: s.discountBp, minQty: s.minQty,
        leadTimeDays: s.leadTimeDays, isPreferred: s.isPreferred, notes: s.notes,
      };
      const at = rows.findIndex((r) => r.supplierId === values.supplierId && r.variantId === values.variantId);
      if (at < 0) tx.insert(productSuppliers).values(values).run();
      else tx.update(productSuppliers).set(values).where(eq(productSuppliers.id, rows.splice(at, 1)[0].id)).run();
    }
    if (rows.length) tx.delete(productSuppliers).where(inArray(productSuppliers.id, rows.map((r) => r.id))).run();
  }

  // ---- prices
  if (input.prices) {
    tx.delete(productPrices).where(eq(productPrices.productId, productId)).run();
    if (input.prices.length) {
      tx.insert(productPrices)
        .values(
          input.prices.map((p) => ({
            productId, variantId: variantRef(p.variantSku, "prices"), priceListId: p.priceListId, price: p.price,
            minQty: p.minQty, validFrom: p.validFrom, validTo: p.validTo,
          })),
        )
        .run();
    }
  }

  rebuildProductSearch(productId);
  return productId;
}

