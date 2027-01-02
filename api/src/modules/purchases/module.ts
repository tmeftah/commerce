import { and, count, desc, eq, gte, inArray, like, lte, or, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { normalizeSearch, PURCHASE_LABELS, PURCHASE_TYPES, type PurchaseType } from "@app/shared";
import { can, requirePerm } from "../../core/auth";
import { byCount, creatorHits, readTags, tagLabels, tagWhere, type TagHit } from "../../lib/tags";
import { users } from "../../core/schema";
import { assertOpenPeriod, audit, setSetting } from "../../core/services";
import { db, type Tx } from "../../db/client";
import { assertNotInvoicedAgain, candidateDocuments, doubleEntries, keptQuantity, openQuantitySql, setOrderClosed } from "../../lib/chain";
import { conflict, forbidden, notFound } from "../../lib/errors";
import { contains } from "../../lib/search";
import { body, draftsInput, frDate, idParam, localToday, pageQuery, paged, sentVersion, zStr } from "../../lib/http";
import { byText, sorting } from "../../lib/sort";
import { enrichRows, isModuleEnabled, runHook, type PurchaseDocumentEvent } from "../hooks";
import { suppliers } from "../products/schema";
import { searchWords } from "../products/service";
import { assertNoBlock, listSome, previewIssues, type Issue } from "../issues";
import type { ApiModule, AppEnv, AuthUser, PermissionDef } from "../types";
import { needs } from "./needs";
import { purchaseDocumentLines, purchaseDocuments } from "./schema";
import { purchasesFacts, purchasesStory } from "./ask";
import { purchaseFigures, purchasesRadar } from "./radar";
import { seedPurchasesDemo } from "./seed";
import { convertPurchases, linkPurchase, priceDifferences, restoreSupplierPrices, sameDeliveryNote, unusualPrices, DEFAULT_PURCHASE_SETTINGS, loadPurchase, purchaseSettings, supplierTerms, purchasePostingDate, validatePurchase, writePurchase } from "./service";
import { createOrders, supplierOffers } from "./split";
import { purchaseConvertInput, purchaseInput, purchaseSettingsInput, splitOrdersInput } from "./validation";

type DocAction = "view" | "edit" | "validate";
export const purchasePerm = (type: PurchaseType, action: DocAction) => `purchases.${type}.${action}`;
export const PUP = { cancel: "purchases.documents.cancel", settings: "purchases.settings.manage" };

const canDoc = (u: AuthUser, t: PurchaseType, a: DocAction) => can(u, purchasePerm(t, a));
const assertDoc = (u: AuthUser, t: PurchaseType, a: DocAction) => {
  if (!canDoc(u, t, a)) throw forbidden(`Permission requise : ${PURCHASE_LABELS[t].many} (${a}).`);
};
const viewableTypes = (u: AuthUser) => PURCHASE_TYPES.filter((t) => canDoc(u, t, "view"));
const docLabel = (t: PurchaseType, number: string | null, id: number) => `${PURCHASE_LABELS[t].one} ${number ?? "brouillon #" + id}`;

function getDoc(id: number) {
  const d = db.select({ id: purchaseDocuments.id, type: purchaseDocuments.type, status: purchaseDocuments.status, number: purchaseDocuments.number }).from(purchaseDocuments).where(eq(purchaseDocuments.id, id)).get();
  if (!d) throw notFound("Document introuvable.");
  return d;
}

function documentEvent(tx: Tx, id: number): PurchaseDocumentEvent {
  const { receivedOn, ...doc } = tx
    .select({ id: purchaseDocuments.id, type: purchaseDocuments.type, number: purchaseDocuments.number, date: purchaseDocuments.date, receivedOn: purchaseDocuments.receivedOn, supplierId: purchaseDocuments.supplierId, ext: purchaseDocuments.ext })
    .from(purchaseDocuments)
    .where(eq(purchaseDocuments.id, id))
    .get()!;
  return { ...doc, date: purchasePostingDate({ date: doc.date, receivedOn }, tx) };
}

function runValidation(tx: Tx, d: { id: number; type: PurchaseType }, user: AuthUser, issues: Issue[], version: string | null) {
  if (d.type !== "credit_note") {
    const free = tx
      .select({ sku: purchaseDocumentLines.sku })
      .from(purchaseDocumentLines)
      .where(and(eq(purchaseDocumentLines.documentId, d.id), sql`${purchaseDocumentLines.variantId} is not null`, sql`${purchaseDocumentLines.net} <= 0`))
      .all();
    if (free.length) issues.push({ level: "warn", message: `Article sans prix d'achat : ${listSome(free.map((l) => l.sku ?? "—"))}. Le coût moyen ne sera pas modifié.` });
  }
  const links = candidateDocuments(tx, "purchases", d.id);
  if (links.length) {
    issues.push({ level: "warn", message: `Ces articles figurent aussi sur ${listSome(links.map((l) => `${PURCHASE_LABELS[l.type as PurchaseType].one.toLowerCase()} ${l.number}`))}. Si c'est la même marchandise, fermez et choisissez « Rattacher » : sinon elle sera comptée deux fois.` });
  }
  {
    const { held, twin } = doubleEntries(tx, "purchases", d.id);
    if (held.length) issues.push({ level: "warn", message: `Ces articles figurent aussi sur ${listSome(held.map((l) => `${PURCHASE_LABELS[l.type as PurchaseType].one.toLowerCase()} ${l.number}`))}, déjà repris par un autre brouillon. Si c'est la même marchandise, gardez un seul des deux brouillons : sinon elle sera comptée deux fois.` });
    if (twin) issues.push({ level: "warn", message: `Même date, mêmes articles et mêmes quantités que ${PURCHASE_LABELS[twin.type as PurchaseType].one.toLowerCase()} ${twin.number}. Vérifiez que ce n'est pas un doublon.` });
  }
  if (d.type === "receipt") {
    const twin = sameDeliveryNote(tx, d.id);
    if (twin) issues.push({ level: "warn", message: `Le BL n° ${twin.reference} de ce fournisseur est déjà sur ${twin.number} du ${frDate(twin.date)}. Vérifiez que la marchandise n'est pas reçue deux fois.` });
  }
  if (d.type !== "credit_note") {
    const odd = unusualPrices(tx, d.id, can(user, "products.costs.view"));
    if (odd.length) issues.push({ level: "warn", message: `Prix d'achat très différent du coût habituel : ${listSome(odd)}. Vérifiez que c'est bien le prix d'une unité, pas celui d'un carton.` });
  }
  if (d.type === "invoice") {
    const diff = priceDifferences(tx, d.id);
    if (diff.length) issues.push({ level: "warn", message: `Prix facturé différent du prix reçu ou commandé : ${listSome(diff)}. Le coût moyen suivra la facture.` });
  }
  const res = validatePurchase(tx, d.id, user.id, version);
  runHook("purchases.document.validated", tx, documentEvent(tx, d.id), user, issues);
  return res;
}

/* ───────────────────────────── documents ───────────────────────────── */

const documentsRoutes = new Hono<AppEnv>()
  .get("/", (c) => {
    const user = c.get("user");
    const p = pageQuery(c);
    const qs = c.req.query();
    const types = (qs.type ? (qs.type.split(",") as PurchaseType[]) : viewableTypes(user)).filter((t) => canDoc(user, t, "view"));
    if (!types.length) throw forbidden();
    const words = normalizeSearch(p.q).split(" ").filter(Boolean);
    const tags = readTags(qs.tags);
    const where = and(
      inArray(purchaseDocuments.type, types),
      qs.status ? inArray(purchaseDocuments.status, qs.status.split(",") as ("draft" | "validated" | "cancelled")[]) : undefined,
      Number(qs.supplierId) ? eq(purchaseDocuments.supplierId, Number(qs.supplierId)) : undefined,
      qs.from ? gte(purchaseDocuments.date, qs.from) : undefined,
      qs.to ? lte(purchaseDocuments.date, qs.to) : undefined,
      tagWhere(tags, { supplier: purchaseDocuments.supplierId, user: purchaseDocuments.createdBy, date: purchaseDocuments.date, amount: purchaseDocuments.total, pay: (state) => runHook("purchases.documents.payState", state)[0] }, user),
      ...words.map((w) => or(contains(purchaseDocuments.number, w), contains(suppliers.search, w), contains(purchaseDocuments.supplierReference, w))),
    );
    const order = sorting(qs.sort, {
      number: purchaseDocuments.number, date: purchaseDocuments.date, supplier: byText(suppliers.name), ref: byText(purchaseDocuments.supplierReference), due: purchaseDocuments.dueDate, net: purchaseDocuments.net, total: purchaseDocuments.total, user: byText(users.name),
    }, [desc(purchaseDocuments.date), desc(purchaseDocuments.id)]);
    const items = db
      .select({
        id: purchaseDocuments.id, type: purchaseDocuments.type, status: purchaseDocuments.status, number: purchaseDocuments.number, date: purchaseDocuments.date,
        dueDate: purchaseDocuments.dueDate, supplierReference: purchaseDocuments.supplierReference,
        supplierId: purchaseDocuments.supplierId, supplierName: suppliers.name, supplierCode: suppliers.code,
        createdBy: purchaseDocuments.createdBy, createdByName: users.name, net: purchaseDocuments.net, tax: purchaseDocuments.tax, total: purchaseDocuments.total,
        closed: sql<boolean>`${purchaseDocuments.closedAt} is not null`.mapWith(Boolean),
        derivedCount: sql<number>`(select count(*) from purchase_document_links k join purchase_documents t on t.id = k.target_id where k.source_id = ${purchaseDocuments.id} and t.status <> 'cancelled')`,
        pendingLines: sql<number>`(select count(*) from purchase_document_lines l where l.document_id = ${purchaseDocuments.id} and not exists (select 1 from purchase_document_lines c join purchase_documents cd on cd.id = c.document_id where c.source_line_id = l.id and cd.status <> 'cancelled' group by cd.type having sum(c.quantity - ${sql.raw(keptQuantity("purchases", "c.id"))}) >= l.quantity) and (${purchaseDocuments.type} <> 'order' or (select ${openQuantitySql("purchases")} from purchase_documents d where d.id = l.document_id) > 0))`,
      })
      .from(purchaseDocuments)
      .innerJoin(suppliers, eq(suppliers.id, purchaseDocuments.supplierId))
      .leftJoin(users, eq(users.id, purchaseDocuments.createdBy))
      .where(where)
      .orderBy(...order.orderBy)
      .limit(p.pageSize)
      .offset(p.offset)
      .all();
    const agg = db
      .select({
        n: count(),
        net: sql<number>`coalesce(sum(case when ${purchaseDocuments.status} <> 'cancelled' then ${purchaseDocuments.net} end), 0)`,
        total: sql<number>`coalesce(sum(case when ${purchaseDocuments.status} <> 'cancelled' then ${purchaseDocuments.total} end), 0)`,
      })
      .from(purchaseDocuments)
      .innerJoin(suppliers, eq(suppliers.id, purchaseDocuments.supplierId))
      .where(where)
      .get()!;
    return c.json({ ...paged(enrichRows(items, runHook("purchases.documents.list", items)), agg.n, p, { net: agg.net, total: agg.total }, order.sorts), tagLabels: tagLabels(tags, { supplier: suppliers }) });
  })
  /** Suppliers and users found in this list, to filter it by. */
  .get("/tags", (c) => {
    const user = c.get("user");
    const qs = c.req.query();
    const types = (qs.type ? (qs.type.split(",") as PurchaseType[]) : viewableTypes(user)).filter((t) => canDoc(user, t, "view"));
    if (!types.length) throw forbidden();
    const q = qs.q ?? "";
    if (!normalizeSearch(q)) return c.json({ items: [] });
    const where = and(
      inArray(purchaseDocuments.type, types),
      qs.status ? inArray(purchaseDocuments.status, qs.status.split(",") as ("draft" | "validated" | "cancelled")[]) : undefined,
    );
    const parties = db.select({ id: suppliers.id, name: suppliers.name, n: count() }).from(purchaseDocuments).innerJoin(suppliers, eq(suppliers.id, purchaseDocuments.supplierId))
      .where(and(where, searchWords(suppliers.search, q))).groupBy(suppliers.id).orderBy(byCount).limit(5).all();
    const creators = db.select({ id: users.id, name: users.name, n: count() }).from(purchaseDocuments).innerJoin(users, eq(users.id, purchaseDocuments.createdBy)).where(where).groupBy(users.id).orderBy(byCount).all();
    return c.json({ items: [...parties.map((r): TagHit => ({ tag: `supplier:${r.id}`, label: r.name, count: r.n })), ...creatorHits(creators, q)] });
  })
  .get("/:id", (c) => {
    const doc = loadPurchase(idParam(c));
    if (!doc) throw notFound("Document introuvable.");
    assertDoc(c.get("user"), doc.type, "view");
    return c.json(doc);
  })
  .post("/", async (c) => {
    const user = c.get("user");
    const input = await body(c, purchaseInput);
    assertDoc(user, input.type, "edit");
    const id = db.transaction((tx) => {
      const id = writePurchase(tx, input, user.id);
      audit(user, "create", "purchases.document", id, docLabel(input.type, null, id), undefined, tx);
      return id;
    });
    return c.json(loadPurchase(id), 201);
  })
  .put("/:id", async (c) => {
    const user = c.get("user");
    const d = getDoc(idParam(c));
    assertDoc(user, d.type, "edit");
    const input = await body(c, purchaseInput);
    db.transaction((tx) => {
      writePurchase(tx, input, user.id, d.id);
      audit(user, "update", "purchases.document", d.id, docLabel(d.type, null, d.id), undefined, tx);
    });
    return c.json(loadPurchase(d.id));
  })
  .delete("/:id", (c) => {
    const user = c.get("user");
    const d = getDoc(idParam(c));
    assertDoc(user, d.type, "edit");
    if (d.status !== "draft") throw conflict("Seuls les brouillons peuvent être supprimés (annulez un document validé).");
    db.delete(purchaseDocuments).where(eq(purchaseDocuments.id, d.id)).run();
    audit(user, "delete", "purchases.document", d.id, docLabel(d.type, null, d.id));
    return c.json({ ok: true });
  })
  .get("/:id/check", (c) => {
    const user = c.get("user");
    const d = getDoc(idParam(c));
    assertDoc(user, d.type, "validate");
    return c.json({ issues: previewIssues((tx, issues) => runValidation(tx, d, user, issues, null)) });
  })
  .post("/:id/validate", async (c) => {
    const user = c.get("user");
    const d = getDoc(idParam(c));
    assertDoc(user, d.type, "validate");
    const version = await sentVersion(c);
    const res = db.transaction((tx) => {
      const issues: Issue[] = [];
      const r = runValidation(tx, d, user, issues, version);
      assertNoBlock(issues);
      audit(user, "validate", "purchases.document", d.id, docLabel(d.type, r.number, d.id), r.pricesUpdated ? { pricesUpdated: r.pricesUpdated } : undefined, tx);
      return r;
    });
    return c.json({ ...loadPurchase(d.id), number: res.number, pricesUpdated: res.pricesUpdated });
  })
  .post("/:id/cancel", requirePerm(PUP.cancel), async (c) => {
    const user = c.get("user");
    const id = idParam(c);
    assertDoc(user, getDoc(id).type, "view");
    const { reason } = await body(c, z.object({ reason: zStr(500) }));
    const d = getDoc(id); // read after the body: a second click may have cancelled it meanwhile
    if (d.status !== "validated") throw conflict("Seul un document validé peut être annulé (supprimez un brouillon).");
    const active = db
      .select({ n: count() })
      .from(purchaseDocuments)
      .where(and(sql`${purchaseDocuments.id} in (select target_id from purchase_document_links where source_id = ${d.id})`, sql`${purchaseDocuments.status} <> 'cancelled'`))
      .get()!.n;
    if (active) throw conflict("Des documents ont été générés à partir de celui-ci : annulez-les d'abord.");
    db.transaction((tx) => {
      assertOpenPeriod(documentEvent(tx, d.id).date, tx);
      tx.update(purchaseDocuments).set({ status: "cancelled", cancelledAt: new Date(), cancelReason: reason }).where(eq(purchaseDocuments.id, d.id)).run();
      if (d.type === "credit_note") assertNotInvoicedAgain(tx, "purchases", d.id);
      restoreSupplierPrices(tx, d.id, documentEvent(tx, d.id).supplierId);
      runHook("purchases.document.cancelled", tx, documentEvent(tx, d.id), user);
      audit(user, "cancel", "purchases.document", d.id, docLabel(d.type, d.number, d.id), { reason }, tx);
    });
    return c.json(loadPurchase(d.id));
  })
  /** Documents of the same party that a draft typed by hand could be linked to. */
  .get("/:id/links", (c) => {
    const user = c.get("user");
    const d = getDoc(idParam(c));
    assertDoc(user, d.type, "view");
    return c.json({ items: candidateDocuments(db, "purchases", d.id).filter((x) => canDoc(user, x.type as PurchaseType, "view")) });
  })
  .post("/:id/link", async (c) => {
    const user = c.get("user");
    const d = getDoc(idParam(c));
    assertDoc(user, d.type, "edit");
    db.transaction((tx) => {
      const sourceIds = linkPurchase(tx, d.id, user.id, (t) => canDoc(user, t as PurchaseType, "view"));
      audit(user, "link", "purchases.document", d.id, docLabel(d.type, d.number, d.id), { sourceIds }, tx);
    });
    return c.json(loadPurchase(d.id));
  })
  /** Solder: the rest of an order will not come. */
  .post("/:id/close", async (c) => {
    const user = c.get("user");
    const d = getDoc(idParam(c));
    assertDoc(user, d.type, "validate");
    const { reason } = await body(c, z.object({ reason: zStr(500) }));
    db.transaction((tx) => {
      setOrderClosed(tx, "purchases", d.id, reason);
      audit(user, "close", "purchases.document", d.id, docLabel(d.type, d.number, d.id), { reason }, tx);
    });
    return c.json(loadPurchase(d.id));
  })
  .post("/:id/reopen", (c) => {
    const user = c.get("user");
    const d = getDoc(idParam(c));
    assertDoc(user, d.type, "validate");
    db.transaction((tx) => {
      setOrderClosed(tx, "purchases", d.id, null);
      audit(user, "reopen", "purchases.document", d.id, docLabel(d.type, d.number, d.id), undefined, tx);
    });
    return c.json(loadPurchase(d.id));
  })
  /** Deletes the drafts ticked in a list, all or none. One that is already gone is no reason to refuse. */
  .post("/delete", async (c) => {
    const user = c.get("user");
    const { ids } = await body(c, draftsInput);
    const deleted = db.transaction((tx) => {
      const docs = tx.select({ id: purchaseDocuments.id, type: purchaseDocuments.type, status: purchaseDocuments.status, number: purchaseDocuments.number }).from(purchaseDocuments).where(inArray(purchaseDocuments.id, ids)).all();
      for (const d of docs) {
        assertDoc(user, d.type, "edit");
        if (d.status !== "draft") throw conflict(`Seuls les brouillons peuvent être supprimés : ${docLabel(d.type, d.number, d.id)} n'en est plus un. Rien n'a été supprimé.`);
      }
      tx.delete(purchaseDocuments).where(inArray(purchaseDocuments.id, docs.map((d) => d.id))).run();
      for (const d of docs) audit(user, "delete", "purchases.document", d.id, docLabel(d.type, null, d.id), undefined, tx);
      return docs.length;
    });
    return c.json({ deleted });
  })
  .post("/convert", async (c) => {
    const user = c.get("user");
    const input = await body(c, purchaseConvertInput);
    assertDoc(user, input.type, "edit");
    for (const id of input.sourceIds) assertDoc(user, getDoc(id).type, "view"); // the new document shows their lines and prices
    const id = db.transaction((tx) => {
      const id = convertPurchases(tx, input.sourceIds, input.type, input.date ?? localToday(), user.id);
      audit(user, "convert", "purchases.document", id, `${PURCHASE_LABELS[input.type].one} depuis ${input.sourceIds.length} document(s)`, { sourceIds: input.sourceIds }, tx);
      return id;
    });
    return c.json(loadPurchase(id), 201);
  })
  .post("/:id/duplicate", (c) => {
    const user = c.get("user");
    const src = loadPurchase(idParam(c));
    if (!src) throw notFound();
    assertDoc(user, src.type, "view");
    assertDoc(user, src.type, "edit");
    const id = db.transaction((tx) => {
      const id = writePurchase(
        tx,
        {
          type: src.type, supplierId: src.supplierId, date: localToday(), dueDate: null, receivedOn: null, supplierReference: null, notes: src.notes, internalNotes: null,
          applyStamp: src.type !== "invoice" || src.stamp > 0, ext: src.ext,
          lines: src.lines.map((l) => ({ sourceLineId: null, variantId: l.variantId, sku: l.sku, supplierSku: l.supplierSku, description: l.description, unit: l.unit, quantity: l.quantity, unitPrice: l.unitPrice, discountBp: l.discountBp, taxBp: l.taxBp, fodec: l.fodec })),
        },
        user.id,
      );
      audit(user, "duplicate", "purchases.document", id, `depuis ${docLabel(src.type, src.number, src.id)}`, undefined, tx);
      return id;
    });
    return c.json(loadPurchase(id), 201);
  });

/* ───────────────────────────── module ───────────────────────────── */

const docPermissions: PermissionDef[] = PURCHASE_TYPES.flatMap((t) => {
  const g = PURCHASE_LABELS[t].many;
  return [
    { key: purchasePerm(t, "view"), label: "Consulter", group: g },
    { key: purchasePerm(t, "edit"), label: "Créer et modifier les brouillons", group: g },
    { key: purchasePerm(t, "validate"), label: "Valider (numérotation définitive)", group: g },
  ];
});

export const purchasesModule: ApiModule = {
  id: "purchases",
  name: "Achats",
  description: "Commandes fournisseurs, réceptions, factures et avoirs fournisseurs, réapprovisionnement.",
  dependsOn: ["products"],
  permissions: [
    ...docPermissions,
    { key: PUP.cancel, label: "Annuler un document d'achat validé", group: "Contrôle" },
    { key: PUP.settings, label: "Paramètres des achats (numérotation, mise à jour des prix)", group: "Contrôle" },
  ],
  routes: () =>
    new Hono<AppEnv>()
      .route("/documents", documentsRoutes)
      /** Supplier picker for purchase documents (doesn't require the catalogue's supplier permissions). */
      .get("/suppliers", (c) => {
        const user = c.get("user");
        if (!viewableTypes(user).length) throw forbidden();
        const p = pageQuery(c);
        const words = normalizeSearch(p.q).split(" ").filter(Boolean);
        const items = db
          .select({ id: suppliers.id, code: suppliers.code, name: suppliers.name, city: suppliers.city, matriculeFiscal: suppliers.matriculeFiscal, paymentTermsDays: suppliers.paymentTermsDays })
          .from(suppliers)
          .where(and(eq(suppliers.isActive, true), ...words.map((w) => contains(suppliers.search, w))))
          .orderBy(suppliers.name)
          .limit(p.pageSize)
          .all();
        return c.json({ items });
      })
      .get("/suppliers/:id", (c) => {
        if (!viewableTypes(c.get("user")).length) throw forbidden();
        const s = db
          .select({ id: suppliers.id, code: suppliers.code, name: suppliers.name, city: suppliers.city, matriculeFiscal: suppliers.matriculeFiscal, paymentTermsDays: suppliers.paymentTermsDays })
          .from(suppliers)
          .where(eq(suppliers.id, idParam(c)))
          .get();
        if (!s) throw notFound("Fournisseur introuvable.");
        return c.json(s);
      })
      .get("/settings", (c) => c.json(purchaseSettings()))
      .put("/settings", requirePerm(PUP.settings), async (c) => {
        const input = await body(c, purchaseSettingsInput);
        setSetting("purchases", { ...DEFAULT_PURCHASE_SETTINGS, ...input });
        audit(c.get("user"), "update", "purchases.settings", null);
        return c.json(purchaseSettings());
      })
      /** A list without a supplier: one draft order per supplier of its lines, all or none. */
      .post("/orders", requirePerm(purchasePerm("order", "edit")), async (c) => {
        const user = c.get("user");
        const input = await body(c, splitOrdersInput);
        const created = db.transaction((tx) => {
          const r = createOrders(tx, input, user.id);
          for (const o of r) audit(user, "create", "purchases.document", o.id, docLabel("order", null, o.id), undefined, tx);
          return r;
        });
        return c.json({ created }, 201);
      })
      /** Lines for a new order: the articles asked for (`variantIds`), or those below their reorder threshold and on no draft order. */
      .get("/needs", requirePerm(purchasePerm("order", "edit")), (c) => {
        const ids = c.req.query("variantIds")?.split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 500);
        return c.json({ items: isModuleEnabled("stock") ? needs(db, { warehouseId: Number(c.req.query("warehouseId")) || null, variantIds: ids }) : [] });
      }),
  search: (database, q, user) => {
    const types = viewableTypes(user);
    if (!types.length) return [];
    const w = `%${q.trim()}%`;
    const rows = database
      .select({ id: purchaseDocuments.id, type: purchaseDocuments.type, number: purchaseDocuments.number, ref: purchaseDocuments.supplierReference, supplier: suppliers.name })
      .from(purchaseDocuments)
      .innerJoin(suppliers, eq(suppliers.id, purchaseDocuments.supplierId))
      .where(and(inArray(purchaseDocuments.type, types), or(like(purchaseDocuments.number, w.toUpperCase()), like(purchaseDocuments.supplierReference, w))))
      .orderBy(desc(purchaseDocuments.id))
      .limit(5)
      .all();
    return rows.map((r) => ({
      type: "purchase", id: r.id, title: `${PURCHASE_LABELS[r.type].one} ${r.number ?? "brouillon"}`, subtitle: [r.supplier, r.ref].filter(Boolean).join(" · "), url: `/purchases/${r.id}`,
    }));
  },
  seedDemo: seedPurchasesDemo,
  hooks: {
    "products.usage": (tx, variantIds) => tx.select({ n: count() }).from(purchaseDocumentLines).where(inArray(purchaseDocumentLines.variantId, variantIds)).get()!.n,
    /** Line entry on purchase documents: the chosen supplier's price and reference for each article, or what each supplier asks (`offers`). */
    "products.lookup": (variantIds, { query, user }) => {
      const out = new Map<number, Record<string, unknown>>();
      const supplierId = Number(query.supplierId);
      const offers = query.offers ? supplierOffers(db, variantIds) : null;
      if ((!supplierId && !offers) || !PURCHASE_TYPES.some((t) => canDoc(user, t, "edit"))) return out;
      for (const v of variantIds) {
        const t = supplierId ? supplierTerms(db, supplierId, v) : null;
        out.set(v, { ...(offers && { offers: offers.get(v) ?? [] }), purchase: t ? { unitPrice: t.unitPrice, discountBp: t.discountBp, supplierSku: t.supplierSku, minQty: t.minQty, leadTimeDays: t.leadTimeDays } : null });
      }
      return out;
    },
    "radar.report": ({ user, today, settings, range }) => ({
      signals: canDoc(user, "receipt", "view") ? purchasesRadar(today, settings).signals : [],
      figures: purchaseFigures({ orders: canDoc(user, "order", "view"), invoices: canDoc(user, "invoice", "view") }, today, range),
    }),
    "ask.facts": ({ user, today, question }) => purchasesFacts((t) => canDoc(user, t, "view"), today, question),
    "ask.story": ({ user, today, module, id }) => (module === "purchases" ? purchasesStory((t) => canDoc(user, t, "view"), can(user, PUP.cancel), today, id) : null),
  },
};
