import type { Article, Path } from "../types";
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

/** What to learn first, by job. The order matters. */
export const PATHS: Path[] = [
  { id: "vente", label: "Vendeur", summary: "Devis, factures, clients", articles: ["premiers-pas", "vendre-au-comptoir", "devis-commande-livraison", "faire-avoir", "creer-client", "prix-et-remises"] },
  { id: "magasin", label: "Magasinier", summary: "Réceptions, stock, inventaires", articles: ["premiers-pas", "receptionner", "comprendre-stock", "faire-inventaire", "ajuster-transferer", "stock-faux"] },
  { id: "compta", label: "Comptable", summary: "Règlements, déclarations, comptabilité", articles: ["premiers-pas", "encaisser", "cheques-et-traites", "payer-fournisseur", "retenue-source", "suivre-les-impayes", "declaration-mensuelle", "fichier-tej", "comptabilite-demarrer", "saisir-operation", "rapprocher-banque", "valider-et-cloturer"] },
  { id: "gerant", label: "Gérant", summary: "Pilotage, prix, contrôles", articles: ["premiers-pas", "radar", "vendre-au-comptoir", "corriger-facture", "suivre-les-impayes", "reapprovisionner", "controles", "declaration-mensuelle"] },
  { id: "admin", label: "Administrateur", summary: "Mise en route, comptes, sauvegardes", articles: ["mettre-en-route", "fiche-societe", "creer-utilisateur", "roles-et-droits", "importer-articles", "listes-de-prix", "sauvegardes"] },
];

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
