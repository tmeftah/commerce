import type { AskFact, Question } from "@app/shared";
import { asked, dt } from "../../lib/ask";
import { frDate } from "../../lib/http";
import { askedArticles, defaultPriceListId, resolvePrice, unitCosts } from "./service";

const SHOWN = 5;

export function productsFacts(costs: boolean, question: Question): AskFact[] {
  const q = asked(question);
  if (q.how || !/\b(prix|tarifs?|coute|couter|cout|vaut|revient)\b/.test(q.plain)) return [];
  const bought = /\b(achat|achete|revient|cout)\b/.test(q.plain);
  if (bought && !costs) return []; // a selling price would answer something else
  const { product, rows } = askedArticles(q.rest("prix tarif coute couter cout coutant vaut vente vendre vendu achat achete revient article produit client public ttc ht unitaire"));
  if (!rows.length) return [];
  const url = product ? `/products/${rows[0].productId}` : "/products";

  if (bought) {
    const known = unitCosts(rows.map((r) => r.id));
    const priced = rows.map((r) => ({ ...r, amount: known.get(r.id)?.cost }));
    const one = rows.length === 1;
    return [{
      id: "products.cost", score: product ? 0.95 : 0.75, url,
      title: one ? (priced[0].amount == null ? `${rows[0].name} n'a pas de coût connu` : `${rows[0].name} vous coûte ${dt(priced[0].amount)} HT`) : product ? `Coût de ${product}, HT` : `${rows.length} articles ont un nom proche`,
      items: one ? undefined : priced.slice(0, SHOWN).map((r) => ({ label: r.name, note: r.amount == null ? "coût inconnu" : "HT", amount: r.amount, url: `/products/${r.productId}` })),
    }];
  }
  const list = defaultPriceListId();
  if (!list) return [];
  const shown = (product ? rows : rows.slice(0, SHOWN)).map((r) => ({ ...r, price: resolvePrice(r.id, list) }));
  const ttc = shown.flatMap((r) => r.price?.ttc ?? []);
  const [low, high] = [Math.min(...ttc), Math.max(...ttc)];
  const first = shown.find((r) => r.price)?.price;
  const same = product && ttc.length === shown.length && low === high;
  const promo = same && first?.promoUntil ? ` Promotion jusqu'au ${frDate(first.promoUntil)}${first.regularTtc ? `, au lieu de ${dt(first.regularTtc)}` : ""}.` : "";
  return [{
    id: "products.price", score: product ? 0.95 : 0.75, url,
    title: !product ? `${rows.length} articles ont un nom proche` : !ttc.length ? `${product} n'a pas de prix de vente` : `${rows.length === 1 ? rows[0].name : product} se vend ${same ? dt(low) : `de ${dt(low)} à ${dt(high)}`} TTC`,
    detail: same && first ? `Soit ${dt(first.ht)} HT.${promo}` : undefined,
    items: same || !ttc.length ? undefined : shown.slice(0, SHOWN).map((r) => ({ label: r.name, note: r.price ? "TTC" : "sans prix", amount: r.price?.ttc, url: `/products/${r.productId}` })),
  }];
}
