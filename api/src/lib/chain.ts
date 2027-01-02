import { sql } from "drizzle-orm";
import { formatAmount, roundHalfUp, type TaxGroup } from "@app/shared";
import { getSetting } from "../core/services";
import type { Tx } from "../db/client";
import { isModuleEnabled } from "../modules/hooks";
import { conflict, forbidden, notFound, validationError } from "./errors";
import { frDate } from "./http";

/**
 * Transformation chains (devis → commande → BL → facture). A unit ordered once may be delivered
 * once and invoiced once, whichever path it takes: the quantity left on a line is therefore the
 * smallest left on that line *and on every line above it*, counting everything derived from each.
 */
const TABLES = {
  sales: { party: sql.raw("customer_id"), mover: "delivery", lines: sql.raw("sales_document_lines"), docs: sql.raw("sales_documents"), links: sql.raw("sales_document_links") },
  purchases: { party: sql.raw("supplier_id"), mover: "receipt", lines: sql.raw("purchase_document_lines"), docs: sql.raw("purchase_documents"), links: sql.raw("purchase_document_links") },
} as const;
export type ChainModule = keyof typeof TABLES;

export interface ChainOptions {
  /** Leave this document out (the draft being saved). */
  excludeId?: number;
  /** Count validated documents only (default: drafts too, so two drafts can't take the same goods). */
  validatedOnly?: boolean;
  /** Ignore documents dated after this day. */
  until?: string;
  /** What is really on documents of the target type, whether or not the goods came back (to show it). */
  withReturns?: boolean;
}

/**
 * Quantity of an invoice line `lineId` that a validated credit note took back while the goods stayed with
 * the customer (`ext.stock.kept`): it is to be invoiced again, without moving the goods again.
 * `+` keeps SQLite on the index of source_line_id.
 */
export const keptQuantity = (module: ChainModule, lineId: string) => {
  const t = module === "sales" ? "sales_document" : "purchase_document";
  return `(select coalesce(sum(kl.quantity), 0) from ${t}_lines kl join ${t}s kd on kd.id = kl.document_id
    where kl.source_line_id = ${lineId} and +kd.type = 'credit_note' and +kd.status = 'validated'
      and json_extract(kd.ext, '$.stock.restock') is 0 and json_extract(kd.ext, '$.stock.kept') is 1)`;
};
const keptSql = (module: ChainModule, lineId: string) => sql.raw(keptQuantity(module, lineId));

/** Hands out what is left to transform into `type`; quantities taken are remembered for the next calls. */
export class ChainQuota {
  private left = new Map<number, number>();
  private chains = new Map<number, number[]>();

  constructor(private tx: Tx, private module: ChainModule, private type: string, private opts: ChainOptions = {}) {}

  /** The line and its ancestors, with what is left on each. `cross join`: otherwise SQLite reads every document. */
  private chain(lineId: number): number[] {
    const known = this.chains.get(lineId);
    if (known) return known;
    const { lines, docs } = TABLES[this.module];
    const rows = this.tx.all<{ id: number; quantity: number; type: string; kept: number }>(sql`
      with recursive up(id, quantity, source_line_id, document_id, depth) as (
        select id, quantity, source_line_id, document_id, 0 from ${lines} where id = ${lineId}
        union all
        select l.id, l.quantity, l.source_line_id, l.document_id, up.depth + 1 from ${lines} l join up on l.id = up.source_line_id where up.depth < 20
      )
      select up.id, up.quantity, d.type, ${keptSql(this.module, "up.id")} as kept from up cross join ${docs} d on d.id = up.document_id order by up.depth`);
    // a line that is, or comes from, a document of the target type is already there (facture → BL → facture),
    // except what a credit note took back while the goods stayed: that is to be invoiced again
    for (const [depth, r] of rows.entries()) {
      if (this.left.has(r.id)) continue;
      const start = r.type !== this.type ? r.quantity : this.type === "invoice" ? r.kept : 0;
      const carried = this.carried(r.id, depth === 0);
      // goods given back before any BL are not delivered any more
      this.left.set(r.id, start - (this.type === TABLES[this.module].mover && !this.opts.withReturns ? Math.max(carried, this.returned(r.id)) : carried));
    }
    const ids = rows.map((r) => r.id);
    this.chains.set(lineId, ids);
    return ids;
  }

  /**
   * What is left to invoice on many lines, read at once: the same figures as line by line (see chain.test.ts),
   * in two queries instead of several per line. Optional, for invoices only.
   */
  preload(lineIds: number[]) {
    if (this.type !== "invoice") throw new Error("ChainQuota.preload: for invoices only.");
    const { lines, docs } = TABLES[this.module];
    for (const id of lineIds) this.chains.set(id, []);
    const rows = this.tx.all<{ start: number; id: number; quantity: number; type: string; kept: number }>(sql`
      with recursive up(start, id, quantity, source_line_id, document_id, depth) as (
        select id, id, quantity, source_line_id, document_id, 0 from ${lines} where id in (select value from json_each(${JSON.stringify(lineIds)}))
        union all
        select up.start, l.id, l.quantity, l.source_line_id, l.document_id, up.depth + 1 from up cross join ${lines} l on l.id = up.source_line_id where up.depth < 20
      )
      select up.start, up.id, up.quantity, d.type, ${keptSql(this.module, "up.id")} as kept from up cross join ${docs} d on d.id = up.document_id order by up.depth`);
    const carried = new Map(this.tx.all<{ root: number; q: number }>(sql`
      with recursive tree(root, id) as (
        select source_line_id, id from ${lines} where source_line_id in (select value from json_each(${JSON.stringify([...new Set(rows.map((r) => r.id))])}))
        union all
        select t.root, l.id from tree t cross join ${lines} l on l.source_line_id = t.id
      )
      select t.root, sum(l.quantity - ${keptSql(this.module, "l.id")}) as q
      from tree t cross join ${lines} l on l.id = t.id cross join ${docs} d on d.id = l.document_id
      where d.type = 'invoice' ${this.conditions()} group by t.root`).map((r) => [r.root, r.q]));
    for (const r of rows) {
      this.chains.get(r.start)!.push(r.id);
      if (!this.left.has(r.id)) this.left.set(r.id, (r.type === "invoice" ? r.kept : r.quantity) - (carried.get(r.id) ?? 0));
    }
  }

  /** Which documents `d` count. */
  private conditions() {
    return sql`${this.opts.until ? sql`and d.date <= ${this.opts.until}` : sql``}
        and ${this.opts.validatedOnly ? sql`d.status = 'validated'` : sql`d.status <> 'cancelled'`}
        ${this.opts.excludeId ? sql`and d.id <> ${this.opts.excludeId}` : sql``}`;
  }

  /** Quantity carried into documents of the target type anywhere below a line. */
  private carried(lineId: number, own: boolean): number {
    const { lines, docs } = TABLES[this.module];
    return this.tx.get<{ q: number }>(sql`
      with recursive tree(id) as (
        select id from ${lines} where source_line_id = ${lineId}
        union all
        select l.id from ${lines} l join tree t on l.source_line_id = t.id
      )
      select coalesce(sum(${this.type === "invoice" ? sql`l.quantity - ${keptSql(this.module, "l.id")}` : sql`l.quantity`}), 0) as q
      from ${lines} l join ${docs} d on d.id = l.document_id
      where l.id in (select id from tree) and +d.type = ${this.type}
        ${this.type === "credit_note" ? sql`and not ${isCorrectionSql(this.module)}` : sql``}
        ${/* on the invoice itself, its own credit notes; above it, not the goods that were invoiced again */
          this.type !== "credit_note" ? sql`` : own ? sql`and l.source_line_id = ${lineId}` : sql`and not ${isKeptSql}`}
        ${this.conditions()}`)!.q;
  }

  /** Quantity that validated credit notes brought back from the invoices below a line, without a BL in between. */
  private returned(lineId: number): number {
    const { lines, docs, mover } = TABLES[this.module];
    return this.tx.get<{ q: number }>(sql`
      with recursive tree(id, type) as (
        select l.id, d.type from ${lines} l join ${docs} d on d.id = l.document_id where l.source_line_id = ${lineId}
        union all
        select l.id, d.type from ${lines} l join tree t on l.source_line_id = t.id join ${docs} d on d.id = l.document_id where t.type <> ${mover}
      )
      select coalesce(sum(l.quantity), 0) as q from ${lines} l join ${docs} d on d.id = l.document_id
      where l.id in (select id from tree) and +d.type = 'credit_note' and d.status = 'validated' and coalesce(json_extract(d.ext, '$.stock.restock'), 1) <> 0`)!.q;
  }

  remaining(lineId: number): number {
    const ids = this.chain(lineId);
    return ids.length ? Math.min(...ids.map((id) => this.left.get(id)!)) : 0;
  }

  take(lineId: number, quantity: number) {
    for (const id of this.chain(lineId)) this.left.set(id, this.left.get(id)! - quantity);
  }

  /** Takes up to `max`, returns what could be taken. */
  takeUpTo(lineId: number, max: number): number {
    const qty = Math.max(0, Math.min(max, this.remaining(lineId)));
    if (qty) this.take(lineId, qty);
    return qty;
  }
}

/* ───────────────────────────── price corrections ───────────────────────────── */

/** Credit note `d` whose goods stay with the customer, to be invoiced again. */
const isKeptSql = sql`coalesce(json_extract(d.ext, '$.stock.restock') = 0 and json_extract(d.ext, '$.stock.kept') = 1, 0)`;

/** After cancelling such a credit note: its goods must not have been invoiced again meanwhile. */
export function assertNotInvoicedAgain(tx: Tx, module: ChainModule, creditNoteId: number) {
  const quota = new ChainQuota(tx, module, "invoice");
  const sources = tx.all<{ id: number }>(sql`select distinct source_line_id as id from ${TABLES[module].lines} where document_id = ${creditNoteId} and source_line_id is not null`);
  if (sources.some((s) => quota.remaining(s.id) < 0)) throw conflict("La marchandise de cet avoir a été facturée de nouveau : annulez d'abord la nouvelle facture (ou supprimez son brouillon).");
}

type Priced = { unitPrice: number; discountBp: number };
const netPrice = (l: Priced) => l.unitPrice * (10_000 - l.discountBp);

/**
 * A credit note line that lowers the price of goods the customer keeps ("retour en stock" unticked,
 * below the invoiced price) uses up an amount, not a quantity: the goods can still be returned later.
 * Not when the goods are to be invoiced again: then the quantity itself is taken back.
 */
export const isPriceCorrection = (type: string, ext: Record<string, unknown> | null | undefined, line: Priced, src: Priced) =>
  type === "credit_note" && isPlainRefund(ext?.stock) && netPrice(line) < netPrice(src);
/** Credit note whose goods come back ("retour en stock", ticked unless said otherwise). */
export const isReturn = (ext: Record<string, unknown> | null | undefined) => (ext?.stock as { restock?: boolean } | undefined)?.restock !== false;
const isPlainRefund = (stock: unknown) => (stock as { restock?: boolean } | undefined)?.restock === false && !(stock as { kept?: boolean }).kept;

/** The same rule in SQL, on a line `l` and its document `d`. */
const isCorrectionSql = (module: ChainModule) => sql`(coalesce(json_extract(d.ext, '$.stock.restock') = 0, 0) and not ${isKeptSql} and exists (
  select 1 from ${TABLES[module].lines} s where s.id = l.source_line_id
    and l.unit_price * (10000 - l.discount_bp) < s.unit_price * (10000 - s.discount_bp)))`;

/** Net HT + FODEC that validated price corrections took off an invoiced line. */
export const priceCorrections = (tx: Tx, module: ChainModule, lineId: number): number =>
  tx.get<{ n: number }>(sql`
    select coalesce(sum(l.net + l.fodec_amount), 0) as n from ${TABLES[module].lines} l join ${TABLES[module].docs} d on d.id = l.document_id
    where l.source_line_id = ${lineId} and d.type = 'credit_note' and d.status = 'validated' and ${isCorrectionSql(module)}`)!.n;

/**
 * Unit price of an invoiced line once its price corrections are taken off: what a return is worth.
 * It spreads what is left to credit over the quantity left, as a correction may cover a part of the goods only.
 */
export function correctedPrice(tx: Tx, module: ChainModule, line: Priced & { id: number; quantity: number; net: number }, excludeId = 0): number {
  const { lines, docs } = TABLES[module];
  if (line.discountBp >= 10_000 || !line.quantity) return line.unitPrice;
  const credited = tx.get<{ corrections: number; net: number; returned: number }>(sql`
    select coalesce(sum(c.fix), 0) as corrections, coalesce(sum(c.net), 0) as net, coalesce(sum(case when c.fix then 0 else c.quantity end), 0) as returned
    from (select l.net, l.quantity, ${isCorrectionSql(module)} as fix from ${lines} l join ${docs} d on d.id = l.document_id
      where l.source_line_id = ${line.id} and d.type = 'credit_note' and d.status <> 'cancelled' and d.id <> ${excludeId}) c`)!;
  const quantity = line.quantity - credited.returned;
  if (!credited.corrections || quantity <= 0) return line.unitPrice;
  // rounded down: together the credit notes must not exceed the invoice
  const price = (BigInt(Math.max(0, line.net - credited.net)) * 10_000_000n) / (BigInt(quantity) * BigInt(10_000 - line.discountBp));
  return Math.min(line.unitPrice, Number(price));
}

/* ───────────────────────────── orders: what is left ───────────────────────────── */

/**
 * Quantity of an order line `l` (document `d`) still to deliver or receive. A unit delivered and a unit
 * invoiced may be the same one: the larger of the two totals of the whole chain is served, not their sum.
 * Drafts serve nothing yet; a closed order waits for nothing more.
 * When invoices don't move the stock (setting), they deliver nothing: only BL and receipts serve an order.
 * `+cd.type`: with the index on the type, SQLite reads every BL and invoice for each order line.
 */
export const openQuantitySql = (module: ChainModule) => {
  const { lines, docs, mover } = TABLES[module];
  const moves = getSetting("stock", { invoiceMovesStock: true, supplierInvoiceMovesStock: true });
  const invoices = (module === "sales" ? moves.invoiceMovesStock : moves.supplierInvoiceMovesStock) || !isModuleEnabled("stock") ? sql`` // one that moved goods before the setting was changed still counts
    : sql`and (cd.type <> 'invoice' or exists (select 1 from stock_movements m where m.source_type = ${module} and m.source_line_id = c.id))`;
  return sql`(case when d.closed_at is not null then 0 else max(0, l.quantity - coalesce((
    with recursive tree(id) as (
      select x.id from ${lines} x where x.source_line_id = l.id
      union all
      select x.id from ${lines} x join tree t on x.source_line_id = t.id
    )
    select max(q) from (
      select sum(c.quantity - ${keptSql(module, "c.id")}) as q from ${lines} c join ${docs} cd on cd.id = c.document_id
      where c.id in (select id from tree) and +cd.type in (${mover}, 'invoice') and +cd.status = 'validated' ${invoices} group by cd.type)
  ), 0)) end)`;
};

/**
 * BL or receipts dated before that day with something that no invoice covers, and what it is worth TTC. The invoice may have been
 * made from the order: for the whole chain, goods moved minus goods invoiced, and the last ones moved are those still waiting.
 */
export function uninvoicedGoods(tx: Tx, module: ChainModule, before: string): { id: number; number: string; party: number; amount: number }[] {
  const { lines, docs, party, mover } = TABLES[module];
  const moved = (own: ReturnType<typeof sql>) => sql`select l.id, l.document_id, l.quantity, l.total, d.number, d.date, d.${party} as party,
      (select coalesce(sum(i.quantity - ${keptSql(module, "i.id")}), 0) from ${lines} i join ${docs} di on di.id = i.document_id where i.source_line_id = l.id and di.type = 'invoice' and di.status = 'validated') as billed
    from ${lines} l join ${docs} d on d.id = l.document_id where d.type = ${mover} and d.status = 'validated' and l.quantity > 0 and ${own}`;
  const waiting = tx.all<{ id: number }>(sql`select id from (${moved(sql`d.date < ${before}`)}) where quantity > billed`);
  const out = new Map<number, { id: number; number: string; party: number; amount: number }>();
  const seen = new Set<number>();
  for (const { id } of waiting) {
    const root = tx.get<{ id: number }>(sql`
      with recursive up(id, source_line_id, depth) as (
        select id, source_line_id, 0 from ${lines} where id = ${id}
        union all
        select l.id, l.source_line_id, up.depth + 1 from ${lines} l join up on l.id = up.source_line_id where up.depth < 20
      ) select id from up order by depth desc limit 1`)!.id;
    if (seen.has(root)) continue;
    seen.add(root);
    const tree = sql`(with recursive tree(id) as (select ${root} union all select l.id from ${lines} l join tree t on l.source_line_id = t.id) select id from tree)`;
    const goods = tx.all<{ document_id: number; quantity: number; total: number; number: string; date: string; party: number; billed: number }>(sql`${moved(sql`l.id in ${tree}`)} order by d.date desc, d.id desc, l.id desc`);
    const invoiced = tx.get<{ q: number }>(sql`select coalesce(sum(l.quantity - ${keptSql(module, "l.id")}), 0) as q from ${lines} l join ${docs} d on d.id = l.document_id where l.id in ${tree} and +d.type = 'invoice' and +d.status = 'validated'`)!.q;
    let left = goods.reduce((n, g) => n + g.quantity, 0) - invoiced;
    for (const g of goods) {
      const open = Math.min(left, g.quantity - g.billed);
      if (open <= 0) continue;
      left -= open;
      if (g.date >= before) continue;
      const doc = out.get(g.document_id) ?? { id: g.document_id, number: g.number, party: g.party, amount: 0 };
      doc.amount += roundHalfUp((g.total * open) / g.quantity);
      out.set(g.document_id, doc);
    }
  }
  return [...out.values()].sort((a, b) => b.amount - a.amount);
}

/** Closes a validated order whose rest will not come ("solder"), or opens it again. */
export function setOrderClosed(tx: Tx, module: ChainModule, id: number, reason: string | null) {
  const { docs, links } = TABLES[module];
  const d = tx.get<{ type: string; status: string; closed: number | null }>(sql`select type, status, closed_at as closed from ${docs} where id = ${id}`);
  if (!d) throw notFound("Document introuvable.");
  if (d.type !== "order" || d.status !== "validated") throw conflict("Seule une commande validée peut être soldée.");
  if (reason === null) {
    if (!d.closed) throw conflict("Cette commande n'est pas soldée.");
  } else {
    if (d.closed) throw conflict("Cette commande est déjà soldée.");
    const drafts = tx.get<{ n: number }>(sql`select count(*) as n from ${links} k join ${docs} t on t.id = k.target_id where k.source_id = ${id} and t.status = 'draft'`)!.n;
    if (drafts) throw conflict("Un brouillon a été créé depuis cette commande : validez-le ou supprimez-le avant de la solder.");
  }
  tx.run(sql`update ${docs} set closed_at = ${reason === null ? null : Date.now()}, close_reason = ${reason} where id = ${id}`);
}

export const assertNotClosed = (d: { closedAt: Date | null; number: string | null }) => {
  if (d.closedAt) throw conflict(`La commande ${d.number} est soldée : rouvrez-la d'abord.`);
};

/* ───────────────────────────── linking afterwards ───────────────────────────── */

export interface LinkCandidate { documentId: number; lineId: number; type: string; number: string; date: string }

/** Days during which goods that left (or came in) with a direct invoice are likely those of a BL typed later. */
const RECENT = { sales: 7, purchases: 30 } as const;

/**
 * Lines typed by hand whose article is also waiting on a validated document of the same party: an order
 * not delivered yet, a BL not invoiced yet… Without the link, goods and orders would count twice.
 */
export function linkCandidates(tx: Tx, module: ChainModule, id: number, opts: Pick<ChainOptions, "validatedOnly"> = {}): Map<number, LinkCandidate[]> {
  const { lines, docs, party, mover } = TABLES[module];
  const doc = tx.get<{ type: string; status: string; date: string }>(sql`select type, status, date from ${docs} where id = ${id}`);
  const out = new Map<number, LinkCandidate[]>();
  if (doc?.status !== "draft" || (doc.type !== mover && doc.type !== "invoice")) return out;
  // for an invoice, a BL before an order: it is the closest document; or an invoice credited while the goods stayed
  const rows = tx.all<LinkCandidate & { target: number }>(sql`
    select t.id as target, l.id as lineId, d.id as documentId, d.type, d.number, d.date
    from ${lines} t join ${docs} td on td.id = t.document_id
    join ${docs} d on d.${party} = td.${party} and d.status = 'validated' and d.closed_at is null
    join ${lines} l on l.document_id = d.id and l.variant_id = t.variant_id
    where t.document_id = ${id} and t.source_line_id is null
      and (d.type = 'order' or ${doc.type === "invoice" ? sql`d.type = ${mover} or (d.type = 'invoice' and ${keptSql(module, "l.id")} > 0)` : sql`(d.type = 'invoice' and d.date >= date(td.date, ${`-${RECENT[module]} days`}))`})
    order by t.position, d.type = 'order', d.type = 'invoice', d.date, d.id, l.position`);
  const quota = new ChainQuota(tx, module, doc.type, { ...opts, excludeId: id });
  // what this draft already takes from them is no longer waiting
  for (const l of tx.all<{ src: number; quantity: number }>(sql`select source_line_id as src, quantity from ${lines} where document_id = ${id} and source_line_id is not null`)) quota.takeUpTo(l.src, l.quantity);
  for (const { target, ...r } of rows) if (quota.remaining(r.lineId) > 0) out.set(target, [...(out.get(target) ?? []), r]);
  return out;
}

/** The documents a draft could be linked to, each once. */
export function candidateDocuments(tx: Tx, module: ChainModule, id: number): { id: number; type: string; number: string; date: string }[] {
  const seen = new Map<number, { id: number; type: string; number: string; date: string }>();
  for (const list of linkCandidates(tx, module, id).values()) for (const c of list) seen.set(c.documentId, { id: c.documentId, type: c.type, number: c.number, date: c.date });
  return [...seen.values()];
}

/**
 * The same goods entered twice, when « Rattacher » can't help: the waiting document is already taken by
 * someone else's draft, or the same document was validated the same day, one from its source and the other by hand.
 */
export function doubleEntries(tx: Tx, module: ChainModule, id: number): { held: { type: string; number: string }[]; twin: { type: string; number: string } | null } {
  const { lines, docs, party, mover } = TABLES[module];
  const free = new Set(candidateDocuments(tx, module, id).map((d) => d.id));
  const held = new Map<number, { type: string; number: string }>();
  for (const list of linkCandidates(tx, module, id, { validatedOnly: true }).values()) for (const c of list) if (!free.has(c.documentId)) held.set(c.documentId, { type: c.type, number: c.number });
  // articles and quantities, whatever the order of the lines
  const goods = (doc: ReturnType<typeof sql>) => sql`(select group_concat(g.v || ':' || g.q) from (select variant_id as v, sum(quantity) as q from ${lines} where document_id = ${doc} and variant_id is not null group by variant_id order by variant_id) g)`;
  const linked = (doc: ReturnType<typeof sql>) => sql`exists (select 1 from ${lines} where document_id = ${doc} and source_line_id is not null)`;
  const twin = tx.get<{ type: string; number: string }>(sql`
    select o.type, o.number from ${docs} d join ${docs} o on o.${party} = d.${party} and o.type = d.type and o.date = d.date and o.id <> d.id
    where d.id = ${id} and d.type in (${mover}, 'invoice') and o.status = 'validated'
      and ${linked(sql`o.id`)} <> ${linked(sql`d.id`)} and ${goods(sql`o.id`)} = ${goods(sql`d.id`)}
    order by o.id limit 1`);
  return { held: [...held.values()], twin: twin ?? null };
}

/** Gives the lines of a draft their source, splitting those that several documents share. Returns the lines to save. */
export function linkLines<L extends { id: number; quantity: number; sourceLineId: number | null }>(tx: Tx, module: ChainModule, id: number, type: string, docLines: L[], mayView: (type: string) => boolean): { lines: L[]; sourceIds: number[] } {
  const found = linkCandidates(tx, module, id);
  const quota = new ChainQuota(tx, module, type, { excludeId: id });
  for (const l of docLines) if (l.sourceLineId) quota.take(l.sourceLineId, l.quantity);
  const sourceIds = new Set<number>();
  let hidden = false;
  const lines = docLines.flatMap((l) => {
    let left = l.quantity;
    const parts: L[] = [];
    for (const c of found.get(l.id) ?? []) {
      if (!left) break;
      if (!mayView(c.type)) { hidden = true; continue; }
      const quantity = quota.takeUpTo(c.lineId, left);
      if (!quantity) continue;
      parts.push({ ...l, quantity, sourceLineId: c.lineId });
      sourceIds.add(c.documentId);
      left -= quantity;
    }
    return left ? [...parts, { ...l, quantity: left }] : parts;
  });
  if (!sourceIds.size && hidden) throw forbidden("Vous n'avez pas le droit de consulter le document d'origine.");
  if (!sourceIds.size) throw conflict("Rien à rattacher : ce document a peut-être déjà été rattaché.");
  return { lines, sourceIds: [...sourceIds] };
}

/**
 * What a credit note may still reach: total of its source invoices (timbre excluded, it is not
 * refunded) minus the other validated credit notes made from them. Null for a free-standing one.
 */
export function creditableAmount(tx: Tx, module: ChainModule, creditNoteId: number): { left: number; invoices: string; latest: { number: string; date: string } } | null {
  const { docs, links } = TABLES[module];
  const invoices = tx.all<{ id: number; number: string; date: string; amount: number }>(sql`
    select d.id, d.number, d.date, d.total - d.stamp as amount from ${links} k join ${docs} d on d.id = k.source_id
    where k.target_id = ${creditNoteId} and d.type = 'invoice'`);
  if (!invoices.length) return null;
  // credit notes covering several invoices tie them together: follow the links both ways
  const seen = new Map<number, { id: number; number: string; amount: number }>(invoices.map((i) => [i.id, i]));
  const credits = new Map<number, number>();
  const queue = [...seen.keys()];
  while (queue.length) {
    const invoiceId = queue.pop()!;
    const others = tx.all<{ id: number; total: number }>(sql`
      select d.id, d.total from ${links} k join ${docs} d on d.id = k.target_id
      where k.source_id = ${invoiceId} and d.type = 'credit_note' and d.status = 'validated' and d.id <> ${creditNoteId}`);
    for (const cn of others) {
      if (credits.has(cn.id)) continue;
      credits.set(cn.id, cn.total);
      const siblings = tx.all<{ id: number; number: string; amount: number }>(sql`
        select d.id, d.number, d.total - d.stamp as amount from ${links} k join ${docs} d on d.id = k.source_id
        where k.target_id = ${cn.id} and d.type = 'invoice'`);
      for (const s of siblings) if (!seen.has(s.id)) { seen.set(s.id, s); queue.push(s.id); }
    }
  }
  const sum = (it: Iterable<number>) => [...it].reduce((a, b) => a + b, 0);
  const own = sum(invoices.map((i) => i.amount));
  const left = Math.min(own, sum([...seen.values()].map((i) => i.amount)) - sum(credits.values()));
  const latest = invoices.reduce((a, b) => (b.date > a.date ? b : a));
  return { left: Math.max(0, left), invoices: invoices.map((i) => i.number).join(", "), latest };
}

/**
 * Checks a credit note against its invoices: not dated before them, not above what is left to credit.
 * Returns the millimes it exceeds them by when that is only rounding: each partial credit note rounds
 * its own lines and TVA, so together they can come out slightly above the invoice.
 */
export function checkCreditNote(tx: Tx, module: ChainModule, id: number): number {
  const c = creditableAmount(tx, module, id);
  if (!c) return 0;
  const { docs, lines } = TABLES[module];
  const doc = tx.get<{ date: string; total: number; n: number }>(sql`select d.date, d.total, (select count(*) from ${lines} l where l.document_id = d.id) as n from ${docs} d where d.id = ${id}`)!;
  if (doc.date < c.latest.date) throw validationError({ date: `Antérieure à la facture ${c.latest.number} du ${frDate(c.latest.date)}.` });
  const over = doc.total - c.left;
  if (over <= 0) return 0;
  if (c.left > 0 && over <= 2 * doc.n + 2) return over;
  throw conflict(`Cet avoir (${formatAmount(doc.total)} DT) dépasse ce qui peut encore être crédité sur ${c.invoices} : ${formatAmount(c.left)} DT.`);
}

/** Takes the rounding excess off a credit note: from its TVA, or from its largest line when it has none. */
export function trimCreditNote(tx: Tx, module: ChainModule, id: number, over: number) {
  if (over <= 0) return;
  const { docs, lines } = TABLES[module];
  const groups = JSON.parse(tx.get<{ g: string }>(sql`select tax_groups as g from ${docs} where id = ${id}`)!.g) as TaxGroup[];
  const taxed = groups.reduce<TaxGroup | null>((a, b) => (b.amount >= over && b.amount > (a?.amount ?? 0) ? b : a), null);
  if (taxed) {
    taxed.amount -= over;
    tx.run(sql`update ${docs} set tax = tax - ${over}, total = total - ${over}, tax_groups = ${JSON.stringify(groups)} where id = ${id}`);
    tx.run(sql`update ${lines} set tax = tax - ${over}, total = total - ${over} where id = (select id from ${lines} where document_id = ${id} and tax_bp = ${taxed.rateBp} order by tax desc limit 1)`);
    return;
  }
  const line = tx.get<{ id: number; rate: number }>(sql`select id, tax_bp as rate from ${lines} where document_id = ${id} order by net desc limit 1`)!;
  for (const g of groups) if (g.rateBp === line.rate) g.base -= over;
  tx.run(sql`update ${docs} set discount = discount + ${over}, net = net - ${over}, total = total - ${over}, tax_groups = ${JSON.stringify(groups)} where id = ${id}`);
  tx.run(sql`update ${lines} set discount = discount + ${over}, net = net - ${over}, total = total - ${over} where id = ${line.id}`);
}
