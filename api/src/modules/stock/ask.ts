import { formatQty, type AskFact, type DocumentType, type PurchaseType, type Question, type StoryPart } from "@app/shared";
import { db } from "../../db/client";
import { raw } from "../../db/raw";
import { asked, dayOf } from "../../lib/ask";
import { askedArticles } from "../products/service";
import { documentMovesStock, purchaseMovesStock, reservedFor, reservedQuantities, warehouseForDocument } from "./service";

const SHOWN = 5;
const NAME = "case when p.has_variants and v.name is not null then p.name || ' — ' || v.name else p.name end";
const qty = (n: number, unit: string | null) => [formatQty(n), unit].filter(Boolean).join(" ");

/* ───────────────────────────── questions ───────────────────────────── */

interface Level { id: number; sku: string; name: string; unit: string | null; onHand: number; minQty: number | null }
/** Same articles and same rule as the filters of the stock screen. */
const levels = (where: "onHand < 0" | "onHand <= 0" | "minQty is not null and onHand < minQty") => raw().all<Level>(
  `select * from (select v.id, v.sku, ${NAME} as name, u.symbol as unit, coalesce(sum(sl.quantity), 0) as onHand, sum(sl.min_qty) as minQty
     from product_variants v join products p on p.id = v.product_id left join units u on u.id = p.unit_id left join stock_levels sl on sl.variant_id = v.id
     where p.type = 'stock' and ((p.is_active = 1 and v.is_active = 1) or exists (select 1 from stock_levels x where x.variant_id = v.id and x.quantity <> 0)) group by v.id)
   where ${where} order by minQty is null, onHand - coalesce(minQty, 0), name`);
const stockOf = (sku: string) => `/stock?q=${encodeURIComponent(sku)}`;
const items = (rows: Level[]) => rows.slice(0, SHOWN).map((r) => ({ label: r.name, note: `${qty(r.onHand, r.unit)} en stock${r.minQty != null ? `, seuil ${formatQty(r.minQty)}` : ""}`, url: stockOf(r.sku) }));

export function stockFacts(question: Question): AskFact[] {
  const q = asked(question);
  const s = q.plain;
  if (q.how || /\bstock (de securite|mini|minimum|d'alerte)\b/.test(s)) return []; // the threshold itself, not an article
  const around = "stock article produit marchandise rupture epuise manquant manque commander recommander reapprovisionner seuil sous negatif";
  const orders = /\b(re)?commander\b|\breapprovisionner\b|\bsous le seuil\b/.test(s);
  if ((orders || /\b(ruptures?|epuises?|manquants?|manque(nt)?|negatifs?)\b/.test(s)) && !q.rest(around).length) {
    if (/\bnegatifs?\b/.test(s)) {
      const rows = levels("onHand < 0");
      return [{ id: "stock.negative", score: 0.95, title: rows.length ? `${rows.length} ${rows.length > 1 ? "articles ont" : "article a"} un stock négatif` : "Aucun article n'a un stock négatif", tone: rows.length ? "warn" : "ok", items: items(rows), url: "/stock?filter=negative", case: rows.length ? "stock-negatif" : undefined }];
    }
    const short = levels("minQty is not null and onHand < minQty");
    const low: AskFact = { id: "stock.low", score: orders ? 0.95 : 0.85, title: short.length ? `${short.length} ${short.length > 1 ? "articles sont" : "article est"} sous le seuil, à commander` : "Aucun article n'est sous son seuil", tone: short.length ? "warn" : "ok", items: items(short), url: "/stock?filter=low" };
    if (orders) return [low];
    const rows = levels("onHand <= 0");
    return [{ id: "stock.empty", score: 0.95, title: rows.length ? `${rows.length} ${rows.length > 1 ? "articles sont" : "article est"} en rupture de stock` : "Aucun article en rupture de stock", tone: rows.length ? "warn" : "ok", items: items(rows), url: "/stock?filter=empty" }, low];
  }

  if (!/\bstock\b/.test(s) && !(/\bcombien\b|\b9?[gk]?ad+ech\b/.test(s) && /\b(reste|dispo(nibles?)?|en magasin|pieces?|unites?)\b/.test(s))) return [];
  const { product, rows: found } = askedArticles(q.rest("stock reste rester article produit marchandise quantite dispo disponible piece unite magasin depot etat"));
  const rows = found.filter((r) => r.type === "stock");
  if (!rows.length) return [];
  const ids = JSON.stringify(rows.map((r) => r.id));
  const held = raw().all<{ id: number; warehouse: string; quantity: number }>(
    "select sl.variant_id as id, w.name as warehouse, sl.quantity from stock_levels sl join warehouses w on w.id = sl.warehouse_id where sl.variant_id in (select value from json_each(?)) and sl.quantity <> 0 order by sl.quantity desc", ids);
  const promised = reservedQuantities(db, rows.map((r) => r.id));
  const onHand = (id: number) => held.reduce((n, h) => n + (h.id === id ? h.quantity : 0), 0);
  const url = product ? `/stock?q=${encodeURIComponent(rows.length === 1 ? rows[0].sku : product)}` : "/stock";
  if (!product) return [{ id: "stock.level", score: 0.75, title: `${rows.length} articles ont un nom proche`, items: rows.slice(0, SHOWN).map((r) => ({ label: r.name, note: `${qty(onHand(r.id), r.unit)} en stock`, url: stockOf(r.sku) })), url }];
  const [total, reserved] = [rows.reduce((n, r) => n + onHand(r.id), 0), rows.reduce((n, r) => n + reservedFor(promised, r.id), 0)];
  const unit = rows[0].unit;
  const places = rows.length === 1 && held.length > 1 ? held.map((h) => ({ label: h.warehouse, note: qty(h.quantity, unit) })) : undefined;
  return [{
    id: "stock.level", score: 0.95, title: `${rows.length === 1 ? rows[0].name : product} : ${total ? `${qty(total, unit)} en stock` : "rien en stock"}`, tone: total <= 0 ? "warn" : undefined,
    detail: reserved > 0 ? `Dont ${qty(reserved, unit)} déjà promis sur des commandes : il reste ${qty(total - reserved, unit)} à vendre.` : undefined,
    items: places ?? (rows.length > 1 ? rows.slice(0, SHOWN).map((r) => ({ label: r.name, note: `${qty(onHand(r.id), r.unit)} en stock`, url: stockOf(r.sku) })) : undefined),
    url, case: total < 0 ? "stock-negatif" : undefined,
  }];
}

/* ───────────────────────────── story ───────────────────────────── */

const TABLE = { sales: "sales_document", purchases: "purchase_document" };

/** What the document moved, and where. */
export function stockStory(module: "sales" | "purchases", id: number): StoryPart | null {
  const doc = raw().get<{ type: string; status: string; date: string; ext: string | null; goods: number }>(
    `select d.type, d.status, d.date, d.ext, exists (select 1 from ${TABLE[module]}_lines l join product_variants v on v.id = l.variant_id join products p on p.id = v.product_id where l.document_id = d.id and p.type = 'stock') as goods from ${TABLE[module]}s d where d.id = ?`, id);
  if (!doc?.goods) return null;
  const out: StoryPart = { events: [], state: [], next: [] };
  const ext = JSON.parse(doc.ext ?? "{}") as Record<string, unknown>;
  const moves = module === "sales" ? documentMovesStock(doc.type as DocumentType, ext) : purchaseMovesStock(doc.type as PurchaseType, ext);
  const leaves = (module === "sales") === (doc.type !== "credit_note");
  const upstream = raw().get(`select 1 from ${TABLE[module]}_links k join ${TABLE[module]}s s on s.id = k.source_id where k.target_id = ? and s.type in ('delivery', 'receipt')`, id);
  if (doc.status === "draft") {
    const warehouse = raw().get<{ name: string }>("select name from warehouses where id = ?", warehouseForDocument(db, ext))?.name;
    if (moves && !upstream) out.next.push({ text: `À la validation, la marchandise ${leaves ? "sortira du" : "entrera dans le"} stock (${warehouse}).`, article: "comprendre-stock" });
    return out;
  }

  const rows = raw().all<{ name: string; warehouse: string; unit: string | null; quantity: number; date: string; changed: number }>(
    `select ${NAME} as name, w.name as warehouse, u.symbol as unit, sum(m.quantity) as quantity, min(m.date) as date, max(m.created_at) as changed
     from stock_movements m join warehouses w on w.id = m.warehouse_id join product_variants v on v.id = m.variant_id join products p on p.id = v.product_id left join units u on u.id = p.unit_id
     where m.source_type = ? and m.source_id = ? group by m.variant_id, m.warehouse_id order by min(m.id)`, module, id);
  if (doc.status === "cancelled") {
    if (rows.length) out.events.push({ date: dayOf(Math.max(...rows.map((r) => r.changed))), text: leaves ? "La marchandise est revenue dans le stock" : "La marchandise est ressortie du stock" });
    return out;
  }
  // corrected: only what remains of its movements
  const kept = rows.filter((r) => r.quantity);
  for (const warehouse of new Set(kept.map((r) => r.warehouse))) {
    for (const way of [-1, 1]) {
      const here = kept.filter((r) => r.warehouse === warehouse && Math.sign(r.quantity) === way);
      if (!here.length) continue;
      const more = here.length - 3;
      out.events.push({ date: here[0].date, text: `${way < 0 ? "Sorti du" : "Entré dans le"} stock (${warehouse}) : ${here.slice(0, 3).map((r) => `${qty(Math.abs(r.quantity), r.unit)} de ${r.name}`).join(", ")}${more > 0 ? `, et ${more} ${more > 1 ? "autres articles" : "autre article"}` : ""}` });
    }
  }
  if (!kept.length && doc.type !== "quote" && doc.type !== "order") {
    out.state.push({ text: doc.type === "credit_note" ? "La marchandise n'a pas bougé : cet avoir ne change que les montants."
      : upstream ? `Cette facture n'a pas touché au stock : la marchandise est ${leaves ? "sortie avec le bon de livraison" : "entrée avec la réception"}.`
      : "Le stock n'a pas bougé avec ce document." });
  }
  return out;
}
