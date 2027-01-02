// The activity log in words: what the codes of an entry mean for the user. api/src/catalog.test.ts checks that none is missing.
import { normalizeSearch } from "./text";

export const AUDIT_ACTIONS: Record<string, string> = {
  create: "Création", update: "Modification", delete: "Suppression", validate: "Validation", cancel: "Annulation",
  convert: "Transformation", correct: "Correction", link: "Rattachement", close: "Clôture", reopen: "Réouverture", duplicate: "Duplication",
  archive: "Archivage", restore: "Restauration", import: "Import", export: "Téléchargement",
  allocate: "Lettrage", impute: "Avoir utilisé", unimpute: "Avoir retiré", paid: "Encaissé ou débité",
  "instrument.deposit": "Remise en banque", "instrument.paid": "Encaissé ou débité", "instrument.rejected": "Impayé", "instrument.pending": "Remis en portefeuille",
  file: "Dépôt", accept: "Accepté par TEJ", discard: "Fichier retiré", dispose: "Sortie du bien", start: "Démarrage",
  login: "Connexion", login_failed: "Mot de passe faux", login_blocked: "Connexion bloquée", password: "Mot de passe", deactivate: "Désactivation", backup: "Sauvegarde",
};

export const AUDIT_ENTITIES: Record<string, string> = {
  "core.user": "Utilisateur", "core.role": "Rôle", "core.settings": "Paramètres", "core.radar": "Tableau de bord", "core.note": "Note", "core.database": "Base de données",
  "products.product": "Article", "products.item": "Articles", "products.attribute": "Attribut", "products.brand": "Marque", "products.category": "Catégorie",
  "products.price_list": "Liste de prix", "products.supplier": "Fournisseur", "products.tax_rate": "Taux de TVA", "products.unit": "Unité",
  "sales.customer": "Client", "sales.document": "Vente", "sales.settings": "Paramètres des ventes",
  "purchases.document": "Achat", "purchases.settings": "Paramètres des achats",
  "payments.payment": "Règlement", "payments.settings": "Paramètres des règlements",
  "stock.operation": "Opération de stock", "stock.min_qty": "Seuil de stock", "stock.warehouse": "Dépôt", "stock.settings": "Paramètres du stock",
  "printing.template": "Modèle d'impression", "printing.image": "Image d'un modèle",
  "accounting.declaration": "Déclaration", "accounting.tej": "Fichier TEJ", "accounting.dossier": "Dossier fiscal", "accounting.settings": "Paramètres fiscaux",
  "ledger.entry": "Écriture", "ledger.bank": "Relevé de banque", "ledger.asset": "Immobilisation", "ledger.books": "Comptabilité", "ledger.account": "Compte comptable",
  "ledger.settings": "Paramètres comptables", "ledger.model": "Modèle d'écriture",
};

/** A commande is closed by giving up what is left of it, the books at the end of a year. */
export const auditAction = (entity: string, action: string) => (action === "close" && entity !== "ledger.books" ? "Commande soldée" : AUDIT_ACTIONS[action] ?? action);

const SETTINGS: Record<string, string> = { company: "Société", closing: "Date de clôture", appearance: "Apparence" };
export const auditSummary = (entity: string, summary: string | null) => (entity === "core.settings" && summary ? SETTINGS[summary] ?? summary : summary);

/** The codes whose label has this text. */
export const codesLike = (labels: Record<string, string>, q: string) => {
  const text = normalizeSearch(q);
  return Object.keys(labels).filter((k) => normalizeSearch(labels[k]).includes(text));
};
