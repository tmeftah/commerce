import { ABC_CLASSES, ABC_DAYS, classifyAbc, PACE_DAYS, shiftDate, type AbcClass, type AbcFilter, type AbcGroup } from "@app/shared";
import { raw } from "../../db/raw";
import { unitCosts } from "../products/service";

export interface SalesPace {
  id: number;
  /** Thousandths that went out in the last PACE_DAYS, returns taken off. */
  sold: number;
  /** Documents that took it out in the last PACE_DAYS. */
  recent: number;
}
const OUT = "m.kind in ('sale', 'sale_cancel', 'return', 'return_cancel')";

/**
 * Class of each article that sold, by value: from the ledger, so that a BL counts before its invoice.
 * At the cost of the day of each sale, for all the depots together: an article has one class. A cancelled sale counts for
 * nothing, and what came back is worth the average of the sales, whatever the cost has become since.
 */
export function abcClasses(today: string): Map<number, { abc: AbcClass; rank: number; value: number }> {
  const rows = raw().all<{ id: number; value: number; sales: number }>(
    `select id, cast(round(sum(sold * cost) / sum(sold) * sum(net) / 1000) as integer) as value, 1 as sales from (
       select m.variant_id as id, -sum(m.quantity) as net, case when m.kind in ('sale', 'sale_cancel') then -sum(m.quantity) else 0 end as sold,
         coalesce(max(case when m.kind = 'sale' then m.unit_cost end), sc.avg_cost, 0) * 1.0 as cost
       from stock_movements m left join stock_costs sc on sc.variant_id = m.variant_id where ${OUT} and m.date > ?
       group by m.variant_id, m.kind in ('sale', 'sale_cancel'), m.source_line_id
     ) group by id having sum(net) > 0 and sum(sold) > 0`, shiftDate(today, -ABC_DAYS));
  return new Map(classifyAbc(rows).map((r, rank) => [r.id, { abc: r.abc, rank, value: r.value }]));
}

/** What went out lately, in one depot or all of them. */
export function salesPace(today: string, warehouseId?: number | null): Map<number, SalesPace> {
  const rows = raw().all<SalesPace>(
    `select m.variant_id as id, -sum(m.quantity) as sold,
       max(0, count(distinct case when m.kind = 'sale' then m.source_id end) - count(distinct case when m.kind = 'sale_cancel' then m.source_id end)) as recent
     from stock_movements m where ${OUT} and m.date > ? ${warehouseId ? "and m.warehouse_id = ?" : ""} group by m.variant_id`, shiftDate(today, -PACE_DAYS), ...(warehouseId ? [warehouseId] : []));
  return new Map(rows.map((r) => [r.id, r]));
}

/**
 * The articles of the stock screen by class, with what each class sells, ties up and lacks. Those that sold nothing
 * count while some is left. `warehouseId`: quantities and thresholds of one depot; the class stays that of all of them.
 */
export function abcGroups(today: string, { costs, warehouseId }: { costs: boolean; warehouseId?: number | null }) {
  const classes = abcClasses(today);
  if (!classes.size) return { articles: [], groups: [] as AbcGroup[] };
  const depot = warehouseId ? "and sl.warehouse_id = ?" : "";
  const rows = raw().all<{ id: number; sku: string; name: string; onHand: number; minQty: number | null }>(
    `select v.id, v.sku, case when p.has_variants and v.name is not null then p.name || ' — ' || v.name else p.name end as name,
       coalesce(sum(sl.quantity), 0) as onHand, sum(sl.min_qty) as minQty
     from product_variants v join products p on p.id = v.product_id left join stock_levels sl on sl.variant_id = v.id ${depot}
     where p.type = 'stock' and ((p.is_active = 1 and v.is_active = 1) or exists (select 1 from stock_levels x where x.variant_id = v.id and x.quantity <> 0))
     group by v.id`, ...(warehouseId ? [warehouseId] : [])).filter((r) => classes.has(r.id) || r.onHand > 0);
  const prices = costs ? unitCosts(rows.map((r) => r.id)) : null;
  const articles = rows.map((r) => {
    const c = classes.get(r.id);
    return { ...r, key: (c?.abc ?? "none") as AbcFilter, sold: Math.max(0, c?.value ?? 0), tied: (Math.max(0, r.onHand) * (prices?.get(r.id)?.cost ?? 0)) / 1000, low: r.minQty != null && r.onHand < r.minQty };
  });
  const sum = (list: typeof articles, of: "sold" | "tied") => list.reduce((n, r) => n + r[of], 0);
  const share = (list: typeof articles, of: "sold" | "tied") => { const all = sum(articles, of); return all > 0 ? Math.round((sum(list, of) * 10_000) / all) : 0; };
  const groups = [...ABC_CLASSES, "none" as const].map((key): AbcGroup => {
    const own = articles.filter((r) => r.key === key);
    return { key, count: own.length, low: own.filter((r) => r.low).length, sold: share(own, "sold"), ...(costs && { tied: share(own, "tied") }) };
  });
  return { articles, groups };
}
