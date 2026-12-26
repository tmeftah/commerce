import { and, asc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import {
  computeDocument, DEFAULT_FODEC_BP, DEFAULT_STAMP_MILLIMES, formatAmount, formatQty, PURCHASE_FLOW, PURCHASE_LABELS, type PurchaseType,
} from "@app/shared";
import { users } from "../../core/schema";
import { assertFresh, assertPostingDate, getSetting, nextSequence, nextVersion } from "../../core/services";
import { db, type Tx } from "../../db/client";
import { ChainQuota, creditableAmount } from "../../lib/chain";
import { conflict, notFound, validationError } from "../../lib/errors";
import { frDate } from "../../lib/http";
import { productSuppliers, products, suppliers, units, variants } from "../products/schema";
import { purchaseDocumentLines, purchaseDocumentLinks, purchaseDocuments, type SupplierSnapshot } from "./schema";
import type { PurchaseInput } from "./validation";

/* ───────────────────────────── settings ───────────────────────────── */

export interface PurchaseSettings {
  /** Validating a receipt or invoice writes its prices back to the product's supplier prices. */
  updateSupplierPrices: boolean;
  numberFormat: string;
  prefixes: Record<PurchaseType, string>;
  orderFooter: string; // printed on purchase orders
}

export const DEFAULT_PURCHASE_SETTINGS: PurchaseSettings = {
  updateSupplierPrices: true,
  numberFormat: "{PREFIX}{YY}-{SEQ5}",
  prefixes: Object.fromEntries(Object.entries(PURCHASE_LABELS).map(([k, v]) => [k, v.prefix])) as Record<PurchaseType, string>,
  orderFooter: "",
};
export const purchaseSettings = (tx: Tx = db) => getSetting("purchases", DEFAULT_PURCHASE_SETTINGS, tx);

function formatNumber(format: string, prefix: string, date: string, seq: number) {
  const yyyy = date.slice(0, 4);
  return format
    .replace("{PREFIX}", prefix)
    .replace("{YYYY}", yyyy)
    .replace("{YY}", yyyy.slice(2))
    .replace(/\{SEQ(\d)?\}/, (_, n: string | undefined) => String(seq).padStart(n ? Number(n) : 1, "0"));
}

function addDays(date: string, days: number) {
  const d = new Date(date + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function supplierSnapshot(supplierId: number, tx: Tx): SupplierSnapshot {
  const s = tx.select().from(suppliers).where(eq(suppliers.id, supplierId)).get();
  if (!s) throw validationError({ supplierId: "Fournisseur introuvable." });
  return { code: s.code, name: s.name, matriculeFiscal: s.matriculeFiscal, address: s.address, city: s.city, phone: s.phone, email: s.email };
}

/* ───────────────────────────── supplier prices ───────────────────────────── */

/** The supplier's terms for an article: variant-specific record first, then the product-wide one. */
export function supplierTerms(tx: Tx, supplierId: number, variantId: number) {
  const v = tx.select({ productId: variants.productId }).from(variants).where(eq(variants.id, variantId)).get();
  if (!v) return null;
  return (
    tx
      .select({
        id: productSuppliers.id, variantId: productSuppliers.variantId, unitPrice: productSuppliers.purchasePrice, discountBp: productSuppliers.discountBp,
        supplierSku: productSuppliers.supplierSku, minQty: productSuppliers.minQty, leadTimeDays: productSuppliers.leadTimeDays,
      })
      .from(productSuppliers)
      .where(and(eq(productSuppliers.productId, v.productId), eq(productSuppliers.supplierId, supplierId), or(eq(productSuppliers.variantId, variantId), isNull(productSuppliers.variantId))))
      .orderBy(sql`${productSuppliers.variantId} is null`)
      .limit(1)
      .get() ?? null
  );
}

/** Writes the prices of a validated receipt/invoice back to the catalogue's supplier prices. */
function updateSupplierPrices(tx: Tx, docId: number, supplierId: number): number {
  const lines = tx
    .select({ variantId: purchaseDocumentLines.variantId, productId: purchaseDocumentLines.productId, unitPrice: purchaseDocumentLines.unitPrice, discountBp: purchaseDocumentLines.discountBp, supplierSku: purchaseDocumentLines.supplierSku, hasVariants: products.hasVariants })
    .from(purchaseDocumentLines)
    .innerJoin(products, eq(products.id, purchaseDocumentLines.productId))
    .where(and(eq(purchaseDocumentLines.documentId, docId), sql`${purchaseDocumentLines.variantId} is not null`, sql`${purchaseDocumentLines.unitPrice} > 0`))
    .all();
  let changed = 0;
  for (const l of lines) {
    const cur = supplierTerms(tx, supplierId, l.variantId!);
    if (cur) {
      if (cur.unitPrice === l.unitPrice && cur.discountBp === l.discountBp) continue;
      tx.update(productSuppliers)
        .set({ purchasePrice: l.unitPrice, discountBp: l.discountBp, ...(cur.supplierSku ? {} : { supplierSku: l.supplierSku }) })
        .where(eq(productSuppliers.id, cur.id))
        .run();
    } else {
      // first purchase from this supplier: add them to the product's suppliers
      tx.insert(productSuppliers)
        .values({ productId: l.productId!, variantId: l.hasVariants ? l.variantId : null, supplierId, supplierSku: l.supplierSku, purchasePrice: l.unitPrice, discountBp: l.discountBp })
        .run();
    }
    changed++;
  }
  return changed;
}

/* ───────────────────────────── write ───────────────────────────── */

export function writePurchase(tx: Tx, input: PurchaseInput, userId: number | null, existingId?: number): number {
  const supplier = tx.select().from(suppliers).where(eq(suppliers.id, input.supplierId)).get();
  if (!supplier) throw validationError({ supplierId: "Fournisseur introuvable." });

  const lines = input.lines.map((l, i) => {
    let { description, sku, unit, supplierSku } = l;
    let productId: number | null = null;
    let variantId = l.variantId;
    if (l.sourceLineId) {
      const src = tx.select().from(purchaseDocumentLines).where(eq(purchaseDocumentLines.id, l.sourceLineId)).get();
      const srcDoc = src && tx.select({ status: purchaseDocuments.status, supplierId: purchaseDocuments.supplierId }).from(purchaseDocuments).where(eq(purchaseDocuments.id, src.documentId)).get();
      if (!src || srcDoc?.status !== "validated" || srcDoc.supplierId !== input.supplierId) {
        throw validationError({ [`lines.${i}.sourceLineId`]: "La ligne d'origine doit provenir d'un document validé du même fournisseur." });
      }
      variantId = src.variantId;
      productId = src.productId;
    }
    if (variantId) {
      const v = tx
        .select({ productId: products.id, sku: variants.sku, name: products.name, variantName: variants.name, hasVariants: products.hasVariants, unit: units.symbol })
        .from(variants)
        .innerJoin(products, eq(products.id, variants.productId))
        .leftJoin(units, eq(units.id, products.unitId))
        .where(eq(variants.id, variantId))
        .get();
      if (!v) throw validationError({ [`lines.${i}.variantId`]: "Article introuvable." });
      productId = v.productId;
      sku = v.sku;
      unit = v.unit ?? unit;
      description ||= v.hasVariants && v.variantName ? `${v.name} — ${v.variantName}` : v.name;
      supplierSku ||= supplierTerms(tx, input.supplierId, variantId)?.supplierSku ?? null;
    }
    return {
      position: i, sourceLineId: l.sourceLineId ?? null, productId, variantId: variantId ?? null, sku: sku ?? null, supplierSku: supplierSku ?? null,
      description: description || "—", unit: unit ?? null, quantity: l.quantity, unitPrice: l.unitPrice, discountBp: l.discountBp, taxBp: l.taxBp, fodec: l.fodec,
    };
  });

  // a transformed line cannot carry more than what is left on its source line
  const quota = new ChainQuota(tx, "purchases", input.type, { excludeId: existingId });
  lines.forEach((l, i) => {
    if (!l.sourceLineId) return;
    const left = quota.remaining(l.sourceLineId);
    quota.take(l.sourceLineId, l.quantity);
    if (l.quantity > left) throw validationError({ [`lines.${i}.quantity`]: `Dépasse la quantité restante sur le document d'origine (${formatQty(Math.max(0, left))}).` });
  });

  const flow = PURCHASE_FLOW[input.type];
  if (flow.hasDueDate && input.dueDate && input.dueDate < input.date) throw validationError({ dueDate: "Antérieure à la date du document." });
  assertNewReference(tx, input, existingId);
  const totals = computeDocument(lines, { fodecBp: DEFAULT_FODEC_BP, stamp: flow.stamped && input.applyStamp ? DEFAULT_STAMP_MILLIMES : 0 });
  const row = {
    type: input.type, supplierId: input.supplierId, date: input.date,
    dueDate: !flow.hasDueDate ? null : input.dueDate ?? (input.type === "invoice" ? addDays(input.date, supplier.paymentTermsDays) : null),
    supplierReference: input.supplierReference, notes: input.notes, internalNotes: input.internalNotes,
    gross: totals.gross, discount: totals.discount, net: totals.net, fodec: totals.fodec, tax: totals.tax, stamp: totals.stamp, total: totals.total, taxGroups: totals.taxGroups,
    ...(input.ext !== undefined ? { ext: input.ext } : {}),
  };

  let docId: number;
  if (existingId) {
    const cur = tx.select({ status: purchaseDocuments.status, type: purchaseDocuments.type, updatedAt: purchaseDocuments.updatedAt }).from(purchaseDocuments).where(eq(purchaseDocuments.id, existingId)).get();
    if (!cur) throw notFound("Document introuvable.");
    if (cur.status !== "draft") throw conflict("Seuls les brouillons peuvent être modifiés.");
    if (cur.type !== input.type) throw conflict("Le type d'un document ne peut pas être changé : utilisez « Transformer ».");
    assertFresh(tx, "purchases.document", existingId, cur.updatedAt, input.updatedAt);
    tx.update(purchaseDocuments).set({ ...row, updatedAt: nextVersion(cur.updatedAt) }).where(eq(purchaseDocuments.id, existingId)).run();
    tx.delete(purchaseDocumentLines).where(eq(purchaseDocumentLines.documentId, existingId)).run();
    docId = existingId;
  } else {
    docId = tx.insert(purchaseDocuments).values({ ...row, createdBy: userId }).returning({ id: purchaseDocuments.id }).get().id;
  }
  if (lines.length) {
    tx.insert(purchaseDocumentLines)
      .values(lines.map((l, i) => ({ ...l, documentId: docId, gross: totals.lines[i].gross, discount: totals.lines[i].discount, net: totals.lines[i].net, fodecAmount: totals.lines[i].fodec, tax: totals.lines[i].tax, total: totals.lines[i].total })))
      .run();
  }
  if (existingId && input.type === "credit_note") assertCreditable(tx, docId, totals.total);
  return docId;
}

/** The same supplier invoice (or credit note) entered twice would be paid twice. */
function assertNewReference(tx: Tx, doc: { type: PurchaseType; supplierId: number; date: string; supplierReference: string | null }, selfId?: number) {
  if (!doc.supplierReference || (doc.type !== "invoice" && doc.type !== "credit_note")) return;
  const twin = tx
    .select({ id: purchaseDocuments.id, number: purchaseDocuments.number, date: purchaseDocuments.date })
    .from(purchaseDocuments)
    .where(
      and(
        eq(purchaseDocuments.type, doc.type), eq(purchaseDocuments.supplierId, doc.supplierId), ne(purchaseDocuments.status, "cancelled"),
        selfId ? ne(purchaseDocuments.id, selfId) : undefined,
        // some suppliers restart their numbers every year
        sql`substr(${purchaseDocuments.date}, 1, 4) = ${doc.date.slice(0, 4)}`,
        sql`upper(replace(${purchaseDocuments.supplierReference}, ' ', '')) = ${doc.supplierReference.replace(/ /g, "").toUpperCase()}`,
      ),
    )
    .limit(1)
    .get();
  if (twin) throw validationError({ supplierReference: `Déjà saisi : ${twin.number ?? `brouillon #${twin.id}`} du ${frDate(twin.date)}.` }, `Le n° ${doc.supplierReference} de ce fournisseur est déjà enregistré.`);
}

function assertCreditable(tx: Tx, id: number, total: number) {
  const c = creditableAmount(tx, "purchases", id);
  if (c && total > c.left) throw conflict(`Cet avoir (${formatAmount(total)} DT) dépasse ce qui peut encore être crédité sur ${c.invoices} : ${formatAmount(c.left)} DT.`);
}

/* ───────────────────────────── validate ───────────────────────────── */

export function validatePurchase(tx: Tx, id: number, userId: number | null, sentVersion?: string | null): { number: string; pricesUpdated: number } {
  const doc = tx.select().from(purchaseDocuments).where(eq(purchaseDocuments.id, id)).get();
  if (!doc) throw notFound("Document introuvable.");
  if (doc.status !== "draft") throw conflict("Ce document est déjà validé ou annulé.");
  assertFresh(tx, "purchases.document", id, doc.updatedAt, sentVersion);
  assertPostingDate(doc.date, tx);
  const lines = tx.select({ sourceLineId: purchaseDocumentLines.sourceLineId, qty: purchaseDocumentLines.quantity }).from(purchaseDocumentLines).where(eq(purchaseDocumentLines.documentId, id)).all();
  if (!lines.length) throw conflict("Ajoutez au moins une ligne avant de valider.");
  if (lines.some((l) => l.qty <= 0)) throw conflict("Les quantités doivent être positives. Pour un retour, faites un avoir fournisseur.");
  if (doc.type === "invoice" && !doc.supplierReference) throw validationError({ supplierReference: "Indiquez le n° de la facture du fournisseur." });
  const quota = new ChainQuota(tx, "purchases", doc.type, { excludeId: id });
  for (const l of lines) {
    if (!l.sourceLineId) continue;
    if (l.qty > quota.remaining(l.sourceLineId)) throw conflict("Certaines quantités dépassent ce qui reste à transformer sur le document d'origine. Ouvrez le brouillon et ajustez-les.");
    quota.take(l.sourceLineId, l.qty);
  }
  assertNewReference(tx, doc, id);
  if (doc.type === "credit_note") assertCreditable(tx, id, doc.total);
  const settings = purchaseSettings(tx);
  const year = doc.date.slice(0, 4);
  const number = formatNumber(settings.numberFormat, settings.prefixes[doc.type] || PURCHASE_LABELS[doc.type].prefix, doc.date, nextSequence(`purchases.${doc.type}.${year}`, tx));
  tx.update(purchaseDocuments)
    .set({ status: "validated", number, validatedAt: new Date(), validatedBy: userId, supplierSnapshot: supplierSnapshot(doc.supplierId, tx) })
    .where(eq(purchaseDocuments.id, id))
    .run();
  const pricesUpdated = settings.updateSupplierPrices && (doc.type === "receipt" || doc.type === "invoice") ? updateSupplierPrices(tx, id, doc.supplierId) : 0;
  return { number, pricesUpdated };
}

/* ───────────────────────────── load ───────────────────────────── */

export function loadPurchase(id: number) {
  const doc = db.select().from(purchaseDocuments).where(eq(purchaseDocuments.id, id)).get();
  if (!doc) return null;
  const lines = db.select().from(purchaseDocumentLines).where(eq(purchaseDocumentLines.documentId, id)).orderBy(asc(purchaseDocumentLines.position)).all();
  const linkCols = { id: purchaseDocuments.id, type: purchaseDocuments.type, number: purchaseDocuments.number, status: purchaseDocuments.status, date: purchaseDocuments.date, total: purchaseDocuments.total };
  const sources = db.select(linkCols).from(purchaseDocumentLinks).innerJoin(purchaseDocuments, eq(purchaseDocuments.id, purchaseDocumentLinks.sourceId)).where(eq(purchaseDocumentLinks.targetId, id)).all();
  const derived = db.select(linkCols).from(purchaseDocumentLinks).innerJoin(purchaseDocuments, eq(purchaseDocuments.id, purchaseDocumentLinks.targetId)).where(eq(purchaseDocumentLinks.sourceId, id)).all();
  const targets = doc.status === "validated" ? PURCHASE_FLOW[doc.type].targets : [];
  const quotas = targets.map((t) => ({ type: t, quota: new ChainQuota(db, "purchases", t) }));
  const nameOf = (uid: number | null) => (uid ? db.select({ name: users.name }).from(users).where(eq(users.id, uid)).get()?.name ?? null : null);
  const supplier = db.select().from(suppliers).where(eq(suppliers.id, doc.supplierId)).get();
  return {
    ...doc,
    lines: lines.map((l) => ({ ...l, transformed: Object.fromEntries(quotas.map((q) => [q.type, l.quantity - q.quota.remaining(l.id)])) as Partial<Record<PurchaseType, number>> })),
    supplier: doc.status !== "draft" && doc.supplierSnapshot ? { id: doc.supplierId, ...doc.supplierSnapshot } : supplier ? { id: supplier.id, ...supplierSnapshot(supplier.id, db) } : null,
    sources,
    derived,
    targets,
    createdByName: nameOf(doc.createdBy),
    validatedByName: nameOf(doc.validatedBy),
  };
}

/* ───────────────────────────── convert ───────────────────────────── */

/** Commande → réception → facture → avoir; several sources of the same supplier merge into one draft. */
export function convertPurchases(tx: Tx, sourceIds: number[], type: PurchaseType, date: string, userId: number | null): number {
  const sources = tx.select().from(purchaseDocuments).where(inArray(purchaseDocuments.id, sourceIds)).orderBy(asc(purchaseDocuments.date), asc(purchaseDocuments.id)).all();
  if (sources.length !== new Set(sourceIds).size) throw notFound("Document d'origine introuvable.");
  for (const s of sources) {
    if (s.status !== "validated") throw conflict(`${PURCHASE_LABELS[s.type].one} ${s.number ?? "#" + s.id} : seuls les documents validés peuvent être transformés.`);
    if (!PURCHASE_FLOW[s.type].targets.includes(type)) throw conflict(`Un(e) ${PURCHASE_LABELS[s.type].one.toLowerCase()} ne peut pas être transformé(e) en ${PURCHASE_LABELS[type].one.toLowerCase()}.`);
  }
  if (new Set(sources.map((s) => s.supplierId)).size > 1) throw conflict("Les documents à regrouper doivent appartenir au même fournisseur.");

  const srcLines = tx.select().from(purchaseDocumentLines).where(inArray(purchaseDocumentLines.documentId, sources.map((s) => s.id))).orderBy(asc(purchaseDocumentLines.documentId), asc(purchaseDocumentLines.position)).all();
  const quota = new ChainQuota(tx, "purchases", type);
  const lines = srcLines.flatMap((l) => {
    const remaining = quota.takeUpTo(l.id, l.quantity);
    if (!remaining) return [];
    return [{ sourceLineId: l.id, variantId: l.variantId, sku: l.sku, supplierSku: l.supplierSku, description: l.description, unit: l.unit, quantity: remaining, unitPrice: l.unitPrice, discountBp: l.discountBp, taxBp: l.taxBp, fodec: l.fodec }];
  });
  if (!lines.length) throw conflict(`Tout a déjà été transformé en ${PURCHASE_LABELS[type].many.toLowerCase()}.`);
  const first = sources[0];
  const refs = sources.map((s) => s.number).filter(Boolean).join(", ");
  const id = writePurchase(
    tx,
    { type, supplierId: first.supplierId, date, dueDate: null, supplierReference: null, notes: null, internalNotes: refs ? `Origine : ${refs}` : null, applyStamp: true, lines, ext: first.ext },
    userId,
  );
  tx.insert(purchaseDocumentLinks).values(sources.map((s) => ({ sourceId: s.id, targetId: id }))).run();
  return id;
}

/* ───────────────────────────── on order ───────────────────────────── */

/**
 * Quantities on validated purchase orders not yet received or invoiced, per variant id
 * (and per "variantId:warehouseId" when a default warehouse is given).
 */
export function onOrderQuantities(tx: Tx = db, defaultWarehouseId = 0) {
  const rows = tx.all<{ variantId: number; warehouseId: number; qty: number }>(sql`
    select l.variant_id as variantId,
           coalesce(json_extract(d.ext, '$.stock.warehouseId'), ${defaultWarehouseId}) as warehouseId,
           -- received and invoiced units are the same ones: the larger of the two, not their sum
           sum(max(0, l.quantity - coalesce((
             select max(q) from (
               select sum(c.quantity) as q from purchase_document_lines c join purchase_documents cd on cd.id = c.document_id
               where c.source_line_id = l.id and cd.type in ('receipt', 'invoice') and cd.status <> 'cancelled' group by cd.type
             )
           ), 0))) as qty
    from purchase_document_lines l join purchase_documents d on d.id = l.document_id
    where d.type = 'order' and d.status = 'validated' and l.variant_id is not null
    group by 1, 2`);
  return new Map(rows.filter((r) => r.qty > 0).map((r) => [`${r.variantId}:${r.warehouseId}`, r.qty]));
}
