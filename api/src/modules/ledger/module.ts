import type { ApiModule } from "../types";
import { can } from "../../core/auth";
import { ledgerFacts, ledgerStory } from "./ask";
import { declarationsInBooks, typedInBooks } from "./declarations";
import { LG, ledgerRoutes } from "./routes";
import { seedChart } from "./settings";

export const ledgerModule: ApiModule = {
  id: "ledger",
  name: "Comptabilité",
  description: "Écritures automatiques, comptes, rapprochement bancaire, immobilisations, bilan et résultat, clôture.",
  dependsOn: ["products", "sales", "purchases", "payments"],
  permissions: [
    { key: LG.view, label: "Voir la comptabilité (écritures, comptes, états financiers)", group: "Livres" },
    { key: LG.edit, label: "Saisir des opérations et des écritures", group: "Livres" },
    { key: LG.bank, label: "Importer et rapprocher les relevés de banque", group: "Livres" },
    { key: LG.assets, label: "Gérer les immobilisations", group: "Livres" },
    { key: LG.accounts, label: "Gérer le plan comptable et les comptes automatiques", group: "Livres" },
    { key: LG.close, label: "Démarrer, valider les mois et clôturer l'exercice", group: "Livres" },
    { key: LG.export, label: "Télécharger les livres comptables (Excel, fichier d'écritures)", group: "Livres" },
    { key: LG.reopen, label: "Rouvrir un mois validé ou un exercice clôturé", group: "Réservé à l'administrateur" },
  ],
  routes: ledgerRoutes,
  seed: (db) => seedChart(db),
  hooks: {
    "declaration.typedInBooks": typedInBooks,
    "declaration.inBooks": declarationsInBooks,
    "ask.facts": ({ user, today, question }) => (can(user, LG.view) ? ledgerFacts(today, question) : []),
    "ask.story": ({ user, module, id }) => (can(user, LG.view) ? ledgerStory(module, id) : null),
  },
};
