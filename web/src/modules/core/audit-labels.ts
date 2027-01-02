// What the activity journal calls things. No import: api/src/audit-labels.test.ts checks that nothing is missing.

export const ACTIONS: Record<string, string> = {
  create: "Création", update: "Modification", delete: "Suppression", validate: "Validation", cancel: "Annulation",
  convert: "Transformation", correct: "Correction", link: "Rattachement", close: "Clôture", reopen: "Réouverture", duplicate: "Duplication", login: "Connexion", archive: "Archivage", restore: "Restauration",
  deactivate: "Désactivation", password: "Mot de passe", login_failed: "Mot de passe faux", login_blocked: "Connexion bloquée", backup: "Sauvegarde",
  allocate: "Lettrage", impute: "Avoir imputé", unimpute: "Avoir détaché", paid: "Encaissement", import: "Import", export: "Export", file: "Dépôt", accept: "Dépôt", discard: "Retrait", dispose: "Cession", start: "Démarrage",
  "instrument.deposit": "Remise en banque", "instrument.paid": "Encaissement", "instrument.rejected": "Impayé", "instrument.pending": "Retour en portefeuille",
};

export const ENTITIES: Record<string, string> = {
  "core.user": "Utilisateur", "core.role": "Rôle", "core.settings": "Paramètres", "core.note": "Note", "core.radar": "Tableau de bord", "core.database": "Base de données",
  "products.product": "Produit", "products.item": "Produits", "products.supplier": "Fournisseur", "products.attribute": "Attribut", "products.brand": "Marque", "products.category": "Catégorie", "products.price_list": "Liste de prix", "products.tax_rate": "Taux de TVA", "products.unit": "Unité",
  "sales.document": "Document de vente", "sales.customer": "Client", "sales.settings": "Paramètres des ventes",
  "purchases.document": "Document d'achat", "purchases.settings": "Paramètres des achats",
  "payments.payment": "Règlement", "payments.settings": "Paramètres des règlements",
  "stock.operation": "Opération de stock", "stock.warehouse": "Dépôt", "stock.min_qty": "Seuil de stock", "stock.settings": "Paramètres du stock",
  "ledger.books": "Comptabilité", "ledger.entry": "Écriture", "ledger.account": "Compte", "ledger.asset": "Immobilisation", "ledger.model": "Modèle d'écriture", "ledger.bank": "Relevé de banque", "ledger.settings": "Paramètres de la comptabilité",
  "accounting.declaration": "Déclaration", "accounting.tej": "Fichier TEJ", "accounting.dossier": "Dossier fiscal", "accounting.settings": "Paramètres des impôts",
  "printing.template": "Modèle d'impression", "printing.image": "Image",
};
