import { and, asc, count, desc, eq, gt, gte, inArray, isNotNull, like, lte, ne, or, sql, type SQL } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { DOCUMENT_TYPES, NORMAL_DIRECTION, normalizeSearch, PAYMENT_LABELS, PAYMENT_METHOD_LABELS, type PartyKind } from "@app/shared";
import { can, requirePerm } from "../../core/auth";
import { byCount, creatorHits, readTags, tagLabels, tagTest, tagWhere, type TagHit } from "../../lib/tags";
import { users } from "../../core/schema";
import { assertOpenPeriod, audit, setSetting } from "../../core/services";
import { db } from "../../db/client";
import { conflict, forbidden, notFound, validationError } from "../../lib/errors";
import { contains } from "../../lib/search";
import { body, idParam, localToday, pageQuery, paged, zStr } from "../../lib/http";
import { byLabel, byText, sorting, sortRows } from "../../lib/sort";
import { isModuleEnabled } from "../hooks";
import { suppliers } from "../products/schema";
import { searchWords } from "../products/service";
import { customers } from "../sales/schema";
import type { ApiModule, AppEnv, AuthUser } from "../types";
import { paymentAllocations, paymentDeposits, payments } from "./schema";
import { paymentsFacts, paymentsStory } from "./ask";
import { paymentsRadar } from "./radar";
import { seedPaymentsDemo } from "./seed";
import {
  assertNotRefunded, assertOperation, refundLinkedSql, checkCreditLimit, payStateSql, DEFAULT_PAYMENT_SETTINGS, documentSettlement, imputeCreditNote, imputeOn, instrumentAction, listSettlements, loadPayment,
  assertUnsettled, MODULE_OF, onDocumentCancelled, openDocuments, partyBalances, partyStatement, partySummary, paymentSettings, setAllocations, targetType, writePayment,
  type DocModule,
} from "./service";
import { allocationsInput, certificateInput, imputationInput, instrumentActionInput, paymentInput, paymentSettingsInput } from "./validation";

export const PAY = {
  customerView: "payments.customer.view",
  customerEdit: "payments.customer.edit",
  supplierView: "payments.supplier.view",
  supplierEdit: "payments.supplier.edit",
  instruments: "payments.instruments.manage",
  cancel: "payments.cancel",
  creditOverride: "payments.credit.override",
  settings: "payments.settings.manage",
};
const permFor = (kind: PartyKind, action: "view" | "edit") => `payments.${kind}.${action}`;
const PARTY_MODULE: Record<PartyKind, string> = { customer: "sales", supplier: "purchases" };
const kindEnabled = (kind: PartyKind) => isModuleEnabled(PARTY_MODULE[kind]);
const viewableKinds = (u: AuthUser) => (["customer", "supplier"] as PartyKind[]).filter((k) => kindEnabled(k) && can(u, permFor(k, "view")));
function assertKind(u: AuthUser, kind: PartyKind, action: "view" | "edit") {
  if (!kindEnabled(kind)) throw notFound();
  if (!can(u, permFor(kind, action)) && !(action === "view" && can(u, permFor(kind, "edit")))) {
    throw forbidden(kind === "customer" ? "Permission requise : règlements clients." : "Permission requise : règlements fournisseurs.");
  }
}
const kindParam = (v: string | undefined): PartyKind => {
  if (v !== "customer" && v !== "supplier") throw notFound();
  return v;
};
const payLabel = (p: { partyKind: PartyKind; direction: "in" | "out"; number: string }) => `${PAYMENT_LABELS[p.partyKind][p.direction].one} ${p.number}`;

const partyName = sql<string>`coalesce(${customers.name}, ${suppliers.name})`;
const partyCode = sql<string>`coalesce(${customers.code}, ${suppliers.code})`;
const allocatedSql = sql<number>`(select coalesce(sum(a.amount), 0) from payment_allocations a where a.payment_id = ${payments.id}) + ${refundLinkedSql(sql`payments.id`)}`;

function listWhere(user: AuthUser, qs: Record<string, string | undefined>, q: string): SQL | undefined {
  const kinds = (qs.partyKind ? [kindParam(qs.partyKind)] : viewableKinds(user)).filter((k) => viewableKinds(user).includes(k));
  if (!kinds.length) throw forbidden();
  const words = normalizeSearch(q).split(" ").filter(Boolean);
  return and(
    inArray(payments.partyKind, kinds),
    qs.direction === "in" || qs.direction === "out" ? eq(payments.direction, qs.direction) : undefined,
    qs.status === "cancelled" ? eq(payments.status, "cancelled") : qs.status === "all" ? undefined : eq(payments.status, "validated"),
    qs.method ? inArray(payments.method, qs.method.split(",") as ("cash" | "check")[]) : undefined,
    qs.instrumentStatus ? inArray(payments.instrumentStatus, qs.instrumentStatus.split(",") as ("pending" | "paid")[]) : undefined,
    Number(qs.partyId) ? or(eq(payments.customerId, Number(qs.partyId)), eq(payments.supplierId, Number(qs.partyId))) : undefined,
    Number(qs.depositId) ? eq(payments.depositId, Number(qs.depositId)) : undefined,
    qs.from ? gte(qs.dateField === "due" ? payments.dueDate : payments.date, qs.from) : undefined,
    qs.to ? lte(qs.dateField === "due" ? payments.dueDate : payments.date, qs.to) : undefined,
    tagWhere(readTags(qs.tags), { customer: payments.customerId, supplier: payments.supplierId, user: payments.createdBy, date: qs.dateField === "due" ? payments.dueDate : payments.date, amount: payments.amount, method: payments.method }, user),
    qs.unallocated === "1" ? sql`${payments.amount} + ${payments.withholding} > (${allocatedSql})` : undefined,
    ...words.map((w) => or(contains(payments.number, w.toUpperCase()), contains(payments.instrumentNumber, w), contains(payments.reference, w), contains(customers.search, w), contains(suppliers.search, w))),
  );
}

/* ───────────────────────────── retenue à la source ───────────────────────────── */

const WITHHOLDING_GROUPS = {
  month: sql<string>`substr(${payments.date}, 1, 7)`,
  year: sql<string>`substr(${payments.date}, 1, 4)`,
  party: sql<number>`coalesce(${payments.customerId}, ${payments.supplierId})`,
  rate: sql<number>`${payments.withholdingBp}`,
};

/** Withholdings made (suppliers) or undergone (customers), one by one or summed per month, year, party or rate. */
function listWithholdings(kind: PartyKind, qs: Record<string, string | undefined>, p: ReturnType<typeof pageQuery>) {
  const groupBy = qs.groupBy && Object.hasOwn(WITHHOLDING_GROUPS, qs.groupBy) ? (qs.groupBy as keyof typeof WITHHOLDING_GROUPS) : null;
  const partyId = Number(qs.partyId) || null;
  const partyCol = kind === "customer" ? payments.customerId : payments.supplierId;
  // a cancelled payment or a bounced cheque withheld nothing
  const active = and(eq(payments.partyKind, kind), gt(payments.withholding, 0), eq(payments.status, "validated"), ne(payments.instrumentStatus, "rejected"));
  const where = and(
    active,
    qs.from ? gte(payments.date, qs.from) : undefined,
    qs.to ? lte(payments.date, qs.to) : undefined,
    partyId ? eq(partyCol, partyId) : undefined,
    Number(qs.rate) ? eq(payments.withholdingBp, Number(qs.rate)) : undefined,
    qs.missing === "1" ? sql`coalesce(${payments.withholdingRef}, '') = ''` : undefined,
    ...normalizeSearch(p.q).split(" ").filter(Boolean).map((w) =>
      or(contains(payments.number, w.toUpperCase()), contains(payments.withholdingRef, w), contains(customers.search, w), contains(suppliers.search, w))),
  );
  const sums = {
    count: count(),
    base: sql<number>`coalesce(sum(${payments.withholdingBase}), 0)`,
    withholding: sql<number>`coalesce(sum(${payments.withholding}), 0)`,
    net: sql<number>`coalesce(sum(${payments.amount}), 0)`,
  };
  const party = { partyName, partyCode, matriculeFiscal: sql<string | null>`coalesce(${customers.matriculeFiscal}, ${suppliers.matriculeFiscal})` };
  const onCustomer = eq(customers.id, payments.customerId);
  const onSupplier = eq(suppliers.id, payments.supplierId);

  const totals = db.select(sums).from(payments).leftJoin(customers, onCustomer).leftJoin(suppliers, onSupplier).where(where).get()!;
  const years = db.select({ y: WITHHOLDING_GROUPS.year }).from(payments).where(active).groupBy(WITHHOLDING_GROUPS.year).orderBy(desc(WITHHOLDING_GROUPS.year)).all().map((r) => r.y);
  const t = kind === "customer" ? customers : suppliers;
  const selected = partyId ? db.select({ id: t.id, name: t.name }).from(t).where(eq(t.id, partyId)).get() ?? null : null;
  const common = { groupBy, totals, sums: { ...(groupBy ? { count: totals.count } : {}), base: totals.base, withholding: totals.withholding, net: totals.net }, years, party: selected };

  if (groupBy) {
    const key = WITHHOLDING_GROUPS[groupBy];
    const order = sorting(qs.sort, {
      group: groupBy === "party" ? byText(partyName) : key, ...(groupBy === "party" ? { mf: byText(party.matriculeFiscal) } : {}), count: sums.count, base: sums.base, withholding: sums.withholding, net: sums.net,
    }, groupBy === "party" ? [desc(sums.withholding), asc(partyName)] : groupBy === "rate" ? [asc(key)] : [desc(key)]);
    const groups = db
      .select({ key: sql<string>`cast(${key} as text)`, ...sums, ...(groupBy === "party" ? party : {}) })
      .from(payments).leftJoin(customers, onCustomer).leftJoin(suppliers, onSupplier)
      .where(where).groupBy(key).orderBy(...order.orderBy).all();
    return { ...paged(groups.slice(p.offset, p.offset + p.pageSize), groups.length, p, undefined, order.sorts), ...common };
  }
  const order = sorting(qs.sort, {
    date: payments.date, number: payments.number, party: byText(partyName), ref: byText(payments.withholdingRef), rate: payments.withholdingBp, base: payments.withholdingBase, withholding: payments.withholding, net: payments.amount,
  }, [desc(payments.date), desc(payments.id)]);
  const documents = sql.raw(kind === "customer" ? "sales_documents" : "purchase_documents");
  const items = db.select({
    id: payments.id, number: payments.number, date: payments.date, amount: payments.amount, withholdingBase: payments.withholdingBase,
    withholdingBp: payments.withholdingBp, withholding: payments.withholding, withholdingRef: payments.withholdingRef, ...party,
    documents: sql<string | null>`(select group_concat(d.number, ', ') from payment_allocations a join ${documents} d on d.id = a.document_id where a.payment_id = ${payments.id})`,
  })
    .from(payments).leftJoin(customers, onCustomer).leftJoin(suppliers, onSupplier)
    .where(where).orderBy(...order.orderBy).limit(p.pageSize).offset(p.offset).all();
  return { ...paged(items, totals.count, p, undefined, order.sorts), ...common };
}

/** Balances of the tab and the search asked for. */
function listBalances(kind: PartyKind, qs: Record<string, string | undefined>) {
  const words = normalizeSearch(qs.q ?? "").split(" ").filter(Boolean);
  const filter = qs.filter ?? "open";
  return partyBalances(db, kind, { q: words }).filter((r) =>
    filter === "all" ? r.invoiced || r.paid || r.refunded || r.credited : filter === "overdue" ? r.overdue > 0 : r.balance !== 0 || r.pending > 0 || r.unallocated > 0,
  );
}

/* ───────────────────────────── payments ───────────────────────────── */

const paymentRoutes = new Hono<AppEnv>()
  .get("/", (c) => {
    const user = c.get("user");
    const p = pageQuery(c);
    const qs = c.req.query();
    const where = listWhere(user, qs, p.q);
    const dueOrder = qs.dateField === "due";
    // one party's payments, refunds among them: money that went the other way counts against the total
    const usual = !dueOrder && !qs.direction && qs.partyKind ? NORMAL_DIRECTION[kindParam(qs.partyKind)] : null;
    const signed = usual ? sql<number>`case when ${payments.direction} = ${usual} then ${payments.amount} else -${payments.amount} end` : sql<number>`${payments.amount}`;
    const order = sorting(qs.sort, {
      number: payments.number, date: payments.date, due: payments.dueDate, party: byText(partyName), method: byLabel(payments.method, PAYMENT_METHOD_LABELS), bank: byText(payments.bank), amount: signed, user: byText(users.name),
    }, dueOrder ? [sql`${payments.dueDate} asc`, asc(payments.id)] : [desc(payments.date), desc(payments.id)]);
    const items = db
      .select({
        id: payments.id, partyKind: payments.partyKind, direction: payments.direction, number: payments.number, status: payments.status, date: payments.date,
        method: payments.method, amount: payments.amount, withholding: payments.withholding, instrumentNumber: payments.instrumentNumber, bank: payments.bank,
        dueDate: payments.dueDate, instrumentStatus: payments.instrumentStatus, reference: payments.reference, depositId: payments.depositId,
        partyId: sql<number>`coalesce(${payments.customerId}, ${payments.supplierId})`, partyName, partyCode, allocated: allocatedSql, createdBy: payments.createdBy, createdByName: users.name,
      })
      .from(payments)
      .leftJoin(customers, eq(customers.id, payments.customerId))
      .leftJoin(suppliers, eq(suppliers.id, payments.supplierId))
      .leftJoin(users, eq(users.id, payments.createdBy))
      .where(where)
      .orderBy(...order.orderBy)
      .limit(p.pageSize)
      .offset(p.offset)
      .all();
    const agg = db
      .select({ n: count(), sum: sql<number>`coalesce(sum(case when ${payments.status} = 'validated' then ${signed} else 0 end), 0)` })
      .from(payments)
      .leftJoin(customers, eq(customers.id, payments.customerId))
      .leftJoin(suppliers, eq(suppliers.id, payments.supplierId))
      .where(where)
      .get()!;
    return c.json({ ...paged(items, agg.n, p, { amount: agg.sum }, order.sorts), tagLabels: tagLabels(readTags(qs.tags), { customer: customers, supplier: suppliers }) });
  })
  /** Clients, suppliers and users found in this list, to filter it by. */
  .get("/tags", (c) => {
    const where = listWhere(c.get("user"), { ...c.req.query(), tags: undefined }, "");
    const q = c.req.query("q") ?? "";
    if (!normalizeSearch(q)) return c.json({ items: [] });
    const parties = ([["customer", customers, payments.customerId], ["supplier", suppliers, payments.supplierId]] as const).flatMap(([kind, t, col]) =>
      db.select({ id: t.id, name: t.name, n: count() }).from(payments).innerJoin(t, eq(t.id, col))
        .where(and(where, searchWords(t.search, q))).groupBy(t.id).orderBy(byCount).limit(5).all()
        .map((r): TagHit => ({ tag: `${kind}:${r.id}`, label: r.name, count: r.n })));
    const creators = db.select({ id: users.id, name: users.name, n: count() }).from(payments).innerJoin(users, eq(users.id, payments.createdBy)).where(where).groupBy(users.id).orderBy(byCount).all();
    return c.json({ items: [...parties.sort((a, b) => b.count - a.count).slice(0, 5), ...creatorHits(creators, q)] });
  })
  .get("/:id", (c) => {
    const p = loadPayment(idParam(c));
    if (!p) throw notFound("Règlement introuvable.");
    assertKind(c.get("user"), p.partyKind, "view");
    return c.json(p);
  })
  .post("/", async (c) => {
    const user = c.get("user");
    const input = await body(c, paymentInput);
    assertKind(user, input.partyKind, "edit");
    const id = db.transaction((tx) => {
      const id = writePayment(tx, input, user.id);
      const p = tx.select({ number: payments.number }).from(payments).where(eq(payments.id, id)).get()!;
      audit(user, "create", "payments.payment", id, payLabel({ ...input, number: p.number }), { amount: input.amount, allocations: input.allocations }, tx);
      return id;
    });
    return c.json(loadPayment(id), 201);
  })
  .put("/:id/allocations", async (c) => {
    const user = c.get("user");
    const p = loadPayment(idParam(c));
    if (!p) throw notFound("Règlement introuvable.");
    assertKind(user, p.partyKind, "edit");
    const { allocations } = await body(c, allocationsInput);
    db.transaction((tx) => {
      setAllocations(tx, p.id, allocations);
      audit(user, "allocate", "payments.payment", p.id, payLabel(p), { allocations }, tx);
    });
    return c.json(loadPayment(p.id));
  })
  .put("/:id/certificate", async (c) => {
    const user = c.get("user");
    const id = idParam(c);
    const { withholdingRef, withholdingCode } = await body(c, certificateInput);
    const p = loadPayment(id);
    if (!p) throw notFound("Règlement introuvable.");
    assertKind(user, p.partyKind, "edit");
    if (p.status !== "validated") throw conflict("Ce règlement est annulé.");
    if (!p.withholding) throw conflict("Ce règlement n'a pas de retenue à la source.");
    db.transaction((tx) => {
      const code = withholdingCode === undefined || p.partyKind === "customer" ? p.withholdingCode : assertOperation(withholdingCode, p.withholdingBp);
      tx.update(payments).set({ withholdingRef, withholdingCode: code }).where(eq(payments.id, p.id)).run();
      audit(user, "update", "payments.payment", p.id, `${payLabel(p)} : certificat de retenue`, { before: { number: p.withholdingRef, code: p.withholdingCode }, after: { number: withholdingRef, code } }, tx);
    });
    return c.json(loadPayment(p.id));
  })
  .post("/:id/cancel", requirePerm(PAY.cancel), async (c) => {
    const user = c.get("user");
    const id = idParam(c);
    const { reason } = await body(c, z.object({ reason: zStr(500) }));
    const p = loadPayment(id); // read after the body: it may have been cancelled or deposited meanwhile
    if (!p) throw notFound("Règlement introuvable.");
    assertKind(user, p.partyKind, "view");
    if (p.status !== "validated") throw conflict("Ce règlement est déjà annulé.");
    if (p.instrumentStatus === "deposited") throw conflict("Cet effet est sur un bordereau de remise : retirez-le du bordereau d'abord.");
    db.transaction((tx) => {
      assertOpenPeriod(p.date, tx);
      assertNotRefunded(tx, p.id);
      tx.update(payments).set({ status: "cancelled", cancelledAt: new Date(), cancelReason: reason }).where(eq(payments.id, p.id)).run();
      audit(user, "cancel", "payments.payment", p.id, payLabel(p), { reason }, tx);
    });
    return c.json(loadPayment(p.id));
  });

/* ───────────────────────────── module ───────────────────────────── */

export const paymentsModule: ApiModule = {
  id: "payments",
  name: "Règlements",
  description: "Encaissements et règlements fournisseurs, chèques et traites, retenue à la source, soldes et relevés.",
  dependsOn: ["products"],
  permissions: [
    { key: PAY.customerView, label: "Consulter les encaissements, soldes et relevés clients", group: "Clients" },
    { key: PAY.customerEdit, label: "Saisir les encaissements et le lettrage", group: "Clients" },
    { key: PAY.creditOverride, label: "Valider au-delà du plafond de crédit", group: "Clients" },
    { key: PAY.supplierView, label: "Consulter les règlements, soldes et relevés fournisseurs", group: "Fournisseurs" },
    { key: PAY.supplierEdit, label: "Saisir les règlements fournisseurs et le lettrage", group: "Fournisseurs" },
    { key: PAY.instruments, label: "Gérer le portefeuille (remise en banque, encaissé, impayé)", group: "Contrôle" },
    { key: PAY.cancel, label: "Annuler un règlement", group: "Contrôle" },
    { key: PAY.settings, label: "Paramètres des règlements (numérotation, retenue, plafond)", group: "Contrôle" },
  ],
  routes: () =>
    new Hono<AppEnv>()
      .route("/payments", paymentRoutes)
      /** Customer / supplier picker with balances (doesn't require the sales or catalogue permissions). */
      .get("/parties/:kind", (c) => {
        const user = c.get("user");
        const kind = kindParam(c.req.param("kind"));
        assertKind(user, kind, "view");
        const p = pageQuery(c, 20);
        const words = normalizeSearch(p.q).split(" ").filter(Boolean);
        const t = kind === "customer" ? customers : suppliers;
        const ids = db
          .select({ id: t.id })
          .from(t)
          .where(and(eq(t.isActive, true), ...words.map((w) => contains(t.search, w))))
          .orderBy(t.name)
          .limit(p.pageSize)
          .all()
          .map((r) => r.id);
        return c.json({ items: partyBalances(db, kind, { partyIds: ids }) });
      })
      .get("/parties/:kind/:id", (c) => {
        const kind = kindParam(c.req.param("kind"));
        const user = c.get("user");
        // the sales editor shows the customer's balance and credit limit to whoever edits sales documents
        const salesEditor = kind === "customer" && DOCUMENT_TYPES.some((t) => can(user, `sales.${t}.edit`));
        if (!salesEditor) assertKind(user, kind, "view");
        const id = idParam(c);
        const withholdingCode = kind === "supplier" ? db.select({ code: suppliers.withholdingCode }).from(suppliers).where(eq(suppliers.id, id)).get()?.code ?? null : null;
        return c.json({ ...partySummary(db, kind, id), withholdingCode, creditLimitMode: paymentSettings().creditLimitMode });
      })
      /** Documents a new payment can settle. */
      .get("/open/:kind/:id", (c) => {
        const kind = kindParam(c.req.param("kind"));
        assertKind(c.get("user"), kind, "view");
        const direction = c.req.query("direction") === "in" || c.req.query("direction") === "out" ? (c.req.query("direction") as "in" | "out") : NORMAL_DIRECTION[kind];
        const exclude = Number(c.req.query("excludePaymentId")) || undefined;
        const include = (c.req.query("include") ?? "").split(",").map(Number).filter(Boolean);
        return c.json({ items: openDocuments(db, kind, { partyId: idParam(c), type: targetType(kind, direction), excludePaymentId: exclude, includeIds: include }) });
      })
      /** Settlement of one sales or purchase document (for its editor). */
      .get("/documents/:module/:id", (c) => {
        const module = c.req.param("module") as DocModule;
        if (module !== "sales" && module !== "purchases") throw notFound();
        const kind: PartyKind = module === "sales" ? "customer" : "supplier";
        assertKind(c.get("user"), kind, "view");
        return c.json(documentSettlement(module, idParam(c)));
      })
      /** Use an open credit note on another invoice of the same party, or undo it. */
      .post("/imputations", async (c) => {
        const user = c.get("user");
        const input = await body(c, imputationInput);
        assertKind(user, input.kind, "edit");
        const amount = db.transaction((tx) => {
          const amount = imputeOn(tx, input.kind, input.creditNoteId, input.invoiceId, input.amount);
          audit(user, "impute", `${MODULE_OF[input.kind]}.document`, input.invoiceId, "Avoir imputé sur la facture", { creditNoteId: input.creditNoteId, amount }, tx);
          return amount;
        });
        return c.json({ amount }, 201);
      })
      .delete("/imputations/:id", (c) => {
        const user = c.get("user");
        const a = db.select().from(paymentAllocations).where(eq(paymentAllocations.id, idParam(c))).get();
        if (!a?.creditDocumentId) throw notFound("Imputation introuvable.");
        assertKind(user, a.module === "sales" ? "customer" : "supplier", "edit");
        db.transaction((tx) => {
          tx.delete(paymentAllocations).where(eq(paymentAllocations.id, a.id)).run();
          audit(user, "unimpute", `${a.module}.document`, a.documentId, "Imputation d'avoir retirée", { creditNoteId: a.creditDocumentId, amount: a.amount }, tx);
        });
        return c.json({ ok: true });
      })
      .get("/balances/:kind", (c) => {
        const kind = kindParam(c.req.param("kind"));
        assertKind(c.get("user"), kind, "view");
        const tags = readTags(c.req.query("tags"));
        const rows = listBalances(kind, c.req.query()).filter(tagTest(tags, { party: kind, id: (r) => r.id, amount: (r) => r.balance }));
        const totals = rows.reduce(
          (t, r) => {
            t.balance += r.balance;
            t.pending += r.pending;
            t.overdue += r.overdue;
            for (const k of Object.keys(t.aging) as (keyof typeof t.aging)[]) t.aging[k] += r.aging[k];
            return t;
          },
          { balance: 0, pending: 0, overdue: 0, aging: { current: 0, d30: 0, d60: 0, d90: 0, older: 0 } },
        );
        const sorted = sortRows(c.req.query("sort"), rows, {
          code: (r) => r.code, name: (r) => r.name, current: (r) => r.aging.current, d30: (r) => r.aging.d30, d60: (r) => r.aging.d60, d90: (r) => r.aging.d90, older: (r) => r.aging.older,
          ...(kind === "customer" ? { pending: (r: (typeof rows)[number]) => r.pending } : {}), balance: (r) => r.balance,
        });
        return c.json({ items: sorted.rows, sorts: sorted.sorts, tagLabels: tagLabels(tags, { [kind]: kind === "customer" ? customers : suppliers }), total: rows.length, totals, sums: { ...totals.aging, pending: totals.pending, balance: totals.balance } });
      })
      /** Clients or suppliers found in this list, to filter it by. */
      .get("/balances/:kind/tags", (c) => {
        const kind = kindParam(c.req.param("kind"));
        assertKind(c.get("user"), kind, "view");
        const found = normalizeSearch(c.req.query("q") ?? "") ? listBalances(kind, c.req.query()) : [];
        return c.json({ items: found.slice(0, 5).map((r) => ({ tag: `${kind}:${r.id}`, label: r.name })) });
      })
      .get("/withholdings/:kind", (c) => {
        const kind = kindParam(c.req.param("kind"));
        assertKind(c.get("user"), kind, "view");
        return c.json(listWithholdings(kind, c.req.query(), pageQuery(c)));
      })
      .get("/statement/:kind/:id", (c) => {
        const kind = kindParam(c.req.param("kind"));
        assertKind(c.get("user"), kind, "view");
        const id = idParam(c);
        const summary = partySummary(db, kind, id);
        const party = kind === "customer"
          ? db.select({ code: customers.code, name: customers.name, matriculeFiscal: customers.matriculeFiscal, address: customers.address, city: customers.city }).from(customers).where(eq(customers.id, id)).get()
          : db.select({ code: suppliers.code, name: suppliers.name, matriculeFiscal: suppliers.matriculeFiscal, address: suppliers.address, city: suppliers.city }).from(suppliers).where(eq(suppliers.id, id)).get();
        return c.json({ party: { id, ...party }, summary, ...partyStatement(db, kind, id, c.req.query("from") || null, c.req.query("to") || null) });
      })
      /** Portfolio: deposit cheques at the bank, mark them cashed or bounced. */
      .post("/instruments", requirePerm(PAY.instruments), async (c) => {
        const user = c.get("user");
        const input = await body(c, instrumentActionInput);
        const res = db.transaction((tx) => {
          const kinds = tx.selectDistinct({ k: payments.partyKind }).from(payments).where(inArray(payments.id, input.ids)).all();
          for (const k of kinds) assertKind(user, k.k, "view");
          const { depositId, freed } = instrumentAction(tx, input.ids, input.action, input, user.id);
          audit(user, `instrument.${input.action}`, "payments.payment", input.ids.length === 1 ? input.ids[0] : null, `${input.ids.length} effet(s)`, { ids: input.ids, date: input.date, reason: input.reason, depositId, ...(freed.length ? { freed } : {}) }, tx);
          return { depositId, freed };
        });
        return c.json(res);
      })
      .get("/deposits", (c) => {
        assertKind(c.get("user"), "customer", "view");
        const p = pageQuery(c);
        const where = p.q ? or(contains(paymentDeposits.number, p.q.toUpperCase()), contains(paymentDeposits.bank, p.q)) : undefined;
        // counted once for all deposits: one by one, SQLite would read every payment for each
        const held = db.select({
          depositId: payments.depositId, n: count().as("n"), total: sql<number>`sum(${payments.amount})`.as("total"),
          pending: sql<number>`sum(${payments.instrumentStatus} = 'deposited')`.as("pending"),
        }).from(payments).where(isNotNull(payments.depositId)).groupBy(payments.depositId).as("held");
        const of = { count: sql<number>`coalesce(${held.n}, 0)`, total: sql<number>`coalesce(${held.total}, 0)`, pending: sql<number>`coalesce(${held.pending}, 0)` };
        const order = sorting(c.req.query("sort"), { number: paymentDeposits.number, date: paymentDeposits.date, bank: byText(paymentDeposits.bank), ...of }, [desc(paymentDeposits.date), desc(paymentDeposits.id)]);
        const items = db
          .select({
            id: paymentDeposits.id, number: paymentDeposits.number, date: paymentDeposits.date, bank: paymentDeposits.bank,
            ...of,
          })
          .from(paymentDeposits).leftJoin(held, eq(held.depositId, paymentDeposits.id))
          .where(where)
          .orderBy(...order.orderBy)
          .limit(p.pageSize)
          .offset(p.offset)
          .all();
        const n = db.select({ n: count() }).from(paymentDeposits).where(where).get()!.n;
        const sums = db
          .select({
            count: count(),
            pending: sql<number>`coalesce(sum(${payments.instrumentStatus} = 'deposited'), 0)`,
            total: sql<number>`coalesce(sum(${payments.amount}), 0)`,
          })
          .from(payments).innerJoin(paymentDeposits, eq(paymentDeposits.id, payments.depositId)).where(where).get()!;
        return c.json(paged(items, n, p, sums, order.sorts));
      })
      .get("/deposits/:id", (c) => {
        assertKind(c.get("user"), "customer", "view");
        const d = db.select().from(paymentDeposits).where(eq(paymentDeposits.id, idParam(c))).get();
        if (!d) throw notFound("Bordereau introuvable.");
        const items = db
          .select({ id: payments.id, number: payments.number, method: payments.method, instrumentNumber: payments.instrumentNumber, bank: payments.bank, drawer: payments.drawer, dueDate: payments.dueDate, amount: payments.amount, instrumentStatus: payments.instrumentStatus, partyName })
          .from(payments)
          .leftJoin(customers, eq(customers.id, payments.customerId))
          .leftJoin(suppliers, eq(suppliers.id, payments.supplierId))
          .where(eq(payments.depositId, d.id))
          .orderBy(payments.method, payments.dueDate, payments.id)
          .all();
        return c.json({ ...d, items, total: items.reduce((s, i) => s + i.amount, 0) });
      })
      .get("/settings", (c) => c.json(paymentSettings()))
      .put("/settings", requirePerm(PAY.settings), async (c) => {
        const input = await body(c, paymentSettingsInput);
        setSetting("payments", { ...DEFAULT_PAYMENT_SETTINGS, ...input });
        audit(c.get("user"), "update", "payments.settings", null);
        return c.json(paymentSettings());
      }),
  search: (database, q, user) => {
    const kinds = viewableKinds(user);
    if (!kinds.length) return [];
    const w = `%${q.trim()}%`;
    const rows = database
      .select({ id: payments.id, partyKind: payments.partyKind, direction: payments.direction, number: payments.number, instrumentNumber: payments.instrumentNumber, amount: payments.amount, partyName })
      .from(payments)
      .leftJoin(customers, eq(customers.id, payments.customerId))
      .leftJoin(suppliers, eq(suppliers.id, payments.supplierId))
      .where(and(inArray(payments.partyKind, kinds), or(like(payments.number, w.toUpperCase()), like(payments.instrumentNumber, w))))
      .orderBy(desc(payments.id))
      .limit(5)
      .all();
    return rows.map((r) => ({
      type: "payment", id: r.id, title: `${PAYMENT_LABELS[r.partyKind][r.direction].one} ${r.number}`,
      subtitle: [r.partyName, r.instrumentNumber ? `n° ${r.instrumentNumber}` : null, `${(r.amount / 1000).toFixed(3).replace(".", ",")} DT`].filter(Boolean).join(" · "),
      url: `/payments/${r.id}`,
    }));
  },
  seedDemo: seedPaymentsDemo,
  hooks: {
    "sales.document.validated": (tx, doc, user, issues) => {
      if (doc.type === "credit_note") imputeCreditNote(tx, "sales", doc.id);
      else checkCreditLimit(tx, doc.customerId, doc.id, doc.type, !user || can(user, PAY.creditOverride), issues);
    },
    "sales.document.cancelled": (tx, doc) => onDocumentCancelled(tx, "sales", doc.id, doc.type),
    "sales.document.correcting": (tx, doc) => assertUnsettled(tx, "sales", doc.id),
    "purchases.document.validated": (tx, doc) => {
      if (doc.type === "credit_note") imputeCreditNote(tx, "purchases", doc.id);
    },
    "purchases.document.cancelled": (tx, doc) => onDocumentCancelled(tx, "purchases", doc.id, doc.type),
    "sales.documents.list": (rows) => listSettlements("sales", rows),
    "purchases.documents.list": (rows) => listSettlements("purchases", rows),
    "sales.documents.payState": (state) => payStateSql("sales", state),
    "purchases.documents.payState": (state) => payStateSql("purchases", state),
    "radar.report": ({ user, today, settings, range }) => paymentsRadar(viewableKinds(user), today, settings, range),
    "ask.facts": ({ user, question }) => paymentsFacts(viewableKinds(user), question),
    "ask.story": ({ user, today, module, id }) => paymentsStory(viewableKinds(user), user, today, module, id),
  },
};
