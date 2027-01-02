import { and, asc, count, desc, eq, gte, inArray, lte, or, sql, type SQL } from "drizzle-orm";
import { Hono } from "hono";
import { ABC_CLASSES, coverDays, FAST_SALES, normalizeSearch, type AbcClass, formatQty } from "@app/shared";
import { can, requirePerm } from "../../core/auth";
import { users } from "../../core/schema";
import { audit, setSetting } from "../../core/services";
import { db, type Tx } from "../../db/client";
import { crud } from "../../lib/crud";
import { conflict, forbidden, notFound, validationError } from "../../lib/errors";
import { contains } from "../../lib/search";
import { body, idParam, localToday, pageQuery, paged, sentVersion } from "../../lib/http";
import { byLabel, byText, sorting, sortRows } from "../../lib/sort";
import { previewIssues } from "../issues";
import { products, units, variants } from "../products/schema";
import type { ApiModule, AppEnv, AuthUser } from "../types";
import { stockCosts, stockLevels, stockMovements, stockOperationLines, stockOperations, warehouses, MOVEMENT_KINDS, type MovementKind } from "./schema";
import { abcClasses, abcGroups, salesPace } from "./abc";
import { stockFacts, stockStory } from "./ask";
import { stockRadar } from "./radar";
import { seedStock, seedStockDemo } from "./seed";
import {
  DEFAULT_STOCK_SETTINGS, defaultWarehouseId, loadOperation, OPERATION_LABELS, onPurchaseDocumentCancelled, onPurchaseDocumentValidated, repriceReceipts, onSalesDocumentCancelled, onSalesDocumentValidated,
  reservedFor, reservedQuantities, stockSettings, validateOperation, writeOperation, type OperationType,
} from "./service";
import { minQtyInput, operationInput, settingsInput, warehouseInput } from "./validation";

export const SK = {
  levels: "stock.levels.view",
  movements: "stock.movements.view",
  adjust: "stock.adjustments.manage",
  counts: "stock.counts.manage",
  validate: "stock.operations.validate",
  negative: "stock.negative.override",
  warehouses: "stock.warehouses.manage",
  settings: "stock.settings.manage",
};
const COSTS = "products.costs.view";

/** Who may create and edit drafts of an operation type. */
const editPerm = (type: OperationType) => (type === "count" ? SK.counts : SK.adjust);
const canViewOps = (u: AuthUser) => [SK.movements, SK.adjust, SK.counts, SK.validate].some((p) => can(u, p));

/* ───────────────────────────── levels ───────────────────────────── */

/** Weighted average cost when known (after a receipt), else the reference supplier cost. */
const unitCostSql = sql`coalesce(
  (select sc.avg_cost from stock_costs sc where sc.variant_id = v.id),
  (select cast(round(ps.purchase_price * (10000 - ps.discount_bp) / 10000.0) as integer)
   from product_suppliers ps
   where ps.product_id = v.product_id and (ps.variant_id = v.id or ps.variant_id is null) and ps.purchase_price > 0
   order by ps.variant_id is null, ps.is_preferred desc, ps.purchase_price asc limit 1))`;

interface LevelRow {
  variantId: number;
  productId: number;
  sku: string;
  productName: string;
  variantName: string | null;
  hasVariants: number;
  unit: string | null;
  onHand: number;
  minQty: number | null;
  unitCost: number | null;
}

function levelsQuery(q: Record<string, string | undefined>) {
  const wh = Number(q.warehouseId) || null;
  const onHand = wh
    ? sql`coalesce((select sl.quantity from stock_levels sl where sl.variant_id = v.id and sl.warehouse_id = ${wh}), 0)`
    : sql`coalesce((select sum(sl.quantity) from stock_levels sl where sl.variant_id = v.id), 0)`;
  const minQty = wh
    ? sql`(select sl.min_qty from stock_levels sl where sl.variant_id = v.id and sl.warehouse_id = ${wh})`
    : sql`(select sum(sl.min_qty) from stock_levels sl where sl.variant_id = v.id)`;
  const words = normalizeSearch(q.q ?? "").split(" ").filter(Boolean).slice(0, 8);
  const search = words.length ? sql.join(words.map((w) => sql` and v.search like ${"%" + w.replace(/[%_]/g, "") + "%"}`), sql``) : sql``;
  // explicit list of variants (operation editor: live quantities of its lines)
  const ids = (q.ids ?? "").split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 500);
  const only = ids.length ? sql` and v.id in (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})` : sql``;
  const base = sql`
    select v.id as variantId, v.product_id as productId, v.sku as sku, p.name as productName, v.name as variantName,
           p.has_variants as hasVariants, u.symbol as unit, ${onHand} as onHand, ${minQty} as minQty, ${unitCostSql} as unitCost
    from product_variants v
    join products p on p.id = v.product_id
    left join units u on u.id = p.unit_id
    where p.type = 'stock'
      and ((p.is_active = 1 and v.is_active = 1) or exists (select 1 from stock_levels x where x.variant_id = v.id and x.quantity <> 0))
      ${search}${only}`;
  const filter: Record<string, SQL> = {
    low: sql`t.minQty is not null and t.onHand < t.minQty`,
    negative: sql`t.onHand < 0`,
    instock: sql`t.onHand > 0`,
    empty: sql`t.onHand <= 0`,
  };
  const where = Object.hasOwn(filter, q.filter ?? "") ? filter[q.filter!] : sql`1 = 1`;
  return { wh, base, where };
}

const levelsRoutes = new Hono<AppEnv>()
  .get("/", requirePerm(SK.levels), (c) => {
    const user = c.get("user");
    const p = pageQuery(c);
    const { wh, base, where: state } = levelsQuery(c.req.query());
    const today = localToday();
    const classes = abcClasses(today);
    const wanted = c.req.query("abc") ?? "";
    const inClass = (ids: number[]) => sql`(select value from json_each(${JSON.stringify(ids)}))`;
    const where = wanted === "none" ? sql`${state} and t.onHand > 0 and t.variantId not in ${inClass([...classes.keys()])}`
      : ABC_CLASSES.includes(wanted as AbcClass) ? sql`${state} and t.variantId in ${inClass([...classes].filter(([, x]) => x.abc === wanted).map(([id]) => id))}`
      : state;
    const costs = can(user, COSTS);
    const sort = c.req.query("sort");
    // what is worked out below needs every row to be sorted
    const computed = /^-?(reserved|available|abc|cover)$/.test(sort ?? "");
    const order = sorting(sort, {
      sku: byText(sql`t.sku`), label: byText(sql`t.productName`), onHand: sql`t.onHand`, min: sql`t.minQty`,
      ...(costs ? { value: sql`(max(0, t.onHand) * t.unitCost)` } : {}),
    }, [sql`t.productName`, sql`t.sku`]);
    const rows = db.all<LevelRow>(sql`select * from (${base}) t where ${where} order by ${sql.join(order.orderBy, sql`, `)} ${computed ? sql`` : sql`limit ${p.pageSize} offset ${p.offset}`}`);
    const agg = db.get<{ n: number; value: number; low: number }>(
      sql`select count(*) as n, coalesce(sum(case when t.onHand > 0 then t.onHand * coalesce(t.unitCost, 0) else 0 end), 0) / 1000.0 as value,
                 sum(case when t.minQty is not null and t.onHand < t.minQty then 1 else 0 end) as low
          from (${base}) t where ${where}`,
    )!;
    const reserved = reservedQuantities(db, computed ? undefined : rows.map((r) => r.variantId));
    const pace = salesPace(today, wh);
    const items = rows.map((r) => {
      const res = reservedFor(reserved, r.variantId, wh);
      const p = pace.get(r.variantId);
      return {
        variantId: r.variantId, productId: r.productId, sku: r.sku,
        label: r.hasVariants && r.variantName ? `${r.productName} — ${r.variantName}` : r.productName,
        unit: r.unit, onHand: r.onHand, reserved: res, available: r.onHand - res, minQty: r.minQty,
        abc: classes.get(r.variantId)?.abc ?? null, sales: p?.recent ?? 0, fast: (p?.recent ?? 0) >= FAST_SALES, cover: coverDays(r.onHand, p?.sold ?? 0),
        ...(costs ? { unitCost: r.unitCost, value: r.unitCost != null ? Math.round((Math.max(0, r.onHand) * r.unitCost) / 1000) : null } : {}),
      };
    });
    const byStock = sortRows(sort, items, { reserved: (r) => r.reserved, available: (r) => r.available, abc: (r) => (costs ? classes.get(r.variantId)?.rank : r.abc), // the exact order would tell the costs
      cover: (r) => r.cover });
    const page = computed ? byStock.rows.slice(p.offset, p.offset + p.pageSize) : items;
    return c.json({ ...paged(page, agg.n, p, costs ? { value: Math.round(agg.value) } : undefined, [...order.sorts, ...byStock.sorts]), low: agg.low });
  })
  /** The classes above the list: how many articles, their share of the sales, what is missing. */
  .get("/abc", requirePerm(SK.levels), (c) => c.json(abcGroups(localToday(), { costs: can(c.get("user"), COSTS), warehouseId: Number(c.req.query("warehouseId")) || null }).groups))
  .put("/min", requirePerm(SK.adjust), async (c) => {
    const input = await body(c, minQtyInput);
    if (!db.select({ id: variants.id }).from(variants).where(eq(variants.id, input.variantId)).get()) throw notFound("Article introuvable.");
    if (!db.select({ id: warehouses.id }).from(warehouses).where(eq(warehouses.id, input.warehouseId)).get()) throw notFound("Dépôt introuvable.");
    db.insert(stockLevels)
      .values({ variantId: input.variantId, warehouseId: input.warehouseId, quantity: 0, minQty: input.minQty })
      .onConflictDoUpdate({ target: [stockLevels.variantId, stockLevels.warehouseId], set: { minQty: input.minQty } })
      .run();
    const { sku } = db.select({ sku: variants.sku }).from(variants).where(eq(variants.id, input.variantId)).get()!;
    audit(c.get("user"), "update", "stock.min_qty", input.variantId, `${sku} : ${input.minQty == null ? "aucun seuil" : formatQty(input.minQty)}`, input);
    return c.json({ ok: true });
  })
  /** Per-variant, per-warehouse quantities of a product (product page card). */
  .get("/product/:id", requirePerm(SK.levels), (c) => {
    const productId = idParam(c);
    const whs = db.select({ id: warehouses.id, code: warehouses.code, name: warehouses.name, isActive: warehouses.isActive }).from(warehouses).orderBy(desc(warehouses.isDefault), asc(warehouses.name)).all();
    const vs = db.select({ id: variants.id, sku: variants.sku, name: variants.name }).from(variants).where(eq(variants.productId, productId)).orderBy(asc(variants.position), asc(variants.id)).all();
    const levels = vs.length ? db.select().from(stockLevels).where(inArray(stockLevels.variantId, vs.map((v) => v.id))).all() : [];
    const reserved = reservedQuantities(db, vs.map((v) => v.id));
    const usedWh = whs.filter((w) => w.isActive || levels.some((l) => l.warehouseId === w.id && l.quantity !== 0));
    return c.json({
      warehouses: usedWh,
      variants: vs.map((v) => {
        const mine = levels.filter((l) => l.variantId === v.id);
        const onHand = mine.reduce((s, l) => s + l.quantity, 0);
        const res = reservedFor(reserved, v.id);
        return {
          variantId: v.id, sku: v.sku, name: v.name, onHand, reserved: res, available: onHand - res,
          byWarehouse: Object.fromEntries(mine.map((l) => [l.warehouseId, { quantity: l.quantity, minQty: l.minQty }])),
        };
      }),
    });
  });

/* ───────────────────────────── movements ───────────────────────────── */

const movementsRoutes = new Hono<AppEnv>().get("/", requirePerm(SK.movements), (c) => {
  const p = pageQuery(c);
  const q = c.req.query();
  const variantId = Number(q.variantId) || null;
  const warehouseId = Number(q.warehouseId) || null;
  const kinds = (q.kind ?? "").split(",").filter((k): k is MovementKind => (MOVEMENT_KINDS as readonly string[]).includes(k));
  const words = normalizeSearch(p.q).split(" ").filter(Boolean);
  const where = and(
    variantId ? eq(stockMovements.variantId, variantId) : undefined,
    warehouseId ? eq(stockMovements.warehouseId, warehouseId) : undefined,
    kinds.length ? inArray(stockMovements.kind, kinds) : undefined,
    q.from ? gte(stockMovements.date, q.from) : undefined,
    q.to ? lte(stockMovements.date, q.to) : undefined,
    ...words.map((w) => or(contains(variants.search, w), contains(stockMovements.reference, w.toUpperCase()))),
  );
  // running balance, only meaningful for a single article
  const balance = variantId
    ? sql<number>`(select sum(m2.quantity) from stock_movements m2 where m2.variant_id = ${stockMovements.variantId}
        ${warehouseId ? sql`and m2.warehouse_id = ${warehouseId}` : sql``}
        and (m2.date < ${stockMovements.date} or (m2.date = ${stockMovements.date} and m2.id <= ${stockMovements.id})))`
    : sql<null>`null`;
  const order = sorting(q.sort, {
    date: stockMovements.date, kind: stockMovements.kind, ref: byText(stockMovements.reference), article: byText(products.name), wh: byText(warehouses.name), qty: stockMovements.quantity, user: byText(users.name),
  }, [desc(stockMovements.date), desc(stockMovements.id)]);
  const items = db
    .select({
      id: stockMovements.id, date: stockMovements.date, createdAt: stockMovements.createdAt, kind: stockMovements.kind, quantity: stockMovements.quantity,
      variantId: stockMovements.variantId, sku: variants.sku, productName: products.name, variantName: variants.name, hasVariants: products.hasVariants, unit: units.symbol,
      warehouseId: stockMovements.warehouseId, warehouseName: warehouses.name,
      sourceType: stockMovements.sourceType, sourceId: stockMovements.sourceId, reference: stockMovements.reference,
      userName: users.name, balance,
    })
    .from(stockMovements)
    .innerJoin(variants, eq(variants.id, stockMovements.variantId))
    .innerJoin(products, eq(products.id, variants.productId))
    .innerJoin(warehouses, eq(warehouses.id, stockMovements.warehouseId))
    .leftJoin(units, eq(units.id, products.unitId))
    .leftJoin(users, eq(users.id, stockMovements.userId))
    .where(where)
    .orderBy(...order.orderBy)
    .limit(p.pageSize)
    .offset(p.offset)
    .all()
    .map(({ productName, variantName, hasVariants, ...m }) => ({ ...m, label: hasVariants && variantName ? `${productName} — ${variantName}` : productName }));
  const total = db.select({ n: count() }).from(stockMovements).innerJoin(variants, eq(variants.id, stockMovements.variantId)).where(where).get()!.n;
  return c.json(paged(items, total, p, undefined, order.sorts));
});

/* ───────────────────────────── operations ───────────────────────────── */

function getOp(id: number) {
  const op = db.select({ id: stockOperations.id, type: stockOperations.type, status: stockOperations.status, number: stockOperations.number }).from(stockOperations).where(eq(stockOperations.id, id)).get();
  if (!op) throw notFound("Opération introuvable.");
  return op;
}
const opLabel = (type: OperationType, number: string | null, id: number) => `${OPERATION_LABELS[type].one} ${number ?? "brouillon #" + id}`;
const assertEdit = (u: AuthUser, type: OperationType) => {
  if (!can(u, editPerm(type))) throw forbidden();
};

const operationsRoutes = new Hono<AppEnv>()
  .get("/", (c) => {
    const user = c.get("user");
    if (!canViewOps(user)) throw forbidden();
    const p = pageQuery(c);
    const q = c.req.query();
    const types = (q.type ?? "").split(",").filter((t): t is OperationType => t in OPERATION_LABELS);
    const where = and(
      types.length ? inArray(stockOperations.type, types) : undefined,
      q.status === "draft" || q.status === "validated" ? eq(stockOperations.status, q.status) : undefined,
      p.q ? or(contains(stockOperations.number, p.q.toUpperCase()), contains(stockOperations.reason, p.q)) : undefined,
    );
    const lineCount = sql<number>`(select count(*) from stock_operation_lines l where l.operation_id = ${stockOperations.id})`;
    const order = sorting(q.sort, {
      number: stockOperations.number, type: byLabel(stockOperations.type, Object.fromEntries(Object.entries(OPERATION_LABELS).map(([k, l]) => [k, l.one]))), date: stockOperations.date,
      wh: byText(warehouses.name), reason: byText(stockOperations.reason), lines: lineCount, user: byText(users.name),
    }, [desc(stockOperations.date), desc(stockOperations.id)]);
    const items = db
      .select({
        id: stockOperations.id, type: stockOperations.type, status: stockOperations.status, number: stockOperations.number, date: stockOperations.date,
        reason: stockOperations.reason, warehouseName: warehouses.name,
        targetWarehouseName: sql<string | null>`(select name from warehouses w2 where w2.id = ${stockOperations.targetWarehouseId})`,
        lineCount,
        userName: users.name,
      })
      .from(stockOperations)
      .innerJoin(warehouses, eq(warehouses.id, stockOperations.warehouseId))
      .leftJoin(users, eq(users.id, stockOperations.createdBy))
      .where(where)
      .orderBy(...order.orderBy)
      .limit(p.pageSize)
      .offset(p.offset)
      .all();
    const total = db.select({ n: count() }).from(stockOperations).where(where).get()!.n;
    return c.json(paged(items, total, p, undefined, order.sorts));
  })
  .get("/:id", (c) => {
    if (!canViewOps(c.get("user"))) throw forbidden();
    const op = loadOperation(idParam(c));
    if (!op) throw notFound("Opération introuvable.");
    return c.json(op);
  })
  .post("/", async (c) => {
    const user = c.get("user");
    const input = await body(c, operationInput);
    assertEdit(user, input.type);
    const id = db.transaction((tx) => {
      const id = writeOperation(tx, input, user.id);
      audit(user, "create", "stock.operation", id, opLabel(input.type, null, id), undefined, tx);
      return id;
    });
    return c.json(loadOperation(id), 201);
  })
  .put("/:id", async (c) => {
    const user = c.get("user");
    const op = getOp(idParam(c));
    const input = await body(c, operationInput);
    assertEdit(user, op.type);
    db.transaction((tx) => {
      writeOperation(tx, input, user.id, op.id);
      audit(user, "update", "stock.operation", op.id, opLabel(op.type, null, op.id), undefined, tx);
    });
    return c.json(loadOperation(op.id));
  })
  .delete("/:id", (c) => {
    const user = c.get("user");
    const op = getOp(idParam(c));
    assertEdit(user, op.type);
    if (op.status !== "draft") throw conflict("Une opération validée ne peut pas être supprimée.");
    db.delete(stockOperations).where(eq(stockOperations.id, op.id)).run();
    audit(user, "delete", "stock.operation", op.id, opLabel(op.type, null, op.id));
    return c.json({ ok: true });
  })
  .get("/:id/check", requirePerm(SK.validate), (c) => {
    const user = c.get("user");
    const op = getOp(idParam(c));
    return c.json({ issues: previewIssues((tx, issues) => validateOperation(tx, op.id, user, null, issues)) });
  })
  .post("/:id/validate", requirePerm(SK.validate), async (c) => {
    const user = c.get("user");
    const op = getOp(idParam(c));
    const version = await sentVersion(c);
    const number = db.transaction((tx) => {
      const n = validateOperation(tx, op.id, user, version);
      audit(user, "validate", "stock.operation", op.id, opLabel(op.type, n, op.id), undefined, tx);
      return n;
    });
    return c.json({ ...loadOperation(op.id), number });
  });

/* ───────────────────────────── warehouses ───────────────────────────── */

/** Exactly one active default warehouse at all times. */
function fixDefault(tx: Tx, id: number) {
  const w = tx.select().from(warehouses).where(eq(warehouses.id, id)).get()!;
  if (w.isDefault && !w.isActive) throw validationError({ isActive: "Le dépôt par défaut doit rester actif : choisissez d'abord un autre dépôt par défaut." });
  if (w.isDefault) tx.update(warehouses).set({ isDefault: false }).where(sql`${warehouses.id} <> ${id}`).run();
  const hasDefault = tx.select({ id: warehouses.id }).from(warehouses).where(and(eq(warehouses.isDefault, true), eq(warehouses.isActive, true))).get();
  if (!hasDefault) {
    const first = tx.select({ id: warehouses.id }).from(warehouses).where(eq(warehouses.isActive, true)).orderBy(asc(warehouses.id)).limit(1).get();
    if (first) tx.update(warehouses).set({ isDefault: true }).where(eq(warehouses.id, first.id)).run();
  }
}

const warehousesRoutes = new Hono<AppEnv>()
  /** Names only, for pickers (sales documents, filters). */
  .get("/options", (c) =>
    c.json(db.select({ id: warehouses.id, code: warehouses.code, name: warehouses.name, isDefault: warehouses.isDefault }).from(warehouses).where(eq(warehouses.isActive, true)).orderBy(desc(warehouses.isDefault), asc(warehouses.name)).all()),
  )
  .route(
    "/",
    crud({
      table: warehouses,
      entity: "stock.warehouse",
      input: warehouseInput,
      viewPerm: [SK.levels, SK.warehouses],
      managePerm: SK.warehouses,
      searchColumns: [warehouses.code, warehouses.name],
      orderBy: [warehouses.name],
      label: (r) => `${r.code} · ${r.name}`,
      afterWrite: (tx, id) => fixDefault(tx, id),
      beforeDelete: (id) => {
        const n = db.select({ n: count() }).from(stockMovements).where(eq(stockMovements.warehouseId, id)).get()!.n;
        const ops = db.select({ n: count() }).from(stockOperations).where(or(eq(stockOperations.warehouseId, id), eq(stockOperations.targetWarehouseId, id))).get()!.n;
        if (n || ops) throw conflict("Ce dépôt a un historique de stock : désactivez-le plutôt.");
        const w = db.select({ isDefault: warehouses.isDefault }).from(warehouses).where(eq(warehouses.id, id)).get();
        if (w?.isDefault) throw conflict("Choisissez d'abord un autre dépôt par défaut.");
      },
    }),
  );

/* ───────────────────────────── module ───────────────────────────── */

export const stockModule: ApiModule = {
  id: "stock",
  name: "Stock",
  description: "Dépôts, état du stock, mouvements, ajustements, transferts et inventaires.",
  dependsOn: ["products"],
  permissions: [
    { key: SK.levels, label: "Consulter l'état du stock", group: "Stock" },
    { key: SK.movements, label: "Consulter les mouvements et opérations", group: "Stock" },
    { key: SK.adjust, label: "Ajustements, transferts et seuils d'alerte (brouillons)", group: "Opérations" },
    { key: SK.counts, label: "Saisir les inventaires", group: "Opérations" },
    { key: SK.validate, label: "Valider les opérations de stock", group: "Opérations" },
    { key: SK.negative, label: "Sortir plus que le stock disponible", group: "Opérations" },
    { key: SK.warehouses, label: "Gérer les dépôts", group: "Paramètres" },
    { key: SK.settings, label: "Paramètres du stock", group: "Paramètres" },
  ],
  routes: () =>
    new Hono<AppEnv>()
      .route("/levels", levelsRoutes)
      .route("/movements", movementsRoutes)
      .route("/operations", operationsRoutes)
      .route("/warehouses", warehousesRoutes)
      .get("/settings", (c) => c.json(stockSettings()))
      .put("/settings", requirePerm(SK.settings), async (c) => {
        const input = await body(c, settingsInput);
        setSetting("stock", { ...DEFAULT_STOCK_SETTINGS, ...input });
        audit(c.get("user"), "update", "stock.settings", null);
        return c.json(stockSettings());
      }),
  search: (database, q, user) => {
    if (!canViewOps(user)) return [];
    const rows = database
      .select({ id: stockOperations.id, type: stockOperations.type, number: stockOperations.number, date: stockOperations.date, reason: stockOperations.reason })
      .from(stockOperations)
      .where(contains(stockOperations.number, q.trim().toUpperCase()))
      .orderBy(desc(stockOperations.id))
      .limit(5)
      .all();
    return rows.map((r) => ({ type: "stock-operation", id: r.id, title: `${OPERATION_LABELS[r.type].one} ${r.number}`, subtitle: [r.date, r.reason].filter(Boolean).join(" · "), url: `/stock/operations/${r.id}` }));
  },
  seed: seedStock,
  seedDemo: seedStockDemo,
  hooks: {
    "radar.report": ({ user, today, settings }) => (can(user, SK.levels) ? stockRadar({ costs: can(user, COSTS) }, today, settings) : { signals: [] }),
    "ask.facts": ({ user, question }) => (can(user, SK.levels) ? stockFacts(question) : []),
    "ask.story": ({ user, module, id }) => (module !== "payments" && can(user, SK.movements) ? stockStory(module, id) : null),
    "sales.document.validated": (tx, doc, user, issues) => onSalesDocumentValidated(tx, doc, user, issues),
    "sales.document.cancelled": (tx, doc, user) => onSalesDocumentCancelled(tx, doc, user),
    "purchases.document.validated": (tx, doc, user, issues) => {
      onPurchaseDocumentValidated(tx, doc, user, issues);
      if (doc.type !== "order") repriceReceipts(tx, doc.id);
    },
    "purchases.document.cancelled": (tx, doc, user) => {
      onPurchaseDocumentCancelled(tx, doc, user);
      if (doc.type !== "order") repriceReceipts(tx, doc.id);
    },
    "products.usage": (tx, variantIds) =>
      tx.select({ n: count() }).from(stockMovements).where(inArray(stockMovements.variantId, variantIds)).get()!.n +
      tx.select({ n: count() }).from(stockOperationLines).where(inArray(stockOperationLines.variantId, variantIds)).get()!.n,
    "products.costs": (tx, variantIds) => {
      if (!variantIds.length) return new Map();
      const rows = tx.select({ id: stockCosts.variantId, cost: stockCosts.avgCost }).from(stockCosts).where(inArray(stockCosts.variantId, variantIds)).all();
      return new Map(rows.map((r) => [r.id, r.cost]));
    },
    "products.lookup": (variantIds, { query, user }) => {
      const out = new Map<number, Record<string, unknown>>();
      if (!can(user, SK.levels) || !variantIds.length) return out;
      const wanted = Number(query.warehouseId);
      const wh = wanted && db.select({ id: warehouses.id }).from(warehouses).where(and(eq(warehouses.id, wanted), eq(warehouses.isActive, true))).get() ? wanted : defaultWarehouseId();
      const rows = db
        .select({ id: variants.id, type: products.type, qty: sql<number>`coalesce(${stockLevels.quantity}, 0)` })
        .from(variants)
        .innerJoin(products, eq(products.id, variants.productId))
        .leftJoin(stockLevels, and(eq(stockLevels.variantId, variants.id), eq(stockLevels.warehouseId, wh)))
        .where(inArray(variants.id, variantIds))
        .all();
      const reserved = reservedQuantities(db, variantIds);
      for (const r of rows) {
        out.set(r.id, { stock: r.type === "stock" ? { warehouseId: wh, onHand: r.qty, available: r.qty - reservedFor(reserved, r.id, wh) } : null });
      }
      return out;
    },
  },
};
