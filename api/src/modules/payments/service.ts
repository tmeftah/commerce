import { and, eq, inArray, sql, type SQL } from "drizzle-orm";
import {
  agingBucket, AGING_BUCKETS, BP, formatAmount, formatRate, INSTRUMENT_METHODS, NORMAL_DIRECTION, roundHalfUp, settlementState, tejOperation,
  type AgingKey, type PartyKind, type PaymentDirection, type WithholdingRate, type PayTag,
} from "@app/shared";
import { users } from "../../core/schema";
import { assertPostingDate, getSetting, nextSequence } from "../../core/services";
import { db, type Tx } from "../../db/client";
import { nextFreeNumber } from "../../lib/numbering";
import { escapeLike } from "../../lib/search";
import { ChainQuota, keptQuantity } from "../../lib/chain";
import { AppError, conflict, notFound, validationError } from "../../lib/errors";
import { frDate, localToday } from "../../lib/http";
import { raise, type Issue } from "../issues";
import { suppliers } from "../products/schema";
import { customers } from "../sales/schema";
import { paymentAllocations, paymentRefunds, paymentDeposits, payments } from "./schema";
import type { PaymentInput } from "./validation";

export type DocModule = "sales" | "purchases";
export const MODULE_OF: Record<PartyKind, DocModule> = { customer: "sales", supplier: "purchases" };
const DOC_TABLE: Record<DocModule, { table: SQL; party: SQL }> = {
  sales: { table: sql.raw("sales_documents"), party: sql.raw("customer_id") },
  purchases: { table: sql.raw("purchase_documents"), party: sql.raw("supplier_id") },
};
const PARTY_TABLE: Record<PartyKind, SQL> = { customer: sql.raw("customers"), supplier: sql.raw("suppliers") };
const PAY_PARTY: Record<PartyKind, SQL> = { customer: sql.raw("customer_id"), supplier: sql.raw("supplier_id") };

/* ───────────────────────────── settings ───────────────────────────── */

export type PrefixKey = "customer_in" | "customer_out" | "supplier_out" | "supplier_in" | "deposit";

export interface PaymentSettings {
  numberFormat: string;
  prefixes: Record<PrefixKey, string>;
  /** Retenue à la source is proposed on supplier payments from this amount (TTC, millimes). */
  withholdingThreshold: number;
  withholdingRates: WithholdingRate[];
  /** Whether the timbre fiscal counts in the base (and the threshold) of the retenue: companies differ. */
  withholdingOnStamp: boolean;
  /** What happens when a sales document takes a customer over their credit limit. */
  creditLimitMode: "off" | "warn" | "block";
  /** Company bank accounts, offered on deposit slips. */
  banks: string[];
}

export const DEFAULT_PAYMENT_SETTINGS: PaymentSettings = {
  numberFormat: "{PREFIX}{YY}-{SEQ5}",
  prefixes: { customer_in: "RC", customer_out: "RBC", supplier_out: "RF", supplier_in: "RBF", deposit: "RB" },
  withholdingThreshold: 1_000_000,
  withholdingRates: [
    { label: "Achats, société imposée à 20 %", bp: 100, code: "RS7_000002" },
    { label: "Achats, cas général et personnes physiques", bp: 150, code: "RS7_000001" },
    { label: "Achats, fournisseur imposé à 10 %", bp: 50, code: "RS7_000003" },
    { label: "Honoraires, société ou régime réel", bp: 300, code: "RS2_000002" },
    { label: "Honoraires hors régime réel, commissions", bp: 1000, code: "RS2_000001" },
    { label: "Loyers", bp: 1000, code: "RS1_000002" },
    { label: "Non-résidents", bp: 1500, code: "RS9_000001" },
  ],
  withholdingOnStamp: true,
  creditLimitMode: "warn",
  banks: [],
};
export const paymentSettings = (tx: Tx = db) => getSetting("payments", DEFAULT_PAYMENT_SETTINGS, tx);

function nextNumber(tx: Tx, key: PrefixKey, date: string) {
  const s = paymentSettings(tx);
  const [kind, direction] = key.split("_");
  return nextFreeNumber(s.numberFormat, s.prefixes[key] || DEFAULT_PAYMENT_SETTINGS.prefixes[key], date, () => nextSequence(`payments.${key}.${date.slice(0, 4)}`, tx), (n) =>
    !!tx.get(key === "deposit" ? sql`select 1 from payment_deposits where number = ${n}` : sql`select 1 from payments where party_kind = ${kind} and direction = ${direction} and number = ${n}`));
}

/* ───────────────────────────── settlement ───────────────────────────── */

/** A payment counts while it is validated and not rejected (impayé). */
const ACTIVE_PAYMENT = sql.raw(`(p.status = 'validated' and p.instrument_status <> 'rejected')`);

/** Settled amount of a document (invoice: payments + credit notes; credit note: refunds + imputations). */
const settledSql = (module: DocModule, docId: SQL, excludePaymentId?: number) => sql`(
  select coalesce(sum(a.amount), 0) from payment_allocations a left join payments p on p.id = a.payment_id
  where a.module = ${module} and (a.document_id = ${docId} or a.credit_document_id = ${docId})
    and (a.payment_id is null or ${ACTIVE_PAYMENT})
    ${excludePaymentId ? sql`and (a.payment_id is null or a.payment_id <> ${excludePaymentId})` : sql``})`;

/** The same states as `settlementState`, as a condition on the documents of a list. */
export function payStateSql(module: DocModule, state: PayTag): SQL {
  const t = DOC_TABLE[module].table;
  const settled = settledSql(module, sql`${t}.id`);
  const late = sql`(${t}.type = 'invoice' and ${t}.due_date is not null and ${t}.due_date < ${localToday()})`;
  return sql`(${t}.status = 'validated' and ${t}.type in ('invoice', 'credit_note') and ${{
    open: sql`${settled} < ${t}.total`,
    paid: sql`${settled} >= ${t}.total`,
    overdue: sql`${settled} < ${t}.total and ${late}`,
    partial: sql`${settled} < ${t}.total and ${settled} > 0 and not ${late}`,
    unpaid: sql`${settled} < ${t}.total and ${settled} <= 0 and not ${late}`,
  }[state]})`;
}

/* An advance given back: `payment_refunds` ties the refund to the money it returned. */

const activeSql = (id: SQL) => sql`exists (select 1 from payments p where p.id = ${id} and ${ACTIVE_PAYMENT})`;
/** Part of a payment that was given back, or part of a refund that gives back advances. */
export const refundLinkedSql = (id: SQL) => sql`(select coalesce(sum(r.amount), 0) from payment_refunds r
  where (r.payment_id = ${id} and ${activeSql(sql`r.refund_id`)}) or (r.refund_id = ${id} and ${activeSql(sql`r.payment_id`)}))`;
const refundLinked = (tx: Tx, id: number) => tx.get<{ n: number }>(sql`select ${refundLinkedSql(sql`${id}`)} as n`)!.n;

/** What a refund gives back beyond the credit notes it settles comes out of the party's advances, oldest first. */
function matchRefund(tx: Tx, refundId: number) {
  const p = tx.select().from(payments).where(eq(payments.id, refundId)).get()!;
  if (p.direction === NORMAL_DIRECTION[p.partyKind]) return;
  tx.delete(paymentRefunds).where(eq(paymentRefunds.refundId, refundId)).run();
  const freeSql = sql`p.amount + p.withholding - coalesce((select sum(a.amount) from payment_allocations a where a.payment_id = p.id), 0) - ${refundLinkedSql(sql`p.id`)}`;
  let left = tx.get<{ n: number }>(sql`select ${freeSql} as n from payments p where p.id = ${refundId}`)!.n;
  const advances = tx.all<{ id: number; free: number }>(sql`
    select * from (select p.id, p.date, ${freeSql} as free from payments p
      where p.party_kind = ${p.partyKind} and p.${PAY_PARTY[p.partyKind]} = ${(p.customerId ?? p.supplierId)!} and p.direction = ${NORMAL_DIRECTION[p.partyKind]} and ${ACTIVE_PAYMENT})
    where free > 0 order by date, id`);
  for (const a of advances) {
    if (left <= 0) break;
    const amount = Math.min(left, a.free);
    tx.insert(paymentRefunds).values({ paymentId: a.id, refundId, amount }).run();
    left -= amount;
  }
}

/** Document type a payment settles: invoices, or credit notes for refunds. */
export const targetType = (kind: PartyKind, direction: PaymentDirection) => (direction === NORMAL_DIRECTION[kind] ? "invoice" : "credit_note");

export interface OpenDocument {
  id: number;
  partyId: number;
  type: "invoice" | "credit_note";
  number: string;
  date: string;
  dueDate: string | null;
  total: number;
  settled: number;
  remaining: number;
  /** Timbre fiscal, 0 once a payment with a retenue was made on the document: it leaves the base only once. */
  stamp: number;
}

/** Validated invoices (or credit notes) with something left to settle, oldest first. */
export function openDocuments(
  tx: Tx,
  kind: PartyKind,
  opts: { partyId?: number; type?: "invoice" | "credit_note"; excludePaymentId?: number; includeIds?: number[]; ids?: number[]; all?: boolean } = {},
): OpenDocument[] {
  const module = MODULE_OF[kind];
  const t = DOC_TABLE[module];
  const type = opts.type ?? "invoice";
  const settled = settledSql(module, sql.raw("d.id"), opts.excludePaymentId);
  const include = opts.includeIds?.length ? sql` or d.id in (${sql.join(opts.includeIds.map((i) => sql`${i}`), sql`, `)})` : sql``;
  const rows = tx.all<OpenDocument>(sql`
    select * from (
      select d.id, d.${t.party} as partyId, d.type, d.number, d.date, d.due_date as dueDate, d.total, ${settled} as settled,
        case when exists (
          select 1 from payment_allocations a join payments p on p.id = a.payment_id
          where a.module = ${module} and a.document_id = d.id and p.withholding > 0 and ${ACTIVE_PAYMENT}
        ) then 0 else d.stamp end as stamp
      from ${t.table} d
      where d.status = 'validated' and d.type = ${type}
        ${opts.partyId ? sql`and d.${t.party} = ${opts.partyId}` : sql``}
        ${opts.ids ? (opts.ids.length ? sql`and d.id in (${sql.join(opts.ids.map((i) => sql`${i}`), sql`, `)})` : sql`and 0`) : sql``}
    ) d
    where ${opts.all ? sql`1` : sql`(d.total - d.settled > 0${include})`}
    order by coalesce(d.dueDate, d.date), d.date, d.id`);
  return rows.map((r) => ({ ...r, remaining: r.total - r.settled }));
}

/** Settlement of one document, with what settled it. */
export function documentSettlement(module: DocModule, documentId: number) {
  const t = DOC_TABLE[module];
  const doc = db.get<{ id: number; type: string; status: string; total: number; dueDate: string | null; partyId: number }>(
    sql`select id, type, status, total, due_date as dueDate, ${t.party} as partyId from ${t.table} where id = ${documentId}`,
  );
  if (!doc) throw notFound("Document introuvable.");
  const settled = db.get<{ s: number }>(sql`select ${settledSql(module, sql`${documentId}`)} as s`)!.s;
  const rows = db.all<{
    id: number; amount: number; paymentId: number | null; creditDocumentId: number | null; documentId: number;
    number: string | null; date: string | null; method: string | null; status: string | null; instrumentStatus: string | null; direction: string | null;
    creditNumber: string | null; creditDate: string | null; invoiceNumber: string | null;
  }>(sql`
    select a.id, a.amount, a.payment_id as paymentId, a.credit_document_id as creditDocumentId, a.document_id as documentId,
      p.number, p.date, p.method, p.status, p.instrument_status as instrumentStatus, p.direction,
      c.number as creditNumber, c.date as creditDate, i.number as invoiceNumber
    from payment_allocations a
    left join payments p on p.id = a.payment_id
    left join ${t.table} c on c.id = a.credit_document_id
    left join ${t.table} i on i.id = a.document_id
    where a.module = ${module} and (a.document_id = ${documentId} or a.credit_document_id = ${documentId})
    order by coalesce(p.date, c.date), a.id`);
  return {
    documentId: doc.id,
    type: doc.type,
    status: doc.status,
    partyId: doc.partyId,
    total: doc.total,
    settled,
    remaining: doc.total - settled,
    state: settlementState(doc.total, settled, doc.dueDate, localToday()),
    allocations: rows.map((r) => ({
      id: r.id,
      amount: r.amount,
      active: r.paymentId ? r.status === "validated" && r.instrumentStatus !== "rejected" : true,
      payment: r.paymentId ? { id: r.paymentId, number: r.number!, date: r.date!, method: r.method!, status: r.status!, instrumentStatus: r.instrumentStatus!, direction: r.direction! } : null,
      // credit-note imputation: seen from the invoice it is the credit note, seen from the credit note it is the invoice
      credit: r.creditDocumentId
        ? r.creditDocumentId === documentId
          ? { id: r.documentId, number: r.invoiceNumber, type: "invoice" as const }
          : { id: r.creditDocumentId, number: r.creditNumber, type: "credit_note" as const, date: r.creditDate }
        : null,
    })),
  };
}

/** Payment state of list rows (invoices and credit notes only). */
export function listSettlements(module: DocModule, rows: { id: number; type: string; status: string; total: number; dueDate: string | null }[]) {
  const out = new Map<number, Record<string, unknown>>();
  const ids = rows.filter((r) => r.status === "validated" && (r.type === "invoice" || r.type === "credit_note")).map((r) => r.id);
  if (!ids.length) return out;
  const settled = db.all<{ id: number; s: number }>(sql`
    select d.id, ${settledSql(module, sql.raw("d.id"))} as s from ${DOC_TABLE[module].table} d
    where d.id in (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})`);
  const today = localToday();
  for (const s of settled) {
    const r = rows.find((x) => x.id === s.id)!;
    out.set(s.id, { payment: { settled: s.s, remaining: r.total - s.s, state: settlementState(r.total, s.s, r.type === "invoice" ? r.dueDate : null, today) } });
  }
  return out;
}

/* ───────────────────────────── payments ───────────────────────────── */

function assertParty(tx: Tx, kind: PartyKind, partyId: number) {
  const row = kind === "customer"
    ? tx.select({ id: customers.id }).from(customers).where(eq(customers.id, partyId)).get()
    : tx.select({ id: suppliers.id }).from(suppliers).where(eq(suppliers.id, partyId)).get();
  if (!row) throw validationError({ partyId: kind === "customer" ? "Client introuvable." : "Fournisseur introuvable." });
}

/** Checks allocations against what is left on each document and on the payment. */
function checkAllocations(tx: Tx, kind: PartyKind, direction: PaymentDirection, partyId: number, value: number, allocations: { documentId: number; amount: number }[], excludePaymentId?: number) {
  const ids = allocations.map((a) => a.documentId);
  if (new Set(ids).size !== ids.length) throw validationError({ allocations: "Un document apparaît deux fois." });
  const docs = openDocuments(tx, kind, { partyId, type: targetType(kind, direction), excludePaymentId, ids, all: true });
  allocations.forEach((a, i) => {
    const d = docs.find((x) => x.id === a.documentId);
    if (!d) throw validationError({ [`allocations.${i}.documentId`]: "Document introuvable, non validé ou d'un autre tiers." });
    if (a.amount > d.remaining) throw validationError({ [`allocations.${i}.amount`]: `Il ne reste que ${formatAmount(d.remaining)} DT à régler sur ${d.number}.` });
  });
  const total = allocations.reduce((s, a) => s + a.amount, 0);
  if (total > value) throw validationError({ allocations: "Le lettrage dépasse le montant du règlement." });
}

export function computeWithholding(base: number, bp: number) {
  return bp > 0 ? roundHalfUp((base * bp) / BP) : 0;
}

/** The TEJ operation says what the rate is for: one that has another rate would declare something false. */
export function assertOperation(code: string | null | undefined, bp: number): string | null {
  if (!code) return null;
  if (tejOperation(code)?.bp !== bp) throw validationError({ withholdingCode: `Cette nature de paiement n'a pas un taux de ${formatRate(bp)}.` });
  return code;
}

export function writePayment(tx: Tx, input: PaymentInput, userId: number | null): number {
  const { partyKind: kind, direction, partyId } = input;
  assertParty(tx, kind, partyId);
  const normal = direction === NORMAL_DIRECTION[kind];
  const withholding = normal ? computeWithholding(input.withholdingBase, input.withholdingBp) : 0;
  if (normal && input.withholdingBp > 0 && input.withholdingBase <= 0) throw validationError({ withholdingBase: "Base de la retenue requise." });
  const withholdingCode = withholding && kind === "supplier" ? assertOperation(input.withholdingCode, input.withholdingBp) : null;
  if (input.amount + withholding <= 0) throw validationError({ amount: "Montant requis." });
  const instrument = INSTRUMENT_METHODS.includes(input.method);
  if (instrument && !input.instrumentNumber) throw validationError({ instrumentNumber: "Numéro requis." });
  if (input.method === "draft" && !input.dueDate) throw validationError({ dueDate: "Échéance requise pour une traite." });
  assertPostingDate(input.date, tx);
  if (instrument && !input.allowDuplicate) assertNewInstrument(tx, input);
  checkAllocations(tx, kind, direction, partyId, input.amount + withholding, input.allocations);

  const row = tx
    .insert(payments)
    .values({
      partyKind: kind, direction, number: nextNumber(tx, `${kind}_${direction}` as PrefixKey, input.date),
      customerId: kind === "customer" ? partyId : null, supplierId: kind === "supplier" ? partyId : null,
      date: input.date, method: input.method, amount: input.amount,
      withholdingBase: withholding ? input.withholdingBase : 0, withholdingBp: withholding ? input.withholdingBp : 0, withholding, withholdingRef: withholding ? input.withholdingRef : null, withholdingCode,
      instrumentNumber: input.method === "cash" ? null : input.instrumentNumber, bank: input.bank, drawer: instrument ? input.drawer : null,
      dueDate: instrument ? input.dueDate ?? input.date : null,
      instrumentStatus: instrument ? "pending" : "paid", paidAt: instrument ? null : input.date,
      reference: input.reference, notes: input.notes, createdBy: userId,
    })
    .returning({ id: payments.id })
    .get();
  const settled = input.allocations.filter((a) => a.amount > 0);
  if (settled.length) {
    tx.insert(paymentAllocations).values(settled.map((a) => ({ module: MODULE_OF[kind], documentId: a.documentId, paymentId: row.id, amount: a.amount }))).run();
  }
  matchRefund(tx, row.id);
  return row.id;
}

/** The same cheque or traite entered twice: refused until the user confirms it is another one. */
function assertNewInstrument(tx: Tx, input: PaymentInput) {
  const party = sql`p.${PAY_PARTY[input.partyKind]} = ${input.partyId}`;
  const twin = tx.get<{ number: string; date: string; amount: number }>(sql`
    select p.number, p.date, p.amount from payments p
    where p.status = 'validated' and p.party_kind = ${input.partyKind} and p.direction = ${input.direction} and p.method = ${input.method}
      and upper(replace(p.instrument_number, ' ', '')) = ${input.instrumentNumber!.replace(/ /g, "").toUpperCase()}
      and (${party} ${input.bank ? sql`or upper(trim(p.bank)) = ${input.bank.trim().toUpperCase()}` : sql``})
    limit 1`);
  if (twin) {
    throw new AppError(409, "duplicate", `Le n° ${input.instrumentNumber} est déjà enregistré : ${twin.number} du ${frDate(twin.date)}, ${formatAmount(twin.amount)} DT.`);
  }
}

/* ───────────────────────────── credit notes used on invoices ───────────────────────────── */

/** Uses what is left of a credit note to settle an open invoice of the same party (imputation). */
export function imputeOn(tx: Tx, kind: PartyKind, creditNoteId: number, invoiceId: number, amount?: number | null): number {
  const credit = openDocuments(tx, kind, { ids: [creditNoteId], type: "credit_note" })[0];
  const invoice = openDocuments(tx, kind, { ids: [invoiceId] })[0];
  if (!credit) throw conflict("Cet avoir est déjà entièrement utilisé, ou n'est pas validé.");
  if (!invoice) throw conflict("Cette facture est déjà réglée, ou n'est pas validée.");
  if (credit.partyId !== invoice.partyId) throw conflict("L'avoir et la facture ne concernent pas le même tiers.");
  const max = Math.min(credit.remaining, invoice.remaining);
  const value = amount ?? max;
  if (value <= 0 || value > max) throw validationError({ amount: `Montant maximum : ${formatAmount(max)} DT.` });
  tx.insert(paymentAllocations).values({ module: MODULE_OF[kind], documentId: invoiceId, creditDocumentId: creditNoteId, amount: value }).run();
  return value;
}

/** Re-does the lettrage of a payment (e.g. an advance allocated later to its invoice). */
export function setAllocations(tx: Tx, paymentId: number, allocations: { documentId: number; amount: number }[]) {
  const p = tx.select().from(payments).where(eq(payments.id, paymentId)).get();
  if (!p) throw notFound("Règlement introuvable.");
  if (p.status !== "validated" || p.instrumentStatus === "rejected") throw conflict("Ce règlement est annulé ou impayé : il ne règle plus rien.");
  const partyId = (p.customerId ?? p.supplierId)!;
  // re-lettering a refund frees the advances it gave back: they are matched again below
  const returned = p.direction === NORMAL_DIRECTION[p.partyKind] ? refundLinked(tx, paymentId) : 0;
  const usable = p.amount + p.withholding - returned;
  if (returned && allocations.reduce((s, a) => s + a.amount, 0) > usable) {
    throw validationError({ allocations: `${formatAmount(returned)} DT de ce règlement ont été remboursés : il reste ${formatAmount(usable)} DT à utiliser.` });
  }
  checkAllocations(tx, p.partyKind, p.direction, partyId, usable, allocations, paymentId);
  tx.delete(paymentAllocations).where(eq(paymentAllocations.paymentId, paymentId)).run();
  const rows = allocations.filter((a) => a.amount > 0);
  if (rows.length) tx.insert(paymentAllocations).values(rows.map((a) => ({ module: MODULE_OF[p.partyKind], documentId: a.documentId, paymentId, amount: a.amount }))).run();
  matchRefund(tx, paymentId);
}

/** The refund would give back money that never came in. */
export function assertNotRefunded(tx: Tx, paymentId: number) {
  const r = tx.get<{ number: string }>(sql`select p.number from payment_refunds r join payments p on p.id = r.refund_id where r.payment_id = ${paymentId} and ${ACTIVE_PAYMENT} limit 1`);
  if (r) throw conflict(`Ce règlement a été remboursé par ${r.number} : annulez d'abord ce remboursement.`);
}

export function loadPayment(id: number) {
  const p = db.select().from(payments).where(eq(payments.id, id)).get();
  if (!p) return null;
  const module = MODULE_OF[p.partyKind];
  const t = DOC_TABLE[module];
  const allocations = db.all<{ id: number; documentId: number; amount: number; type: string; number: string; supplierReference: string | null; date: string; dueDate: string | null; total: number; status: string }>(sql`
    select a.id, a.document_id as documentId, a.amount, d.type, d.number, ${module === "purchases" ? sql.raw("d.supplier_reference") : sql`null`} as supplierReference, d.date, d.due_date as dueDate, d.total, d.status
    from payment_allocations a join ${t.table} d on d.id = a.document_id
    where a.payment_id = ${id} order by d.date, d.id`);
  const party = p.partyKind === "customer"
    ? db.select({ id: customers.id, code: customers.code, name: customers.name, matriculeFiscal: customers.matriculeFiscal, address: customers.address, city: customers.city }).from(customers).where(eq(customers.id, p.customerId!)).get()
    : db.select({ id: suppliers.id, code: suppliers.code, name: suppliers.name, matriculeFiscal: suppliers.matriculeFiscal, address: suppliers.address, city: suppliers.city }).from(suppliers).where(eq(suppliers.id, p.supplierId!)).get();
  const deposit = p.depositId ? db.select({ id: paymentDeposits.id, number: paymentDeposits.number, date: paymentDeposits.date, bank: paymentDeposits.bank }).from(paymentDeposits).where(eq(paymentDeposits.id, p.depositId)).get() ?? null : null;
  const createdByName = p.createdBy ? db.select({ name: users.name }).from(users).where(eq(users.id, p.createdBy)).get()?.name ?? null : null;
  const allocated = allocations.reduce((s, a) => s + a.amount, 0);
  const refunds = db.all<{ id: number; number: string; date: string; amount: number }>(sql`
    select p.id, p.number, p.date, r.amount from payment_refunds r join payments p on p.id = case when r.payment_id = ${id} then r.refund_id else r.payment_id end
    where (r.payment_id = ${id} or r.refund_id = ${id}) and ${ACTIVE_PAYMENT} order by p.date, p.id`);
  const refunded = refundLinked(db, id);
  return { refunds, refunded, ...p, partyId: (p.customerId ?? p.supplierId)!, party, allocations, allocated, unallocated: p.amount + p.withholding - allocated - refunded, deposit, createdByName };
}

/* ───────────────────────────── portfolio ───────────────────────────── */

export type InstrumentAction = "deposit" | "paid" | "rejected" | "pending";

/** Moves cheques / traites through the portfolio. Returns the deposit slip id when one was made, and what an effect presented again can no longer settle. */
export function instrumentAction(tx: Tx, ids: number[], action: InstrumentAction, opts: { date: string; bank?: string | null; reason?: string | null; notes?: string | null }, userId: number | null) {
  const freed: { number: string; amount: number }[] = [];
  const rows = tx.select().from(payments).where(inArray(payments.id, ids)).all();
  if (rows.length !== ids.length) throw notFound("Règlement introuvable.");
  for (const p of rows) {
    if (p.status !== "validated") throw conflict(`${p.number} est annulé.`);
    if (!INSTRUMENT_METHODS.includes(p.method)) throw conflict(`${p.number} n'est ni un chèque ni une traite.`);
  }
  const allow: Record<InstrumentAction, string[]> = { deposit: ["pending"], paid: ["pending", "deposited"], rejected: ["pending", "deposited", "paid"], pending: ["deposited", "rejected"] };
  const bad = rows.find((p) => !allow[action].includes(p.instrumentStatus));
  if (bad) throw conflict(`${bad.number} : action impossible dans son état actuel.`);

  assertPostingDate(opts.date, tx);

  let depositId: number | null = null;
  if (action === "deposit") {
    if (rows.some((p) => p.direction !== "in")) throw conflict("Seuls les effets reçus peuvent être remis en banque.");
    if (!opts.bank) throw validationError({ bank: "Banque requise." });
    depositId = tx.insert(paymentDeposits).values({ number: nextNumber(tx, "deposit", opts.date), date: opts.date, bank: opts.bank, notes: opts.notes ?? null, createdBy: userId }).returning({ id: paymentDeposits.id }).get().id;
    tx.update(payments).set({ instrumentStatus: "deposited", depositId }).where(inArray(payments.id, ids)).run();
  } else if (action === "paid") {
    tx.update(payments).set({ instrumentStatus: "paid", paidAt: opts.date }).where(inArray(payments.id, ids)).run();
  } else if (action === "rejected") {
    if (!opts.reason) throw validationError({ reason: "Motif requis." });
    tx.update(payments).set({ instrumentStatus: "rejected", rejectedAt: opts.date, rejectReason: opts.reason }).where(inArray(payments.id, ids)).run();
  } else {
    // back to the portfolio: out of its deposit slip, or a rejected effect presented again
    // one by one, so that each effect sees what the previous one settles again
    for (const p of rows) {
      const again = p.instrumentStatus === "rejected";
      const amount = again ? trimAllocations(tx, p.id, p.partyKind) : 0;
      if (amount) freed.push({ number: p.number, amount });
      tx.update(payments).set({ instrumentStatus: "pending", depositId: null, paidAt: null, rejectedAt: null, rejectReason: null }).where(eq(payments.id, p.id)).run();
      // a refund: the advances it gave back may have settled something meanwhile
      if (again) matchRefund(tx, p.id);
    }
  }
  return { depositId, freed };
}

/** A rejected effect settles again only what its documents still have left to pay. Returns what stays free, as an advance. */
function trimAllocations(tx: Tx, paymentId: number, kind: PartyKind): number {
  const allocs = tx.select().from(paymentAllocations).where(eq(paymentAllocations.paymentId, paymentId)).orderBy(paymentAllocations.id).all();
  const ids = allocs.map((a) => a.documentId);
  const docs = (["invoice", "credit_note"] as const).flatMap((type) => openDocuments(tx, kind, { ids, type, all: true, excludePaymentId: paymentId }));
  let freed = 0;
  for (const a of allocs) {
    const amount = Math.max(0, Math.min(a.amount, docs.find((d) => d.id === a.documentId)?.remaining ?? 0));
    if (amount === a.amount) continue;
    freed += a.amount - amount;
    if (amount) tx.update(paymentAllocations).set({ amount }).where(eq(paymentAllocations.id, a.id)).run();
    else tx.delete(paymentAllocations).where(eq(paymentAllocations.id, a.id)).run();
  }
  return freed;
}

/* ───────────────────────────── balances ───────────────────────────── */

/** Payment value of active payments of a party, by direction. */
const paidSql = (kind: PartyKind, partyCol: SQL, direction: PaymentDirection) =>
  sql`(select coalesce(sum(p.amount + p.withholding), 0) from payments p where p.party_kind = ${kind} and p.${PAY_PARTY[kind]} = ${partyCol} and p.direction = ${direction} and ${ACTIVE_PAYMENT})`;
const docSumSql = (kind: PartyKind, partyCol: SQL, type: string) => {
  const t = DOC_TABLE[MODULE_OF[kind]];
  return sql`(select coalesce(sum(d.total), 0) from ${t.table} d where d.${t.party} = ${partyCol} and d.type = ${type} and d.status = 'validated')`;
};
const pendingSql = (kind: PartyKind, partyCol: SQL) =>
  sql`(select coalesce(sum(p.amount), 0) from payments p where p.party_kind = ${kind} and p.${PAY_PARTY[kind]} = ${partyCol} and p.direction = ${NORMAL_DIRECTION[kind]} and p.status = 'validated' and p.instrument_status in ('pending', 'deposited'))`;

export interface BalanceRow {
  id: number;
  code: string;
  name: string;
  city: string | null;
  creditLimit: number | null;
  invoiced: number;
  credited: number;
  paid: number; // normal direction (received from customers / paid to suppliers)
  refunded: number; // reverse direction
  /** Positive: the customer owes us / we owe the supplier. */
  balance: number;
  /** Cheques and traites not cashed yet (already deducted from the balance). */
  pending: number;
  /** Past its due date, never more than the balance. */
  overdue: number;
  aging: Record<AgingKey, number>;
  unallocated: number;
}

export function partyBalances(tx: Tx, kind: PartyKind, opts: { partyIds?: number[]; q?: string[] } = {}): BalanceRow[] {
  const id = sql.raw("x.id");
  const normal = NORMAL_DIRECTION[kind];
  const reverse: PaymentDirection = normal === "in" ? "out" : "in";
  const where: SQL[] = [];
  if (opts.partyIds) where.push(opts.partyIds.length ? sql`x.id in (${sql.join(opts.partyIds.map((i) => sql`${i}`), sql`, `)})` : sql`0`);
  for (const w of opts.q ?? []) where.push(sql`x.search like ${`%${escapeLike(w)}%`} escape '\\'`);
  const rows = tx.all<Omit<BalanceRow, "balance" | "overdue" | "aging" | "unallocated">>(sql`
    select x.id, x.code, x.name, x.city, ${kind === "customer" ? sql.raw("x.credit_limit") : sql`null`} as creditLimit,
      ${docSumSql(kind, id, "invoice")} as invoiced, ${docSumSql(kind, id, "credit_note")} as credited,
      ${paidSql(kind, id, normal)} as paid, ${paidSql(kind, id, reverse)} as refunded, ${pendingSql(kind, id)} as pending
    from ${PARTY_TABLE[kind]} x
    ${where.length ? sql`where ${sql.join(where, sql` and `)}` : sql``}
    order by x.name`);
  const today = localToday();
  const open = openDocuments(tx, kind, opts.partyIds?.length === 1 ? { partyId: opts.partyIds[0] } : {});
  const unalloc = tx.all<{ partyId: number; u: number }>(sql`
    select p.${PAY_PARTY[kind]} as partyId, sum(p.amount + p.withholding - coalesce((select sum(a.amount) from payment_allocations a where a.payment_id = p.id), 0) - ${refundLinkedSql(sql`p.id`)}) as u
    from payments p where p.party_kind = ${kind} and p.direction = ${NORMAL_DIRECTION[kind]} and ${ACTIVE_PAYMENT} group by p.${PAY_PARTY[kind]}`);
  return rows.map((r) => {
    const aging = Object.fromEntries(AGING_BUCKETS.map((b) => [b.key, 0])) as Record<AgingKey, number>;
    for (const d of open) if (d.partyId === r.id) aging[agingBucket(d.dueDate, today)] += d.remaining;
    const balance = r.invoiced - r.credited - r.paid + r.refunded;
    return {
      ...r,
      balance,
      // nobody is late for more than they owe: an advance or a credit note may not be lettered yet
      overdue: Math.min(aging.d30 + aging.d60 + aging.d90 + aging.older, Math.max(0, balance)),
      aging,
      unallocated: unalloc.find((u) => u.partyId === r.id)?.u ?? 0,
    };
  });
}

export function partySummary(tx: Tx, kind: PartyKind, partyId: number) {
  const b = partyBalances(tx, kind, { partyIds: [partyId] })[0];
  if (!b) throw notFound();
  const unbilled = kind === "customer" ? unbilledDeliveries(tx, partyId) : 0;
  return { ...b, unbilled, exposure: b.balance + (kind === "customer" ? b.pending : 0) + unbilled };
}

/** Value (TTC) of goods delivered to a customer and not invoiced yet. */
export function unbilledDeliveries(tx: Tx, customerId: number): number {
  const lines = tx.all<{ id: number; quantity: number; total: number }>(sql`
    select l.id, l.quantity, l.total from sales_document_lines l join sales_documents d on d.id = l.document_id
    where d.customer_id = ${customerId} and d.type = 'delivery' and d.status = 'validated' and l.quantity > 0 and l.total > 0
      and l.quantity > (select coalesce(sum(c.quantity - ${sql.raw(keptQuantity("sales", "c.id"))}), 0) from sales_document_lines c join sales_documents cd on cd.id = c.document_id
        where c.source_line_id = l.id and cd.type = 'invoice' and cd.status = 'validated')
    order by d.date, d.id, l.position`);
  const quota = new ChainQuota(tx, "sales", "invoice", { validatedOnly: true });
  return lines.reduce((sum, l) => sum + roundHalfUp((l.total * quota.takeUpTo(l.id, l.quantity)) / l.quantity), 0);
}

/* ───────────────────────────── statement ───────────────────────────── */

export interface StatementLine {
  date: string;
  kind: "invoice" | "credit_note" | "payment" | "refund" | "rejected";
  label: string;
  number: string | null;
  link: string | null;
  debit: number;
  credit: number;
  balance: number;
}

/**
 * Relevé de compte. Seen from the party's account in our books:
 * customer (411): invoices and refunds are debits, credit notes and payments credits;
 * supplier (401): the other way round. `balance` is always "what is owed" (customer → us, us → supplier).
 */
export function partyStatement(tx: Tx, kind: PartyKind, partyId: number, from: string | null, to: string | null) {
  const module = MODULE_OF[kind];
  const t = DOC_TABLE[module];
  const normal = NORMAL_DIRECTION[kind];
  const docs = tx.all<{ id: number; type: string; number: string; date: string; total: number }>(sql`
    select id, type, number, date, total from ${t.table} where ${t.party} = ${partyId} and status = 'validated' and type in ('invoice', 'credit_note')`);
  const pays = tx.all<{ id: number; direction: string; number: string; date: string; method: string; value: number; instrumentNumber: string | null; instrumentStatus: string; rejectedAt: string | null }>(sql`
    select id, direction, number, date, method, amount + withholding as value, instrument_number as instrumentNumber, instrument_status as instrumentStatus, rejected_at as rejectedAt
    from payments where party_kind = ${kind} and ${PAY_PARTY[kind]} = ${partyId} and status = 'validated'`);

  // "owed" movement: + increases what is owed
  const moves: (Omit<StatementLine, "debit" | "credit" | "balance"> & { owed: number; seq: number })[] = [];
  for (const d of docs) {
    moves.push({ date: d.date, kind: d.type as "invoice", label: d.type === "invoice" ? "Facture" : "Avoir", number: d.number, link: `/${module}/${d.id}`, owed: d.type === "invoice" ? d.total : -d.total, seq: 0 });
  }
  const methodLabel: Record<string, string> = { cash: "espèces", check: "chèque", draft: "traite", transfer: "virement", card: "carte", other: "autre" };
  for (const p of pays) {
    const isNormal = p.direction === normal;
    const label = `${isNormal ? "Règlement" : "Remboursement"} ${methodLabel[p.method]}${p.instrumentNumber ? ` n° ${p.instrumentNumber}` : ""}`;
    moves.push({ date: p.date, kind: isNormal ? "payment" : "refund", label, number: p.number, link: `/payments/${p.id}`, owed: isNormal ? -p.value : p.value, seq: 1 });
    if (p.instrumentStatus === "rejected") {
      moves.push({ date: p.rejectedAt ?? p.date, kind: "rejected", label: `Impayé${p.instrumentNumber ? ` n° ${p.instrumentNumber}` : ""}`, number: p.number, link: `/payments/${p.id}`, owed: isNormal ? p.value : -p.value, seq: 2 });
    }
  }
  moves.sort((a, b) => a.date.localeCompare(b.date) || a.seq - b.seq);
  const sign = kind === "customer" ? 1 : -1; // customer: owed = debit − credit
  let running = 0;
  let opening = 0;
  const lines: StatementLine[] = [];
  for (const m of moves) {
    if (to && m.date > to) continue;
    running += m.owed;
    if (from && m.date < from) {
      opening = running;
      continue;
    }
    const debitSide = m.owed * sign > 0;
    lines.push({ date: m.date, kind: m.kind, label: m.label, number: m.number, link: m.link, debit: debitSide ? Math.abs(m.owed) : 0, credit: debitSide ? 0 : Math.abs(m.owed), balance: running });
  }
  return { opening, closing: running, lines };
}

/* ───────────────────────────── hooks ───────────────────────────── */

/** A credit note made from invoices settles them first (imputation), oldest first. */
export function imputeCreditNote(tx: Tx, module: DocModule, creditNoteId: number) {
  const t = DOC_TABLE[module];
  const cn = tx.get<{ total: number }>(sql`select total from ${t.table} where id = ${creditNoteId}`);
  if (!cn) return;
  const invoices = tx.all<{ id: number; total: number; settled: number }>(sql`
    select d.id, d.total, ${settledSql(module, sql.raw("d.id"))} as settled
    from ${module === "sales" ? sql.raw("sales_document_links") : sql.raw("purchase_document_links")} k join ${t.table} d on d.id = k.source_id
    where k.target_id = ${creditNoteId} and d.type = 'invoice' and d.status = 'validated'
    order by d.date, d.id`);
  let left = cn.total;
  for (const inv of invoices) {
    const amount = Math.min(left, inv.total - inv.settled);
    if (amount <= 0) continue;
    tx.insert(paymentAllocations).values({ module, documentId: inv.id, creditDocumentId: creditNoteId, amount }).run();
    left -= amount;
    if (left <= 0) break;
  }
}

/** Cancelling a settled invoice, or a refunded credit note, would leave payments pointing at nothing. */
export function onDocumentCancelled(tx: Tx, module: DocModule, documentId: number, type: string) {
  if (type !== "invoice" && type !== "credit_note") return;
  const active = tx.get<{ n: number }>(sql`
    select count(*) as n from payment_allocations a join payments p on p.id = a.payment_id
    where a.module = ${module} and a.document_id = ${documentId} and ${ACTIVE_PAYMENT}`)!.n;
  if (active) throw conflict("Des règlements sont lettrés sur ce document : annulez-les ou modifiez leur lettrage d'abord.");
  // inactive (cancelled / rejected) payments and credit notes imputed on it simply let go of it
  tx.delete(paymentAllocations).where(and(eq(paymentAllocations.module, module), eq(paymentAllocations.documentId, documentId))).run();
  if (type === "credit_note") tx.delete(paymentAllocations).where(and(eq(paymentAllocations.module, module), eq(paymentAllocations.creditDocumentId, documentId))).run();
}

/** An invoice someone paid, even with a cheque that bounced, or settled with an avoir is no longer free to change. */
export function assertUnsettled(tx: Tx, module: DocModule, documentId: number) {
  const n = tx.get<{ n: number }>(sql`
    select count(*) as n from payment_allocations a left join payments p on p.id = a.payment_id
    where a.module = ${module} and a.document_id = ${documentId} and (a.payment_id is null or p.status <> 'cancelled')`)!.n;
  if (n) throw conflict("Un règlement ou un avoir est lettré sur cette facture : retirez-le d'abord, ou faites un avoir.");
}

/** Credit limit: what the customer owes, cheques not cashed, goods delivered and not invoiced, and this document. */
export function checkCreditLimit(tx: Tx, customerId: number, docId: number, type: string, canOverride: boolean, issues: Issue[]) {
  if (!["order", "delivery", "invoice"].includes(type)) return;
  const mode = paymentSettings(tx).creditLimitMode;
  if (mode === "off") return;
  const c = tx.select({ limit: customers.creditLimit }).from(customers).where(eq(customers.id, customerId)).get();
  if (c?.limit == null) return;
  if (type === "invoice") {
    // invoicing goods already delivered doesn't lend the customer anything more
    const fresh = tx.get<{ n: number }>(sql`
      select count(*) as n from sales_document_lines l where l.document_id = ${docId} and not exists (
        select 1 from sales_document_lines s join sales_documents sd on sd.id = s.document_id where s.id = l.source_line_id and sd.type = 'delivery')`)!.n;
    if (!fresh) return;
  }
  const s = partySummary(tx, "customer", customerId);
  // validated invoices and deliveries are already counted; an order adds its amount
  const doc = type === "order" ? tx.get<{ total: number }>(sql`select total from sales_documents where id = ${docId}`)!.total : 0;
  const exposure = s.exposure + doc;
  if (exposure > c.limit) {
    raise(issues, mode, canOverride, `Plafond de crédit dépassé : l'encours du client atteindrait ${formatAmount(exposure)} DT pour un plafond de ${formatAmount(c.limit)} DT.`);
  }
}
