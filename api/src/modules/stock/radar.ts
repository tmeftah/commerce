import { FAST_SALES, formatAmount, formatQty, roundHalfUp, shiftDate, type RadarFigure, type RadarPart, type RadarSettings, type RadarSignal } from "@app/shared";
import { raw } from "../../db/raw";
import { unitCosts } from "../products/service";
import { abcClasses, abcGroups, salesPace } from "./abc";

interface Level { id: number; sku: string; name: string; onHand: number; minQty: number | null; unit: string | null }

const stockOf = (sku: string) => `/stock?q=${encodeURIComponent(sku)}`;
const NAME = "case when p.has_variants and v.name is not null then p.name || ' — ' || v.name else p.name end";
const SLEEP_DAYS = 90;

/** Money tied up in goods, and the part of it that no longer sells. */
function valueFigures(today: string): RadarFigure[] {
  const since = shiftDate(today, -SLEEP_DAYS);
  // asleep: here for the whole time, with nothing sold and nothing received
  const rows = raw().all<{ id: number; sku: string; name: string; onHand: number; asleep: number }>(
    `select v.id, v.sku, ${NAME} as name, sum(sl.quantity) as onHand,
       not exists (select 1 from stock_movements m where m.variant_id = v.id and m.date > ? and m.kind in ('sale', 'receipt'))
         and exists (select 1 from stock_movements m where m.variant_id = v.id and m.date <= ?) as asleep
     from stock_levels sl join product_variants v on v.id = sl.variant_id join products p on p.id = v.product_id
     where p.type = 'stock' group by v.id having sum(sl.quantity) > 0`, since, since);
  const costs = unitCosts(rows.map((r) => r.id));
  const valued = rows.flatMap((r) => {
    const c = costs.get(r.id);
    return c ? [{ ...r, amount: roundHalfUp((c.cost * r.onHand) / 1000) }] : [];
  }).sort((a, b) => b.amount - a.amount);
  const sum = (list: typeof valued) => list.reduce((n, r) => n + r.amount, 0);
  const top = (title: string, list: typeof valued) => [{ title, items: list.slice(0, 5).map((r) => ({ label: r.name, amount: r.amount, url: stockOf(r.sku) })) }];
  const asleep = valued.filter((r) => r.asleep);
  const [total, still] = [sum(valued), sum(asleep)];
  const unknown = rows.length - valued.length;
  return [
    { id: "stock.value", area: "stock", label: "Valeur du stock, HT", value: total, unit: "amount", url: "/stock", drivers: top("Où est l'argent", valued), note: `${rows.length} ${rows.length > 1 ? "articles" : "article"} en stock${unknown ? `, dont ${unknown} sans coût connu` : ""}` },
    {
      id: "stock.sleeping", area: "stock", label: "Stock qui dort, HT", value: still, unit: "amount", better: "down", drivers: top("À écouler en premier", asleep),
      note: `${asleep.length} ${asleep.length > 1 ? "articles" : "article"} sans vente ni réception depuis ${SLEEP_DAYS} jours`,
      insight: still ? { text: `${formatAmount(still)} DT dorment dans des articles qui ne se vendent plus depuis ${SLEEP_DAYS} jours.`, impact: still, tone: "info" } : undefined,
    },
  ];
}

/** The few articles that make most of the sales. Amounts only with the right to the costs. */
function abcFigure(may: { costs: boolean }, today: string): RadarFigure | null {
  const { articles, groups } = abcGroups(today, may);
  if (!articles.length) return null;
  const pace = salesPace(today);
  const fast = articles.map((r) => ({ ...r, sales: pace.get(r.id)?.recent ?? 0 })).filter((r) => r.sales >= FAST_SALES).sort((a, b) => b.sales - a.sales);
  const best = articles.filter((r) => r.key === "A").sort((a, b) => b.sold - a.sold);
  return {
    id: "stock.abc", area: "stock", label: "Vos meilleurs articles", value: best.length, unit: "count", url: "/stock?abc=A&sort=abc", abc: groups,
    note: `sur ${articles.length}, ils font ${Math.round(groups[0].sold / 100)} % de vos ventes`,
    drivers: [
      ...(may.costs ? [{ title: "Les plus vendus en valeur : un an, au coût d'achat", items: best.slice(0, 5).map((r) => ({ label: r.name, amount: r.sold, url: stockOf(r.sku) })) }] : []),
      { title: "Partent le plus vite : ventes en 90 jours", count: true, items: fast.slice(0, 5).map((r) => ({ label: r.name, amount: r.sales, url: stockOf(r.sku) })) },
    ],
  };
}

/** Articles above their threshold (or without one) that the present sales will empty within `days`. */
const runningOut = (today: string, days: number) =>
  raw().all<{ sku: string; name: string; onHand: number; minQty: number | null; out: number }>(
    `select v.sku, ${NAME} as name, sum(sl.quantity) as onHand, sum(sl.min_qty) as minQty,
       (select -coalesce(sum(m.quantity), 0) from stock_movements m where m.variant_id = v.id and m.date > ? and m.kind in ('sale', 'sale_cancel', 'return', 'return_cancel')) as out
     from stock_levels sl join product_variants v on v.id = sl.variant_id join products p on p.id = v.product_id
     where p.type = 'stock' and p.is_active = 1 and v.is_active = 1 group by v.id having sum(sl.quantity) > 0`, shiftDate(today, -30))
    .filter((l) => l.out > 0 && (l.minQty == null || l.onHand >= l.minQty))
    .map((l) => ({ ...l, left: Math.floor((l.onHand * 30) / l.out) }))
    .filter((l) => l.left <= days)
    .sort((a, b) => a.left - b.left);

/** Same rule as the « Sous le seuil » filter of the stock screen: all the depots together. */
export function stockRadar(may: { costs: boolean }, today: string, settings: RadarSettings): RadarPart {
  const levels = raw().all<Level>(
    `select v.id, v.sku, ${NAME} as name, sum(sl.quantity) as onHand, sum(sl.min_qty) as minQty, u.symbol as unit
     from stock_levels sl join product_variants v on v.id = sl.variant_id join products p on p.id = v.product_id left join units u on u.id = p.unit_id
     where p.type = 'stock' and ((p.is_active = 1 and v.is_active = 1) or exists (select 1 from stock_levels x where x.variant_id = v.id and x.quantity <> 0))
     group by v.id having sum(sl.quantity) < 0 or sum(sl.min_qty) is not null and sum(sl.quantity) < sum(sl.min_qty) order by sum(sl.quantity) * 1.0 / max(1, coalesce(sum(sl.min_qty), 1)), v.sku`);
  const classes = abcClasses(today);
  const isA = (l: Level) => classes.get(l.id)?.abc === "A";
  const items = (rows: Level[]) => rows.slice(0, 5).map((l) => ({ label: `${l.name}${isA(l) ? " (meilleure vente)" : ""} : ${formatQty(l.onHand)}${l.unit ? ` ${l.unit}` : ""}${l.minQty != null ? ` pour un seuil de ${formatQty(l.minQty)}` : ""}`, url: stockOf(l.sku) }));
  const negative = levels.filter((l) => l.onHand < 0);
  // the A first: missing one of them costs the most sales
  const low = levels.filter((l) => l.minQty != null && l.onHand < l.minQty).sort((a, b) => Number(isA(b)) - Number(isA(a)));
  const lowA = low.filter(isA).length;
  const out = low.filter((l) => l.onHand <= 0);
  const soon = runningOut(today, settings.aheadDays);
  const signals: RadarSignal[] = [
    low.length
      ? {
          id: "stock.low", area: "stock", followUp: true, level: out.length ? "act" : "watch", url: "/stock?filter=low", items: items(low),
          title: `${low.length} ${low.length > 1 ? "articles sous leur seuil" : "article sous son seuil"}`,
          detail: `${out.length ? `Dont ${out.length} en rupture. Passez commande aux fournisseurs.` : "Aucun n'est en rupture pour l'instant."}${lowA ? ` ${lowA} ${lowA > 1 ? "font partie de vos meilleures ventes : commandez-les" : "fait partie de vos meilleures ventes : commandez-le"} en premier.` : ""}`,
        }
      : { id: "stock.low", area: "stock", followUp: true, level: "ok", title: "Aucun article sous son seuil", url: "/stock?filter=low" },
    negative.length
      ? { id: "stock.negative", area: "stock", followUp: true, level: "act", url: "/stock?filter=negative", items: items(negative), title: `${negative.length} ${negative.length > 1 ? "articles en stock négatif" : "article en stock négatif"}`, detail: "Une réception n'a pas été saisie, ou une sortie est fausse." }
      : { id: "stock.negative", area: "stock", followUp: true, level: "ok", title: "Aucun stock négatif", url: "/stock?filter=negative" },
    soon.length
      ? { id: "stock.soon", area: "stock", followUp: true, level: "watch", title: `${soon.length} ${soon.length > 1 ? "articles bientôt épuisés" : "article bientôt épuisé"}`, detail: `Encore au-dessus de leur seuil, ou sans seuil, mais au rythme des 30 derniers jours il n'en restera plus sous ${settings.aheadDays} jours.`, url: "/stock", items: soon.slice(0, 5).map((l) => ({ label: `${l.name} : ${l.left < 1 ? "moins d'un jour" : `encore ${l.left} ${l.left > 1 ? "jours" : "jour"}`}`, url: stockOf(l.sku) })) }
      : { id: "stock.soon", area: "stock", followUp: true, level: "ok", title: `Aucun autre article épuisé sous ${settings.aheadDays} jours au rythme actuel`, url: "/stock" },
  ];
  const abc = abcFigure(may, today);
  const figures: RadarFigure[] = [
    ...(abc ? [abc] : []),
    ...(may.costs ? valueFigures(today) : []),
    { id: "stock.low", area: "stock", label: "Articles sous leur seuil", value: low.length, unit: "count", better: "down", note: out.length ? `dont ${out.length} en rupture` : "Aucune rupture", url: "/stock?filter=low" },
  ];
  return { signals, figures };
}
