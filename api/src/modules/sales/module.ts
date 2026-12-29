import { and, asc, count, desc, eq, gte, inArray, like, lte, or, sql, type Column } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { DOCUMENT_LABELS, DOCUMENT_TYPES, formatAmount, normalizeSearch, type DocumentType } from "@app/shared";
import { can, requirePerm } from "../../core/auth";
import { byCount, creatorHits, readTags, tagLabels, tagWhere, type TagHit } from "../../lib/tags";
import { users } from "../../core/schema";
import { assertOpenPeriod, audit, DEFAULT_COMPANY, getSetting, setSetting } from "../../core/services";
import { db, type Tx } from "../../db/client";
import { nextCode } from "../../lib/codes";
import { crud } from "../../lib/crud";
import { assertNotInvoicedAgain, candidateDocuments, doubleEntries, keptQuantity, openQuantitySql, setOrderClosed } from "../../lib/chain";
import { conflict, forbidden, notFound } from "../../lib/errors";
import { body, idParam, localToday, pageQuery, paged, sentVersion, zInt, zStr } from "../../lib/http";
import { byText, sorting } from "../../lib/sort";
import { zNumberFormat } from "../../lib/numbering";
import { searchWords } from "../products/service";
import { enrichRows, runHook, type SalesDocumentEvent } from "../hooks";
import { assertNoBlock, listSome, previewIssues, zControlMode, type Issue } from "../issues";
import type { ApiModule, AppEnv, AuthUser, PermissionDef } from "../types";
import { customers, salesDocumentLines, salesDocuments } from "./schema";
import { salesRadar } from "./radar";
import { seedSales, seedSalesDemo } from "./seed";
import { checkSalesRules, convertDocuments, linkDocument, DEFAULT_SALES_SETTINGS, loadDocument, rewriteInvoice, salesSettings, validateDocument, writeDocument } from "./service";
import { convertInput, correctInput, customerInput, documentInput } from "./validation";

type DocAction = "view" | "edit" | "validate";
export const docPerm = (type: DocumentType, action: DocAction) => `sales.${type}.${action}`;
export const SP = {
  customersView: "sales.customers.view",
  customersManage: "sales.customers.manage",
  cancel: "sales.documents.cancel",
  override: "sales.prices.override",
  belowCost: "sales.prices.belowcost",
  free: "sales.prices.free",
  backdate: "sales.documents.backdate",
  settings: "sales.settings.manage",
  /** Not part of `sales.*` (EXPLICIT_PERMISSIONS). */
  correct: "sales.invoice.correct",
  freeCredit: "sales.credit_note.free",
};

const canDoc = (user: AuthUser, type: DocumentType, action: DocAction) => can(user, docPerm(type, action));
const assertDoc = (user: AuthUser, type: DocumentType, action: DocAction) => {
  if (!canDoc(user, type, action)) throw forbidden(`Permission requise : ${DOCUMENT_LABELS[type].many} (${action}).`);
};
const viewableTypes = (user: AuthUser) => DOCUMENT_TYPES.filter((t) => canDoc(user, t, "view"));
const docLabel = (type: DocumentType, number: string | null, id: number) => `${DOCUMENT_LABELS[type].one} ${number ?? "brouillon #" + id}`;

/** Payload handed to other modules' hooks. */
function documentEvent(tx: Tx, id: number): SalesDocumentEvent {
  const d = tx
    .select({ id: salesDocuments.id, type: salesDocuments.type, number: salesDocuments.number, date: salesDocuments.date, customerId: salesDocuments.customerId, ext: salesDocuments.ext })
    .from(salesDocuments)
    .where(eq(salesDocuments.id, id))
    .get()!;
  return d;
}

function getDoc(id: number) {
  const d = db.select({ id: salesDocuments.id, type: salesDocuments.type, status: salesDocuments.status, number: salesDocuments.number }).from(salesDocuments).where(eq(salesDocuments.id, id)).get();
  if (!d) throw notFound("Document introuvable.");
  return d;
}

/** Numbers the draft and applies every rule and side effect; what needs attention goes to `issues`. */
function runValidation(tx: Tx, d: { id: number; type: DocumentType }, user: AuthUser, issues: Issue[], version: string | null, correcting = false) {
  if ((d.type === "invoice" || d.type === "credit_note") && !getSetting("company", DEFAULT_COMPANY, tx).matriculeFiscal.trim()) {
    issues.push({ level: "block", message: "Le matricule fiscal de votre société est vide : renseignez-le dans Paramètres → Société avant de facturer." });
  }
  checkSalesRules(tx, d.id, user, issues, correcting);
  const links = candidateDocuments(tx, "sales", d.id);
  if (links.length) {
    const what = `Ces articles figurent aussi sur ${listSome(links.map((l) => `${DOCUMENT_LABELS[l.type as DocumentType].one.toLowerCase()} ${l.number}`))}.`;
    issues.push({ level: "warn", message: correcting ? `${what} Si c'est la même marchandise, elle sera comptée deux fois : annulez plutôt cette facture et refaites-la depuis ce document.` : `${what} Si c'est la même marchandise, fermez et choisissez « Rattacher » : sinon elle sera comptée deux fois.` });
  }
  if (!correcting) {
    const { held, twin } = doubleEntries(tx, "sales", d.id);
    if (held.length) issues.push({ level: "warn", message: `Ces articles figurent aussi sur ${listSome(held.map((l) => `${DOCUMENT_LABELS[l.type as DocumentType].one.toLowerCase()} ${l.number}`))}, déjà repris par un autre brouillon. Si c'est la même marchandise, gardez un seul des deux brouillons : sinon elle sera comptée deux fois.` });
    if (twin) issues.push({ level: "warn", message: `Même date, mêmes articles et mêmes quantités que ${DOCUMENT_LABELS[twin.type as DocumentType].one.toLowerCase()} ${twin.number}. Vérifiez que ce n'est pas un doublon.` });
  }
  const number = validateDocument(tx, d.id, user.id, version);
  runHook("sales.document.validated", tx, documentEvent(tx, d.id), user, issues);
  return number;
}

/** Replaces a validated invoice by its corrected version, under the same number and date. */
function runCorrection(tx: Tx, id: number, input: z.infer<typeof correctInput>, user: AuthUser, issues: Issue[]) {
  const before = rewriteInvoice(tx, id, input, user.id, () => {
    runHook("sales.document.correcting", tx, documentEvent(tx, id));
    runHook("sales.document.cancelled", tx, documentEvent(tx, id), user);
  });
  runValidation(tx, { id, type: "invoice" }, user, issues, null, true);
  tx.update(salesDocuments).set({ correctedAt: new Date(), correctedBy: user.id, correctReason: input.reason }).where(eq(salesDocuments.id, id)).run();
  return before;
}

/* ───────────────────────────── documents ───────────────────────────── */

const documentsRoutes = new Hono<AppEnv>()
  .get("/", (c) => {
    const user = c.get("user");
    const p = pageQuery(c);
    const qs = c.req.query();
    const types = (qs.type ? (qs.type.split(",") as DocumentType[]) : viewableTypes(user)).filter((t) => canDoc(user, t, "view"));
    if (!types.length) throw forbidden();
    const words = normalizeSearch(p.q).split(" ").filter(Boolean);
    const tags = readTags(qs.tags);
    const where = and(
      inArray(salesDocuments.type, types),
      qs.status ? inArray(salesDocuments.status, qs.status.split(",") as ("draft" | "validated" | "cancelled")[]) : undefined,
      Number(qs.customerId) ? eq(salesDocuments.customerId, Number(qs.customerId)) : undefined,
      qs.from ? gte(salesDocuments.date, qs.from) : undefined,
      qs.to ? lte(salesDocuments.date, qs.to) : undefined,
      tagWhere(tags, { customer: salesDocuments.customerId, user: salesDocuments.createdBy, date: salesDocuments.date, amount: salesDocuments.total, pay: (state) => runHook("sales.documents.payState", state)[0] }, user),
      ...words.map((w) => or(like(salesDocuments.number, `%${w}%`), like(customers.search, `%${w}%`), like(salesDocuments.reference, `%${w}%`))),
    );
    const order = sorting(qs.sort, {
      number: salesDocuments.number, date: salesDocuments.date, customer: byText(customers.name), ref: byText(salesDocuments.reference), net: salesDocuments.net, total: salesDocuments.total, user: byText(users.name),
    }, [desc(salesDocuments.date), desc(salesDocuments.id)]);
    const items = db
      .select({
        id: salesDocuments.id, type: salesDocuments.type, status: salesDocuments.status, number: salesDocuments.number,
        date: salesDocuments.date, dueDate: salesDocuments.dueDate, reference: salesDocuments.reference,
        customerId: salesDocuments.customerId, customerName: customers.name, customerCode: customers.code,
        createdBy: salesDocuments.createdBy, createdByName: users.name, net: salesDocuments.net, tax: salesDocuments.tax, total: salesDocuments.total,
        lineCount: sql<number>`(select count(*) from sales_document_lines l where l.document_id = ${salesDocuments.id})`,
        closed: sql<boolean>`${salesDocuments.closedAt} is not null`.mapWith(Boolean),
        derivedCount: sql<number>`(select count(*) from sales_document_links k join sales_documents t on t.id = k.target_id where k.source_id = ${salesDocuments.id} and t.status <> 'cancelled')`,
        // lines not yet fully carried into documents of any single next type (conversion is tracked per type)
        pendingLines: sql<number>`(select count(*) from sales_document_lines l where l.document_id = ${salesDocuments.id} and not exists (select 1 from sales_document_lines c join sales_documents cd on cd.id = c.document_id where c.source_line_id = l.id and cd.status <> 'cancelled' group by cd.type having sum(c.quantity - ${sql.raw(keptQuantity("sales", "c.id"))}) >= l.quantity) and (${salesDocuments.type} <> 'order' or (select ${openQuantitySql("sales")} from sales_documents d where d.id = l.document_id) > 0))`,
      })
      .from(salesDocuments)
      .innerJoin(customers, eq(customers.id, salesDocuments.customerId))
      .leftJoin(users, eq(users.id, salesDocuments.createdBy))
      .where(where)
      .orderBy(...order.orderBy)
      .limit(p.pageSize)
      .offset(p.offset)
      .all();
    const agg = db
      .select({
        n: count(),
        net: sql<number>`coalesce(sum(case when ${salesDocuments.status} <> 'cancelled' then ${salesDocuments.net} end), 0)`,
        total: sql<number>`coalesce(sum(case when ${salesDocuments.status} <> 'cancelled' then ${salesDocuments.total} end), 0)`,
      })
      .from(salesDocuments)
      .innerJoin(customers, eq(customers.id, salesDocuments.customerId))
      .where(where)
      .get()!;
    return c.json({ ...paged(enrichRows(items, runHook("sales.documents.list", items)), agg.n, p, { net: agg.net, total: agg.total }, order.sorts), tagLabels: tagLabels(tags, { customer: customers }) });
  })
  /** Customers and users found in this list, to filter it by. */
  .get("/tags", (c) => {
    const user = c.get("user");
    const qs = c.req.query();
    const types = (qs.type ? (qs.type.split(",") as DocumentType[]) : viewableTypes(user)).filter((t) => canDoc(user, t, "view"));
    if (!types.length) throw forbidden();
    const q = qs.q ?? "";
    if (!normalizeSearch(q)) return c.json({ items: [] });
    const where = and(
      inArray(salesDocuments.type, types),
      qs.status ? inArray(salesDocuments.status, qs.status.split(",") as ("draft" | "validated" | "cancelled")[]) : undefined,
    );
    const parties = db.select({ id: customers.id, name: customers.name, n: count() }).from(salesDocuments).innerJoin(customers, eq(customers.id, salesDocuments.customerId))
      .where(and(where, searchWords(customers.search, q))).groupBy(customers.id).orderBy(byCount).limit(5).all();
    const creators = db.select({ id: users.id, name: users.name, n: count() }).from(salesDocuments).innerJoin(users, eq(users.id, salesDocuments.createdBy)).where(where).groupBy(users.id).orderBy(byCount).all();
    return c.json({ items: [...parties.map((r): TagHit => ({ tag: `customer:${r.id}`, label: r.name, count: r.n })), ...creatorHits(creators, q)] });
  })
  .get("/:id", (c) => {
    const doc = loadDocument(idParam(c));
    if (!doc) throw notFound("Document introuvable.");
    assertDoc(c.get("user"), doc.type, "view");
    return c.json(doc);
  })
  .post("/", async (c) => {
    const user = c.get("user");
    const input = await body(c, documentInput);
    assertDoc(user, input.type, "edit");
    const id = db.transaction((tx) => {
      const id = writeDocument(tx, input, user.id, { canOverridePrices: can(user, SP.override) });
      audit(user, "create", "sales.document", id, docLabel(input.type, null, id), undefined, tx);
      return id;
    });
    return c.json(loadDocument(id), 201);
  })
  .put("/:id", async (c) => {
    const user = c.get("user");
    const id = idParam(c);
    const input = await body(c, documentInput);
    assertDoc(user, input.type, "edit");
    db.transaction((tx) => {
      writeDocument(tx, input, user.id, { canOverridePrices: can(user, SP.override) }, id);
      audit(user, "update", "sales.document", id, docLabel(input.type, null, id), undefined, tx);
    });
    return c.json(loadDocument(id));
  })
  .delete("/:id", (c) => {
    const user = c.get("user");
    const d = getDoc(idParam(c));
    assertDoc(user, d.type, "edit");
    if (d.status !== "draft") throw conflict("Un document validé ne peut pas être supprimé : annulez-le.");
    db.delete(salesDocuments).where(eq(salesDocuments.id, d.id)).run();
    audit(user, "delete", "sales.document", d.id, docLabel(d.type, null, d.id));
    return c.json({ ok: true });
  })
  /** What validating would raise: refusals and warnings, without changing anything. */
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
    const number = db.transaction((tx) => {
      const issues: Issue[] = [];
      const n = runValidation(tx, d, user, issues, version);
      assertNoBlock(issues);
      audit(user, "validate", "sales.document", d.id, docLabel(d.type, n, d.id), issues.length ? { warnings: issues.map((i) => i.message) } : undefined, tx);
      return n;
    });
    return c.json({ ...loadDocument(d.id), number });
  })
  /** What correcting would raise, without changing anything. */
  .post("/:id/correct/check", requirePerm(SP.correct), async (c) => {
    const user = c.get("user");
    const d = getDoc(idParam(c));
    assertDoc(user, d.type, "view");
    const input = await body(c, correctInput.extend({ reason: z.string().default("") }));
    return c.json({ issues: previewIssues((tx, issues) => void runCorrection(tx, d.id, input, user, issues)) });
  })
  /** Corrects a validated invoice the customer never received: same number, same date. */
  .post("/:id/correct", requirePerm(SP.correct), async (c) => {
    const user = c.get("user");
    const d = getDoc(idParam(c));
    assertDoc(user, d.type, "view");
    const input = await body(c, correctInput);
    db.transaction((tx) => {
      const issues: Issue[] = [];
      const { doc, lines } = runCorrection(tx, d.id, input, user, issues);
      assertNoBlock(issues);
      const now = tx.select({ total: salesDocuments.total, snapshot: salesDocuments.customerSnapshot }).from(salesDocuments).where(eq(salesDocuments.id, d.id)).get()!;
      const [was, is] = [doc.customerSnapshot?.name ?? "—", now.snapshot?.name ?? "—"];
      const summary = [
        docLabel(d.type, d.number, d.id), was === is ? was : `${was} → ${is}`,
        doc.total === now.total ? `${formatAmount(now.total)} DT` : `${formatAmount(doc.total)} → ${formatAmount(now.total)} DT`, `motif : ${input.reason}`,
      ].join(" · ");
      const { updatedAt: _v, received: _r, reason, ...after } = input;
      audit(user, "correct", "sales.document", d.id, summary, {
        reason,
        before: { customerId: doc.customerId, customer: doc.customerSnapshot, dueDate: doc.dueDate, reference: doc.reference, notes: doc.notes, internalNotes: doc.internalNotes, ext: doc.ext, total: doc.total, lines },
        after: { ...after, total: now.total },
        ...(issues.length ? { warnings: issues.map((i) => i.message) } : {}),
      }, tx);
    });
    return c.json(loadDocument(d.id));
  })
  .post("/:id/cancel", requirePerm(SP.cancel), async (c) => {
    const user = c.get("user");
    const d = getDoc(idParam(c));
    assertDoc(user, d.type, "view");
    const { reason, received } = await body(c, z.object({ reason: zStr(500), received: z.boolean().optional() }));
    if (d.type === "invoice" && received) throw conflict("Le client a déjà cette facture : faites un avoir au lieu de l'annuler.");
    if (d.status !== "validated") throw conflict("Seul un document validé peut être annulé (supprimez un brouillon).");
    const active = db
      .select({ n: count() })
      .from(salesDocuments)
      .where(and(sql`${salesDocuments.id} in (select target_id from sales_document_links where source_id = ${d.id})`, sql`${salesDocuments.status} <> 'cancelled'`))
      .get()!.n;
    if (active) throw conflict("Des documents ont été générés à partir de celui-ci : annulez-les d'abord.");
    db.transaction((tx) => {
      assertOpenPeriod(documentEvent(tx, d.id).date, tx);
      tx.update(salesDocuments).set({ status: "cancelled", cancelledAt: new Date(), cancelReason: reason }).where(eq(salesDocuments.id, d.id)).run();
      if (d.type === "credit_note") assertNotInvoicedAgain(tx, "sales", d.id);
      runHook("sales.document.cancelled", tx, documentEvent(tx, d.id), user);
      audit(user, "cancel", "sales.document", d.id, docLabel(d.type, d.number, d.id), { reason, received }, tx);
    });
    return c.json(loadDocument(d.id));
  })
  /** Documents of the same party that a draft typed by hand could be linked to. */
  .get("/:id/links", (c) => {
    const user = c.get("user");
    const d = getDoc(idParam(c));
    assertDoc(user, d.type, "view");
    return c.json({ items: candidateDocuments(db, "sales", d.id).filter((x) => canDoc(user, x.type as DocumentType, "view")) });
  })
  .post("/:id/link", async (c) => {
    const user = c.get("user");
    const d = getDoc(idParam(c));
    assertDoc(user, d.type, "edit");
    db.transaction((tx) => {
      const sourceIds = linkDocument(tx, d.id, user.id, { canOverridePrices: can(user, SP.override), mayView: (t) => canDoc(user, t as DocumentType, "view") });
      audit(user, "link", "sales.document", d.id, docLabel(d.type, d.number, d.id), { sourceIds }, tx);
    });
    return c.json(loadDocument(d.id));
  })
  /** Solder: the rest of an order will not come. */
  .post("/:id/close", async (c) => {
    const user = c.get("user");
    const d = getDoc(idParam(c));
    assertDoc(user, d.type, "validate");
    const { reason } = await body(c, z.object({ reason: zStr(500) }));
    db.transaction((tx) => {
      setOrderClosed(tx, "sales", d.id, reason);
      audit(user, "close", "sales.document", d.id, docLabel(d.type, d.number, d.id), { reason }, tx);
    });
    return c.json(loadDocument(d.id));
  })
  .post("/:id/reopen", (c) => {
    const user = c.get("user");
    const d = getDoc(idParam(c));
    assertDoc(user, d.type, "validate");
    db.transaction((tx) => {
      setOrderClosed(tx, "sales", d.id, null);
      audit(user, "reopen", "sales.document", d.id, docLabel(d.type, d.number, d.id), undefined, tx);
    });
    return c.json(loadDocument(d.id));
  })
  .post("/convert", async (c) => {
    const user = c.get("user");
    const input = await body(c, convertInput);
    assertDoc(user, input.type, "edit");
    for (const id of input.sourceIds) assertDoc(user, getDoc(id).type, "view"); // the new document shows their lines and prices
    const id = db.transaction((tx) => {
      const id = convertDocuments(tx, input.sourceIds, input.type, input.date ?? localToday(), user.id);
      audit(user, "convert", "sales.document", id, `${DOCUMENT_LABELS[input.type].one} depuis ${input.sourceIds.length} document(s)`, { sourceIds: input.sourceIds }, tx);
      return id;
    });
    return c.json(loadDocument(id), 201);
  })
  .post("/:id/duplicate", (c) => {
    const user = c.get("user");
    const src = loadDocument(idParam(c));
    if (!src) throw notFound();
    assertDoc(user, src.type, "view");
    assertDoc(user, src.type, "edit");
    const id = db.transaction((tx) => {
      const id = writeDocument(
        tx,
        {
          type: src.type, customerId: src.customerId, date: localToday(), dueDate: null, reference: null,
          priceListId: src.priceListId, notes: src.notes, internalNotes: null, ext: src.ext,
          lines: src.lines.map((l) => ({
            sourceLineId: null, variantId: l.variantId, sku: l.sku, description: l.description, unit: l.unit, quantity: l.quantity,
            unitPrice: l.unitPrice, discountBp: l.discountBp, taxBp: l.taxBp, fodec: l.fodec, priceTtc: l.priceTtc,
          })),
        },
        user.id,
        // the copy of a document made while the customer was exempt takes the TVA of today
        { canOverridePrices: can(user, SP.override), restoreTax: !!src.customerSnapshot?.vatExempt },
      );
      audit(user, "duplicate", "sales.document", id, `depuis ${docLabel(src.type, src.number, src.id)}`, undefined, tx);
      return id;
    });
    return c.json(loadDocument(id), 201);
  });

/* ───────────────────────────── customers ───────────────────────────── */

const customersRoutes = new Hono<AppEnv>()
  .get("/", requirePerm(SP.customersView, SP.customersManage, ...DOCUMENT_TYPES.map((t) => docPerm(t, "edit"))), (c) => {
    const p = pageQuery(c);
    const where = and(searchWords(customers.search, p.q), c.req.query("active") === "all" ? undefined : eq(customers.isActive, true));
    // written out: in a select on one table, `${customers.id}` becomes a bare "id", which the subquery takes for its own
    const invoiced = sql<number>`(select coalesce(sum(total), 0) from sales_documents d where d.customer_id = customers.id and d.type = 'invoice' and d.status = 'validated')`;
    const order = sorting(c.req.query("sort"), {
      code: byText(customers.code), name: byText(customers.name), city: byText(customers.city), phone: byText(customers.phone), mf: byText(customers.matriculeFiscal), disc: customers.discountBp, ca: invoiced,
    }, [asc(customers.name), asc(customers.id)]);
    const items = db
      .select({
        id: customers.id, code: customers.code, name: customers.name, kind: customers.kind, city: customers.city, phone: customers.phone,
        email: customers.email, matriculeFiscal: customers.matriculeFiscal, isActive: customers.isActive, vatExempt: customers.vatExempt,
        priceListId: customers.priceListId, discountBp: customers.discountBp,
        invoiced,
      })
      .from(customers).where(where).orderBy(...order.orderBy).limit(p.pageSize).offset(p.offset).all();
    const total = db.select({ n: count() }).from(customers).where(where).get()!.n;
    const sum = db
      .select({ sum: sql<number>`coalesce(sum(${salesDocuments.total}), 0)` })
      .from(salesDocuments).innerJoin(customers, eq(customers.id, salesDocuments.customerId))
      .where(and(where, eq(salesDocuments.type, "invoice"), eq(salesDocuments.status, "validated"))).get()!.sum;
    return c.json(paged(items, total, p, { ca: sum }, order.sorts));
  })
  .get("/next-code", requirePerm(SP.customersManage), (c) =>
    c.json({ code: nextCode("C", db.select({ code: customers.code }).from(customers).all().map((r) => r.code), 4) }))
  .route(
    "/",
    crud({
      table: customers,
      entity: "sales.customer",
      input: customerInput,
      viewPerm: [SP.customersView, ...DOCUMENT_TYPES.map((t) => docPerm(t, "edit"))],
      managePerm: SP.customersManage,
      label: (r) => `${r.code} · ${r.name}`,
      toRow: (i) => ({ ...i, search: normalizeSearch([i.code, i.name, i.contactName, i.city, i.matriculeFiscal, i.phone, i.email].join(" ")) }),
      beforeDelete: (id) => {
        const n = db.select({ n: count() }).from(salesDocuments).where(eq(salesDocuments.customerId, id)).get()!.n;
        if (n) throw conflict(`Ce client a ${n} document(s) : désactivez-le plutôt.`);
      },
    }),
  );

/* ───────────────────────────── settings & stats ───────────────────────────── */

const settingsInput = z.object({
  stampMillimes: zInt(),
  fodecBp: zInt().max(10000),
  quoteValidityDays: zInt().max(365),
  numberFormat: zNumberFormat,
  prefixes: z.object(Object.fromEntries(DOCUMENT_TYPES.map((t) => [t, z.string().trim().max(10)])) as Record<DocumentType, z.ZodString>),
  footer: z.string().max(2000).default(""),
  invoiceTerms: z.string().max(2000).default(""),
  belowCostMode: zControlMode.default("block"),
  freeMode: zControlMode.default("block"),
  exactTtc: z.boolean().default(true),
});

function stats(user: AuthUser) {
  const month = localToday().slice(0, 7);
  // turnover = invoices − credit notes, each in the month of its own date
  const billed = inArray(salesDocuments.type, ["invoice", "credit_note"]);
  const signed = (col: Column) => sql<number>`coalesce(sum(case when ${salesDocuments.type} = 'credit_note' then -${col} else ${col} end), 0)`;
  const turnover = (from: string, to: string) =>
    db
      .select({ net: signed(salesDocuments.net), total: signed(salesDocuments.total), n: sql<number>`coalesce(sum(${salesDocuments.type} = 'invoice'), 0)` })
      .from(salesDocuments)
      .where(and(billed, eq(salesDocuments.status, "validated"), gte(salesDocuments.date, from), lte(salesDocuments.date, to)))
      .get()!;
  const out: Record<string, unknown> = {};
  if (canDoc(user, "invoice", "view")) {
    out.month = turnover(`${month}-01`, `${month}-31`);
    const series = db
      .select({ month: sql<string>`substr(date, 1, 7)`, net: signed(salesDocuments.net) })
      .from(salesDocuments)
      .where(and(billed, eq(salesDocuments.status, "validated"), gte(salesDocuments.date, `${Number(month.slice(0, 4)) - 1}${month.slice(4)}-01`)))
      .groupBy(sql`substr(date, 1, 7)`)
      .orderBy(sql`1`)
      .all();
    out.series = series;
    out.topProducts = db
      .select({
        description: sql<string>`max(${salesDocumentLines.description})`,
        // a credit note without goods coming back (price correction) lowers the amount, not the quantity
        qty: sql<number>`sum(case when ${salesDocuments.type} = 'invoice' then ${salesDocumentLines.quantity} when json_extract(${salesDocuments.ext}, '$.stock.restock') is 0 and json_extract(${salesDocuments.ext}, '$.stock.kept') is not 1 then 0 else -${salesDocumentLines.quantity} end)`,
        net: signed(salesDocumentLines.net),
      })
      .from(salesDocumentLines)
      .innerJoin(salesDocuments, eq(salesDocuments.id, salesDocumentLines.documentId))
      .where(and(billed, eq(salesDocuments.status, "validated"), gte(salesDocuments.date, `${month}-01`)))
      .groupBy(sql`coalesce(${salesDocumentLines.variantId}, ${salesDocumentLines.description})`)
      .having(sql`${signed(salesDocumentLines.net)} > 0`)
      .orderBy(desc(signed(salesDocumentLines.net)))
      .limit(5)
      .all();
  }
  const types = viewableTypes(user);
  if (types.length) {
    out.drafts = db
      .select({ type: salesDocuments.type, n: count() })
      .from(salesDocuments)
      .where(and(eq(salesDocuments.status, "draft"), inArray(salesDocuments.type, types)))
      .groupBy(salesDocuments.type)
      .all();
  }
  return out;
}

/* ───────────────────────────── module ───────────────────────────── */

const docPermissions: PermissionDef[] = DOCUMENT_TYPES.flatMap((t) => {
  const g = DOCUMENT_LABELS[t].many;
  return [
    { key: docPerm(t, "view"), label: `Consulter`, group: g },
    { key: docPerm(t, "edit"), label: `Créer et modifier les brouillons`, group: g },
    { key: docPerm(t, "validate"), label: `Valider (numérotation définitive)`, group: g },
  ];
});

export const salesModule: ApiModule = {
  id: "sales",
  name: "Ventes",
  description: "Clients et documents de vente : devis, commandes, bons de livraison, factures, avoirs.",
  dependsOn: ["products"],
  permissions: [
    { key: SP.customersView, label: "Consulter les clients", group: "Clients" },
    { key: SP.customersManage, label: "Gérer les clients", group: "Clients" },
    ...docPermissions,
    { key: SP.cancel, label: "Annuler un document validé", group: "Contrôle" },
    { key: SP.override, label: "Modifier prix, remises et TVA sur les lignes", group: "Contrôle" },
    { key: SP.belowCost, label: "Valider une vente sous le prix de revient", group: "Contrôle" },
    { key: SP.free, label: "Valider un article à prix 0 ou remisé à 100 %", group: "Contrôle" },
    { key: SP.backdate, label: "Valider une facture datée avant la dernière facture", group: "Contrôle" },
    { key: SP.correct, label: "Corriger une facture validée que le client n'a pas reçue (même numéro)", group: "Réservé à l'administrateur" },
    { key: SP.freeCredit, label: "Valider un avoir sur une ancienne facture absente de l'application", group: "Réservé à l'administrateur" },
    { key: SP.settings, label: "Paramètres des ventes (timbre, FODEC, numérotation)", group: "Contrôle" },
  ],
  routes: () =>
    new Hono<AppEnv>()
      .route("/documents", documentsRoutes)
      .route("/customers", customersRoutes)
      .get("/settings", (c) => c.json(salesSettings()))
      .put("/settings", requirePerm(SP.settings), async (c) => {
        const input = await body(c, settingsInput);
        setSetting("sales", { ...DEFAULT_SALES_SETTINGS, ...input });
        audit(c.get("user"), "update", "sales.settings", null);
        return c.json(salesSettings());
      })
      .get("/stats", (c) => c.json(stats(c.get("user")))),
  hooks: {
    "products.usage": (tx, variantIds) => tx.select({ n: count() }).from(salesDocumentLines).where(inArray(salesDocumentLines.variantId, variantIds)).get()!.n,
    "radar.report": ({ user, today, settings }) =>
      salesRadar({ invoices: canDoc(user, "invoice", "view"), deliveries: canDoc(user, "delivery", "view"), costs: can(user, "products.costs.view") }, today, settings),
  },
  search: (database, q, user) => {
    const hits = [];
    if (can(user, SP.customersView) || can(user, SP.customersManage)) {
      const rows = database.select({ id: customers.id, code: customers.code, name: customers.name, city: customers.city }).from(customers).where(searchWords(customers.search, q)).limit(5).all();
      hits.push(...rows.map((r) => ({ type: "customer", id: r.id, title: r.name, subtitle: [r.code, r.city].filter(Boolean).join(" · "), url: `/customers/${r.id}` })));
    }
    const types = viewableTypes(user);
    if (types.length) {
      const rows = database
        .select({ id: salesDocuments.id, type: salesDocuments.type, number: salesDocuments.number, customer: customers.name, total: salesDocuments.total })
        .from(salesDocuments)
        .innerJoin(customers, eq(customers.id, salesDocuments.customerId))
        .where(and(inArray(salesDocuments.type, types), like(salesDocuments.number, `%${q}%`)))
        .orderBy(desc(salesDocuments.id))
        .limit(6)
        .all();
      hits.push(...rows.map((r) => ({ type: r.type, id: r.id, title: `${DOCUMENT_LABELS[r.type].one} ${r.number}`, subtitle: r.customer, url: `/sales/${r.id}` })));
    }
    return hits;
  },
  seed: seedSales,
  seedDemo: seedSalesDemo,
};
