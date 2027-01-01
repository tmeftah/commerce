import type { Article } from "../types";
import { ACCOUNTING } from "./accounting";
import { CORE } from "./core";
import { LEDGER } from "./ledger";
import { PAYMENTS } from "./payments";
import { PRODUCTS } from "./products";
import { PURCHASES } from "./purchases";
import { SALES } from "./sales";
import { START } from "./start";
import { STOCK } from "./stock";

export const ARTICLES: Article[] = [...START, ...SALES, ...PURCHASES, ...PAYMENTS, ...LEDGER, ...ACCOUNTING, ...PRODUCTS, ...STOCK, ...CORE];
const byId = new Map(ARTICLES.map((a) => [a.id, a]));
export const article = (id: string | undefined) => (id ? byId.get(id) : undefined);

const pattern = (route: string) => new RegExp(`^${route.replace(/:[a-z]+/gi, "[^/]+")}$`);
/** "/products/new" is a better match than "/products/:id". */
const precise = (route: string) => (route.includes(":") ? 0 : 1);

/** Articles about a screen, the ones that name it most precisely first. */
export function articlesFor(pathname: string): Article[] {
  return ARTICLES.flatMap((a) => {
    const at = (a.routes ?? []).findIndex((r) => pattern(r).test(pathname));
    return at < 0 ? [] : [{ a, at, precise: precise(a.routes![at]) }];
  })
    .sort((x, y) => y.precise - x.precise || x.at - y.at)
    .map((x) => x.a);
}
