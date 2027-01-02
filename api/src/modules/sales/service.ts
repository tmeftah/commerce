import { and, asc, desc, eq, inArray, isNotNull, isNull, lte, ne, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import {
  computeDocument, DEFAULT_FODEC_BP, formatAmount, formatRate, formatQty, DEFAULT_STAMP_MILLIMES, DOCUMENT_FLOW, DOCUMENT_LABELS, exactTtc, lossBelowCost, type DocumentType,
} from "@app/shared";
import { users } from "../../core/schema";
import { can } from "../../core/auth";
import { assertFresh, assertOpenPeriod, assertPostingDate, getSetting, nextSequence, nextVersion } from "../../core/services";
import { db, type Tx } from "../../db/client";
import { assertNotClosed, ChainQuota, checkCreditNote, correctedPrice, isPriceCorrection, isReturn, linkLines, trimCreditNote } from "../../lib/chain";
import { nextFreeNumber } from "../../lib/numbering";
import { conflict, notFound, validationError } from "../../lib/errors";
import { assertTotal, frDate, localToday } from "../../lib/http";
import { listSome, raise, type ControlMode, type Issue } from "../issues";
import { priceLists, products, taxRates, units, variants } from "../products/schema";
import { defaultPriceListId, resolvePrice, unitCosts } from "../products/service";
import type { AuthUser } from "../types";
import { customers, salesDocumentLines, salesDocumentLinks, salesDocuments, type CustomerSnapshot } from "./schema";
import type { DocumentInput } from "./validation";

export interface SalesSettings {
  stampMillimes: number;
  fodecBp: number;
  quoteValidityDays: number;
  numberFormat: string; // tokens: {PREFIX} {YYYY} {YY} {SEQ} {SEQ4} {SEQ5} {SEQ6}
  prefixes: Record<DocumentType, string>;
  footer: string; // printed at the bottom of every document
  invoiceTerms: string;
  /** Selling below the cost price (CMP, else supplier price). */
  belowCostMode: ControlMode;
  /** Articles at price 0 or with a 100 % discount. */
  freeMode: ControlMode;
  /** Prices of TTC lists stay exact on documents, whatever the quantity: the TVA takes the rounding. */
  exactTtc: boolean;
}

export const DEFAULT_SALES_SETTINGS: SalesSettings = {
  stampMillimes: DEFAULT_STAMP_MILLIMES,
  fodecBp: DEFAULT_FODEC_BP,
  quoteValidityDays: 30,
  numberFormat: "{PREFIX}{YY}-{SEQ5}",
  prefixes: Object.fromEntries(Object.entries(DOCUMENT_LABELS).map(([k, v]) => [k, v.prefix])) as Record<DocumentType, string>,
  footer: "",
  invoiceTerms: "",
  belowCostMode: "block",
  freeMode: "block",
  exactTtc: true,
};

export const salesSettings = (tx: Tx = db) => getSetting("sales", DEFAULT_SALES_SETTINGS, tx);

export function addDays(date: string, days: number) {
  const d = new Date(date + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function customerSnapshot(customerId: number, tx: Tx = db): CustomerSnapshot {
  const c = tx.select().from(customers).where(eq(customers.id, customerId)).get();
  if (!c) throw validationError({ customerId: "Client introuvable." });
  return {
    code: c.code, name: c.name, matriculeFiscal: c.matriculeFiscal, address: c.address, city: c.city,
    postalCode: c.postalCode, phone: c.phone, email: c.email, vatExempt: c.vatExempt, exemptionRef: c.exemptionRef,
  };
}

interface WriteOptions {
  canOverridePrices: boolean;
  /** Timbre to keep (a corrected invoice), instead of the current setting. */
  stamp?: number;
  /** Lines at 0 % come from a time when the customer was exempt: they take their TVA back. */
  restoreTax?: boolean;
}

/** TVA rate of an article, or the default one for a line typed by hand. */
const articleTax = (tx: Tx, variantId: number | null | undefined): number | undefined =>
  (variantId
    ? tx.select({ bp: taxRates.rateBp }).from(variants).innerJoin(products, eq(products.id, variants.productId)).innerJoin(taxRates, eq(taxRates.id, products.taxRateId)).where(eq(variants.id, variantId)).get()
    : tx.select({ bp: taxRates.rateBp }).from(taxRates).where(eq(taxRates.isDefault, true)).get()
  )?.bp;
const normalTax = (tx: Tx, variantId: number | null | undefined) => articleTax(tx, variantId) ?? 0;

/**
 * Normalizes lines (product snapshot, price policy, exemption), computes totals and
 * writes the document. Returns the document id.
 */
export function writeDocument(tx: Tx, input: DocumentInput, userId: number, opts: WriteOptions, existingId?: number): number {
  const settings = salesSettings(tx);
  const customer = tx.select().from(customers).where(eq(customers.id, input.customerId)).get();
  if (!customer) throw validationError({ customerId: "Client introuvable." });
  const priceListId = input.priceListId ?? customer.priceListId ?? defaultPriceListId(tx);
  if (priceListId && !tx.select({ id: priceLists.id }).from(priceLists).where(eq(priceLists.id, priceListId)).get()) {
    throw validationError({ priceListId: "Liste de prix introuvable." }, "Liste de prix introuvable : elle a été supprimée. Choisissez-en une autre.");
  }

  const lines = input.lines.map((l, i) => {
    let { description, sku, unit, taxBp, fodec, unitPrice, discountBp } = l;
    let productId: number | null = null;
    let regularPrice: number | null = null;
    let priceTtc: number | null = null;
    const src = l.sourceLineId
      ? tx.select().from(salesDocumentLines).where(eq(salesDocumentLines.id, l.sourceLineId)).get()
      : undefined;
    let wasExempt = opts.restoreTax ?? false;
    if (l.sourceLineId && !src) throw validationError({ [`lines.${i}.sourceLineId`]: "Ligne d'origine introuvable." });
    if (src) {
      const srcDoc = tx.select({ status: salesDocuments.status, customerId: salesDocuments.customerId, snapshot: salesDocuments.customerSnapshot }).from(salesDocuments).where(eq(salesDocuments.id, src.documentId)).get();
      wasExempt ||= !!srcDoc?.snapshot?.vatExempt;
      if (srcDoc?.status !== "validated" || srcDoc.customerId !== input.customerId) {
        throw validationError({ [`lines.${i}.sourceLineId`]: "La ligne d'origine doit provenir d'un document validé du même client." });
      }
    }
    if (src && !opts.canOverridePrices) {
      // transformed lines keep the commercial terms agreed on the source document
      ({ unitPrice, discountBp, taxBp, fodec } = src);
      if (input.type === "credit_note") unitPrice = correctedPrice(tx, "sales", src, existingId);
      productId = src.productId;
      sku = src.sku;
      unit = src.unit;
      description ||= src.description;
    } else if (l.variantId) {
      const v = tx
        .select({
          productId: products.id, sku: variants.sku, name: products.name, variantName: variants.name, hasVariants: products.hasVariants,
          unit: units.symbol, taxBp: taxRates.rateBp, fodec: products.fodec,
        })
        .from(variants)
        .innerJoin(products, eq(products.id, variants.productId))
        .leftJoin(units, eq(units.id, products.unitId))
        .leftJoin(taxRates, eq(taxRates.id, products.taxRateId))
        .where(eq(variants.id, l.variantId))
        .get();
      if (!v) throw validationError({ [`lines.${i}.variantId`]: "Article introuvable." });
      productId = v.productId;
      sku = v.sku;
      unit = v.unit ?? unit;
      description ||= v.hasVariants && v.variantName ? `${v.name} — ${v.variantName}` : v.name;
      const p = priceListId ? resolvePrice(l.variantId, priceListId, l.quantity, input.date, tx) : null;
      if (!opts.canOverridePrices) {
        // price & tax come from the catalogue, discount from the customer's terms
        unitPrice = p?.ht ?? 0;
        taxBp = v.taxBp ?? 0;
        fodec = v.fodec;
        discountBp = customer.discountBp;
      }
      // a price typed by hand is no longer the promotion
      if (p && unitPrice === p.ht) regularPrice = p.regularHt ?? null;
      // the list decides; once its price has changed, the line keeps the TTC price it had
      priceTtc = p && unitPrice === p.ht ? (settings.exactTtc ? p.exactTtc ?? null : null) : l.priceTtc ?? null;
    }
    // a transformed line stays marked as on its source, even once the promotion is over
    if (src) {
      regularPrice = unitPrice === src.unitPrice ? src.regularPrice : null;
      priceTtc = unitPrice === src.unitPrice ? src.priceTtc : null;
    }
    // an avoir gives back the TVA that was invoiced, even if the customer is exempt since then
    if (customer.vatExempt && !(src && input.type === "credit_note")) taxBp = 0;
    // made while the customer was exempt, and no longer: the TVA is due again
    if (wasExempt && !customer.vatExempt && !taxBp && unitPrice && !(src && input.type === "credit_note")) taxBp = normalTax(tx, l.variantId);
    return {
      position: i, sourceLineId: l.sourceLineId ?? null, productId, variantId: (src && !opts.canOverridePrices ? src.variantId : l.variantId) ?? null, sku: sku ?? null, description: description || "—", unit: unit ?? null,
      quantity: l.quantity, unitPrice, regularPrice, priceTtc: exactTtc({ unitPrice, taxBp, fodec, priceTtc }, settings.fodecBp), discountBp, taxBp, fodec,
    };
  });

  // a transformed line cannot carry more than what is left on its source line
  const quota = new ChainQuota(tx, "sales", input.type, { excludeId: existingId });
  const ext = input.ext ?? (existingId ? tx.select({ ext: salesDocuments.ext }).from(salesDocuments).where(eq(salesDocuments.id, existingId)).get()?.ext : undefined);
  lines.forEach((l, i) => {
    if (!l.sourceLineId) return;
    const src = tx.select({ unitPrice: salesDocumentLines.unitPrice, discountBp: salesDocumentLines.discountBp, quantity: salesDocumentLines.quantity }).from(salesDocumentLines).where(eq(salesDocumentLines.id, l.sourceLineId)).get()!;
    const correction = isPriceCorrection(input.type, ext, l, src);
    const left = correction ? src.quantity : quota.remaining(l.sourceLineId);
    if (!correction) quota.take(l.sourceLineId, l.quantity);
    if (l.quantity > left) throw validationError({ [`lines.${i}.quantity`]: `Dépasse la quantité restante sur le document d'origine (${formatQty(Math.max(0, left))}).` });
  });

  const flow = DOCUMENT_FLOW[input.type];
  if (flow.hasDueDate && input.dueDate && input.dueDate < input.date) throw validationError({ dueDate: "Antérieure à la date du document." });
  const stamp = flow.stamped && !customer.stampExempt ? opts.stamp ?? settings.stampMillimes : 0;
  const totals = computeDocument(lines, { fodecBp: settings.fodecBp, stamp });
  assertTotal(totals.total);

  const docRow = {
    type: input.type,
    customerId: input.customerId,
    date: input.date,
    dueDate: !flow.hasDueDate
      ? null
      : input.dueDate ??
        (input.type === "invoice" ? addDays(input.date, customer.paymentTermsDays) : input.type === "quote" ? addDays(input.date, settings.quoteValidityDays) : null),
    reference: input.reference,
    priceListId,
    notes: input.notes,
    internalNotes: input.internalNotes,
    gross: totals.gross, discount: totals.discount, net: totals.net, fodec: totals.fodec, tax: totals.tax, stamp: totals.stamp,
    total: totals.total, taxGroups: totals.taxGroups,
    ...(input.ext !== undefined ? { ext: input.ext } : {}),
  };

  let docId: number;
  if (existingId) {
    const cur = tx.select({ status: salesDocuments.status, type: salesDocuments.type, updatedAt: salesDocuments.updatedAt }).from(salesDocuments).where(eq(salesDocuments.id, existingId)).get();
    if (!cur) throw notFound("Document introuvable.");
    if (cur.status !== "draft") throw conflict("Seuls les brouillons peuvent être modifiés.");
    if (cur.type !== input.type) throw conflict("Le type d'un document ne peut pas être changé : utilisez « Convertir ».");
    assertFresh(tx, "sales.document", existingId, cur.updatedAt, input.updatedAt);
    tx.update(salesDocuments).set({ ...docRow, updatedAt: nextVersion(cur.updatedAt) }).where(eq(salesDocuments.id, existingId)).run();
    tx.delete(salesDocumentLines).where(eq(salesDocumentLines.documentId, existingId)).run();
    docId = existingId;
  } else {
    docId = tx.insert(salesDocuments).values({ ...docRow, createdBy: userId }).returning({ id: salesDocuments.id }).get().id;
  }
  if (lines.length) {
    tx.insert(salesDocumentLines)
      .values(
        lines.map((l, i) => ({
          ...l, documentId: docId, gross: totals.lines[i].gross, discount: totals.lines[i].discount, net: totals.lines[i].net,
          fodecAmount: totals.lines[i].fodec, tax: totals.lines[i].tax, total: totals.lines[i].total,
        })),
      )
      .run();
  }
  linkSources(tx, docId, input.customerId);
  if (existingId && input.type === "credit_note") checkCreditNote(tx, "sales", docId);
  return docId;
}

/** The document is linked to those its lines come from, and no longer to those of a former customer. */
function linkSources(tx: Tx, docId: number, customerId: number) {
  tx.run(sql`delete from sales_document_links where target_id = ${docId} and source_id in (select id from sales_documents where customer_id <> ${customerId})`);
  tx.run(sql`insert or ignore into sales_document_links (source_id, target_id)
    select distinct s.document_id, l.document_id from sales_document_lines l join sales_document_lines s on s.id = l.source_line_id where l.document_id = ${docId}`);
}

/** Locks a draft: assigns its legal number and freezes the customer details. */
export function validateDocument(tx: Tx, id: number, userId: number, sentVersion?: string | null) {
  const doc = tx.select().from(salesDocuments).where(eq(salesDocuments.id, id)).get();
  if (!doc) throw notFound("Document introuvable.");
  if (doc.status !== "draft") throw conflict("Ce document est déjà validé ou annulé.");
  assertFresh(tx, "sales.document", id, doc.updatedAt, sentVersion);
  assertPostingDate(doc.date, tx);
  const lines = tx
    .select({ sourceLineId: salesDocumentLines.sourceLineId, quantity: salesDocumentLines.quantity, unitPrice: salesDocumentLines.unitPrice, discountBp: salesDocumentLines.discountBp })
    .from(salesDocumentLines)
    .where(eq(salesDocumentLines.documentId, id))
    .orderBy(asc(salesDocumentLines.position))
    .all();
  if (!lines.length) throw conflict("Ajoutez au moins une ligne avant de valider.");
  if (lines.some((l) => l.quantity <= 0)) throw conflict("Les quantités doivent être positives. Pour un retour ou une remise après facture, faites un avoir.");
  // another draft built from the same source may have been validated in the meantime
  const quota = new ChainQuota(tx, "sales", doc.type, { excludeId: id });
  for (const l of lines) {
    if (!l.sourceLineId) continue;
    const src = tx.select({ unitPrice: salesDocumentLines.unitPrice, discountBp: salesDocumentLines.discountBp }).from(salesDocumentLines).where(eq(salesDocumentLines.id, l.sourceLineId)).get();
    if (src && isPriceCorrection(doc.type, doc.ext, l, src)) continue; // an amount, not a quantity
    if (l.quantity > quota.remaining(l.sourceLineId)) {
      throw conflict("Certaines quantités dépassent ce qui reste à transformer sur le document d'origine. Ouvrez le brouillon et ajustez-les.");
    }
    quota.take(l.sourceLineId, l.quantity);
  }
  if (doc.type === "credit_note") trimCreditNote(tx, "sales", id, checkCreditNote(tx, "sales", id));
  const settings = salesSettings(tx);
  const year = doc.date.slice(0, 4);
  // a corrected invoice keeps the number it has
  const number = doc.number ?? nextFreeNumber(settings.numberFormat, settings.prefixes[doc.type] ?? DOCUMENT_LABELS[doc.type].prefix, doc.date, () => nextSequence(`sales.${doc.type}.${year}`, tx),
    (n) => !!tx.select({ id: salesDocuments.id }).from(salesDocuments).where(and(eq(salesDocuments.type, doc.type), eq(salesDocuments.number, n))).get());
  tx.update(salesDocuments)
    .set({ status: "validated", number, validatedAt: doc.validatedAt ?? new Date(), validatedBy: doc.validatedBy ?? userId, customerSnapshot: customerSnapshot(doc.customerId, tx) })
    .where(eq(salesDocuments.id, id))
    .run();
  return number;
}

/**
 * Puts a validated invoice that never reached the customer back to draft with its new content; the
 * caller validates it again in the same transaction. Number and date stay. `undo` takes its effects
 * back (stock…) while the old lines are still there. Returns what it was, for the audit log.
 */
export function rewriteInvoice(tx: Tx, id: number, input: DocumentInput, userId: number, undo: () => void) {
  const doc = tx.select().from(salesDocuments).where(eq(salesDocuments.id, id)).get();
  if (!doc) throw notFound("Document introuvable.");
  if (doc.type !== "invoice" || doc.status !== "validated") throw conflict("Seule une facture validée peut être corrigée.");
  assertFresh(tx, "sales.document", id, doc.updatedAt, input.updatedAt);
  assertOpenPeriod(doc.date, tx);
  const linked = (from: "source" | "target") =>
    tx.select({ id: salesDocuments.id, type: salesDocuments.type, number: salesDocuments.number, status: salesDocuments.status })
      .from(salesDocumentLinks)
      .innerJoin(salesDocuments, eq(salesDocuments.id, from === "source" ? salesDocumentLinks.sourceId : salesDocumentLinks.targetId))
      .where(eq(from === "source" ? salesDocumentLinks.targetId : salesDocumentLinks.sourceId, id))
      .all();
  const name = (d: { id: number; type: DocumentType; number: string | null }) => `${DOCUMENT_LABELS[d.type].one.toLowerCase()} ${d.number ?? "brouillon #" + d.id}`;
  const next = linked("target").filter((d) => d.status !== "cancelled");
  if (next.length) throw conflict(`Un document a été fait depuis cette facture (${listSome(next.map(name))}) : annulez-le ou supprimez-le d'abord.`);

  const old = tx.select().from(salesDocumentLines).where(eq(salesDocumentLines.documentId, id)).orderBy(asc(salesDocumentLines.position)).all();
  const sources = linked("source");
  const moved = input.customerId !== doc.customerId;
  const bl = sources.filter((d) => d.type === "delivery");
  if (bl.length) {
    const goods = (lines: { sourceLineId: number | null; variantId: number | null; quantity: number }[]) => lines.map((l) => `${l.sourceLineId}|${l.variantId}|${l.quantity}`).sort().join();
    if (moved || goods(input.lines) !== goods(old)) {
      throw conflict(`Cette facture vient de ${listSome(bl.map(name))} : seuls les prix peuvent changer. Pour changer le client, les articles ou les quantités, annulez la facture puis le bon de livraison.`);
    }
  }
  let lines = input.lines;
  if (moved && sources.length) {
    // the devis or order of the former customer waits again; this invoice no longer comes from it
    lines = lines.map((l) => ({ ...l, sourceLineId: null }));
    tx.delete(salesDocumentLinks).where(eq(salesDocumentLinks.targetId, id)).run();
  }
  tx.update(salesDocuments).set({ status: "draft", updatedAt: doc.updatedAt }).where(eq(salesDocuments.id, id)).run();
  undo();
  writeDocument(
    tx,
    { ...input, type: "invoice", date: doc.date, dueDate: moved && input.dueDate === doc.dueDate ? null : input.dueDate, lines, updatedAt: undefined },
    userId,
    { canOverridePrices: true, stamp: doc.stamp || undefined },
    id,
  );
  return { doc, lines: old };
}

/**
 * TVA that does not match the customer: none for a customer who pays it, or some for an exempt one.
 * A line taken over from a document validated at the same rate, for a customer who was not exempt, was accepted there.
 */
function checkTax(tx: Tx, id: number, customerId: number, user: AuthUser, issues: Issue[]) {
  const c = tx.select({ name: customers.name, exempt: customers.vatExempt }).from(customers).where(eq(customers.id, customerId)).get()!;
  const src = alias(salesDocumentLines, "src");
  const srcDoc = alias(salesDocuments, "src_doc");
  const lines = tx
    .select({ variantId: salesDocumentLines.variantId, sku: salesDocumentLines.sku, description: salesDocumentLines.description, net: salesDocumentLines.net, taxBp: salesDocumentLines.taxBp, srcTax: src.taxBp, srcCustomer: srcDoc.customerSnapshot })
    .from(salesDocumentLines)
    .leftJoin(src, eq(src.id, salesDocumentLines.sourceLineId))
    .leftJoin(srcDoc, eq(srcDoc.id, src.documentId))
    .where(eq(salesDocumentLines.documentId, id))
    .orderBy(asc(salesDocumentLines.position))
    .all();
  const names = (list: typeof lines) => listSome(list.map((l) => l.sku ?? l.description));
  if (c.exempt) {
    const taxed = lines.filter((l) => l.taxBp > 0);
    if (taxed.length) raise(issues, "warn", true, `${c.name} est exonéré de TVA, mais elle est comptée sur : ${names(taxed)}. Enregistrez de nouveau le brouillon pour l'enlever.`);
    return;
  }
  const bare = lines.filter((l) => !l.taxBp && l.net > 0 && !(l.srcTax === 0 && !l.srcCustomer?.vatExempt));
  // a catalogue article has a known rate; for a line typed by hand, only a reminder
  const known = bare.filter((l) => l.variantId && normalTax(tx, l.variantId) > 0);
  if (known.length) raise(issues, "block", can(user, "sales.prices.override"), `TVA à 0 % alors que ${c.name} n'est pas exonéré : ${names(known)}. Remettez le taux de l'article, ou enregistrez de nouveau le brouillon.`);
  // a rate typed on the quote ends up on the invoice, where it is declared: say it there again
  const isInvoice = tx.select({ type: salesDocuments.type }).from(salesDocuments).where(eq(salesDocuments.id, id)).get()!.type === "invoice";
  const odd = lines.flatMap((l) => {
    if (!l.variantId || l.net <= 0 || known.includes(l) || (!isInvoice && l.srcTax === l.taxBp)) return [];
    const normal = articleTax(tx, l.variantId); // an article without a rate has nothing to compare with
    return normal == null || normal === l.taxBp ? [] : [`${l.sku ?? l.description} (${formatRate(l.taxBp)} au lieu de ${formatRate(normal)})`];
  });
  if (odd.length) raise(issues, "warn", true, `TVA différente de la fiche article : ${listSome(odd)}. Vérifiez le taux avant de valider.`);
  const typed = bare.filter((l) => !l.variantId);
  if (typed.length) raise(issues, "warn", true, `Ligne libre sans TVA : ${names(typed)}. Vérifiez le taux.`);
}

/**
 * Commercial rules checked at validation: free or loss-making lines, and the date order of
 * invoice numbers. Lines taken over unchanged from a validated document were already accepted there.
 */
export function checkSalesRules(tx: Tx, id: number, user: AuthUser, issues: Issue[], correcting = false) {
  const doc = tx.select({ type: salesDocuments.type, date: salesDocuments.date, reference: salesDocuments.reference, customerId: salesDocuments.customerId, ext: salesDocuments.ext }).from(salesDocuments).where(eq(salesDocuments.id, id)).get()!;
  const settings = salesSettings(tx);

  if (doc.type === "invoice") {
    const c = tx.select({ name: customers.name, kind: customers.kind, mf: customers.matriculeFiscal }).from(customers).where(eq(customers.id, doc.customerId)).get()!;
    if (c.kind === "company" && !c.mf?.trim()) {
      issues.push({ level: "block", message: `Matricule fiscal manquant pour ${c.name} : il est obligatoire sur la facture d'une société. Complétez la fiche du client, ou choisissez « Particulier » si ce n'est pas une société.` });
    }
  }
  if (doc.type === "credit_note") {
    const invoice = tx.select({ id: salesDocuments.id }).from(salesDocumentLinks).innerJoin(salesDocuments, eq(salesDocuments.id, salesDocumentLinks.sourceId))
      .where(and(eq(salesDocumentLinks.targetId, id), eq(salesDocuments.type, "invoice"))).get();
    if (!invoice) {
      if (!can(user, "sales.credit_note.free")) issues.push({ level: "block", message: "Un avoir se fait depuis sa facture : ouvrez la facture, puis « Transformer en… » → « Avoir »." });
      else if (!doc.reference?.trim()) issues.push({ level: "block", message: "Avoir sans facture dans l'application : indiquez le numéro de l'ancienne facture." });
      else issues.push({ level: "warn", message: `Avoir sur une ancienne facture (${doc.reference}) absente de l'application : le montant ne peut pas être contrôlé.` });
    } else if (isReturn(doc.ext)) {
      // typed by hand or a copied line: nothing limits it to what was invoiced
      const extra = tx.select({ sku: salesDocumentLines.sku, description: salesDocumentLines.description, quantity: salesDocumentLines.quantity }).from(salesDocumentLines)
        .where(and(eq(salesDocumentLines.documentId, id), isNotNull(salesDocumentLines.variantId), isNull(salesDocumentLines.sourceLineId))).orderBy(asc(salesDocumentLines.position)).all();
      if (extra.length) issues.push({ level: "warn", message: `Lignes ajoutées à la main, absentes de la facture : ${listSome(extra.map((l) => `${l.sku ?? l.description} (${formatQty(l.quantity)})`))}. Elles entreront en stock en entier : vérifiez que cette marchandise est bien revenue.` });
    }
  }

  if (doc.type !== "credit_note") {
    checkTax(tx, id, doc.customerId, user, issues);
    const src = alias(salesDocumentLines, "src");
    const lines = tx
      .select({
        variantId: salesDocumentLines.variantId, sku: salesDocumentLines.sku, description: salesDocumentLines.description, quantity: salesDocumentLines.quantity,
        unitPrice: salesDocumentLines.unitPrice, discountBp: salesDocumentLines.discountBp, net: salesDocumentLines.net,
        srcPrice: src.unitPrice, srcDiscount: src.discountBp,
      })
      .from(salesDocumentLines)
      .leftJoin(src, eq(src.id, salesDocumentLines.sourceLineId))
      .where(eq(salesDocumentLines.documentId, id))
      .orderBy(asc(salesDocumentLines.position))
      .all()
      .filter((l) => l.srcPrice == null || l.unitPrice < l.srcPrice || l.discountBp > l.srcDiscount!);
    const name = (l: (typeof lines)[number]) => l.sku ?? l.description;
    // a free-text line without price is a comment, not a gift
    const free = lines.filter((l) => l.net <= 0 && (l.variantId || l.unitPrice > 0));
    if (free.length) raise(issues, settings.freeMode, can(user, "sales.prices.free"), `Prix à 0 ou remise de 100 % : ${listSome(free.map(name))}.`);

    const costs = unitCosts(lines.flatMap((l) => (l.variantId ? [l.variantId] : [])), tx);
    const showCost = can(user, "products.costs.view");
    const loss = lines.filter((l) => l.net > 0 && l.variantId && lossBelowCost(l, costs.get(l.variantId)?.cost) > 0);
    if (loss.length) {
      const text = loss.map((l) => (showCost ? `${name(l)} (${formatAmount(Math.round((l.net * 1000) / l.quantity))} pour un coût de ${formatAmount(costs.get(l.variantId!)!.cost)})` : name(l)));
      raise(issues, settings.belowCostMode, can(user, "sales.prices.belowcost"), `Vente à perte : ${listSome(text)}.`);
    }
  }

  if (!correcting && (doc.type === "invoice" || doc.type === "credit_note")) {
    const last = tx
      .select({ number: salesDocuments.number, date: salesDocuments.date })
      .from(salesDocuments)
      .where(and(eq(salesDocuments.type, doc.type), ne(salesDocuments.status, "draft"), ne(salesDocuments.id, id), lte(salesDocuments.date, localToday())))
      .orderBy(desc(salesDocuments.date), desc(salesDocuments.id))
      .limit(1)
      .get();
    if (last && doc.date < last.date) {
      raise(issues, "block", can(user, "sales.documents.backdate"), `Date antérieure à ${last.number} du ${frDate(last.date)} : les numéros ne suivraient plus l'ordre des dates.`);
    }
  }
}

export function loadDocument(id: number) {
  const doc = db.select().from(salesDocuments).where(eq(salesDocuments.id, id)).get();
  if (!doc) return null;
  const lines = db.select().from(salesDocumentLines).where(eq(salesDocumentLines.documentId, id)).orderBy(asc(salesDocumentLines.position)).all();
  const customer = db.select().from(customers).where(eq(customers.id, doc.customerId)).get();
  const linkCols = { id: salesDocuments.id, type: salesDocuments.type, number: salesDocuments.number, status: salesDocuments.status, date: salesDocuments.date, total: salesDocuments.total };
  const sources = db
    .select(linkCols)
    .from(salesDocumentLinks)
    .innerJoin(salesDocuments, eq(salesDocuments.id, salesDocumentLinks.sourceId))
    .where(eq(salesDocumentLinks.targetId, id))
    .all();
  const derived = db
    .select(linkCols)
    .from(salesDocumentLinks)
    .innerJoin(salesDocuments, eq(salesDocuments.id, salesDocumentLinks.targetId))
    .where(eq(salesDocumentLinks.sourceId, id))
    .all();
  // how much of each line has already been carried into each next type, directly or further down the chain
  const targets = doc.status === "validated" && !doc.closedAt ? DOCUMENT_FLOW[doc.type].targets : [];
  const quotas = targets.map((t) => ({ type: t, quota: new ChainQuota(db, "sales", t, { withReturns: true }) }));
  const nameOf = (uid: number | null) => (uid ? db.select({ name: users.name }).from(users).where(eq(users.id, uid)).get()?.name ?? null : null);
  return {
    ...doc,
    lines: lines.map((l) => ({
      ...l,
      transformed: Object.fromEntries(quotas.map((q) => [q.type, l.quantity - q.quota.remaining(l.id)])) as Partial<Record<DocumentType, number>>,
    })),
    customer: doc.status === "draft" || !doc.customerSnapshot ? (customer ? { id: customer.id, ...customerSnapshot(customer.id) } : null) : { id: doc.customerId, ...doc.customerSnapshot },
    customerDefaults: customer ? { discountBp: customer.discountBp, vatExempt: customer.vatExempt, stampExempt: customer.stampExempt, priceListId: customer.priceListId } : null,
    sources,
    derived,
    targets,
    createdByName: nameOf(doc.createdBy),
    validatedByName: nameOf(doc.validatedBy),
    correctedByName: nameOf(doc.correctedBy),
  };
}

/**
 * Transforms validated documents into a new draft of `type` (devis → BC → BL → facture → avoir).
 * Several sources of the same customer are merged; only quantities not yet carried into a
 * document of that type are copied, which supports partial deliveries and invoicing.
 */
export function convertDocuments(
  tx: Tx,
  sourceIds: number[],
  type: DocumentType,
  date: string,
  userId: number,
): number {
  const sources = tx.select().from(salesDocuments).where(inArray(salesDocuments.id, sourceIds)).orderBy(asc(salesDocuments.date), asc(salesDocuments.id)).all();
  if (sources.length !== new Set(sourceIds).size) throw notFound("Document d'origine introuvable.");
  for (const s of sources) {
    assertNotClosed(s);
    if (s.status !== "validated") throw conflict(`${DOCUMENT_LABELS[s.type].one} ${s.number ?? "#" + s.id} : seuls les documents validés peuvent être transformés.`);
    if (!DOCUMENT_FLOW[s.type].targets.includes(type)) {
      throw conflict(`Un(e) ${DOCUMENT_LABELS[s.type].one.toLowerCase()} ne peut pas être transformé(e) en ${DOCUMENT_LABELS[type].one.toLowerCase()}.`);
    }
  }
  const later = type === "credit_note" ? sources.find((s) => s.date > date) : undefined;
  if (later) throw validationError({ date: `Antérieure à la facture ${later.number} du ${frDate(later.date)}.` });
  if (new Set(sources.map((s) => s.customerId)).size > 1) throw conflict("Les documents à regrouper doivent appartenir au même client.");

  const srcLines = tx
    .select()
    .from(salesDocumentLines)
    .where(inArray(salesDocumentLines.documentId, sources.map((s) => s.id)))
    .orderBy(asc(salesDocumentLines.documentId), asc(salesDocumentLines.position))
    .all();
  const quota = new ChainQuota(tx, "sales", type);
  const lines = srcLines.flatMap((l) => {
    const remaining = quota.takeUpTo(l.id, l.quantity);
    if (!remaining) return [];
    return [{
      sourceLineId: l.id, variantId: l.variantId, sku: l.sku, description: l.description,
      unit: l.unit, quantity: remaining, unitPrice: type === "credit_note" ? correctedPrice(tx, "sales", l) : l.unitPrice, discountBp: l.discountBp, taxBp: l.taxBp, fodec: l.fodec,
    }];
  });
  if (!lines.length) throw conflict(`Tout a déjà été transformé en ${DOCUMENT_LABELS[type].many.toLowerCase()}${type === "delivery" ? ", ou rendu par un avoir" : ""}.`);

  // a document with nothing left is not an origin
  const origins = sources.filter((s) => srcLines.some((l) => l.documentId === s.id && lines.some((x) => x.sourceLineId === l.id)));
  const first = origins[0];
  const refs = origins.map((s) => s.number).filter(Boolean).join(", ");
  return writeDocument(
    tx,
    {
      type, customerId: first.customerId, date, dueDate: null, reference: first.reference, priceListId: first.priceListId,
      notes: first.notes, internalNotes: refs ? `Origine : ${refs}` : null,
      lines, ext: first.ext,
    },
    userId,
    { canOverridePrices: true }, // terms come from validated sources
  );
}

/** Links a draft typed by hand to the documents its goods come from (commande, BL, or the invoice already made). */
export function linkDocument(tx: Tx, id: number, userId: number, opts: WriteOptions & { mayView: (type: string) => boolean }) {
  const doc = tx.select().from(salesDocuments).where(eq(salesDocuments.id, id)).get();
  if (!doc) throw notFound("Document introuvable.");
  if (doc.status !== "draft") throw conflict("Seul un brouillon peut être rattaché.");
  const own = tx.select().from(salesDocumentLines).where(eq(salesDocumentLines.documentId, id)).orderBy(asc(salesDocumentLines.position)).all();
  const { lines, sourceIds } = linkLines(tx, "sales", id, doc.type, own, opts.mayView);
  writeDocument(tx, { ...doc, ext: undefined, updatedAt: undefined, lines }, userId, opts, id);
  return sourceIds;
}
