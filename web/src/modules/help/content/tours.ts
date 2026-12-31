import type { Tour } from "../types";

/**
 * Guided tours on the real screens. They only point: the user does everything, so nothing is written
 * without them. handbook.test.ts checks that the menu entries, buttons and fields still exist.
 */
export const TOURS: Tour[] = [
  {
    id: "facture", title: "Votre première facture", right: "sales.invoice.edit",
    steps: [
      { say: "Ouvrez les factures.", target: { nav: "/sales/t/factures" }, until: /^\/sales\/t\/factures/ },
      { say: "Cliquez ici pour en créer une. Au clavier : [[n]].", target: { button: "Nouvelle facture" }, until: /^\/sales\/new\/factures/ },
      { say: "Tapez quelques lettres du client, puis choisissez-le dans la liste.", target: { css: 'input[placeholder^="Rechercher un client"]' } },
      { say: "Scannez un article ou tapez son nom. `3*ref` met la quantité 3.", target: { css: "#line-search" } },
      { say: "Enregistrez : c'est un brouillon, vous pouvez encore tout changer ou le supprimer.", target: { button: "Enregistrer" }, until: /^\/sales\/\d+/ },
      { say: "Quand tout est juste, {{Valider}} donne le numéro définitif. **C'est une vraie facture** : pour un simple essai, supprimez plutôt le brouillon dans le menu {{Plus}}.", target: { button: "Valider" } },
    ],
  },
  {
    id: "encaisser", title: "Enregistrer un paiement", right: "payments.customer.edit",
    steps: [
      { say: "Ouvrez les encaissements.", target: { nav: "/payments/t/clients" }, until: /^\/payments\/t\/clients/ },
      { say: "Créez un encaissement.", target: { button: "Nouvel encaissement" }, until: /^\/payments\/new\/clients/ },
      { say: "Choisissez le client : son solde est affiché à droite de son nom.", target: { css: 'input[placeholder^="Rechercher un client"]' } },
      { say: "Tapez le montant reçu.", target: { css: "#pay-value" } },
      { say: "Regardez le lettrage : les factures les plus anciennes sont réglées d'abord. Changez-le si besoin, puis enregistrez.", target: { button: "Enregistrer" } },
    ],
  },
  {
    id: "cheques", title: "Porter les chèques à la banque", right: "payments.instruments.manage",
    steps: [
      { say: "Ouvrez les effets.", target: { nav: "/payments/portfolio" }, until: /^\/payments\/portfolio/ },
      { say: "Restez sur {{À remettre}} : les chèques y sont classés par échéance.", target: { button: "À remettre" } },
      { say: "Cochez les chèques à déposer. Leur total s'affiche en haut.", target: { css: 'main tbody input[type="checkbox"]' } },
      { say: "Créez le bordereau. Il s'imprime pour la banque.", target: { button: "Remettre en banque" } },
    ],
  },
  {
    id: "reception", title: "Recevoir une commande", right: "purchases.receipt.edit",
    steps: [
      { say: "Ouvrez les commandes fournisseurs.", target: { nav: "/purchases/t/commandes" }, until: /^\/purchases\/t\/commandes/ },
      { say: "Ouvrez la commande qui vient d'arriver. Elle doit être validée.", target: { css: "main tbody tr[data-row]" }, until: /^\/purchases\/\d+/ },
      { say: "Cliquez ici, puis choisissez le bon de réception.", target: { button: "Transformer en…" } },
      { say: "Corrigez les quantités vraiment reçues, enregistrez, puis validez : le stock augmente.", target: { button: "Valider" } },
    ],
  },
  {
    id: "inventaire", title: "Compter un rayon", right: "stock.counts.manage",
    steps: [
      { say: "Ouvrez l'état du stock.", target: { nav: "/stock" }, until: /^\/stock$/ },
      { say: "Commencez un inventaire.", target: { button: "Inventaire" }, until: /^\/stock\/operations\/new\/count/ },
      { say: "Choisissez le dépôt que vous comptez.", target: { field: "Dépôt" } },
      { say: "Scannez ou tapez chaque article du rayon.", target: { css: "#line-search" } },
      { say: "Enregistrez de temps en temps. Rien ne change dans le stock avant {{Valider}}.", target: { button: "Enregistrer" } },
    ],
  },
  {
    id: "produit", title: "Votre premier article", right: "products.items.create",
    steps: [
      { say: "Ouvrez les produits.", target: { nav: "/products" }, until: /^\/products$/ },
      { say: "Créez un article.", target: { button: "Nouveau produit" }, until: /^\/products\/new/ },
      { say: "Donnez-lui une désignation claire : c'est elle que le vendeur cherchera.", target: { field: "Désignation" } },
      { say: "La référence doit être unique.", target: { field: "Référence" } },
      { say: "Vérifiez la TVA, puis descendez pour le prix de vente et le fournisseur.", target: { field: "TVA" } },
      { say: "Enregistrez.", target: { button: "Enregistrer" } },
    ],
  },
  {
    id: "societe", title: "Vos premiers réglages", right: "core.settings.manage",
    steps: [
      { say: "Tous les réglages sont ici.", target: { nav: "/settings" }, until: /^\/settings/ },
      { say: "Commencez par la fiche de votre société.", target: { nav: "/settings/company" }, until: /^\/settings\/company/ },
      { say: "Sans matricule fiscal, aucune facture ne peut être validée.", target: { field: "Matricule fiscal" } },
      { say: "Enregistrez.", target: { button: "Enregistrer" } },
      { say: "Vérifiez ensuite le timbre et les retenues.", target: { nav: "/settings/taxes" }, until: /^\/settings\/taxes/ },
      { say: "Ce qui se passe quand le stock manque ou qu'une vente est à perte.", target: { nav: "/settings/controls" }, until: /^\/settings\/controls/ },
      { say: "Et enfin la forme de vos numéros.", target: { nav: "/settings/numbering" }, until: /^\/settings\/numbering/ },
    ],
  },
  {
    id: "modele", title: "Votre premier modèle d'impression", right: "printing.templates.manage",
    steps: [
      { say: "Ouvrez les paramètres.", target: { nav: "/settings" }, until: /^\/(settings|printing)/ },
      { say: "Puis les modèles d'impression.", target: { nav: "/printing" }, until: /^\/printing/ },
      { say: "Choisissez un document à gauche, puis un point de départ ici. La page s'affiche en grand : cliquez alors sur « Créer un modèle ».", target: { css: "[data-print-starts]" }, until: /^\/printing\/.+/ },
      { say: "Voici la feuille. Cliquez sur une cellule et tapez : comme dans Excel.", target: { css: "[data-print-grid]" } },
      { say: "Les informations de vos documents sont ici, par groupe. Un clic sur l'une d'elles la met dans la cellule choisie.", target: { button: "Champs" } },
      { say: "Regardez le résultat sur la page.", target: { button: "Aperçu" } },
      { say: "Enregistrez quand il vous plaît. Tant que vous ne le choisissez pas par défaut, rien ne change à l'impression.", target: { button: "Enregistrer" } },
    ],
  },
];
export const tour = (id: string) => TOURS.find((t) => t.id === id);
