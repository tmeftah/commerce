import { and, asc, desc, eq, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { BP, DEFAULT_FODEC_BP, normalizeSearch, roundHalfUp, htFromTtc, ttcFromHt } from "@app/shared";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import { db, type Tx } from "../../db/client";
import { conflict, validationError } from "../../lib/errors";
import {
  attributeValues, attributes, barcodes, brands, categories, priceLists, productAttributes, productPrices,
  productSuppliers, products, suppliers, taxRates, variantAttributeValues, variants,
} from "./schema";
import type { ProductInput } from "./validation";

export { localToday as today } from "../../lib/http";
import { localToday as today } from "../../lib/http";

/* ───────────────────────────── pricing ───────────────────────────── */

export interface ResolvedPrice {
  priceListId: number;
  ht: number;
  ttc: number;
  taxBp: number;
  source: "explicit" | "list" | "cost";
}

/**
 * Effective multiplier between HT and TTC, in bp: TVA applies on (HT + FODEC), so a product
 * subject to FODEC at 1 % and TVA 19 % has TTC = HT × 1.01 × 1.19.
 */
function productTax(tx: Tx, productId: number): { taxBp: number; effectiveBp: number } {
  const r = tx
    .select({ bp: taxRates.rateBp, fodec: products.fodec })
    .from(products)
    .leftJoin(taxRates, eq(taxRates.id, products.taxRateId))
    .where(eq(products.id, productId))
    .get();
  const taxBp = r?.bp ?? 0;
  const effectiveBp = r?.fodec ? Math.round(((BP + DEFAULT_FODEC_BP) * (BP + taxBp)) / BP) - BP : taxBp;
  return { taxBp, effectiveBp };
}

/** Net purchase cost from the best supplier line (variant-specific first, preferred first, then cheapest). */
export function bestCost(variantId: number, productId: number, tx: Tx = db): number | null {
  const r = tx
    .select({ price: productSuppliers.purchasePrice, disc: productSuppliers.discountBp })
    .from(productSuppliers)
    .where(and(eq(productSuppliers.productId, productId), or(eq(productSuppliers.variantId, variantId), isNull(productSuppliers.variantId))))
    .orderBy(sql`${productSuppliers.variantId} is null`, desc(productSuppliers.isPreferred), asc(productSuppliers.purchasePrice))
    .limit(1)
    .get();
  return r ? roundHalfUp((r.price * (BP - r.disc)) / BP) : null;
}

/**
 * Resolves the unit price of a variant in a price list for a quantity at a date.
 * Explicit prices win (variant-specific over product-wide, highest qty break that applies);
 * otherwise falls back to the list's basis (another list or the purchase cost) with its adjustment.
 */
export function resolvePrice(
  variantId: number,
  priceListId: number,
  qty = 1000,
  date = today(),
  tx: Tx = db,
  depth = 0,
): ResolvedPrice | null {
  const v = tx.select({ productId: variants.productId }).from(variants).where(eq(variants.id, variantId)).get();
  const list = tx.select().from(priceLists).where(eq(priceLists.id, priceListId)).get();
  if (!v || !list || depth > 5) return null;
  const { taxBp, effectiveBp } = productTax(tx, v.productId);
  const make = (amount: number, includesTax: boolean, source: ResolvedPrice["source"]): ResolvedPrice => {
    const ht = includesTax ? htFromTtc(amount, effectiveBp) : amount;
    const ttc = includesTax ? amount : ttcFromHt(amount, effectiveBp);
    return { priceListId, ht, ttc, taxBp, source };
  };

  const explicit = tx
    .select({ price: productPrices.price })
    .from(productPrices)
    .where(
      and(
        eq(productPrices.productId, v.productId),
        eq(productPrices.priceListId, priceListId),
        or(eq(productPrices.variantId, variantId), isNull(productPrices.variantId)),
        lte(productPrices.minQty, qty),
        or(isNull(productPrices.validFrom), lte(productPrices.validFrom, date)),
        or(isNull(productPrices.validTo), gte(productPrices.validTo, date)),
      ),
    )
    .orderBy(sql`${productPrices.variantId} is null`, desc(productPrices.minQty))
    .limit(1)
    .get();
  if (explicit) return make(explicit.price, list.pricesIncludeTax, "explicit");

  const factor = (n: number) => roundHalfUp((n * (BP + list.adjustmentBp)) / BP);
  if (list.basis === "list" && list.baseListId) {
    const base = resolvePrice(variantId, list.baseListId, qty, date, tx, depth + 1);
    if (!base) return null;
    return make(factor(list.pricesIncludeTax ? base.ttc : base.ht), list.pricesIncludeTax, "list");
  }
  if (list.basis === "cost") {
    const cost = bestCost(variantId, v.productId, tx);
    if (cost == null) return null;
    const ht = factor(cost);
    return make(list.pricesIncludeTax ? ttcFromHt(ht, effectiveBp) : ht, list.pricesIncludeTax, "cost");
  }
  return null;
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

/* ───────────────────────────── search text ───────────────────────────── */

export function rebuildProductSearch(productId: number, tx: Tx = db) {
  const p = tx
    .select({ sku: products.sku, name: products.name, tags: products.tags, brand: brands.name, category: categories.name })
    .from(products)
    .leftJoin(brands, eq(brands.id, products.brandId))
    .leftJoin(categories, eq(categories.id, products.categoryId))
    .where(eq(products.id, productId))
    .get();
  if (!p) return;
  const vs = tx.select({ id: variants.id, sku: variants.sku, name: variants.name }).from(variants).where(eq(variants.productId, productId)).all();
  const ids = vs.map((v) => v.id);
  const codes = ids.length ? tx.select({ code: barcodes.code }).from(barcodes).where(inArray(barcodes.variantId, ids)).all() : [];
  const sups = tx
    .select({ sku: productSuppliers.supplierSku, name: productSuppliers.supplierName })
    .from(productSuppliers)
    .where(eq(productSuppliers.productId, productId))
    .all();
  const text = [
    p.sku, p.name, p.brand, p.category, ...(p.tags ?? []),
    ...vs.flatMap((v) => [v.sku, v.name]),
    ...codes.map((c) => c.code),
    ...sups.flatMap((s) => [s.sku, s.name]),
  ]
    .filter(Boolean)
    .join(" ");
  tx.update(products).set({ search: normalizeSearch(text) }).where(eq(products.id, productId)).run();

  // per-variant text: shared product words + only this variant's own refs
  const base = [p.sku, p.name, p.brand, p.category, ...(p.tags ?? [])].filter(Boolean).join(" ");
  const supsAll = tx
    .select({ variantId: productSuppliers.variantId, sku: productSuppliers.supplierSku })
    .from(productSuppliers)
    .where(eq(productSuppliers.productId, productId))
    .all();
  const codesByVariant = ids.length ? tx.select({ variantId: barcodes.variantId, code: barcodes.code }).from(barcodes).where(inArray(barcodes.variantId, ids)).all() : [];
  for (const v of vs) {
    const own = [
      v.sku, v.name,
      ...codesByVariant.filter((c) => c.variantId === v.id).map((c) => c.code),
      ...supsAll.filter((x) => x.variantId === v.id || x.variantId == null).map((x) => x.sku),
    ].filter(Boolean).join(" ");
    tx.update(variants).set({ search: normalizeSearch(`${base} ${own}`) }).where(eq(variants.id, v.id)).run();
  }
}

/** Builds a WHERE fragment matching every search word (accent-insensitive). */
export function searchWords(column: SQLiteColumn, q: string) {
  const words = normalizeSearch(q).split(" ").filter(Boolean).slice(0, 8);
  if (!words.length) return undefined;
  return and(...words.map((w) => sql`${column} like ${"%" + w.replace(/[%_]/g, "") + "%"}`));
}

/* ───────────────────────────── load ───────────────────────────── */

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
  const resolved = vs.flatMap((v) => lists.map((l) => ({ variantId: v.id, ...resolvePrice(v.id, l.id) })).filter((r) => r.ht != null));

  return {
    ...p,
    attributes: attrs,
    variants: vs.map((v) => ({
      id: v.id, sku: v.sku, name: v.name, isDefault: v.isDefault, isActive: v.isActive, weightGrams: v.weightGrams,
      valueIds: vals.filter((x) => x.variantId === v.id).map((x) => x.valueId),
      values: vals.filter((x) => x.variantId === v.id).map((x) => ({ attributeId: x.attributeId, valueId: x.valueId, value: x.value })),
      barcodes: codes.filter((b) => b.variantId === v.id).map((b) => ({ code: b.code, kind: b.kind })),
      cost: opts.costs ? bestCost(v.id, id) : undefined,
    })),
    prices,
    suppliers: sups,
    resolvedPrices: resolved,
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
    const r = tx.update(products).set(row).where(eq(products.id, existingId)).run();
    if (!r.changes) throw conflict("Produit introuvable.");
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

  // ---- variants (matched by id, then by sku, so ids stay stable for documents)
  const existing = tx.select({ id: variants.id, sku: variants.sku }).from(variants).where(eq(variants.productId, productId)).all();
  const keep = new Set<number>();
  const idBySku = new Map<string, number>();
  variantsIn.forEach((v, i) => {
    const match = existing.find((e) => (v.id && e.id === v.id) || e.sku.toUpperCase() === v.sku.toUpperCase());
    const values = { productId, sku: v.sku, name: v.name, isActive: v.isActive, weightGrams: v.weightGrams, position: i, isDefault: i === 0 };
    let vid: number;
    if (match) {
      tx.update(variants).set(values).where(eq(variants.id, match.id)).run();
      vid = match.id;
    } else {
      vid = tx.insert(variants).values(values).returning({ id: variants.id }).get().id;
    }
    keep.add(vid);
    idBySku.set(v.sku.toUpperCase(), vid);
    tx.delete(variantAttributeValues).where(eq(variantAttributeValues.variantId, vid)).run();
    if (v.valueIds.length) {
      tx.insert(variantAttributeValues).values(v.valueIds.map((attributeValueId) => ({ variantId: vid, attributeValueId }))).run();
    }
    tx.delete(barcodes).where(eq(barcodes.variantId, vid)).run();
    if (v.barcodes.length) tx.insert(barcodes).values(v.barcodes.map((b) => ({ variantId: vid, code: b.code, kind: b.kind }))).run();
  });
  const removed = existing.filter((e) => !keep.has(e.id)).map((e) => e.id);
  if (removed.length) tx.delete(variants).where(inArray(variants.id, removed)).run();

  const variantRef = (sku: string | null | undefined, field: string) => {
    if (!sku) return null;
    const id = idBySku.get(sku.toUpperCase());
    if (!id) throw validationError({ [field]: `Variante inconnue : ${sku}` });
    return id;
  };

  // ---- suppliers
  if (input.suppliers) {
    tx.delete(productSuppliers).where(eq(productSuppliers.productId, productId)).run();
    if (input.suppliers.length) {
      tx.insert(productSuppliers)
        .values(
          input.suppliers.map((s) => ({
            productId, variantId: variantRef(s.variantSku, "suppliers"), supplierId: s.supplierId, supplierSku: s.supplierSku,
            supplierName: s.supplierName, purchasePrice: s.purchasePrice, discountBp: s.discountBp, minQty: s.minQty,
            leadTimeDays: s.leadTimeDays, isPreferred: s.isPreferred, notes: s.notes,
          })),
        )
        .run();
    }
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

  rebuildProductSearch(productId, tx);
  return productId;
}

