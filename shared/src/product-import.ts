import { normalizeSearch } from "./text";

/**
 * Product import (CSV / Excel). The client maps file columns to these fields and sends rows as
 * `{ line, values: { [fieldKey]: value } }`. Dynamic keys:
 *   price:<priceListId>  selling price in that price list (HT or TTC, as the list is set up)
 *   attr:<Attribute name> variant attribute value (e.g. attr:Couleur = Rouge)
 */
export interface ImportField {
  key: string;
  label: string;
  group: "Article" | "Classement" | "Variantes" | "Fournisseur" | "Prix" | "Attributs";
  /** Header names recognised automatically (compared without accents, case or punctuation). */
  synonyms: string[];
  hint?: string;
  /** Needed to create a product. */
  requiredForCreate?: boolean;
}

export const PRODUCT_IMPORT_FIELDS: ImportField[] = [
  { key: "sku", label: "Référence", group: "Article", synonyms: ["reference", "ref", "sku", "code", "code article", "ref article", "referance", "article"], hint: "Obligatoire : identifie l'article (et la variante)." },
  { key: "name", label: "Désignation", group: "Article", synonyms: ["designation", "libelle", "nom", "name", "produit", "intitule", "description courte"], requiredForCreate: true },
  { key: "description", label: "Description", group: "Article", synonyms: ["description", "descriptif", "details"] },
  { key: "type", label: "Type", group: "Article", synonyms: ["type", "nature"], hint: "stock, service ou consommable" },
  { key: "unit", label: "Unité", group: "Article", synonyms: ["unite", "unit", "um", "u m", "unite de mesure"], hint: "Nom ou symbole d'une unité existante (pc, kg, m…)" },
  { key: "tax", label: "TVA", group: "Article", synonyms: ["tva", "taux tva", "tax", "vat", "taux"], hint: "19, 19 % ou 0,19 — un taux existant" },
  { key: "fodec", label: "FODEC", group: "Article", synonyms: ["fodec"], hint: "oui / non" },
  { key: "barcode", label: "Code-barres", group: "Article", synonyms: ["code barre", "code barres", "codebarre", "ean", "ean13", "gencod", "barcode"], hint: "Plusieurs codes séparés par ;" },
  { key: "weight", label: "Poids (g)", group: "Article", synonyms: ["poids", "poids g", "weight"] },
  { key: "tags", label: "Mots-clés", group: "Article", synonyms: ["tags", "mots cles", "mot cle"], hint: "Séparés par des virgules" },
  { key: "notes", label: "Notes internes", group: "Article", synonyms: ["notes", "remarque", "remarques", "observation"] },
  { key: "active", label: "Actif", group: "Article", synonyms: ["actif", "active", "statut", "etat"], hint: "oui / non" },
  { key: "category", label: "Catégorie", group: "Classement", synonyms: ["categorie", "category", "famille", "rayon", "groupe"], hint: "Sous-catégories avec > : Outillage > Perceuses" },
  { key: "brand", label: "Marque", group: "Classement", synonyms: ["marque", "brand", "fabricant"] },
  { key: "parentSku", label: "Référence du modèle", group: "Variantes", synonyms: ["modele", "ref modele", "reference modele", "parent", "ref parent", "produit parent"], hint: "Les lignes de même modèle deviennent les variantes d'un produit." },
  { key: "variantName", label: "Nom de la variante", group: "Variantes", synonyms: ["variante", "nom variante", "declinaison"] },
  { key: "supplier", label: "Fournisseur", group: "Fournisseur", synonyms: ["fournisseur", "supplier", "code fournisseur", "frs"], hint: "Code ou nom" },
  { key: "supplierSku", label: "Réf. fournisseur", group: "Fournisseur", synonyms: ["ref fournisseur", "reference fournisseur", "ref frs", "code article fournisseur"] },
  { key: "purchasePrice", label: "Prix d'achat HT", group: "Fournisseur", synonyms: ["prix achat", "prix d achat", "pa", "pa ht", "prix achat ht", "cout", "cost", "prix de revient"] },
  { key: "supplierDiscount", label: "Remise fournisseur (%)", group: "Fournisseur", synonyms: ["remise fournisseur", "remise achat", "remise frs"] },
  { key: "supplierMinQty", label: "Qté minimum de commande", group: "Fournisseur", synonyms: ["qte min", "minimum commande", "moq", "quantite minimum"] },
  { key: "leadTime", label: "Délai (jours)", group: "Fournisseur", synonyms: ["delai", "delai livraison", "lead time"] },
];

export const IMPORT_MODES = ["upsert", "create", "update"] as const;
export type ImportMode = (typeof IMPORT_MODES)[number];
export const IMPORT_MODE_LABELS: Record<ImportMode, string> = {
  upsert: "Créer les nouveaux et mettre à jour les existants",
  create: "Créer les nouveaux seulement (ignorer les références existantes)",
  update: "Mettre à jour les existants seulement",
};

export interface ImportRowResult {
  line: number;
  sku: string;
  action: "create" | "update" | "skip" | "error";
  messages: string[];
}

export interface ImportResult {
  dryRun: boolean;
  summary: { create: number; update: number; skip: number; error: number };
  rows: ImportRowResult[];
  /** Reference data that is (or would be) created along the way. */
  created: { categories: string[]; brands: string[]; suppliers: string[]; attributes: string[] };
}

/** Rows are first checked (parse), then written (write). */
export type ImportPhase = "parse" | "write";

/**
 * An import runs in the background on the server, a slice at a time: the client posts the rows,
 * then polls the job until it is done. Small files are done before the post even returns.
 */
export interface ImportJob {
  id: string;
  status: "running" | "done" | "failed";
  phase: ImportPhase;
  /** Rows handled in the current phase, out of `total`. */
  done: number;
  total: number;
  result?: ImportResult;
  error?: string;
}

const norm = (s: string) => normalizeSearch(s).replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();

/** Best field for a column header, among fields not taken yet. */
export function guessImportField(header: string, fields: ImportField[], taken: Set<string>): string | null {
  const h = norm(header);
  if (!h) return null;
  for (const f of fields) {
    if (taken.has(f.key)) continue;
    if (norm(f.label) === h || f.synonyms.some((s) => norm(s) === h)) return f.key;
  }
  // "Prix Détail TTC" → the price list whose name appears in the header
  for (const f of fields) {
    if (taken.has(f.key) || !f.key.startsWith("price:")) continue;
    if (h.includes(norm(f.label.replace(/^Prix\s*/i, "")))) return f.key;
  }
  return null;
}
