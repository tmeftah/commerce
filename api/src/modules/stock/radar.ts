import { formatQty, type RadarPart, type RadarSignal } from "@app/shared";
import { raw } from "../../db/raw";

interface Level { sku: string; name: string; onHand: number; minQty: number | null; unit: string | null }

/** Same rule as the « Sous le seuil » filter of the stock screen: all the depots together. */
export function stockRadar(): RadarPart {
  const levels = raw().all<Level>(
    `select v.sku, case when p.has_variants and v.name is not null then p.name || ' — ' || v.name else p.name end as name, sum(sl.quantity) as onHand, sum(sl.min_qty) as minQty, u.symbol as unit
     from stock_levels sl join product_variants v on v.id = sl.variant_id join products p on p.id = v.product_id left join units u on u.id = p.unit_id
     where p.type = 'stock' and ((p.is_active = 1 and v.is_active = 1) or exists (select 1 from stock_levels x where x.variant_id = v.id and x.quantity <> 0))
     group by v.id having sum(sl.quantity) < 0 or sum(sl.min_qty) is not null and sum(sl.quantity) < sum(sl.min_qty) order by sum(sl.quantity) * 1.0 / max(1, coalesce(sum(sl.min_qty), 1)), v.sku`);
  const items = (rows: Level[]) => rows.slice(0, 5).map((l) => ({ label: `${l.name} : ${formatQty(l.onHand)}${l.unit ? ` ${l.unit}` : ""}${l.minQty != null ? ` pour un seuil de ${formatQty(l.minQty)}` : ""}`, url: `/stock?q=${encodeURIComponent(l.sku)}` }));
  const negative = levels.filter((l) => l.onHand < 0);
  const low = levels.filter((l) => l.minQty != null && l.onHand < l.minQty);
  const out = low.filter((l) => l.onHand <= 0);
  const signals: RadarSignal[] = [
    low.length
      ? {
          id: "stock.low", area: "stock", level: out.length ? "act" : "watch", url: "/stock?filter=low", items: items(low),
          title: `${low.length} ${low.length > 1 ? "articles sous leur seuil" : "article sous son seuil"}`,
          detail: out.length ? `Dont ${out.length} en rupture. Passez commande aux fournisseurs.` : "Aucun n'est en rupture pour l'instant.",
        }
      : { id: "stock.low", area: "stock", level: "ok", title: "Aucun article sous son seuil", url: "/stock?filter=low" },
    negative.length
      ? { id: "stock.negative", area: "stock", level: "act", url: "/stock?filter=negative", items: items(negative), title: `${negative.length} ${negative.length > 1 ? "articles en stock négatif" : "article en stock négatif"}`, detail: "Une réception n'a pas été saisie, ou une sortie est fausse." }
      : { id: "stock.negative", area: "stock", level: "ok", title: "Aucun stock négatif", url: "/stock?filter=negative" },
  ];
  return { signals };
}
