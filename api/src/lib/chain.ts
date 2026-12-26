import { sql } from "drizzle-orm";
import { formatAmount, type TaxGroup } from "@app/shared";
import type { Tx } from "../db/client";
import { conflict, validationError } from "./errors";
import { frDate } from "./http";

/**
 * Transformation chains (devis → commande → BL → facture). A unit ordered once may be delivered
 * once and invoiced once, whichever path it takes: the quantity left on a line is therefore the
 * smallest left on that line *and on every line above it*, counting everything derived from each.
 */
const TABLES = {
  sales: { lines: sql.raw("sales_document_lines"), docs: sql.raw("sales_documents"), links: sql.raw("sales_document_links") },
  purchases: { lines: sql.raw("purchase_document_lines"), docs: sql.raw("purchase_documents"), links: sql.raw("purchase_document_links") },
} as const;
export type ChainModule = keyof typeof TABLES;

export interface ChainOptions {
  /** Leave this document out (the draft being saved). */
  excludeId?: number;
  /** Count validated documents only (default: drafts too, so two drafts can't take the same goods). */
  validatedOnly?: boolean;
}

/** Hands out what is left to transform into `type`; quantities taken are remembered for the next calls. */
export class ChainQuota {
  private left = new Map<number, number>();
  private chains = new Map<number, number[]>();

  constructor(private tx: Tx, private module: ChainModule, private type: string, private opts: ChainOptions = {}) {}

  /** The line and its ancestors, with what is left on each. */
  private chain(lineId: number): number[] {
    const known = this.chains.get(lineId);
    if (known) return known;
    const { lines } = TABLES[this.module];
    const rows = this.tx.all<{ id: number; quantity: number }>(sql`
      with recursive up(id, quantity, source_line_id, depth) as (
        select id, quantity, source_line_id, 0 from ${lines} where id = ${lineId}
        union all
        select l.id, l.quantity, l.source_line_id, up.depth + 1 from ${lines} l join up on l.id = up.source_line_id where up.depth < 20
      )
      select id, quantity from up order by depth`);
    for (const r of rows) if (!this.left.has(r.id)) this.left.set(r.id, r.quantity - this.carried(r.id));
    const ids = rows.map((r) => r.id);
    this.chains.set(lineId, ids);
    return ids;
  }

  /** Quantity carried into documents of the target type anywhere below a line. */
  private carried(lineId: number): number {
    const { lines, docs } = TABLES[this.module];
    return this.tx.get<{ q: number }>(sql`
      with recursive tree(id) as (
        select id from ${lines} where source_line_id = ${lineId}
        union all
        select l.id from ${lines} l join tree t on l.source_line_id = t.id
      )
      select coalesce(sum(l.quantity), 0) as q from ${lines} l join ${docs} d on d.id = l.document_id
      where l.id in (select id from tree) and d.type = ${this.type}
        and ${this.opts.validatedOnly ? sql`d.status = 'validated'` : sql`d.status <> 'cancelled'`}
        ${this.opts.excludeId ? sql`and d.id <> ${this.opts.excludeId}` : sql``}`)!.q;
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
