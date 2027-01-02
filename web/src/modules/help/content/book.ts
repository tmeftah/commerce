import type { Rich } from "../types";

/**
 * The handbook as a book: one order, the one of the work, from the first day to the end of the year. Each page is an
 * article, with the situations people meet at that point. api/src/handbook.test.ts checks that nothing is left out.
 */
export interface Section {
  article: string;
  /** Situations told on this page, the most common first. Same module as the article, so that none is lost when one is off. */
  cases?: string[];
  /** Screen shown as its picture, when it isn't the one the article opens. null: no picture. */
  shot?: string | null;
}
export interface Chapter {
  id: string;
  /** In the contents: one or two words. */
  label: string;
  title: string;
  intro: Rich[];
  /** The chapter at a glance: what follows what. */
  flow: { label: string; article: string }[];
  sections: Section[];
}

export const BOOK: Chapter[] = [
  {
    id: "commencer", label: "Commencer", title: "Prendre ses repères",
    intro: [
      "Une heure suffit pour se sentir chez soi. L'application se compose d'un menu à gauche, de listes, et de fiches que vous ouvrez d'un clic. Ce que vous apprenez sur une liste marche sur toutes les autres.",
      "Vous pouvez essayer sans crainte : un document reste un brouillon tant que vous ne l'avez pas validé.",
    ],
    flow: [{ label: "Se repérer", article: "premiers-pas" }, { label: "Lire une liste", article: "listes-colonnes-totaux" }, { label: "Filtrer", article: "filtrer-une-liste" }, { label: "Suivre sa journée", article: "radar" }],
    sections: [
      { article: "premiers-pas" },
      { article: "poser-une-question", shot: null },
      { article: "situations", shot: null },
      { article: "listes-colonnes-totaux", shot: "/customers" },
      { article: "filtrer-une-liste", shot: "/sales/t/factures" },
      { article: "saisir-une-date", shot: "/sales/new/factures" },
      { article: "radar" },
      { article: "memoire", shot: null },
      { article: "raccourcis" },
      { article: "mon-compte" },
      { article: "obtenir-de-l-aide" },
    ],
  },
  {
    id: "preparer", label: "Préparer", title: "Préparer la société",
    intro: [
      "Avant la première facture, l'application a besoin de connaître votre société, vos articles, vos clients et les personnes qui vont travailler avec vous.",
      "Rien n'oblige à tout saisir d'un coup. La fiche de la société d'abord, car elle s'imprime sur chaque facture. Le reste peut venir au fil des ventes.",
    ],
    flow: [{ label: "La société", article: "fiche-societe" }, { label: "L'équipe", article: "creer-utilisateur" }, { label: "Les articles", article: "creer-article" }, { label: "Les clients", article: "creer-client" }],
    sections: [
      { article: "mettre-en-route" },
      { article: "fiche-societe" },
      { article: "regler-les-taxes" },
      { article: "numerotation" },
      { article: "creer-utilisateur", cases: ["salarie-qui-part"] },
      { article: "roles-et-droits" },
      { article: "creer-article" },
      { article: "importer-articles" },
      { article: "listes-de-prix" },
      { article: "creer-client", cases: ["client-exonere"] },
      { article: "creer-fournisseur" },
      { article: "depots" },
    ],
  },
  {
    id: "acheter", label: "Acheter", title: "De la commande à la facture du fournisseur",
    intro: [
      "Un achat laisse trois papiers : ce que vous avez demandé, ce qui est arrivé, ce que l'on vous facture. Les trois sont rarement identiques, et c'est là que l'argent se perd.",
      "L'application les compare pour vous. Vous pouvez aussi sauter des étapes : une facture fournisseur se saisit très bien toute seule.",
    ],
    flow: [{ label: "Commande", article: "commander-fournisseur" }, { label: "Réception", article: "receptionner" }, { label: "Facture", article: "facture-fournisseur" }, { label: "Retour", article: "avoir-fournisseur" }],
    sections: [
      { article: "commander-fournisseur", cases: ["fournisseur-en-retard", "prix-fournisseur-augmente"] },
      { article: "receptionner", cases: ["recu-moins-que-commande", "recu-sans-facture"] },
      { article: "facture-fournisseur", cases: ["loyer", "facture-fournisseur-en-retard", "honoraires-comptable", "achat-ordinateur", "achat-voiture", "frais-de-transport-sur-achat", "import-et-douane", "fournisseur-sans-matricule", "papier-perdu"] },
      { article: "avoir-fournisseur", cases: ["recu-abime", "facture-fournisseur-fausse", "ristourne-fournisseur"] },
      { article: "reglages-achats" },
    ],
  },
  {
    id: "vendre", label: "Vendre", title: "Du devis à la facture",
    intro: [
      "Un client demande un prix, il accepte, vous livrez, vous facturez. Chaque document naît du précédent : vous ne retapez rien, et l'application sait toujours ce qui reste à livrer et à facturer.",
      "Au comptoir, tout cela tient en une seule facture. Commencez par l'étape qui vous arrange.",
    ],
    flow: [{ label: "Devis, commande, livraison", article: "devis-commande-livraison" }, { label: "Facture", article: "vendre-au-comptoir" }, { label: "Correction", article: "corriger-facture" }, { label: "Avoir", article: "faire-avoir" }],
    sections: [
      { article: "devis-commande-livraison", cases: ["livre-pas-facture", "facture-oubliee", "prendre-un-gros-contrat"] },
      { article: "vendre-au-comptoir", cases: ["client-de-passage", "cadeau-a-un-client", "panne-ou-coupure"] },
      { article: "prix-et-remises", shot: null, cases: ["faire-une-remise", "vendre-a-perte"] },
      { article: "rattacher", cases: ["facture-en-double"], shot: "/sales/t/livraisons" },
      { article: "corriger-facture", cases: ["facture-mauvais-client", "tva-fausse", "mauvaise-date"] },
      { article: "faire-avoir", cases: ["client-rend-marchandise", "client-conteste-le-prix", "remise-de-fin-d-annee"] },
      { article: "controles" },
    ],
  },
  {
    id: "encaisser", label: "Encaisser et payer", title: "L'argent qui entre, l'argent qui sort",
    intro: [
      "Une vente n'est finie que le jour où elle est payée. Ce chapitre suit l'argent : les espèces, les chèques qui attendent leur date, la retenue à la source, et les clients qu'il faut relancer.",
      "Un règlement se pose sur une ou plusieurs factures. L'application en déduit qui vous doit quoi, et depuis combien de temps.",
    ],
    flow: [{ label: "Encaisser", article: "encaisser" }, { label: "Chèques et traites", article: "cheques-et-traites" }, { label: "Relancer", article: "suivre-les-impayes" }, { label: "Payer", article: "payer-fournisseur" }],
    sections: [
      { article: "encaisser", cases: ["client-paie-en-plusieurs-fois", "acompte-client", "client-paie-trop", "client-aussi-fournisseur", "reglement-mauvais-client"] },
      { article: "cheques-et-traites", cases: ["cheque-impaye", "cheque-post-date", "payer-par-traite"] },
      { article: "suivre-les-impayes", cases: ["client-ne-paie-pas", "manque-de-tresorerie", "client-en-faillite"] },
      { article: "plafond-credit", cases: ["accorder-un-delai", "client-depasse-plafond"] },
      { article: "payer-fournisseur", cases: ["avance-au-fournisseur", "gros-paiement-especes"] },
      { article: "retenue-source", cases: ["client-retient-a-la-source", "retenue-sur-fournisseur", "retenue-oubliee", "certificat-de-retenue-manquant"] },
    ],
  },
  {
    id: "stock", label: "Stock", title: "Savoir ce qu'il y a dans le dépôt",
    intro: [
      "Livrer fait baisser le stock, recevoir le fait monter. Vous n'avez rien à tenir à la main : chaque pièce qui bouge laisse une trace, avec sa date et son document.",
      "Reste la vraie vie : la casse, le vol, les erreurs de comptage. Un inventaire de temps en temps remet l'écran et le rayon d'accord.",
    ],
    flow: [{ label: "Lire le stock", article: "comprendre-stock" }, { label: "Commander", article: "reapprovisionner" }, { label: "Compter", article: "faire-inventaire" }, { label: "Corriger", article: "ajuster-transferer" }],
    sections: [
      { article: "comprendre-stock", cases: ["carton-ou-piece"] },
      { article: "reapprovisionner", cases: ["client-attend-rupture"] },
      { article: "stock-faux", cases: ["stock-negatif"] },
      { article: "faire-inventaire", cases: ["ecart-inventaire", "inventaire-de-fin-d-annee"] },
      { article: "ajuster-transferer", cases: ["marchandise-cassee", "marchandise-volee", "marchandise-perimee", "retour-garantie", "article-pour-soi"] },
      { article: "analyse-abc", cases: ["stock-qui-dort"] },
    ],
  },
  {
    id: "compter", label: "Tenir les comptes", title: "La comptabilité, sans être comptable",
    intro: [
      "Vos factures et vos règlements s'écrivent tout seuls dans les livres. Il reste ce qui ne passe pas par un document de vente ou d'achat : la facture STEG, les salaires, le crédit, les frais de banque.",
      "Pour cela, vous dites ce qui s'est passé. L'application choisit les comptes et montre l'écriture avant de l'enregistrer.",
    ],
    flow: [{ label: "Démarrer", article: "comptabilite-demarrer" }, { label: "Saisir une dépense", article: "saisir-operation" }, { label: "Relire", article: "ecritures" }, { label: "Rapprocher la banque", article: "rapprocher-banque" }],
    sections: [
      { article: "comptabilite-demarrer" },
      { article: "soldes-de-depart", cases: ["changer-de-comptable"] },
      { article: "saisir-operation", cases: ["facture-steg", "facture-telephone", "carburant", "assurance-annuelle", "repas-et-cadeaux", "depense-sans-facture", "vignette-et-taxes"] },
      { article: "modeles-d-ecritures", cases: ["salaires-du-mois", "avance-sur-salaire", "cnss-en-retard"] },
      { article: "ecritures", cases: ["ecart-de-caisse", "gerant-paie-de-sa-poche", "gerant-prend-de-l-argent", "vol-de-caisse"] },
      { article: "rapprocher-banque", cases: ["versement-especes", "virement-inconnu", "agios-et-decouvert", "credit-bancaire"] },
      { article: "comptes-et-balance" },
      { article: "tva-par-taux" },
      { article: "immobilisations" },
      { article: "journaux-comptables" },
      { article: "comptes-automatiques" },
    ],
  },
  {
    id: "declarer", label: "Déclarer", title: "Les impôts de chaque mois",
    intro: [
      "Chaque mois, l'État attend une déclaration : la TVA, les retenues, les taxes sur les salaires et le chiffre d'affaires. L'application la prépare avec vos documents. Vous la relisez, vous la déposez, vous la notez comme déposée.",
      "Un oubli se rattrape. Ce chapitre dit comment, sans changer ce qui est déjà déposé.",
    ],
    flow: [{ label: "Voir les dates", article: "echeances" }, { label: "Déclarer", article: "declaration-mensuelle" }, { label: "Retenues sur TEJ", article: "fichier-tej" }, { label: "Envoyer le dossier", article: "dossier-expert" }],
    sections: [
      { article: "echeances", cases: ["acomptes-provisionnels", "trois-mois-de-retard"] },
      { article: "declaration-mensuelle", cases: ["tva-plus-que-prevu", "declaration-en-retard", "credit-de-tva", "mois-sans-activite"] },
      { article: "fichier-tej", cases: ["tej-refuse"] },
      { article: "periode-cloturee", cases: ["achat-oublie-dans-la-tva", "mois-cloture", "declaration-deja-deposee-fausse"], shot: "/accounting/declarations" },
      { article: "dossier-expert", cases: ["controle-fiscal"] },
    ],
  },
  {
    id: "finir", label: "Finir l'année", title: "Du bénéfice au bilan",
    intro: [
      "À la fin de l'année, on compte ce qui reste, on rattache à l'année ce qui lui appartient, et on regarde ce que l'on a gagné.",
      "La clôture se fait par étapes, et l'application vérifie chacune avant la suivante. C'est le bon moment pour s'asseoir avec votre expert-comptable.",
    ],
    flow: [{ label: "Lire ses résultats", article: "etats-financiers" }, { label: "Calculer l'impôt", article: "resultat-fiscal" }, { label: "Clôturer", article: "valider-et-cloturer" }],
    sections: [
      { article: "etats-financiers" },
      { article: "resultat-fiscal", cases: ["client-douteux", "annee-en-perte"] },
      { article: "valider-et-cloturer", cases: ["cloturer-l-annee", "facture-a-cheval", "charge-payee-d-avance"] },
    ],
  },
  {
    id: "regler", label: "Régler et protéger", title: "Adapter l'application, garder ses données",
    intro: [
      "Les réglages d'origine conviennent à la plupart des sociétés. On vient ici pour changer l'allure des factures, laisser l'application faire plus de choses seule, ou interdire ce qui ne doit plus bouger.",
      "Une page mérite d'être lue par tout le monde : celle des sauvegardes.",
    ],
    flow: [{ label: "Changer un réglage", article: "regler-l-application" }, { label: "Ses imprimés", article: "modeles-impression" }, { label: "Sauvegarder", article: "sauvegardes" }, { label: "Savoir qui a fait quoi", article: "journal-activite" }],
    sections: [
      { article: "regler-l-application" },
      { article: "apparence" },
      { article: "automatismes" },
      { article: "modeles-impression" },
      { article: "formules-modele", shot: null },
      { article: "sauvegardes" },
      { article: "cloturer-une-periode" },
      { article: "journal-activite" },
    ],
  },
];
