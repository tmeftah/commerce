import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { formatQty, type DocumentType } from "@app/shared";
import { users } from "../../core/schema";
import { getSetting, nextSequence } from "../../core/services";
import { db, type Tx } from "../../db/client";
import { conflict, notFound, validationError } from "../../lib/errors";
import { isModuleEnabled, type PurchaseDocumentEvent, type SalesDocumentEvent } from "../hooks";
import { products, units, variants } from "../products/schema";
import { bestCost } from "../products/service";
import { salesDocumentLines } from "../sales/schema";
import type { AuthUser } from "../types";
import { purchaseDocumentLines } from "../purchases/schema";
import { stockCosts, stockLevels, stockMovements, stockOperationLines, stockOperations, warehouses, type MovementKind } from "./schema";
import type { OperationInput } from "./validation";

/* ───────────────────────────── settings ───────────────────────────── */

export interface StockSettings {
  /** When false, validating a document that would make a quantity negative is refused. */
  allowNegative: boolean;
  /** Invoices that do not come from a delivery note take the goods out of stock. */
  invoiceMovesStock: boolean;
  /** Supplier invoices that do not come from a receipt bring the goods into stock. */
  supplierInvoiceMovesStock: boolean;
}
export const DEFAULT_STOCK_SETTINGS: StockSettings = { allowNegative: true, invoiceMovesStock: true, supplierInvoiceMovesStock: true };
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
  if (!w) throw conflict("Aucun dépôt actif : créez-en un dans Paramètres → Stock.");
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
  /** Actual unit cost (receipts); defaults to the article's current cost. */
  unitCost?: number | null;
}

/** Current unit cost of an article: weighted average cost, else the reference supplier cost. */
export function currentCost(tx: Tx, variantId: number, productId?: number): number | null {
  const avg = tx.select({ c: stockCosts.avgCost }).from(stockCosts).where(eq(stockCosts.variantId, variantId)).get()?.c;
  if (avg != null) return avg;
  const pid = productId ?? tx.select({ p: variants.productId }).from(variants).where(eq(variants.id, variantId)).get()?.p;
  return pid ? bestCost(variantId, pid, tx) : null;
}

/** CMP after receiving `qty` at `unitCost`: (stock × CMP + qty × cost) / (stock + qty). */
function updateAverageCost(tx: Tx, variantId: number, qty: number, unitCost: number) {
  if (qty <= 0) return;
  const onHand = Math.max(0, tx.select({ q: sql<number>`coalesce(sum(${stockLevels.quantity}), 0)` }).from(stockLevels).where(eq(stockLevels.variantId, variantId)).get()!.q);
  const prev = currentCost(tx, variantId) ?? unitCost;
  const avg = onHand + qty > 0 ? Math.round((onHand * prev + qty * unitCost) / (onHand + qty)) : unitCost;
  tx.insert(stockCosts)
    .values({ variantId, avgCost: avg })
    .onConflictDoUpdate({ target: stockCosts.variantId, set: { avgCost: avg, updatedAt: new Date() } })
    .run();
}

export function levelOf(tx: Tx, variantId: number, warehouseId: number): number {
  return tx.select({ q: stockLevels.quantity }).from(stockLevels).where(and(eq(stockLevels.variantId, variantId), eq(stockLevels.warehouseId, warehouseId))).get()?.q ?? 0;
}

function variantLabel(tx: Tx, variantId: number): string {
  const v = tx.select({ sku: variants.sku, name: products.name, vname: variants.name }).from(variants).innerJoin(products, eq(products.id, variants.productId)).where(eq(variants.id, variantId)).get();
  return v ? `${v.sku} (${v.name}${v.vname ? ` — ${v.vname}` : ""})` : `#${variantId}`;
}

/**
 * The only way quantities change: appends movements and updates the cached levels.
 * With `checkNegative`, refuses (when the settings forbid negative stock) if an outgoing
 * movement leaves a level below zero.
 */
export function postMovements(tx: Tx, moves: MovementInput[], opts: { checkNegative?: boolean } = {}) {
  const touched = new Set<string>();
  for (const m of moves) {
    if (!m.quantity) continue;
    const productId = tx.select({ p: variants.productId }).from(variants).where(eq(variants.id, m.variantId)).get()?.p;
    if (!productId) throw notFound("Article introuvable.");
    tx.insert(stockMovements).values({ ...m, unitCost: m.unitCost ?? currentCost(tx, m.variantId, productId) }).run();
    tx.insert(stockLevels)
      .values({ variantId: m.variantId, warehouseId: m.warehouseId, quantity: m.quantity })
      .onConflictDoUpdate({ target: [stockLevels.variantId, stockLevels.warehouseId], set: { quantity: sql`${stockLevels.quantity} + ${m.quantity}` } })
      .run();
    if (m.quantity < 0) touched.add(`${m.variantId}:${m.warehouseId}`);
  }
  if (opts.checkNegative && touched.size && !stockSettings(tx).allowNegative) {
    const short = [...touched]
      .map((k) => k.split(":").map(Number))
      .filter(([v, w]) => levelOf(tx, v, w) < 0)
      .map(([v, w]) => `${variantLabel(tx, v)} : il manque ${formatQty(-levelOf(tx, v, w))}`);
    if (short.length) throw conflict(`Stock insuffisant — ${short.slice(0, 5).join(" · ")}${short.length > 5 ? ` · et ${short.length - 5} autre(s)` : ""}.`);
  }
}

/* ───────────────────────────── sales documents ───────────────────────────── */

/**
 * Quantity already taken out of stock for a line and everything derived from it
 * (sales and their cancellations, through the whole document chain).
 */
function movedUnder(tx: Tx, lineId: number): number {
  const r = tx.get<{ q: number }>(sql`
    with recursive tree(id) as (
      select ${lineId}
      union all
      select l.id from sales_document_lines l join tree t on l.source_line_id = t.id
    )
    select coalesce(-sum(m.quantity), 0) as q from stock_movements m
    where m.source_type = 'sales' and m.kind in ('sale', 'sale_cancel') and m.source_line_id in (select id from tree)`);
  return r?.q ?? 0;
}

/** Top of a line's transformation chain (devis line of a BL line, for instance). */
function rootLine(tx: Tx, line: { id: number; quantity: number; sourceLineId: number | null }) {
  let cur = line;
  for (let guard = 0; cur.sourceLineId && guard < 20; guard++) {
    const parent = tx
      .select({ id: salesDocumentLines.id, quantity: salesDocumentLines.quantity, sourceLineId: salesDocumentLines.sourceLineId })
      .from(salesDocumentLines)
      .where(eq(salesDocumentLines.id, cur.sourceLineId))
      .get();
    if (!parent) break;
    cur = parent;
  }
  return cur;
}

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
 * credit notes bring them back unless "retour en stock" was unticked.
 * Each unit of a line leaves the stock once, whichever of BL or facture comes first: the
 * quantity is capped by what is left on the top of the line's chain.
 */
export function onSalesDocumentValidated(tx: Tx, doc: SalesDocumentEvent, user: AuthUser | null) {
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
    postMovements(tx, lines.map((l) => ({ ...base, variantId: l.variantId!, quantity: Math.abs(l.quantity), kind: "return" as const, sourceLineId: l.id })));
    return;
  }
  for (const l of lines) {
    const root = rootLine(tx, l);
    const left = root.id === l.id ? l.quantity : Math.max(0, root.quantity - movedUnder(tx, root.id));
    const qty = Math.min(l.quantity, left);
    // posted one by one so the next line of the same chain sees it
    if (qty > 0) postMovements(tx, [{ ...base, variantId: l.variantId!, quantity: -qty, kind: "sale", sourceLineId: l.id }]);
  }
  checkNegativeForDocument(tx, doc.id);
}

function checkNegativeForDocument(tx: Tx, docId: number) {
  if (stockSettings(tx).allowNegative) return;
  const rows = tx
    .select({ variantId: stockMovements.variantId, warehouseId: stockMovements.warehouseId })
    .from(stockMovements)
    .where(and(eq(stockMovements.sourceType, "sales"), eq(stockMovements.sourceId, docId), eq(stockMovements.kind, "sale")))
    .all();
  const short = rows.filter((r) => levelOf(tx, r.variantId, r.warehouseId) < 0).map((r) => `${variantLabel(tx, r.variantId)} : il manque ${formatQty(-levelOf(tx, r.variantId, r.warehouseId))}`);
  if (short.length) throw conflict(`Stock insuffisant — ${short.slice(0, 5).join(" · ")}${short.length > 5 ? ` · et ${short.length - 5} autre(s)` : ""}.`);
}

/** Cancelling a document reverses whatever it moved. */
export function onSalesDocumentCancelled(tx: Tx, doc: SalesDocumentEvent, user: AuthUser | null) {
  const moved = tx
    .select()
    .from(stockMovements)
    .where(and(eq(stockMovements.sourceType, "sales"), eq(stockMovements.sourceId, doc.id), inArray(stockMovements.kind, ["sale", "return"])))
    .all();
  postMovements(
    tx,
    moved.map((m) => ({
      date: doc.date, variantId: m.variantId, warehouseId: m.warehouseId, quantity: -m.quantity,
      kind: m.kind === "sale" ? ("sale_cancel" as const) : ("return_cancel" as const),
      sourceType: "sales" as const, sourceId: doc.id, sourceLineId: m.sourceLineId, reference: doc.number, userId: user?.id ?? null,
    })),
    { checkNegative: true },
  );
}

/* ───────────────────────────── purchase documents ───────────────────────────── */

/** Quantity already brought in for a purchase line and everything derived from it. */
function receivedUnder(tx: Tx, lineId: number): number {
  const r = tx.get<{ q: number }>(sql`
    with recursive tree(id) as (
      select ${lineId}
      union all
      select l.id from purchase_document_lines l join tree t on l.source_line_id = t.id
    )
    select coalesce(sum(m.quantity), 0) as q from stock_movements m
    where m.source_type = 'purchases' and m.kind in ('receipt', 'receipt_cancel') and m.source_line_id in (select id from tree)`);
  return r?.q ?? 0;
}

function purchaseRoot(tx: Tx, line: { id: number; quantity: number; sourceLineId: number | null }) {
  let cur = line;
  for (let guard = 0; cur.sourceLineId && guard < 20; guard++) {
    const parent = tx
      .select({ id: purchaseDocumentLines.id, quantity: purchaseDocumentLines.quantity, sourceLineId: purchaseDocumentLines.sourceLineId })
      .from(purchaseDocumentLines)
      .where(eq(purchaseDocumentLines.id, cur.sourceLineId))
      .get();
    if (!parent) break;
    cur = parent;
  }
  return cur;
}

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
export function onPurchaseDocumentValidated(tx: Tx, doc: PurchaseDocumentEvent, user: AuthUser | null) {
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
    postMovements(tx, lines.map((l) => ({ ...base, variantId: l.variantId!, quantity: -Math.abs(l.quantity), kind: "purchase_return" as const, sourceLineId: l.id })), { checkNegative: true });
    return;
  }
  for (const l of lines) {
    const root = purchaseRoot(tx, l);
    const left = root.id === l.id ? l.quantity : Math.max(0, root.quantity - receivedUnder(tx, root.id));
    const qty = Math.min(l.quantity, left);
    if (qty <= 0) continue;
    const unitCost = l.quantity ? Math.round(((l.net + l.fodecAmount) * 1000) / l.quantity) : 0;
    updateAverageCost(tx, l.variantId!, qty, unitCost);
    postMovements(tx, [{ ...base, variantId: l.variantId!, quantity: qty, kind: "receipt", sourceLineId: l.id, unitCost }]);
  }
}

/** Cancelling a purchase document reverses its movements (the CMP is not recomputed). */
export function onPurchaseDocumentCancelled(tx: Tx, doc: PurchaseDocumentEvent, user: AuthUser | null) {
  const moved = tx
    .select()
    .from(stockMovements)
    .where(and(eq(stockMovements.sourceType, "purchases"), eq(stockMovements.sourceId, doc.id), inArray(stockMovements.kind, ["receipt", "purchase_return"])))
    .all();
  postMovements(
    tx,
    moved.map((m) => ({
      date: doc.date, variantId: m.variantId, warehouseId: m.warehouseId, quantity: -m.quantity,
      kind: m.kind === "receipt" ? ("receipt_cancel" as const) : ("purchase_return_cancel" as const),
      sourceType: "purchases" as const, sourceId: doc.id, sourceLineId: m.sourceLineId, reference: doc.number, userId: user?.id ?? null, unitCost: m.unitCost,
    })),
    { checkNegative: true },
  );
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
           coalesce(json_extract(d.ext, '$.stock.warehouseId'), ${def}) as warehouseId,
           sum(max(0, l.quantity - coalesce((
             select sum(c.quantity) from sales_document_lines c join sales_documents cd on cd.id = c.document_id
             where c.source_line_id = l.id and cd.type in ('delivery', 'invoice') and cd.status <> 'cancelled'
           ), 0))) as qty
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
  let lines = input.lines;
  if (input.type === "count") {
    const merged = new Map<number, number>();
    for (const l of lines) merged.set(l.variantId, (merged.get(l.variantId) ?? 0) + l.quantity);
    lines = [...merged].map(([variantId, quantity]) => ({ variantId, quantity }));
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
    const cur = tx.select({ status: stockOperations.status, type: stockOperations.type }).from(stockOperations).where(eq(stockOperations.id, existingId)).get();
    if (!cur) throw notFound("Opération introuvable.");
    if (cur.status !== "draft") throw conflict("Une opération validée ne peut plus être modifiée : faites un ajustement.");
    if (cur.type !== input.type) throw conflict("Le type d'une opération ne peut pas être changé.");
    tx.update(stockOperations).set(row).where(eq(stockOperations.id, existingId)).run();
    tx.delete(stockOperationLines).where(eq(stockOperationLines.operationId, existingId)).run();
    id = existingId;
  } else {
    id = tx.insert(stockOperations).values({ ...row, createdBy: userId }).returning({ id: stockOperations.id }).get().id;
  }
  if (lines.length) {
    tx.insert(stockOperationLines).values(lines.map((l, i) => ({ operationId: id, position: i, variantId: l.variantId, quantity: l.quantity }))).run();
  }
  return id;
}

/** Posts the operation's movements and gives it its number. */
export function validateOperation(tx: Tx, id: number, user: AuthUser | null): string {
  const op = tx.select().from(stockOperations).where(eq(stockOperations.id, id)).get();
  if (!op) throw notFound("Opération introuvable.");
  if (op.status !== "draft") throw conflict("Cette opération est déjà validée.");
  const lines = tx.select().from(stockOperationLines).where(eq(stockOperationLines.operationId, id)).orderBy(asc(stockOperationLines.position)).all();
  if (!lines.length && !(op.type === "count" && op.fullCount)) throw conflict("Ajoutez au moins une ligne avant de valider.");
  assertWarehouse(tx, op.warehouseId, "warehouseId");
  if (op.type === "transfer") assertWarehouse(tx, op.targetWarehouseId, "targetWarehouseId");

  const year = op.date.slice(0, 4);
  const number = `${OPERATION_LABELS[op.type].prefix}${year.slice(2)}-${String(nextSequence(`stock.${op.type}.${year}`, tx)).padStart(5, "0")}`;
  const base = { date: op.date, sourceType: "operation" as const, sourceId: op.id, reference: number, userId: user?.id ?? null };

  if (op.type === "adjustment") {
    postMovements(tx, lines.map((l) => ({ ...base, warehouseId: op.warehouseId, variantId: l.variantId, quantity: l.quantity, kind: "adjustment" as const, sourceLineId: l.id })), { checkNegative: true });
  } else if (op.type === "transfer") {
    postMovements(
      tx,
      lines.flatMap((l) => [
        { ...base, warehouseId: op.warehouseId, variantId: l.variantId, quantity: -l.quantity, kind: "transfer_out" as const, sourceLineId: l.id },
        { ...base, warehouseId: op.targetWarehouseId!, variantId: l.variantId, quantity: l.quantity, kind: "transfer_in" as const, sourceLineId: l.id },
      ]),
      { checkNegative: true },
    );
  } else {
    // count: record what the system expected, post the difference
    for (const l of lines) {
      const expected = levelOf(tx, l.variantId, op.warehouseId);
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
        .filter((r) => !counted.has(r.variantId));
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
      sku: variants.sku, productName: products.name, variantName: variants.name, hasVariants: products.hasVariants, unit: units.symbol,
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
    lines: lines.map(({ productName, variantName, hasVariants, ...l }) => ({
      ...l,
      label: hasVariants && variantName ? `${productName} — ${variantName}` : productName,
      // drafts show live quantities; validated counts keep what was expected then
      currentQty: op.status === "draft" ? levelOf(tx, l.variantId, op.warehouseId) : null,
    })),
  };
}
