import { and, asc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import {
  computeDocument, DEFAULT_FODEC_BP, DEFAULT_STAMP_MILLIMES, formatAmount, formatQty, PURCHASE_FLOW, PURCHASE_LABELS, type PurchaseType,
} from "@app/shared";
import { users } from "../../core/schema";
import { assertFresh, assertPostingDate, isClosed, getSetting, nextSequence, nextVersion } from "../../core/services";
import { db, type Tx } from "../../db/client";
import { assertNotClosed, ChainQuota, checkCreditNote, correctedPrice, isPriceCorrection, linkLines, openQuantitySql, trimCreditNote } from "../../lib/chain";
import { nextFreeNumber } from "../../lib/numbering";
import { conflict, notFound, validationError } from "../../lib/errors";
import { assertTotal, frDate, localToday } from "../../lib/http";
import { unitCosts } from "../products/service";
import { documentWarehouseSql } from "../stock/service";
import { productSuppliers, products, suppliers, units, variants } from "../products/schema";
import { purchaseDocumentLines, purchaseDocumentLinks, purchaseDocuments, type PriceChange, type SupplierSnapshot } from "./schema";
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

/**
 * Day that decides the month of a purchase. An invoice is needed to deduct its TVA (art. 9-I-2 of the code):
 * one that came late counts from the day it arrived.
 */
export const DEDUCTED_ON = "coalesce(d.received_on, d.date)";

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
  const changes: PriceChange[] = [];
  for (const l of lines) {
    const cur = supplierTerms(tx, supplierId, l.variantId!);
    if (cur) {
      if (cur.unitPrice === l.unitPrice && cur.discountBp === l.discountBp) continue;
      tx.update(productSuppliers)
        .set({ purchasePrice: l.unitPrice, discountBp: l.discountBp, ...(cur.supplierSku ? {} : { supplierSku: l.supplierSku }) })
        .where(eq(productSuppliers.id, cur.id))
        .run();
      changes.push({ id: cur.id, price: l.unitPrice, discountBp: l.discountBp, before: { price: cur.unitPrice, discountBp: cur.discountBp } });
    } else {
      // first purchase from this supplier: add them to the product's suppliers
      const { id } = tx.insert(productSuppliers)
        .values({ productId: l.productId!, variantId: l.hasVariants ? l.variantId : null, supplierId, supplierSku: l.supplierSku, purchasePrice: l.unitPrice, discountBp: l.discountBp })
        .returning({ id: productSuppliers.id }).get();
      changes.push({ id, price: l.unitPrice, discountBp: l.discountBp, before: null });
    }
  }
  if (changes.length) tx.update(purchaseDocuments).set({ priceChanges: changes }).where(eq(purchaseDocuments.id, docId)).run();
  return changes.length;
}

/**
 * A cancelled document takes back the supplier prices it wrote: the price of the last document that stands
 * comes back, else the one before them all. A price changed since then (by hand, or by a later document) stays.
 */
export function restoreSupplierPrices(tx: Tx, docId: number, supplierId: number) {
  const mine = tx.select({ c: purchaseDocuments.priceChanges }).from(purchaseDocuments).where(eq(purchaseDocuments.id, docId)).get()?.c ?? [];
  if (!mine.length) return;
  const history = tx
    .select({ id: purchaseDocuments.id, status: purchaseDocuments.status, changes: purchaseDocuments.priceChanges })
    .from(purchaseDocuments)
    .where(and(eq(purchaseDocuments.supplierId, supplierId), sql`${purchaseDocuments.priceChanges} is not null`))
    .orderBy(asc(purchaseDocuments.validatedAt), asc(purchaseDocuments.id))
    .all();
  for (const id of new Set(mine.map((c) => c.id))) {
    const written = mine.filter((c) => c.id === id).at(-1)!;
    const cur = tx.select().from(productSuppliers).where(eq(productSuppliers.id, id)).get();
    if (!cur || cur.purchasePrice !== written.price || cur.discountBp !== written.discountBp) continue;
    const all = history.flatMap((h) => (h.changes ?? []).filter((c) => c.id === id).map((c) => ({ ...c, stands: h.status === "validated" && h.id !== docId })));
    const last = all.filter((c) => c.stands).at(-1);
    const back = last ? { price: last.price, discountBp: last.discountBp } : all[0].before;
    if (back) tx.update(productSuppliers).set({ purchasePrice: back.price, discountBp: back.discountBp }).where(eq(productSuppliers.id, id)).run();
    else tx.delete(productSuppliers).where(eq(productSuppliers.id, id)).run();
  }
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
  const ext = input.ext ?? (existingId ? tx.select({ ext: purchaseDocuments.ext }).from(purchaseDocuments).where(eq(purchaseDocuments.id, existingId)).get()?.ext : undefined);
  lines.forEach((l, i) => {
    if (!l.sourceLineId) return;
    const src = tx.select({ unitPrice: purchaseDocumentLines.unitPrice, discountBp: purchaseDocumentLines.discountBp, quantity: purchaseDocumentLines.quantity }).from(purchaseDocumentLines).where(eq(purchaseDocumentLines.id, l.sourceLineId)).get()!;
    const correction = isPriceCorrection(input.type, ext, l, src);
    const left = correction ? src.quantity : quota.remaining(l.sourceLineId);
    if (!correction) quota.take(l.sourceLineId, l.quantity);
    if (l.quantity > left) throw validationError({ [`lines.${i}.quantity`]: `Dépasse la quantité restante sur le document d'origine (${formatQty(Math.max(0, left))}).` });
  });

  const flow = PURCHASE_FLOW[input.type];
  if (flow.hasDueDate && input.dueDate && input.dueDate < input.date) throw validationError({ dueDate: "Antérieure à la date du document." });
  if (input.type === "invoice" && input.receivedOn && input.receivedOn < input.date) throw validationError({ receivedOn: "Antérieure à la date de la facture." });
  assertNewReference(tx, input, existingId);
  const totals = computeDocument(lines, { fodecBp: DEFAULT_FODEC_BP, stamp: flow.stamped && input.applyStamp ? DEFAULT_STAMP_MILLIMES : 0 });
  assertTotal(totals.total);
  const row = {
    type: input.type, supplierId: input.supplierId, date: input.date,
    dueDate: !flow.hasDueDate ? null : input.dueDate ?? (input.type === "invoice" ? addDays(input.date, supplier.paymentTermsDays) : null),
    receivedOn: input.type === "invoice" ? input.receivedOn : null,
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
  linkSources(tx, docId, input.supplierId);
  if (existingId && input.type === "credit_note") checkCreditNote(tx, "purchases", docId);
  return docId;
}

/** The document is linked to those its lines come from, and no longer to those of a former supplier. */
function linkSources(tx: Tx, docId: number, supplierId: number) {
  tx.run(sql`delete from purchase_document_links where target_id = ${docId} and source_id in (select id from purchase_documents where supplier_id <> ${supplierId})`);
  tx.run(sql`insert or ignore into purchase_document_links (source_id, target_id)
    select distinct s.document_id, l.document_id from purchase_document_lines l join purchase_document_lines s on s.id = l.source_line_id where l.document_id = ${docId}`);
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

/* ───────────────────────────── validate ───────────────────────────── */

/**
 * Day a document is recorded at: its own date, or the day it arrived when its date is in a closed period.
 * A late invoice then changes nothing in the months already declared.
 */
export const purchasePostingDate = (doc: { date: string; receivedOn: string | null }, tx: Tx) =>
  doc.receivedOn && isClosed(doc.date, tx) ? doc.receivedOn : doc.date;

export function validatePurchase(tx: Tx, id: number, userId: number | null, sentVersion?: string | null): { number: string; pricesUpdated: number } {
  const doc = tx.select().from(purchaseDocuments).where(eq(purchaseDocuments.id, id)).get();
  if (!doc) throw notFound("Document introuvable.");
  if (doc.status !== "draft") throw conflict("Ce document est déjà validé ou annulé.");
  assertFresh(tx, "purchases.document", id, doc.updatedAt, sentVersion);
  if (doc.receivedOn && doc.receivedOn > localToday()) throw validationError({ receivedOn: "Dans le futur." }, "La date de réception de la facture est dans le futur.");
  const posting = purchasePostingDate(doc, tx);
  if (doc.type === "invoice" && !doc.receivedOn && isClosed(posting, tx)) {
    throw validationError({ receivedOn: "Indiquez quand la facture est arrivée." }, `La période du ${frDate(doc.date)} est clôturée. Si la facture est arrivée après, indiquez sa date de réception : sa TVA sera déduite ce mois-là.`);
  }
  assertPostingDate(posting, tx);
  const lines = tx.select({ sourceLineId: purchaseDocumentLines.sourceLineId, qty: purchaseDocumentLines.quantity, unitPrice: purchaseDocumentLines.unitPrice, discountBp: purchaseDocumentLines.discountBp }).from(purchaseDocumentLines).where(eq(purchaseDocumentLines.documentId, id)).all();
  if (!lines.length) throw conflict("Ajoutez au moins une ligne avant de valider.");
  if (lines.some((l) => l.qty <= 0)) throw conflict("Les quantités doivent être positives. Pour un retour, faites un avoir fournisseur.");
  if (doc.type === "invoice" && !doc.supplierReference) throw validationError({ supplierReference: "Indiquez le n° de la facture du fournisseur." });
  const quota = new ChainQuota(tx, "purchases", doc.type, { excludeId: id });
  for (const l of lines) {
    if (!l.sourceLineId) continue;
    const src = tx.select({ unitPrice: purchaseDocumentLines.unitPrice, discountBp: purchaseDocumentLines.discountBp }).from(purchaseDocumentLines).where(eq(purchaseDocumentLines.id, l.sourceLineId)).get();
    if (src && isPriceCorrection(doc.type, doc.ext, l, src)) continue; // an amount, not a quantity
    if (l.qty > quota.remaining(l.sourceLineId)) throw conflict("Certaines quantités dépassent ce qui reste à transformer sur le document d'origine. Ouvrez le brouillon et ajustez-les.");
    quota.take(l.sourceLineId, l.qty);
  }
  assertNewReference(tx, doc, id);
  if (doc.type === "credit_note") trimCreditNote(tx, "purchases", id, checkCreditNote(tx, "purchases", id));
  const settings = purchaseSettings(tx);
  const year = doc.date.slice(0, 4);
  const number = nextFreeNumber(settings.numberFormat, settings.prefixes[doc.type] || PURCHASE_LABELS[doc.type].prefix, doc.date, () => nextSequence(`purchases.${doc.type}.${year}`, tx),
    (n) => !!tx.select({ id: purchaseDocuments.id }).from(purchaseDocuments).where(and(eq(purchaseDocuments.type, doc.type), eq(purchaseDocuments.number, n))).get());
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
  const targets = doc.status === "validated" && !doc.closedAt ? PURCHASE_FLOW[doc.type].targets : [];
  const quotas = targets.map((t) => ({ type: t, quota: new ChainQuota(db, "purchases", t, { withReturns: true }) }));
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
    assertNotClosed(s);
    if (s.status !== "validated") throw conflict(`${PURCHASE_LABELS[s.type].one} ${s.number ?? "#" + s.id} : seuls les documents validés peuvent être transformés.`);
    if (!PURCHASE_FLOW[s.type].targets.includes(type)) throw conflict(`Un(e) ${PURCHASE_LABELS[s.type].one.toLowerCase()} ne peut pas être transformé(e) en ${PURCHASE_LABELS[type].one.toLowerCase()}.`);
  }
  const later = type === "credit_note" ? sources.find((s) => s.date > date) : undefined;
  if (later) throw validationError({ date: `Antérieure à la facture ${later.number} du ${frDate(later.date)}.` });
  if (new Set(sources.map((s) => s.supplierId)).size > 1) throw conflict("Les documents à regrouper doivent appartenir au même fournisseur.");

  const srcLines = tx.select().from(purchaseDocumentLines).where(inArray(purchaseDocumentLines.documentId, sources.map((s) => s.id))).orderBy(asc(purchaseDocumentLines.documentId), asc(purchaseDocumentLines.position)).all();
  const quota = new ChainQuota(tx, "purchases", type);
  const lines = srcLines.flatMap((l) => {
    const remaining = quota.takeUpTo(l.id, l.quantity);
    if (!remaining) return [];
    return [{ sourceLineId: l.id, variantId: l.variantId, sku: l.sku, supplierSku: l.supplierSku, description: l.description, unit: l.unit, quantity: remaining, unitPrice: type === "credit_note" ? correctedPrice(tx, "purchases", l) : l.unitPrice, discountBp: l.discountBp, taxBp: l.taxBp, fodec: l.fodec }];
  });
  if (!lines.length) throw conflict(`Tout a déjà été transformé en ${PURCHASE_LABELS[type].many.toLowerCase()}.`);
  // a document with nothing left is not an origin
  const origins = sources.filter((s) => srcLines.some((l) => l.documentId === s.id && lines.some((x) => x.sourceLineId === l.id)));
  const first = origins[0];
  const refs = origins.map((s) => s.number).filter(Boolean).join(", ");
  return writePurchase(
    tx,
    { type, supplierId: first.supplierId, date, dueDate: null, receivedOn: null, supplierReference: null, notes: null, internalNotes: refs ? `Origine : ${refs}` : null, applyStamp: true, lines, ext: first.ext },
    userId,
  );
}

/* ───────────────────────────── on order ───────────────────────────── */

/**
 * Quantities on validated purchase orders not yet received or invoiced, per variant id
 * (and per "variantId:warehouseId" when a default warehouse is given).
 */
export function onOrderQuantities(tx: Tx = db, defaultWarehouseId = 0) {
  const rows = tx.all<{ variantId: number; warehouseId: number; qty: number }>(sql`
    select l.variant_id as variantId,
           ${documentWarehouseSql(defaultWarehouseId)} as warehouseId,
           sum(${openQuantitySql("purchases")}) as qty
    from purchase_document_lines l join purchase_documents d on d.id = l.document_id
    where d.type = 'order' and d.status = 'validated' and l.variant_id is not null
    group by 1, 2`);
  return new Map(rows.filter((r) => r.qty > 0).map((r) => [`${r.variantId}:${r.warehouseId}`, r.qty]));
}

/** Links a draft typed by hand to the documents its goods come from (commande, réception, or the invoice already made). */
export function linkPurchase(tx: Tx, id: number, userId: number | null, mayView: (type: string) => boolean) {
  const doc = tx.select().from(purchaseDocuments).where(eq(purchaseDocuments.id, id)).get();
  if (!doc) throw notFound("Document introuvable.");
  if (doc.status !== "draft") throw conflict("Seul un brouillon peut être rattaché.");
  const own = tx.select().from(purchaseDocumentLines).where(eq(purchaseDocumentLines.documentId, id)).orderBy(asc(purchaseDocumentLines.position)).all();
  const { lines, sourceIds } = linkLines(tx, "purchases", id, doc.type, own, mayView);
  writePurchase(tx, { ...doc, ext: undefined, updatedAt: undefined, applyStamp: doc.stamp > 0, lines }, userId, id);
  return sourceIds;
}

/** Invoice lines whose price differs from the receipt or order they come from. */
export function priceDifferences(tx: Tx, id: number): string[] {
  return tx.all<{ name: string; was: number; now: number }>(sql`
    select coalesce(l.sku, l.description) as name, round(s.net * 1000.0 / s.quantity) as was, round(l.net * 1000.0 / l.quantity) as now
    from purchase_document_lines l join purchase_document_lines s on s.id = l.source_line_id
    where l.document_id = ${id} and l.variant_id is not null and l.quantity > 0 and s.quantity > 0 and s.net > 0
      and abs(round(s.net * 1000.0 / s.quantity) - round(l.net * 1000.0 / l.quantity)) > 1
    order by l.position`).map((r) => `${r.name} (${formatAmount(r.was)} → ${formatAmount(r.now)})`);
}

/** Another receipt with the same supplier BL number. Only a warning: one BL may be received in several parts. */
export const sameDeliveryNote = (tx: Tx, id: number) =>
  tx.get<{ number: string; date: string; reference: string }>(sql`
    select o.number, o.date, d.supplier_reference as reference from purchase_documents d
    join purchase_documents o on o.supplier_id = d.supplier_id and o.type = 'receipt' and o.status = 'validated' and o.id <> d.id
    where d.id = ${id} and trim(coalesce(d.supplier_reference, '')) <> '' and substr(o.date, 1, 4) = substr(d.date, 1, 4)
      and upper(replace(o.supplier_reference, ' ', '')) = upper(replace(d.supplier_reference, ' ', ''))
    order by o.id limit 1`);

/** Articles bought at twice their usual cost or more, or at half of it or less: often the price of a whole box. */
export function unusualPrices(tx: Tx, id: number, showCost: boolean): string[] {
  const lines = tx.all<{ variantId: number; name: string; price: number }>(sql`
    select l.variant_id as variantId, coalesce(l.sku, l.description) as name, round((l.net + l.fodec_amount) * 1000.0 / l.quantity) as price
    from purchase_document_lines l join purchase_documents d on d.id = l.document_id
    where d.id = ${id} and l.variant_id is not null and l.quantity > 0 and l.net > 0
      and (d.type <> 'invoice' or l.source_line_id is null) -- an invoice is compared with what was received
    order by l.position`);
  const costs = unitCosts(lines.map((l) => l.variantId), tx);
  return lines.flatMap((l) => {
    const cost = costs.get(l.variantId)?.cost;
    if (!cost || (l.price < cost * 2 && l.price * 2 > cost)) return [];
    return [showCost ? `${l.name} (${formatAmount(l.price)} pour un coût de ${formatAmount(cost)})` : l.name];
  });
}
