import type { Release } from "../types";

/**
 * What changed for the users, newest first. The first entry is the version of the application.
 * Only what a user can notice, in their words; `article` leads to how to use it.
 */
export const CHANGELOG: Release[] = [
  {
    version: "0.9.0",
    date: "2026-12-29",
    title: "Modèles d'impression, filtres, tri et totaux",
    summary: "Vos documents s'impriment avec votre mise en page. Les listes se filtrent en quelques mots, se trient d'un clic, additionnent leurs montants, et chacun choisit ses colonnes.",
    changes: [
      { kind: "new", topic: "core", text: "**Modèles d'impression** : préparez vos devis, factures, bons et reçus dans une feuille comme sous Excel, avec logo, couleurs, champs et formules. La page imprimée se met à jour à côté pendant que vous tapez. Dans Paramètres → Modèles d'impression. Vous pouvez y coller votre facture Excel.", article: "modeles-impression" },
      { kind: "new", topic: "core", text: "**Plusieurs modèles par document** : l'un sert par défaut, les autres se choisissent à côté de {{Imprimer}}. En A4, A5 ou ticket, avec original et duplicata.", article: "modeles-impression" },
      { kind: "new", topic: "core", text: "**Versions d'un modèle** : les 3 dernières sont gardées. Le bouton {{Versions}} les montre en grand et permet d'en reprendre une.", article: "modeles-impression" },
      { kind: "better", topic: "core", text: "**Page d'impression** : la page entière tient à l'écran, ou prend toute la largeur. Vos modèles sont à gauche, en miniature, avec le document lui-même : un clic en change.", article: "modeles-impression" },
      { kind: "better", topic: "core", text: "**Documents sur plusieurs pages** : les titres du tableau se répètent, les pages sont numérotées, et un brouillon ou un document annulé le dit en travers de la page." },
      { kind: "new", topic: "start", text: "**Filtres par étiquettes** : tapez « ce mois », « après le 28/12 », « du 1/12 au 15/12 », « échu », « > 1000 » ou un nom dans la recherche des ventes, achats, règlements, effets et soldes, puis [[enter]]. Aussi par clic droit sur une ligne. Un double-clic sur une étiquette change sa valeur.", article: "filtrer-une-liste" },
      { kind: "new", topic: "start", text: "**Vos filtres enregistrés** : gardez un filtre sous un nom et retrouvez-le dans {{Mes filtres}}. L'étoile l'applique à chaque ouverture de la liste.", article: "filtrer-une-liste" },
      { kind: "new", topic: "start", text: "**Totaux** sous chaque colonne de montants, pour toutes les pages de la liste : HT et TTC, soldes par ancienneté, retenues, effets, facturé par client…", article: "listes-colonnes-totaux" },
      { kind: "new", topic: "start", text: "**Tri par colonne** : cliquez sur un titre pour trier toute la liste, par exemple du plus gros montant au plus petit. Un deuxième clic inverse le sens.", article: "listes-colonnes-totaux" },
      { kind: "new", topic: "start", text: "**Tout sélectionner** : dans les ventes, les achats et les effets, la case en haut de la liste coche toute la page. Un tiret indique une sélection partielle, et Maj + clic coche une suite de lignes.", article: "listes-colonnes-totaux" },
      { kind: "fixed", topic: "payments", text: "Effets cochés sur plusieurs pages : le montant affiché et l'action portent sur tous, plus seulement sur ceux de la page.", article: "cheques-et-traites" },
      { kind: "new", topic: "start", text: "**Colonnes à votre goût** : masquez-les ou déplacez-les avec {{Colonnes}}, à droite des titres. Le réglage est pour vous seul.", article: "listes-colonnes-totaux" },
      { kind: "new", topic: "start", text: "**Qui a créé le document** : une colonne le dit dans les listes des ventes, des achats et des règlements.", article: "journal-activite" },
      { kind: "new", topic: "products", text: "**Prix de vente depuis le coût** : dans la fiche d'un article, tapez un pourcentage dans {{Coût + %}} et le prix se calcule. Plus besoin de chercher le prix d'achat ni de calculatrice.", article: "creer-article" },
      { kind: "new", topic: "start", text: "**Dates plus rapides à saisir** : tapez `5/12`, `051226`, `+30` ou `demain`, ou choisissez dans le nouveau calendrier. Une échéance se remplit d'un clic : {{30 j}}, {{60 j}}, {{90 j}} ou {{Fin de mois}}.", article: "saisir-une-date" },
      { kind: "better", topic: "start", text: "**Listes de choix** plus lisibles et identiques partout : les premières lettres mènent à un choix, et les longues listes ont une recherche.", article: "saisir-une-date" },
      { kind: "better", topic: "sales", text: "**Prix TTC dans sa colonne** : avec une liste TTC, le prix exact s'affiche dans **P.U. TTC**, à côté du prix HT. Les champs d'une ligne restent bien alignés.", article: "prix-et-remises" },
      { kind: "fixed", topic: "start", text: "Dans un document de vente ou d'achat, le cadre du total garde sa taille quand vous agrandissez les notes." },
      { kind: "better", topic: "start", text: "Une liste qui a un **filtre par défaut** s'ouvre directement filtrée, sans charger d'abord toute la liste.", article: "filtrer-une-liste" },
      { kind: "better", topic: "payments", text: "Dans les encaissements et les décaissements, un **remboursement** s'affiche avec le signe moins et se soustrait du total.", article: "listes-colonnes-totaux" },
      { kind: "fixed", topic: "payments", text: "Le nombre de bordereaux affiché tient compte de la recherche." },
    ],
  },
  {
    version: "0.8.0",
    date: "2026-12-28",
    title: "Manuel intégré",
    summary: "L'aide est maintenant dans l'application, sur chaque écran.",
    changes: [
      { kind: "new", topic: "start", text: "**Manuel interactif** : des exemples à jouer, des visites guidées et l'explication des messages. [[f1]] ouvre l'aide de l'écran en cours.", article: "obtenir-de-l-aide" },
      { kind: "new", topic: "start", text: "**Que faire ?** : quand l'application refuse ou prévient, elle explique pourquoi et comment continuer.", article: "obtenir-de-l-aide" },
      { kind: "new", topic: "start", text: "**Message pour le support** : préparé avec la version, l'écran et les dernières erreurs. Il ne reste qu'à l'envoyer.", article: "obtenir-de-l-aide" },
      { kind: "fixed", topic: "start", text: "Le menu de gauche indique où vous êtes, même dans un règlement, un document ou un relevé de compte ouvert.", article: "premiers-pas" },
    ],
  },
  {
    version: "0.7.0",
    date: "2026-12-28",
    title: "Comptabilité, radar et corrections",
    summary: "La déclaration du mois se prépare toute seule, et le radar montre ce qui demande une action.",
    changes: [
      { kind: "new", topic: "start", text: "**Radar** : ce qui demande une action, ce qui est à surveiller, et l'argent attendu sur six semaines.", article: "radar" },
      { kind: "new", topic: "accounting", text: "**Déclaration mensuelle** calculée depuis vos factures et règlements, avec les contrôles à faire avant le dépôt.", article: "declaration-mensuelle" },
      { kind: "new", topic: "accounting", text: "**Dossier fiscal** en un fichier Excel pour l'expert-comptable, et journaux des ventes, achats et retenues.", article: "dossier-expert" },
      { kind: "new", topic: "accounting", text: "**Fichier TEJ** des certificats de retenue, et calendrier des échéances fiscales.", article: "fichier-tej" },
      { kind: "new", topic: "sales", text: "**Corriger une facture** validée que le client n'a pas reçue, sans changer son numéro. Droit réservé à l'administrateur.", article: "corriger-facture" },
      { kind: "new", topic: "sales", text: "**Rattacher** après coup un document saisi à la main à sa commande ou à son bon de livraison.", article: "rattacher" },
      { kind: "new", topic: "sales", text: "**Solder le reste** d'une commande que le client ne prendra pas.", article: "devis-commande-livraison" },
      { kind: "new", topic: "start", text: "**Clic droit** partout : les actions possibles sur une ligne, sans ouvrir le document.", article: "premiers-pas" },
      { kind: "new", topic: "sales", text: "Les **promotions** sont signalées sur les documents et dans la liste des produits.", article: "listes-de-prix" },
      { kind: "better", topic: "sales", text: "Les prix des listes TTC restent exacts : 100 × 10,000 DT font 1 000,000 DT.", article: "prix-et-remises" },
      { kind: "better", topic: "sales", text: "Avertissement avant de valider une saisie en double, un prix d'achat étrange ou une TVA différente de l'article.", article: "rattacher" },
      { kind: "better", topic: "sales", text: "Matricule fiscal obligatoire sur la facture d'une société. Un avoir part toujours de sa facture.", article: "faire-avoir" },
      { kind: "better", topic: "purchases", text: "Facture fournisseur arrivée en retard : la TVA est déduite le mois de sa réception.", article: "facture-fournisseur" },
      { kind: "better", topic: "core", text: "Les sauvegardes sont vérifiées, et une sauvegarde est faite avant chaque mise à jour.", article: "sauvegardes" },
      { kind: "fixed", topic: "start", text: "Un raccourci n'ouvre plus qu'un seul écran : [[g g]] le radar, [[g q]] les certificats TEJ, [[g z]] le dossier fiscal.", article: "raccourcis" },
      { kind: "fixed", topic: "stock", text: "Un inventaire validé plus tard ne perd plus les ventes faites depuis le comptage.", article: "faire-inventaire" },
      { kind: "fixed", topic: "start", text: "Un chargement qui échoue affiche une erreur, et non plus une liste vide." },
    ],
  },
  {
    version: "0.6.0",
    date: "2026-12-26",
    title: "Retenues à la source",
    summary: "Toutes les retenues au même endroit, et les certificats qui manquent.",
    changes: [
      { kind: "new", topic: "payments", text: "**Liste des retenues** faites et subies, par mois, tiers ou taux, avec export pour Excel.", article: "retenue-source" },
      { kind: "new", topic: "payments", text: "**Certificats manquants** : voyez quels clients relancer.", article: "retenue-source" },
      { kind: "new", topic: "payments", text: "Choix d'inclure ou non le timbre fiscal dans la base de la retenue.", article: "retenue-source" },
    ],
  },
  {
    version: "0.5.0",
    date: "2026-12-24",
    title: "Contrôles et raccourcis",
    summary: "Des garde-fous avant de valider, et moins de clics pour créer.",
    changes: [
      { kind: "new", topic: "sales", text: "Contrôle des **ventes à perte** et des articles gratuits.", article: "controles" },
      { kind: "new", topic: "sales", text: "**Créer un client** sans quitter le document en cours.", article: "vendre-au-comptoir" },
      { kind: "new", topic: "start", text: "Raccourcis de création, comme [[c f]] pour une facture, et flèches pour revenir à l'écran précédent.", article: "raccourcis" },
      { kind: "new", topic: "core", text: "**Clôture de période** : plus rien ne change avant la date choisie.", article: "periode-cloturee" },
      { kind: "better", topic: "sales", text: "Changer le client ou la liste de prix met à jour les prix et les remises des lignes, avec {{Rétablir}} pour revenir en arrière.", article: "prix-et-remises" },
      { kind: "fixed", topic: "start", text: "Deux personnes sur le même brouillon : la deuxième est prévenue au lieu d'effacer le travail de la première." },
    ],
  },
  {
    version: "0.4.0",
    date: "2026-12-23",
    title: "Import des produits",
    summary: "Votre catalogue depuis Excel, avec un aperçu avant d'écrire.",
    changes: [{ kind: "new", topic: "products", text: "**Import CSV et Excel** en quatre étapes, avec vérification ligne par ligne.", article: "importer-articles" }],
  },
  {
    version: "0.3.0",
    date: "2026-12-23",
    title: "Règlements",
    summary: "Encaisser, payer, et suivre les chèques jusqu'à la banque.",
    changes: [
      { kind: "new", topic: "payments", text: "**Encaissements et règlements**, avec affectation aux factures.", article: "encaisser" },
      { kind: "new", topic: "payments", text: "**Chèques et traites** : portefeuille, bordereau de remise, impayés.", article: "cheques-et-traites" },
      { kind: "new", topic: "payments", text: "**Soldes et relevés** de compte, et plafond de crédit par client.", article: "suivre-les-impayes" },
    ],
  },
  {
    version: "0.2.0",
    date: "2026-12-23",
    title: "Stock et achats",
    summary: "Du bon de commande fournisseur à la quantité disponible.",
    changes: [
      { kind: "new", topic: "stock", text: "**Stock** par dépôt, transferts, ajustements et inventaires.", article: "comprendre-stock" },
      { kind: "new", topic: "purchases", text: "**Achats** : commandes, réceptions, factures et avoirs fournisseurs.", article: "receptionner" },
      { kind: "new", topic: "stock", text: "**Réapprovisionnement** : une commande par fournisseur pour ce qui manque.", article: "reapprovisionner" },
    ],
  },
  {
    version: "0.1.0",
    date: "2026-12-23",
    title: "Première version",
    summary: "Catalogue, ventes et utilisateurs.",
    changes: [
      { kind: "new", topic: "sales", text: "**Devis, commandes, livraisons, factures et avoirs**, avec TVA, FODEC et timbre.", article: "devis-commande-livraison" },
      { kind: "new", topic: "products", text: "**Catalogue** : variantes, listes de prix, fournisseurs.", article: "creer-article" },
      { kind: "new", topic: "core", text: "**Utilisateurs et rôles**, avec un journal d'activité.", article: "roles-et-droits" },
    ],
  },
];

/** The version of the application, shown in the handbook and sent with a support request. */
export const APP_VERSION = CHANGELOG[0].version;
