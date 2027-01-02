import { and, asc, desc, eq, gt, inArray, lte, ne, sql } from "drizzle-orm";
import { formatQty, type DocumentType } from "@app/shared";
import { users } from "../../core/schema";
import { can } from "../../core/auth";
import { assertFresh, assertPostingDate, getSetting, nextSequence, nextVersion } from "../../core/services";
import { db, type Tx } from "../../db/client";
import { conflict, notFound, validationError } from "../../lib/errors";
import { assertNoBlock, listSome, raise, type ControlMode, type Issue } from "../issues";
import { isModuleEnabled, type PurchaseDocumentEvent, type SalesDocumentEvent } from "../hooks";
import { products, units, variants } from "../products/schema";
import { keptQuantity, openQuantitySql, priceCorrections } from "../../lib/chain";
import { bestCost } from "../products/service";
import { salesDocumentLines } from "../sales/schema";
import type { AuthUser } from "../types";
import { purchaseDocumentLines } from "../purchases/schema";
import { stockCosts, stockLevels, stockMovements, stockOperationLines, stockOperations, warehouses, type MovementKind } from "./schema";
import type { OperationInput } from "./validation";

/* ───────────────────────────── settings ───────────────────────────── */

export interface StockSettings {
  /** Validating something that takes out more than there is in the warehouse. */
  negativeStock: ControlMode;
  /** Invoices that do not come from a delivery note take the goods out of stock. */
  invoiceMovesStock: boolean;
  /** Supplier invoices that do not come from a receipt bring the goods into stock. */
  supplierInvoiceMovesStock: boolean;
}
export const DEFAULT_STOCK_SETTINGS: StockSettings = { negativeStock: "block", invoiceMovesStock: true, supplierInvoiceMovesStock: true };
export const stockSettings = (tx: Tx = db) => getSetting<StockSettings>("stock", DEFAULT_STOCK_SETTINGS, tx);

export const OPERATION_LABELS = {
  adjustment: { one: "Ajustement", prefix: "AJ" },
  transfer: { one: "Transfert", prefix: "TR" },
  count: { one: "Inventaire", prefix: "INV" },
} as const;
export type OperationType = keyof typeof OPERATION_LABELS;

/* ───────────────────────────── warehouses ───────────────────────────── */

export function defaultWarehouseId(tx: Tx = db): number {
  const w = tx
    .select({ id: warehouses.id })
    .from(warehouses)
    .where(eq(warehouses.isActive, true))
    .orderBy(sql`${warehouses.isDefault} desc`, asc(warehouses.id))
    .limit(1)
    .get();
  if (!w) throw conflict("Aucun dépôt actif : créez-en un dans Paramètres → Dépôts.");
  return w.id;
}

/** Warehouse chosen on a sales document (ext.stock.warehouseId), or the default one. */
export function warehouseForDocument(tx: Tx, ext: Record<string, unknown> | null | undefined): number {
  const wanted = Number((ext?.stock as { warehouseId?: unknown } | undefined)?.warehouseId);
  if (wanted) {
    const w = tx.select({ id: warehouses.id }).from(warehouses).where(and(eq(warehouses.id, wanted), eq(warehouses.isActive, true))).get();
    if (w) return w.id;
  }
  return defaultWarehouseId(tx);
}

/** The same in SQL, for a document `d`. */
export const documentWarehouseSql = (def: number) => sql`coalesce((select w.id from warehouses w where w.id = json_extract(d.ext, '$.stock.warehouseId') and w.is_active = 1), ${def})`;

/** Goods about to move elsewhere than the user may think: depot closed since, or orders of several depots in one document. */
function warehouseIssues(tx: Tx, module: ChainModule, doc: { id: number; ext: Record<string, unknown> }, issues: Issue[]) {
  const nameOf = (id: number) => tx.select({ name: warehouses.name }).from(warehouses).where(eq(warehouses.id, id)).get()?.name ?? "";
  const used = warehouseForDocument(tx, doc.ext);
  const wanted = Number((doc.ext?.stock as { warehouseId?: unknown } | undefined)?.warehouseId);
  if (wanted && wanted !== used) issues.push({ level: "warn", message: `Le dépôt « ${nameOf(wanted)} » est désactivé : la marchandise sera enregistrée dans « ${nameOf(used)} ».` });
  const { docs, links } = CHAINS[module];
  const sources = tx.all<{ id: number }>(sql`select distinct ${documentWarehouseSql(defaultWarehouseId(tx))} as id from ${links} k join ${docs} d on d.id = k.source_id where k.target_id = ${doc.id}`).map((w) => w.id);
  if (sources.length > 1) issues.push({ level: "warn", message: `Les documents d'origine ont plusieurs dépôts (${sources.map(nameOf).join(", ")}) : toute la marchandise sera enregistrée dans « ${nameOf(used)} ».` });
}

/* ───────────────────────────── ledger ───────────────────────────── */

export interface MovementInput {
  date: string;
  variantId: number;
  warehouseId: number;
  quantity: number;
  kind: MovementKind;
  sourceType: "sales" | "purchases" | "operation";
  sourceId: number;
  sourceLineId?: number | null;
  reference?: string | null;
  userId?: number | null;
  /** Actual unit cost (receipts), null when the price isn't known; left out: the article's current cost. */
  unitCost?: number | null;
}

/** Current unit cost of an article: weighted average cost, else the reference supplier cost. */
export function currentCost(tx: Tx, variantId: number, productId?: number): number | null {
  const avg = tx.select({ c: stockCosts.avgCost }).from(stockCosts).where(eq(stockCosts.variantId, variantId)).get()?.c;
  if (avg != null) return avg;
  const pid = productId ?? tx.select({ p: variants.productId }).from(variants).where(eq(variants.id, variantId)).get()?.p;
  return pid ? bestCost(variantId, pid, tx) : null;
}

const storeCost = (tx: Tx, variantId: number, avgCost: number) =>
  tx.insert(stockCosts).values({ variantId, avgCost }).onConflictDoUpdate({ target: stockCosts.variantId, set: { avgCost, updatedAt: new Date() } }).run();

/**
 * Goods sent back to the supplier, per movement that had brought them in: that of the invoice or receipt
 * the credit note comes from first, then the others of the chain. `rest` is what could not be matched,
 * per credit note line.
 */
function returnedReceipts(tx: Tx, moves: { id: number; kind: MovementKind; quantity: number; sourceType: string | null; sourceLineId: number | null; cancelled: number }[]) {
  const { lines } = CHAINS.purchases;
  const taken = new Map<number, number>();
  const rest = new Map<number, number>();
  for (const m of moves) if (isReturn(m)) rest.set(m.sourceLineId!, (rest.get(m.sourceLineId!) ?? 0) - m.quantity);
  for (const [lineId, sent] of rest) {
    if (sent <= 0) continue;
    const up = tx.all<{ id: number }>(sql`
      with recursive up(id, source_line_id, depth) as (
        select id, source_line_id, 0 from ${lines} where id = ${lineId}
        union all
        select l.id, l.source_line_id, up.depth + 1 from ${lines} l join up on l.id = up.source_line_id where up.depth < 20
      )
      select id from up order by depth`).map((r) => r.id);
    const chain = tx.all<{ id: number }>(sql`
      with recursive tree(id) as (
        select ${up.at(-1) ?? lineId}
        union all
        select l.id from ${lines} l join tree t on l.source_line_id = t.id
      )
      select id from tree`).map((r) => r.id);
    let left = sent;
    for (const source of new Set([...up, ...chain])) {
      for (const m of moves) {
        if (!left) break;
        if (m.kind !== "receipt" || m.cancelled || m.sourceType !== "purchases" || m.sourceLineId !== source) continue;
        const n = Math.min(left, m.quantity - (taken.get(m.id) ?? 0));
        if (n <= 0) continue;
        taken.set(m.id, (taken.get(m.id) ?? 0) + n);
        left -= n;
      }
    }
    rest.set(lineId, left);
  }
  return { taken, rest };
}
const isReturn = (m: { kind: MovementKind; sourceType: string | null; sourceLineId: number | null }) =>
  (m.kind === "purchase_return" || m.kind === "purchase_return_cancel") && m.sourceType === "purchases" && m.sourceLineId != null;

/**
 * Rebuilds the CMP from the movements, as if the cancelled receipts and the goods sent back to the
 * supplier had never come in: taking one receipt out of an average can't be done on the average alone.
 * Until the first receipt the goods are worth their reference cost; a receipt without price changes nothing.
 */
function recomputeAverageCost(tx: Tx, variantId: number) {
  const moves = tx.all<{ id: number; quantity: number; kind: MovementKind; unitCost: number | null; sourceType: string | null; sourceId: number; sourceLineId: number | null; cancelled: number }>(sql`
    select m.id, m.quantity, m.kind, m.unit_cost as unitCost, m.source_type as sourceType, m.source_id as sourceId, m.source_line_id as sourceLineId,
      (m.source_type = 'purchases' and exists (select 1 from purchase_documents d where d.id = m.source_id and d.status = 'cancelled')) as cancelled
    from stock_movements m where m.variant_id = ${variantId} order by m.id`);
  // of a cancelled receipt, what a credit note had sent back stays in: the credit note takes it off
  const gone = new Map<number, number>();
  for (const m of moves) if (m.cancelled && m.kind === "receipt_cancel") gone.set(m.sourceLineId!, (gone.get(m.sourceLineId!) ?? 0) - m.quantity);
  for (const m of moves) {
    if (!m.cancelled || m.kind !== "receipt" || m.quantity <= (gone.get(m.sourceLineId!) ?? 0)) continue;
    m.quantity -= gone.get(m.sourceLineId!) ?? 0;
    m.cancelled = 0;
    gone.delete(m.sourceLineId!);
  }
  const { taken, rest } = returnedReceipts(tx, moves);
  let onHand = 0;
  let avg: number | null = null;
  let bought = false;
  // receipts that count for nothing in the end: until they went, the other movements carried their cost
  const removed = new Set<number>();
  for (const m of moves) {
    if (m.cancelled) {
      if (m.kind === "receipt") removed.add(m.sourceId);
      else removed.delete(m.sourceId);
      continue;
    }
    if (isReturn(m)) {
      // matched with the receipt it takes off; only what matched nothing leaves at the average
      onHand -= rest.get(m.sourceLineId!) ?? 0;
      rest.delete(m.sourceLineId!);
      continue;
    }
    const back = taken.get(m.id) ?? 0;
    const quantity = m.quantity - back;
    if (back) removed.add(m.sourceId);
    if (back && !quantity) continue;
    if (m.kind === "receipt") {
      const held = Math.max(0, onHand);
      if (m.unitCost) {
        avg = avg == null ? m.unitCost : Math.round((held * avg + quantity * m.unitCost) / (held + quantity));
        bought = true;
      }
    } else if (!bought && !removed.size) avg = m.unitCost ?? avg;
    onHand += quantity;
  }
  // nothing was ever bought: the reference cost goes on, and follows the supplier's price
  if (avg != null && (bought || taken.size)) storeCost(tx, variantId, avg);
  else tx.delete(stockCosts).where(eq(stockCosts.variantId, variantId)).run();
}

export function levelOf(tx: Tx, variantId: number, warehouseId: number): number {
  return tx.select({ q: stockLevels.quantity }).from(stockLevels).where(and(eq(stockLevels.variantId, variantId), eq(stockLevels.warehouseId, warehouseId))).get()?.q ?? 0;
}

/** Last movement recorded `ago` ms before now (0 = none yet). */
function lastMovement(tx: Tx, ago = 0): number {
  return tx
    .select({ id: stockMovements.id })
    .from(stockMovements)
    .where(ago > 0 ? lte(stockMovements.createdAt, new Date(Date.now() - ago)) : undefined)
    .orderBy(desc(stockMovements.id))
    .limit(1)
    .get()?.id ?? 0;
}

/**
 * Quantity the application should have had when an article was counted, after a given movement. The differences of other
 * counts since then are kept: they say what was there all along, no goods moved.
 */
function levelAfter(tx: Tx, variantId: number, warehouseId: number, movementId: number): number {
  const since = tx
    .select({ q: sql<number>`coalesce(sum(${stockMovements.quantity}), 0)` })
    .from(stockMovements)
    .where(and(eq(stockMovements.variantId, variantId), eq(stockMovements.warehouseId, warehouseId), gt(stockMovements.id, movementId), ne(stockMovements.kind, "count")))
    .get()!.q;
  return levelOf(tx, variantId, warehouseId) - since;
}

function variantLabel(tx: Tx, variantId: number): string {
  const v = tx.select({ sku: variants.sku, name: products.name, vname: variants.name }).from(variants).innerJoin(products, eq(products.id, variants.productId)).where(eq(variants.id, variantId)).get();
  return v ? `${v.sku} (${v.name}${v.vname ? ` — ${v.vname}` : ""})` : `#${variantId}`;
}

/**
 * The only way quantities change: appends movements and updates the cached levels.
 * With `check`, an outgoing movement that leaves a level below zero is reported to its `issues`,
 * or refused right away when there is no such list (unless the user may override).
 */
export function postMovements(tx: Tx, moves: MovementInput[], opts: { check?: { user: AuthUser | null; issues?: Issue[] } } = {}) {
  const touched = new Set<string>();
  for (const m of moves) {
    if (!m.quantity) continue;
    const productId = tx.select({ p: variants.productId }).from(variants).where(eq(variants.id, m.variantId)).get()?.p;
    if (!productId) throw notFound("Article introuvable.");
    tx.insert(stockMovements).values({ ...m, unitCost: m.unitCost === undefined ? currentCost(tx, m.variantId, productId) : m.unitCost }).run();
    tx.insert(stockLevels)
      .values({ variantId: m.variantId, warehouseId: m.warehouseId, quantity: m.quantity })
      .onConflictDoUpdate({ target: [stockLevels.variantId, stockLevels.warehouseId], set: { quantity: sql`${stockLevels.quantity} + ${m.quantity}` } })
      .run();
    if (m.quantity < 0) touched.add(`${m.variantId}:${m.warehouseId}`);
  }
  if (opts.check) reportShortages(tx, [...touched].map((k) => k.split(":").map(Number) as [number, number]), opts.check.user, opts.check.issues);
}

function reportShortages(tx: Tx, places: [variantId: number, warehouseId: number][], user: AuthUser | null, issues?: Issue[]) {
  const mode = stockSettings(tx).negativeStock;
  if (mode === "off") return;
  const short = places
    .map(([v, w]) => ({ v, level: levelOf(tx, v, w) }))
    .filter((x) => x.level < 0)
    .map((x) => `${variantLabel(tx, x.v)} : il manque ${formatQty(-x.level)}`);
  if (!short.length) return;
  const found = issues ?? [];
  raise(found, mode, !user || can(user, "stock.negative.override"), `Stock insuffisant — ${listSome(short)}.`);
  if (!issues) assertNoBlock(found);
}

/* ───────────────────────────── sales documents ───────────────────────────── */

const CHAINS = {
  sales: { lines: sql.raw("sales_document_lines"), docs: sql.raw("sales_documents"), links: sql.raw("sales_document_links"), mover: "delivery", kind: "sale", cancel: "sale_cancel", sign: -1 },
  purchases: { lines: sql.raw("purchase_document_lines"), docs: sql.raw("purchase_documents"), links: sql.raw("purchase_document_links"), mover: "receipt", kind: "receipt", cancel: "receipt_cancel", sign: 1 },
} as const;
type ChainModule = keyof typeof CHAINS;

interface ChainLine {
  id: number;
  documentId: number;
  type: string;
  number: string;
  ext: string | null;
  variantId: number | null;
  quantity: number;
  /** Net HT + FODEC of the line. */
  cost: number;
  /** What this line itself took out (sales) or brought in (purchases), cancellations deducted. */
  moved: number;
  /** An article kept in stock, not a service. */
  tracked: number;
}

/** Top of a line's transformation chain (devis line of a BL line, for instance). */
function chainRoot(tx: Tx, module: ChainModule, lineId: number): { id: number; quantity: number } {
  const { lines } = CHAINS[module];
  return tx.get<{ id: number; quantity: number }>(sql`
    with recursive up(id, quantity, source_line_id, depth) as (
      select id, quantity, source_line_id, 0 from ${lines} where id = ${lineId}
      union all
      select l.id, l.quantity, l.source_line_id, up.depth + 1 from ${lines} l join up on l.id = up.source_line_id where up.depth < 20
    )
    select id, quantity from up order by depth desc limit 1`)!;
}

/**
 * Validated BL and invoice lines of one chain, and the quantity still to move for them.
 * A unit is delivered once and invoiced once, but it is the same unit: the chain has to move the
 * larger of what is delivered and what is invoiced, not their sum. `deliveredOnly` leaves invoices out.
 */
function chainState(tx: Tx, module: ChainModule, root: { id: number; quantity: number }, deliveredOnly = false): { lines: ChainLine[]; missing: number } {
  const { lines, docs, mover, kind, cancel, sign } = CHAINS[module];
  const rows = tx.all<ChainLine>(sql`
    with recursive tree(id) as (
      select ${root.id}
      union all
      select l.id from ${lines} l join tree t on l.source_line_id = t.id
    )
    select l.id, l.document_id as documentId, d.type, d.number, d.ext, l.variant_id as variantId,
      l.quantity - ${sql.raw(keptQuantity(module, "l.id"))} as quantity, l.net + l.fodec_amount as cost,
      (select coalesce(sum(m.quantity), 0) * ${sign} from stock_movements m
       where m.source_type = ${module} and m.source_line_id = l.id and m.kind in (${kind}, ${cancel})) as moved,
      exists (select 1 from product_variants v join products p on p.id = v.product_id where v.id = l.variant_id and p.type = 'stock') as tracked
    from ${lines} l join ${docs} d on d.id = l.document_id
    where l.id in (select id from tree) and d.status = 'validated' and d.type in (${mover}, 'invoice')
    order by d.type = 'invoice', d.id, l.id`);
  const settings = stockSettings(tx);
  const invoicesMove = module === "sales" ? settings.invoiceMovesStock : settings.supplierInvoiceMovesStock;
  // an invoice that moved goods still counts after the setting is switched off
  const counted = rows.filter((l) => l.type === mover || (!deliveredOnly && (invoicesMove || l.moved > 0)));
  const sum = (list: ChainLine[], of: (l: ChainLine) => number) => list.reduce((n, l) => n + of(l), 0);
  const needed = Math.max(sum(counted.filter((l) => l.type === mover), (l) => l.quantity), sum(counted.filter((l) => l.type === "invoice"), (l) => l.quantity));
  return { lines: counted, missing: Math.max(0, Math.min(root.quantity, needed) - sum(rows, (l) => l.moved)) };
}

/** What a line being validated has to move itself. */
function quantityToMove(tx: Tx, module: ChainModule, line: { id: number; quantity: number }): number {
  return Math.min(line.quantity, chainState(tx, module, chainRoot(tx, module, line.id)).missing);
}

/**
 * Goods that a cancelled document had moved for others as well: an invoice validated before the BL
 * took them out, and the BL stands. The BL moves them in its place. Not the other way round:
 * cancelling a BL says that its goods did not leave.
 */
function takeOver(tx: Tx, module: ChainModule, documentId: number): (ChainLine & { take: number })[] {
  const { lines } = CHAINS[module];
  const roots = new Map<number, { id: number; quantity: number }>();
  for (const l of tx.all<{ id: number }>(sql`select id from ${lines} where document_id = ${documentId}`)) {
    const root = chainRoot(tx, module, l.id);
    roots.set(root.id, root);
  }
  const out: (ChainLine & { take: number })[] = [];
  for (const root of roots.values()) {
    const state = chainState(tx, module, root, true);
    let missing = state.missing;
    for (const l of state.lines) {
      const take = Math.min(missing, l.quantity - l.moved);
      if (take <= 0 || !l.tracked) continue;
      out.push({ ...l, take });
      missing -= take;
    }
  }
  return out;
}

/** What a chain took out of the stock (sales) or brought in (purchases) and that no credit note gave back yet. */
function stillOut(tx: Tx, module: ChainModule, lineId: number): number {
  const { lines, sign } = CHAINS[module];
  return tx.get<{ q: number }>(sql`
    with recursive tree(id) as (
      select ${chainRoot(tx, module, lineId).id}
      union all
      select l.id from ${lines} l join tree t on l.source_line_id = t.id
    )
    select coalesce(sum(m.quantity), 0) * ${sign} as q from stock_movements m
    where m.source_type = ${module} and m.source_line_id in (select id from tree)`)!.q;
}

/** Quantity a credit note line gives back: made from an invoice, never more than what its goods really moved. */
const quantityToReturn = (tx: Tx, module: ChainModule, l: { id: number; quantity: number; sourceLineId: number | null }) =>
  l.sourceLineId ? Math.max(0, Math.min(l.quantity, stillOut(tx, module, l.id))) : l.quantity;

const parseExt = (ext: string | null) => (ext ? (JSON.parse(ext) as Record<string, unknown>) : null);

const restocks = (doc: SalesDocumentEvent) => (doc.ext?.stock as { restock?: boolean } | undefined)?.restock !== false;

/** Whether validating a document of this type moves stock (with the current settings). */
export function documentMovesStock(type: DocumentType, ext: Record<string, unknown>, tx: Tx = db): boolean {
  if (type === "delivery") return true;
  if (type === "invoice") return stockSettings(tx).invoiceMovesStock;
  if (type === "credit_note") return restocks({ ext } as SalesDocumentEvent);
  return false;
}

/**
 * Delivery notes take goods out; invoices too when nothing upstream already did (direct sale);
 * credit notes bring back what had left, unless "retour en stock" was unticked.
 * Each unit of a line leaves the stock once, whichever of BL or facture comes first (see chainState).
 */
export function onSalesDocumentValidated(tx: Tx, doc: SalesDocumentEvent, user: AuthUser | null, issues: Issue[]) {
  if (!documentMovesStock(doc.type, doc.ext, tx)) return;
  const lines = tx
    .select({ id: salesDocumentLines.id, variantId: salesDocumentLines.variantId, quantity: salesDocumentLines.quantity, sourceLineId: salesDocumentLines.sourceLineId })
    .from(salesDocumentLines)
    .innerJoin(variants, eq(variants.id, salesDocumentLines.variantId))
    .innerJoin(products, eq(products.id, variants.productId))
    .where(and(eq(salesDocumentLines.documentId, doc.id), eq(products.type, "stock")))
    .orderBy(asc(salesDocumentLines.position))
    .all();
  if (!lines.length) return;
  const warehouseId = warehouseForDocument(tx, doc.ext);
  const base = { date: doc.date, warehouseId, sourceType: "sales" as const, sourceId: doc.id, reference: doc.number, userId: user?.id ?? null };

  if (doc.type === "credit_note") {
    for (const l of lines) postMovements(tx, [{ ...base, variantId: l.variantId!, quantity: quantityToReturn(tx, "sales", l), kind: "return", sourceLineId: l.id }]);
    return;
  }
  for (const l of lines) {
    const qty = quantityToMove(tx, "sales", l);
    // posted one by one so the next line of the same chain sees it
    if (qty > 0) postMovements(tx, [{ ...base, variantId: l.variantId!, quantity: -qty, kind: "sale", sourceLineId: l.id }]);
  }
  const rows = tx
    .selectDistinct({ variantId: stockMovements.variantId, warehouseId: stockMovements.warehouseId })
    .from(stockMovements)
    .where(and(eq(stockMovements.sourceType, "sales"), eq(stockMovements.sourceId, doc.id), eq(stockMovements.kind, "sale")))
    .all();
  if (rows.length) warehouseIssues(tx, "sales", doc, issues);
  reportShortages(tx, rows.map((r) => [r.variantId, r.warehouseId]), user, issues);
}

/** Cancelling a document reverses whatever it moved, unless a document that stands still needs it. */
export function onSalesDocumentCancelled(tx: Tx, doc: SalesDocumentEvent, user: AuthUser | null) {
  const kinds = doc.type === "credit_note" ? (["return", "return_cancel"] as const) : (["sale", "sale_cancel"] as const);
  // what is still moved: a corrected invoice has already had its first movements reversed
  const moved = tx
    .select({ variantId: stockMovements.variantId, warehouseId: stockMovements.warehouseId, sourceLineId: stockMovements.sourceLineId, quantity: sql<number>`sum(${stockMovements.quantity})` })
    .from(stockMovements)
    .where(and(eq(stockMovements.sourceType, "sales"), eq(stockMovements.sourceId, doc.id), inArray(stockMovements.kind, kinds)))
    .groupBy(stockMovements.variantId, stockMovements.warehouseId, stockMovements.sourceLineId)
    .having(sql`sum(${stockMovements.quantity}) <> 0`)
    .all();
  const base = { date: doc.date, sourceType: "sales" as const, userId: user?.id ?? null };
  // goods that a credit note already brought back (invoice made from the order, beside this BL) don't come back twice
  const out = new Map<number, number>(); // by chain: two lines of a BL may share one
  const back = (m: (typeof moved)[number]) => {
    if (m.quantity > 0 || !m.sourceLineId) return -m.quantity;
    const root = chainRoot(tx, "sales", m.sourceLineId).id;
    const left = out.get(root) ?? stillOut(tx, "sales", m.sourceLineId);
    const quantity = Math.max(0, Math.min(-m.quantity, left));
    out.set(root, left - quantity);
    return quantity;
  };
  postMovements(
    tx,
    moved.map((m) => ({
      ...base, variantId: m.variantId, warehouseId: m.warehouseId, quantity: back(m),
      kind: kinds[1],
      sourceId: doc.id, sourceLineId: m.sourceLineId, reference: doc.number,
    })),
    { check: { user } },
  );
  if (doc.type === "credit_note") return;
  postMovements(
    tx,
    takeOver(tx, "sales", doc.id).map((l) => ({
      ...base, variantId: l.variantId!, warehouseId: warehouseForDocument(tx, parseExt(l.ext)), quantity: -l.take,
      kind: "sale" as const, sourceId: l.documentId, sourceLineId: l.id, reference: l.number,
    })),
    { check: { user } },
  );
}

/* ───────────────────────────── purchase documents ───────────────────────────── */

/** Whether validating a purchase document of this type moves stock (with the current settings). */
export function purchaseMovesStock(type: PurchaseDocumentEvent["type"], ext: Record<string, unknown>, tx: Tx = db): boolean {
  if (type === "receipt") return true;
  if (type === "invoice") return stockSettings(tx).supplierInvoiceMovesStock;
  if (type === "credit_note") return (ext?.stock as { restock?: boolean } | undefined)?.restock !== false;
  return false;
}

/**
 * Receipts bring goods in at their actual cost (net HT + FODEC per unit) and update the CMP;
 * supplier invoices do the same for what no receipt of the chain brought in; supplier credit
 * notes send goods back (unless "retour de marchandise" was unticked).
 */
export function onPurchaseDocumentValidated(tx: Tx, doc: PurchaseDocumentEvent, user: AuthUser | null, issues: Issue[]) {
  if (!purchaseMovesStock(doc.type, doc.ext, tx)) return;
  const lines = tx
    .select({
      id: purchaseDocumentLines.id, variantId: purchaseDocumentLines.variantId, quantity: purchaseDocumentLines.quantity, sourceLineId: purchaseDocumentLines.sourceLineId,
      net: purchaseDocumentLines.net, fodecAmount: purchaseDocumentLines.fodecAmount,
    })
    .from(purchaseDocumentLines)
    .innerJoin(variants, eq(variants.id, purchaseDocumentLines.variantId))
    .innerJoin(products, eq(products.id, variants.productId))
    .where(and(eq(purchaseDocumentLines.documentId, doc.id), eq(products.type, "stock")))
    .orderBy(asc(purchaseDocumentLines.position))
    .all();
  if (!lines.length) return;
  const warehouseId = warehouseForDocument(tx, doc.ext);
  const base = { date: doc.date, warehouseId, sourceType: "purchases" as const, sourceId: doc.id, reference: doc.number, userId: user?.id ?? null };

  if (doc.type === "credit_note") {
    const sent = new Set<number>();
    for (const l of lines) {
      const qty = quantityToReturn(tx, "purchases", l);
      if (qty <= 0) continue;
      postMovements(tx, [{ ...base, variantId: l.variantId!, quantity: -qty, kind: "purchase_return", sourceLineId: l.id }]);
      sent.add(l.variantId!);
    }
    reportShortages(tx, [...sent].map((v) => [v, warehouseId]), user, issues);
    for (const v of sent) recomputeAverageCost(tx, v);
    return;
  }
  const received = new Set<number>();
  for (const l of lines) {
    const qty = quantityToMove(tx, "purchases", l);
    if (qty <= 0) continue;
    const unitCost = l.quantity ? Math.round(((l.net + l.fodecAmount) * 1000) / l.quantity) : 0;
    postMovements(tx, [{ ...base, variantId: l.variantId!, quantity: qty, kind: "receipt", sourceLineId: l.id, unitCost: unitCost || null }]);
    received.add(l.variantId!);
  }
  if (received.size) warehouseIssues(tx, "purchases", doc, issues);
  for (const v of received) recomputeAverageCost(tx, v);
}

/**
 * The supplier's invoice has the last word on the price, once its price corrections (avoirs) are taken off:
 * the goods it covers are valued at it, and the CMP is rebuilt. Called when an invoice, a receipt or an
 * avoir is validated or cancelled (the receipt's own price then comes back).
 */
export function repriceReceipts(tx: Tx, documentId: number) {
  const { lines, docs } = CHAINS.purchases;
  const roots = new Set(tx.all<{ id: number }>(sql`select id from ${lines} where document_id = ${documentId} and variant_id is not null and source_line_id is not null`).map((l) => chainRoot(tx, "purchases", l.id).id));
  const touched = new Set<number>();
  for (const root of roots) {
    const rows = tx.all<{ id: number; type: string; source: number | null; variantId: number; quantity: number; kept: number; value: number; moved: number }>(sql`
      with recursive tree(id) as (
        select ${root}
        union all
        select l.id from ${lines} l join tree t on l.source_line_id = t.id
      )
      select l.id, d.type, l.source_line_id as source, l.variant_id as variantId, l.quantity, ${sql.raw(keptQuantity("purchases", "l.id"))} as kept, l.net + l.fodec_amount as value,
        (select coalesce(sum(m.quantity), 0) from stock_movements m where m.source_type = 'purchases' and m.source_line_id = l.id and m.kind in ('receipt', 'receipt_cancel')) as moved
      from ${lines} l join ${docs} d on d.id = l.document_id
      where l.id in (select id from tree) and d.status = 'validated' and d.type in ('receipt', 'invoice') and l.variant_id is not null and l.quantity > 0
      order by d.id, l.id`).map((r) => ({ ...r, cost: ((r.value - (r.type === "invoice" ? priceCorrections(tx, "purchases", r.id) : 0)) * 1000) / r.quantity }));
    // units an invoice covers without having brought them in itself; those credited and invoiced again are covered by the new one
    const invoices = rows.filter((r) => r.type === "invoice" && r.cost > 0).map((r) => ({ ...r, left: Math.max(0, r.quantity - r.kept - r.moved) }));
    for (const r of rows.filter((x) => x.moved > 0)) {
      const direct = r.type === "invoice";
      if (direct && r.value <= 0) continue;
      const self = direct ? Math.min(r.moved, r.quantity - r.kept) : 0;
      let left = r.moved - self;
      let value = self * r.cost;
      // the invoices of this receipt first, then those made straight from the order
      for (const inv of [...invoices.filter((x) => x.source === r.id), ...invoices.filter((x) => x.source !== r.id && !rows.some((y) => y.type === "receipt" && y.id === x.source))]) {
        if (inv.id === r.id) continue;
        const n = Math.min(left, inv.left);
        if (n <= 0) continue;
        value += n * inv.cost;
        inv.left -= n;
        left -= n;
      }
      // received without a price: what is not invoiced yet is worth what was invoiced, or nothing is known
      const priced = r.cost ? r.moved : r.moved - left;
      const unitCost = priced ? Math.round((value + (r.cost ? left * r.cost : 0)) / priced) || null : null;
      const changed = tx.run(sql`update stock_movements set unit_cost = ${unitCost} where source_type = 'purchases' and source_line_id = ${r.id} and kind = 'receipt' and unit_cost is not ${unitCost}`).changes;
      if (changed) touched.add(r.variantId);
    }
  }
  for (const v of touched) recomputeAverageCost(tx, v);
}

/** Cancelling a purchase document reverses its movements and rebuilds the CMP without them. */
export function onPurchaseDocumentCancelled(tx: Tx, doc: PurchaseDocumentEvent, user: AuthUser | null) {
  const moved = tx
    .select()
    .from(stockMovements)
    .where(and(eq(stockMovements.sourceType, "purchases"), eq(stockMovements.sourceId, doc.id), inArray(stockMovements.kind, ["receipt", "purchase_return"])))
    .all();
  const base = { date: doc.date, sourceType: "purchases" as const, userId: user?.id ?? null };
  // what a credit note already sent back (invoice made from the order, beside this receipt) doesn't leave twice
  const held = new Map<number, number>();
  const leaving = (m: (typeof moved)[number]) => {
    if (m.kind !== "receipt" || !m.sourceLineId) return m.quantity;
    const root = chainRoot(tx, "purchases", m.sourceLineId).id;
    const left = held.get(root) ?? stillOut(tx, "purchases", m.sourceLineId);
    const quantity = Math.max(0, Math.min(m.quantity, left));
    held.set(root, left - quantity);
    return quantity;
  };
  const back = moved.map((m) => ({
    ...base, variantId: m.variantId, warehouseId: m.warehouseId, quantity: -leaving(m),
    kind: m.kind === "receipt" ? ("receipt_cancel" as const) : ("purchase_return_cancel" as const),
    sourceId: doc.id, sourceLineId: m.sourceLineId, reference: doc.number, unitCost: m.unitCost,
  }));
  postMovements(tx, back);
  const kept = doc.type === "credit_note" ? [] : takeOver(tx, "purchases", doc.id);
  postMovements(
    tx,
    kept.map((l) => ({
      ...base, variantId: l.variantId!, warehouseId: warehouseForDocument(tx, parseExt(l.ext)), quantity: l.take,
      kind: "receipt" as const, sourceId: l.documentId, sourceLineId: l.id, reference: l.number, unitCost: Math.round((l.cost * 1000) / l.quantity) || null,
    })),
  );
  // checked once both are posted: goods that stay in are not missing
  reportShortages(tx, back.filter((m) => m.quantity < 0).map((m) => [m.variantId, m.warehouseId]), user);
  for (const variantId of new Set([...moved, ...kept].map((m) => m.variantId!))) recomputeAverageCost(tx, variantId);
}

/* ───────────────────────────── reservations ───────────────────────────── */

/**
 * Quantities promised on validated orders (bons de commande) and not yet delivered or invoiced,
 * per "variantId:warehouseId". Empty when the sales module is disabled.
 */
export function reservedQuantities(tx: Tx = db, variantIds?: number[]): Map<string, number> {
  if (!isModuleEnabled("sales") || (variantIds && !variantIds.length)) return new Map();
  const def = (() => {
    try {
      return defaultWarehouseId(tx);
    } catch {
      return 0;
    }
  })();
  const filter = variantIds ? sql`and l.variant_id in (${sql.join(variantIds.map((v) => sql`${v}`), sql`, `)})` : sql``;
  const rows = tx.all<{ variantId: number; warehouseId: number; qty: number }>(sql`
    select l.variant_id as variantId,
           ${documentWarehouseSql(def)} as warehouseId,
           sum(${openQuantitySql("sales")}) as qty
    from sales_document_lines l join sales_documents d on d.id = l.document_id
    where d.type = 'order' and d.status = 'validated' and l.variant_id is not null ${filter}
    group by 1, 2`);
  return new Map(rows.filter((r) => r.qty > 0).map((r) => [`${r.variantId}:${r.warehouseId}`, r.qty]));
}

/** Sum of reservations of a variant, in one warehouse or all of them. */
export function reservedFor(map: Map<string, number>, variantId: number, warehouseId?: number | null): number {
  if (warehouseId) return map.get(`${variantId}:${warehouseId}`) ?? 0;
  let n = 0;
  for (const [k, q] of map) if (k.startsWith(`${variantId}:`)) n += q;
  return n;
}

/* ───────────────────────────── operations ───────────────────────────── */

function assertWarehouse(tx: Tx, id: number | null | undefined, field: string) {
  const w = id ? tx.select().from(warehouses).where(eq(warehouses.id, id)).get() : undefined;
  if (!w) throw validationError({ [field]: "Dépôt introuvable." });
  if (!w.isActive) throw validationError({ [field]: "Ce dépôt est désactivé." });
  return w;
}

export function writeOperation(tx: Tx, input: OperationInput, userId: number | null, existingId?: number): number {
  assertWarehouse(tx, input.warehouseId, "warehouseId");
  if (input.type === "transfer") {
    assertWarehouse(tx, input.targetWarehouseId, "targetWarehouseId");
    if (input.targetWarehouseId === input.warehouseId) throw validationError({ targetWarehouseId: "Choisissez un autre dépôt que le dépôt d'origine." });
  }
  // counts: the same article scanned on several lines is one counted quantity
  let lines: { variantId: number; quantity: number; countedAfter?: number }[] = input.lines.map(({ variantId, quantity }) => ({ variantId, quantity }));
  if (input.type === "count") {
    // a quantity saved before and left as it was keeps the moment it was counted
    const saved = existingId
      ? new Map(tx.select().from(stockOperationLines).where(eq(stockOperationLines.operationId, existingId)).all().map((l) => [l.variantId, l]))
      : new Map<number, never>();
    const merged = new Map<number, { quantity: number; ago: number | null }>();
    for (const l of input.lines) {
      const m = merged.get(l.variantId);
      const agos = [m?.ago, l.countedAgo].filter((x) => x != null);
      merged.set(l.variantId, { quantity: (m?.quantity ?? 0) + l.quantity, ago: agos.length ? Math.min(...agos) : null });
    }
    lines = [...merged].map(([variantId, { quantity, ago }]) => {
      const before = saved.get(variantId);
      const kept = ago == null && before?.quantity === quantity ? before.countedAfter : null;
      return { variantId, quantity, countedAfter: kept ?? lastMovement(tx, ago ?? 0) };
    });
  }
  lines.forEach((l, i) => {
    const v = tx.select({ type: products.type }).from(variants).innerJoin(products, eq(products.id, variants.productId)).where(eq(variants.id, l.variantId)).get();
    if (!v) throw validationError({ [`lines.${i}.variantId`]: "Article introuvable." });
    if (v.type !== "stock") throw validationError({ [`lines.${i}.variantId`]: "Cet article n'est pas géré en stock (service ou consommable)." });
    if (input.type === "adjustment" && l.quantity === 0) throw validationError({ [`lines.${i}.quantity`]: "Indiquez une variation (+ ou −)." });
    if (input.type === "transfer" && l.quantity <= 0) throw validationError({ [`lines.${i}.quantity`]: "Quantité positive requise." });
    if (input.type === "count" && l.quantity < 0) throw validationError({ [`lines.${i}.quantity`]: "Quantité comptée positive ou nulle." });
  });

  const row = {
    type: input.type, date: input.date, warehouseId: input.warehouseId,
    targetWarehouseId: input.type === "transfer" ? input.targetWarehouseId ?? null : null,
    reason: input.reason, notes: input.notes, fullCount: input.type === "count" ? input.fullCount : false,
  };
  let id: number;
  if (existingId) {
    const cur = tx.select({ status: stockOperations.status, type: stockOperations.type, updatedAt: stockOperations.updatedAt }).from(stockOperations).where(eq(stockOperations.id, existingId)).get();
    if (!cur) throw notFound("Opération introuvable.");
    if (cur.status !== "draft") throw conflict("Une opération validée ne peut plus être modifiée : faites un ajustement.");
    if (cur.type !== input.type) throw conflict("Le type d'une opération ne peut pas être changé.");
    assertFresh(tx, "stock.operation", existingId, cur.updatedAt, input.updatedAt);
    tx.update(stockOperations).set({ ...row, updatedAt: nextVersion(cur.updatedAt) }).where(eq(stockOperations.id, existingId)).run();
    tx.delete(stockOperationLines).where(eq(stockOperationLines.operationId, existingId)).run();
    id = existingId;
  } else {
    id = tx.insert(stockOperations).values({ ...row, createdBy: userId }).returning({ id: stockOperations.id }).get().id;
  }
  if (lines.length) {
    tx.insert(stockOperationLines).values(lines.map((l, i) => ({ operationId: id, position: i, variantId: l.variantId, quantity: l.quantity, countedAfter: l.countedAfter }))).run();
  }
  return id;
}

/** Posts the operation's movements and gives it its number. */
export function validateOperation(tx: Tx, id: number, user: AuthUser | null, sentVersion?: string | null, issues?: Issue[]): string {
  const op = tx.select().from(stockOperations).where(eq(stockOperations.id, id)).get();
  if (!op) throw notFound("Opération introuvable.");
  if (op.status !== "draft") throw conflict("Cette opération est déjà validée.");
  assertFresh(tx, "stock.operation", id, op.updatedAt, sentVersion);
  assertPostingDate(op.date, tx);
  const lines = tx.select().from(stockOperationLines).where(eq(stockOperationLines.operationId, id)).orderBy(asc(stockOperationLines.position)).all();
  if (!lines.length && !(op.type === "count" && op.fullCount)) throw conflict("Ajoutez au moins une ligne avant de valider.");
  assertWarehouse(tx, op.warehouseId, "warehouseId");
  if (op.type === "transfer") assertWarehouse(tx, op.targetWarehouseId, "targetWarehouseId");

  const year = op.date.slice(0, 4);
  const number = `${OPERATION_LABELS[op.type].prefix}${year.slice(2)}-${String(nextSequence(`stock.${op.type}.${year}`, tx)).padStart(5, "0")}`;
  const base = { date: op.date, sourceType: "operation" as const, sourceId: op.id, reference: number, userId: user?.id ?? null };

  if (op.type === "adjustment") {
    postMovements(tx, lines.map((l) => ({ ...base, warehouseId: op.warehouseId, variantId: l.variantId, quantity: l.quantity, kind: "adjustment" as const, sourceLineId: l.id })), { check: { user, issues } });
  } else if (op.type === "transfer") {
    postMovements(
      tx,
      lines.flatMap((l) => [
        { ...base, warehouseId: op.warehouseId, variantId: l.variantId, quantity: -l.quantity, kind: "transfer_out" as const, sourceLineId: l.id },
        { ...base, warehouseId: op.targetWarehouseId!, variantId: l.variantId, quantity: l.quantity, kind: "transfer_in" as const, sourceLineId: l.id },
      ]),
      { check: { user, issues } },
    );
  } else {
    // count: record what the system expected when the article was counted, and post that difference.
    // Sales and receipts made since then stand.
    const start = lines.length ? Math.min(...lines.map((l) => l.countedAfter ?? lastMovement(tx))) : lastMovement(tx);
    for (const l of lines) {
      const expected = l.countedAfter == null ? levelOf(tx, l.variantId, op.warehouseId) : levelAfter(tx, l.variantId, op.warehouseId, l.countedAfter);
      tx.update(stockOperationLines).set({ expectedQty: expected }).where(eq(stockOperationLines.id, l.id)).run();
      postMovements(tx, [{ ...base, warehouseId: op.warehouseId, variantId: l.variantId, quantity: l.quantity - expected, kind: "count", sourceLineId: l.id }]);
    }
    if (op.fullCount) {
      const counted = new Set(lines.map((l) => l.variantId));
      const others = tx
        .select({ variantId: stockLevels.variantId, quantity: stockLevels.quantity })
        .from(stockLevels)
        .where(and(eq(stockLevels.warehouseId, op.warehouseId), sql`${stockLevels.quantity} <> 0`))
        .all()
        .filter((r) => !counted.has(r.variantId))
        // not counted = not found; but what came in since the count started was not there to be counted
        .map((r) => {
          const atStart = levelAfter(tx, r.variantId, op.warehouseId, start);
          return { ...r, quantity: r.quantity < 0 ? r.quantity : atStart > 0 ? Math.min(atStart, r.quantity) : atStart };
        })
        .filter((r) => r.quantity);
      let pos = lines.length;
      for (const r of others) {
        const lineId = tx
          .insert(stockOperationLines)
          .values({ operationId: op.id, position: pos++, variantId: r.variantId, quantity: 0, expectedQty: r.quantity })
          .returning({ id: stockOperationLines.id })
          .get().id;
        postMovements(tx, [{ ...base, warehouseId: op.warehouseId, variantId: r.variantId, quantity: -r.quantity, kind: "count", sourceLineId: lineId }]);
      }
    }
  }
  tx.update(stockOperations).set({ status: "validated", number, validatedAt: new Date(), validatedBy: user?.id ?? null }).where(eq(stockOperations.id, id)).run();
  return number;
}

export function loadOperation(id: number, tx: Tx = db) {
  const op = tx.select().from(stockOperations).where(eq(stockOperations.id, id)).get();
  if (!op) return null;
  const lines = tx
    .select({
      id: stockOperationLines.id, variantId: stockOperationLines.variantId, quantity: stockOperationLines.quantity, expectedQty: stockOperationLines.expectedQty,
      countedAfter: stockOperationLines.countedAfter, sku: variants.sku, productName: products.name, variantName: variants.name, hasVariants: products.hasVariants, unit: units.symbol,
    })
    .from(stockOperationLines)
    .innerJoin(variants, eq(variants.id, stockOperationLines.variantId))
    .innerJoin(products, eq(products.id, variants.productId))
    .leftJoin(units, eq(units.id, products.unitId))
    .where(eq(stockOperationLines.operationId, id))
    .orderBy(asc(stockOperationLines.position))
    .all();
  const nameOf = (uid: number | null) => (uid ? tx.select({ name: users.name }).from(users).where(eq(users.id, uid)).get()?.name ?? null : null);
  const whName = (wid: number | null) => (wid ? tx.select({ name: warehouses.name }).from(warehouses).where(eq(warehouses.id, wid)).get()?.name ?? null : null);
  return {
    ...op,
    warehouseName: whName(op.warehouseId),
    targetWarehouseName: whName(op.targetWarehouseId),
    createdByName: nameOf(op.createdBy),
    validatedByName: nameOf(op.validatedBy),
    lines: lines.map(({ productName, variantName, hasVariants, countedAfter, ...l }) => ({
      ...l,
      expectedQty: op.status === "draft" && countedAfter != null ? levelAfter(tx, l.variantId, op.warehouseId, countedAfter) : l.expectedQty,
      label: hasVariants && variantName ? `${productName} — ${variantName}` : productName,
      // drafts show live quantities; validated counts keep what was expected then
      currentQty: op.status === "draft" ? levelOf(tx, l.variantId, op.warehouseId) : null,
    })),
  };
}
