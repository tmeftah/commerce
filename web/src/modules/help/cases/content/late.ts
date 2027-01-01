import { cnssOf, formatAmount as dt } from "@app/shared";
import { operation, part, purchase, sale, saleTotal } from "../book";
import type { Case } from "../types";
import { declared, paidToState, penaltyOf } from "./tax";

export const LATE: Case[] = [
  {
    id: "trois-mois-de-retard",
    group: "late", topic: "accounting",
    title: "J'ai trois mois de retard partout",
    asks: ["trois mois de retard", "plusieurs déclarations en retard", "rien saisi depuis des mois", "rattraper plusieurs mois de comptabilité", "je suis noyé dans les papiers en retard", "par où commencer pour rattraper le retard"],
    keywords: "rattrapage rattraper plan urgence retard mois déclarations pénalités noyé débordé ordre amnistie remise cnss tej carton",
    story: "Janvier 2027. Le comptable de Pièces Auto Zarrouk est parti en septembre, et personne n'a repris. Septembre, octobre et novembre ne sont pas déclarés. Il y a deux cartons de factures, et décembre arrive.",
    answer: (v) => {
      const fees = [v.waiver ? 0 : penaltyOf(v.sep, "2026-09", "2027-01"), penaltyOf(v.oct, "2026-10", "2027-01"), penaltyOf(v.nov, "2026-11", "2027-01")];
      return `C'est rattrapable en deux semaines. Un mois après l'autre, **le plus ancien d'abord**, et décembre à l'heure : on arrête le retard avant de le réparer. Tout payé en janvier : ${dt(v.sep + v.oct + v.nov)} DT de TVA et environ ${dt(fees[0] + fees[1] + fees[2])} DT de pénalités.`;
    },
    inputs: [
      { key: "sep", label: "TVA à payer, septembre", type: "amount", value: 1_800_000, fill: "amount" },
      { key: "oct", label: "TVA à payer, octobre", type: "amount", value: 2_200_000, fill: "amount2" },
      { key: "nov", label: "TVA à payer, novembre", type: "amount", value: 1_600_000 },
      { key: "waiver", label: "Septembre déposé et payé entre le 1er janvier et le 30 septembre 2027", type: "check", value: 1 },
    ],
    play: (v) => {
      const month = (name: string, vat: number, fee: number) => [declared(`Déclaration ${name}${fee ? ", pénalité comprise" : ""}`, { collected: vat, deductible: 0 }, fee), paidToState(`Paiement de la déclaration ${name}`, { vat, other: fee })];
      const [f9, f10, f11] = [v.waiver ? 0 : penaltyOf(v.sep, "2026-09", "2027-01"), penaltyOf(v.oct, "2026-10", "2027-01"), penaltyOf(v.nov, "2026-11", "2027-01")];
      return [
        {
          when: "Jour 1", title: "Vous arrêtez l'hémorragie",
          text: "Aujourd'hui, on ne rattrape rien. On fait en sorte que le retard ne grandisse plus.",
          steps: [
            "À partir de ce matin, chaque vente et chaque paiement se saisit **le jour même**. Le carton, c'est pour le passé.",
            "Notez les dates qui arrivent dans {{Échéances fiscales}} : la CNSS du trimestre le 15 janvier, la déclaration de décembre le 20.",
            "Appelez votre expert-comptable : dites-lui où vous en êtes, sans arrondir.",
          ],
          open: { to: "/accounting/obligations", label: "Voir les échéances", right: "accounting.declaration.view" },
        },
        {
          when: "Jours 2 à 5", title: "Vous triez, puis vous saisissez mois par mois",
          text: "Quatre piles : septembre, octobre, novembre, décembre. Dans chacune, commencez par ce qui change la TVA.",
          steps: [
            "**Ventes d'abord** : ce que vous devez en dépend, et les numéros doivent suivre les dates. Du plus ancien au plus récent.",
            "**Achats ensuite** : chaque facture retrouvée fait baisser la TVA à payer.",
            "**Règlements** : le relevé de banque sert de liste, rien ne s'oublie. Les retenues à la source s'y trouvent.",
            "**Le reste** (loyer, téléphone, salaires) : en comptabilité, si vous la tenez ici.",
          ],
          open: { to: "/purchases/new/factures", label: "Saisir une facture fournisseur", right: "purchases.invoice.edit" },
        },
        {
          when: "Jour 6", title: "Septembre : le plus ancien en premier", by: "app", tone: v.waiver ? "ok" : undefined,
          text: v.waiver
            ? "Le crédit de TVA passe d'un mois au suivant : sans septembre, octobre serait faux. Et une bonne nouvelle : la loi de finances 2027 efface la pénalité des déclarations dont la date limite était **avant le 31 octobre 2026**. Septembre était à déposer le 20 octobre : il en profite, si l'impôt est payé au dépôt."
            : `Le crédit de TVA passe d'un mois au suivant : sans septembre, octobre serait faux. Sans la remise de 2027, la pénalité serait d'environ ${dt(f9)} DT.`,
          steps: ["Lisez {{Contrôles avant dépôt}}, déposez, puis {{Marquer déposée}} avec la quittance.", ...(v.waiver ? ["L'application ne connaît pas cette remise : elle affiche quand même une {{Pénalité estimée}}. Fiez-vous à la quittance."] : [])],
          open: { to: "/accounting/declarations/2026-09", label: "Ouvrir septembre 2026", right: "accounting.declaration.view" },
          entry: month("de septembre", v.sep, f9),
        },
        {
          when: "Jours 7 et 8", title: "Octobre, puis novembre, avant la fin du mois", by: "app", tone: "warn",
          text: `Ceux-là n'ont pas la remise. Environ ${dt(f10)} DT pour octobre et ${dt(f11)} DT pour novembre. Chaque mois commencé ajoute 1,25 %, et au-delà de 60 jours 3 % de plus : novembre passe ce cap en février.`,
          steps: ["Ajoutez la pénalité payée sous {{Autres taxes}}, pour que le total soit celui de la banque."],
          open: { to: "/accounting/declarations/2026-10", label: "Ouvrir octobre 2026", right: "accounting.declaration.view" },
          entry: [...month("d'octobre", v.oct, f10), ...month("de novembre", v.nov, f11)],
        },
        {
          when: "Avant le 20 janvier", title: "Décembre, à l'heure", text: "Pas de quatrième mois de retard. Si le temps manque, c'est lui qui passe avant les finitions, jamais après.",
          steps: ["Dans la même journée, {{Certificats TEJ}} : un fichier par mois de paiement, en commençant aussi par le plus ancien."],
          open: { to: "/accounting/tej", label: "Ouvrir les certificats TEJ", right: "accounting.declaration.view" },
        },
        {
          when: "Ensuite, chaque semaine", title: "Une demi-heure, le même jour", tone: "ok",
          text: "Vendredi, 16 h : factures d'achat de la semaine, relevé de banque, alertes du tableau de bord. Trois mois de retard, c'est douze demi-heures qui n'ont pas eu lieu.",
        },
      ];
    },
    whatIf: [
      { q: "Je n'ai pas assez d'argent pour tout payer", a: "Payez d'abord décembre à l'heure, puis novembre et octobre, qui coûtent plus chaque mois. La remise laisse jusqu'au 30 septembre 2027 pour septembre, mais l'ordre reste utile pour le crédit de TVA : préparez quand même les chiffres de septembre en premier. Et parlez au receveur des finances avant qu'il vous écrive." },
      { q: "Je laisse passer le 30 septembre 2027", set: { waiver: 0 } },
      { q: "Il me manque des factures d'achat", a: "N'attendez pas la dernière. Déposez avec ce que vous avez et qui est juste. Une facture qui arrive plus tard se déduit dans le mois de sa réception." },
      { q: "Le mois est à zéro", case: "mois-sans-activite" },
      { q: "J'ai aussi du retard à la CNSS", case: "cnss-en-retard" },
      { q: "Ma comptabilité n'est pas validée non plus", a: "Elle vient après les impôts. Une fois les mois déposés, {{Valider jusqu'ici}} dans {{Clôture}} les valide ensemble." },
    ],
    traps: [
      "Commencer par novembre parce qu'il est plus frais : son crédit de TVA de départ serait faux, et il faudrait le refaire.",
      "Saisir les vieilles factures de vente après celles de cette semaine : les numéros ne suivraient plus les dates.",
      "Déclarer des chiffres au hasard « pour être à jour » : vous auriez trois rectificatives à faire.",
    ],
    confirm: "À voir avec votre expert-comptable : les pénalités exactes (calculées par l'administration, 10 DT au moins par déclaration), les conditions de la remise de 2027, et un éventuel calendrier de paiement.",
    sources: ["Loi de finances 2027 (loi n° 2026-22), art. 82-II", "Code des droits et procédures fiscaux, art. 81, 86 et 87"],
    articles: ["declaration-mensuelle", "echeances", "valider-et-cloturer"],
    cases: ["declaration-en-retard", "cnss-en-retard", "changer-de-comptable", "manque-de-tresorerie"],
    signals: ["accounting.declaration.late"],
  },
  {
    id: "facture-oubliee",
    group: "late", topic: "sales",
    title: "J'ai oublié de facturer une vente, et le mois est déclaré",
    asks: ["facture de vente oubliée", "j'ai oublié de facturer un client", "vente oubliée mois déclaré", "facturer une livraison d'un mois passé", "nsit facture client"],
    keywords: "oubli facturer vente livraison bl ancien mois clôturé déclaré tva tard retard facture",
    story: "Un bon de livraison du 24 novembre, pour le garage Ferchichi, est resté dans une pochette. Nous sommes le 14 janvier, et la déclaration de novembre est déposée.",
    answer: (v) => `Facturez-le aujourd'hui, à la date d'aujourd'hui : ${dt(saleTotal([{ ht: v.ht, vatBp: 1900 }]))} DT, timbre compris. Mais la marchandise est partie en novembre : ses ${dt(part(v.ht, 1900))} DT de TVA étaient dus ce mois-là. Prévenez votre expert-comptable.`,
    inputs: [{ key: "ht", label: "Montant de la vente, hors taxes", type: "amount", value: 2_600_000, fill: "amount" }],
    play: (v) => {
      const vat = part(v.ht, 1900);
      const fee = penaltyOf(vat, "2026-11", "2027-01");
      return [
        {
          when: "Le 14 janvier", title: "Vous appelez le client, puis vous facturez", by: "app",
          text: "Un appel avant la facture évite un « je n'ai jamais reçu ça » : rappelez la date de livraison et qui a signé.",
          steps: ["Ouvrez le bon de livraison, puis {{Transformer en…}} {{Facture}}. Le stock est déjà sorti : il ne bouge pas une deuxième fois.", "Gardez la date d'aujourd'hui. Le numéro du bon figure dans l'origine de la facture."],
          open: { to: "/sales/t/livraisons", label: "Chercher le bon de livraison" },
          entry: sale("Facture du garage Ferchichi", [{ ht: v.ht, vatBp: 1900 }]),
        },
        {
          when: "Le même jour", title: "Vous regardez quel mois doit la TVA", tone: "warn",
          text: "Pour une marchandise, la TVA est due à la **livraison**, pas à la facture. La déclaration de janvier compte cette facture, alors que novembre aurait dû le faire.",
          steps: ["Demandez à votre expert-comptable s'il faut une rectificative pour novembre."],
          open: { to: "/accounting/declarations/2026-11", label: "Ouvrir novembre 2026", right: "accounting.declaration.view" },
        },
        {
          when: "S'il dit oui", title: "La TVA va en novembre, et ne se paie pas deux fois",
          text: `Le retard coûte environ ${dt(fee)} DT, payé en janvier.`,
          steps: [
            "Un administrateur rouvre novembre, en commençant par le mois déposé le plus récent.",
            `En novembre, ajoutez ${dt(vat)} DT dans {{TVA à reverser}}.`,
            `En janvier, mettez les mêmes ${dt(vat)} DT dans {{TVA à déduire}} : la facture de janvier la compte déjà.`,
          ],
        },
        { when: "Chaque fin de mois", title: "Vous cherchez les livraisons pas facturées", text: "L'application les signale dans {{Contrôles avant dépôt}}. Cinq minutes avant de déposer, au lieu d'une rectificative après.", tone: "ok" },
      ];
    },
    whatIf: [
      { q: "Le mois n'est pas encore déclaré", a: "Facturez à une date de ce mois. Si des factures plus récentes existent déjà, il faut le droit « Valider une facture datée avant la dernière facture ». Sinon, gardez la date du jour et utilisez {{TVA à reverser}}." },
      { q: "C'était un service, pas une marchandise", a: "La TVA est due à la fin du travail, ou au paiement s'il vient avant. Le raisonnement est le même : la date du travail décide." },
      { q: "La vente est de l'an dernier, et le bilan n'est pas fait", case: "facture-a-cheval" },
      { q: "C'est un achat que j'ai oublié", case: "achat-oublie-dans-la-tva" },
    ],
    traps: ["Antidater la facture : ses numéros ne suivent plus les dates, et c'est la première chose qu'un contrôleur regarde.", "Refaire une facture de zéro sans partir du bon : le stock sortirait une deuxième fois."],
    confirm: "À voir avec votre expert-comptable : la rectificative. Le choix des lignes {{TVA à reverser}} et {{TVA à déduire}} est le nôtre.",
    sources: ["Code de la TVA, art. 5"],
    articles: ["devis-commande-livraison", "periode-cloturee"],
    cases: ["livre-pas-facture", "declaration-deja-deposee-fausse"],
  },
  {
    id: "panne-ou-coupure",
    group: "late", topic: "sales",
    title: "Plus d'électricité ou d'internet, et les clients attendent",
    asks: ["panne d'électricité au magasin", "coupure internet", "l'application ne marche pas comment vendre", "serveur en panne", "travailler sans ordinateur", "dhaw 9asset"],
    keywords: "panne coupure électricité internet serveur bloqué papier carnet secours rattraper saisir sauvegarde ordinateur réseau",
    story: "Lundi, 10 h 20, à Gabès : coupure de courant dans tout le quartier. Il y a quatre clients au comptoir, et une camionnette à décharger.",
    answer: "Continuez sur papier, avec un **bon** et jamais une facture : c'est l'application qui donne les numéros. Dès que ça revient, saisissez tout dans l'ordre, à la vraie date, avant la première nouvelle facture.",
    play: () => [
      {
        when: "Les 5 premières minutes", title: "Vous regardez qui est en panne",
        text: "Un seul poste ? C'est le câble ou le Wi-Fi. Tous les postes ? C'est le serveur ou le courant. Une page ouverte avec une saisie ? **Ne la fermez pas** : elle est encore à l'écran.",
        steps: ["Internet coupé ne veut pas dire application coupée : si le serveur est dans vos murs, essayez d'abord."],
      },
      {
        when: "Pendant la coupure", title: "Vous passez au carnet",
        text: "Gardez toujours au comptoir un carnet à souches et un prix de référence imprimé. Sur chaque bon, six choses :",
        steps: [
          "L'heure, le nom du client et son téléphone.",
          "Les articles, avec leur **référence**, et les quantités.",
          "Le prix dit au client, toutes taxes comprises.",
          "Payé ou pas, et comment : espèces, chèque avec son numéro.",
          "La signature du client s'il emporte sans payer.",
          "Écrivez « Bon provisoire, facture à suivre ». Pas de numéro de facture à la main.",
        ],
      },
      {
        when: "Au retour du courant", title: "Une seule personne rattrape, dans l'ordre", tone: "warn",
        text: "Les autres servent les clients, toujours sur papier, le temps de finir. Si une facture de cet après-midi passe avant celles du matin, tout le monde s'emmêle.",
        steps: [
          "**Réceptions d'abord** : sinon, le stock paraît vide au moment de vendre.",
          "**Ventes ensuite**, du premier bon au dernier, à la date où elles ont eu lieu. Notez le numéro du bon dans {{Notes internes}}.",
          "**Encaissements enfin**. Agrafez le bon à la facture.",
          "Barrez chaque bon saisi, au stylo : c'est ce qui évite les doublons.",
        ],
        open: { to: "/sales/new/factures", label: "Nouvelle facture", right: "sales.invoice.edit" },
      },
      {
        when: "Le soir", title: "Vous vérifiez trois choses", tone: "ok",
        steps: ["Autant de bons barrés que de factures du jour.", "L'argent de la caisse égale les encaissements en espèces.", "Aucun article en stock négatif."],
        open: { to: "/sales/t/factures", label: "Voir les factures" },
      },
      {
        when: "Cette semaine", title: "Vous préparez la prochaine",
        steps: ["Un onduleur sur le serveur et la box : il coûte moins qu'une matinée perdue.", "{{Télécharger une sauvegarde}}, et rangez-la ailleurs qu'au magasin. Un courant qui revient d'un coup abîme parfois un disque."],
        open: { to: "/settings/protection", label: "Télécharger une sauvegarde", right: "core.backup.download" },
      },
    ],
    whatIf: [
      { q: "La panne dure plusieurs jours", a: "Gardez une pochette par jour. À la saisie, mettez la vraie date sur chaque facture, jour après jour. Si une facture plus récente est déjà validée, l'application le signale : il faut le droit « Valider une facture datée avant la dernière facture »." },
      { q: "Le client exige une facture tout de suite", a: "Donnez-lui le bon et promettez la facture par e-mail le jour même. Une facture à la main porterait un numéro que l'application redonnerait à quelqu'un d'autre." },
      { q: "La fin du mois tombe pendant la panne", a: "Saisissez tout avant de marquer la déclaration déposée : ensuite, le mois est fermé." },
      { q: "Le serveur ne redémarre pas", a: "Ne réinstallez rien. Appelez le support avec votre dernière sauvegarde sous la main, et continuez sur papier." },
      { q: "On a saisi deux fois le même bon", case: "facture-en-double" },
    ],
    traps: ["Tout saisir en une seule facture « ventes du lundi » : plus de client, plus de reste à payer, plus de retour possible.", "Mettre la date du lendemain parce que c'est plus simple : la caisse et le stock ne correspondent plus à la journée."],
    articles: ["obtenir-de-l-aide", "sauvegardes", "numerotation"],
    cases: ["mauvaise-date", "ecart-de-caisse", "facture-en-double"],
    signals: ["core.backup"],
  },
  {
    id: "mois-cloture",
    group: "late", topic: "accounting",
    title: "« La période est clôturée » : je ne peux plus rien enregistrer",
    asks: ["la période est clôturée", "mois clôturé comment faire", "impossible de valider période clôturée", "rouvrir un mois", "débloquer un mois fermé", "le mois est fermé"],
    keywords: "clôturé clôture bloqué fermé période rouvrir refus validé date mois débloquer",
    story: "Meriem veut enregistrer un achat du 18 novembre. L'application refuse : la période est clôturée jusqu'au 30 novembre.",
    answer: (v) => v.what === 0
      ? "Ce n'est pas une panne : novembre est déclaré. Gardez la vraie date de la facture et remplissez {{Date de réception}} avec le jour où elle est arrivée."
      : v.what === 1
        ? "Ce n'est pas une panne : novembre est déclaré. Ne corrigez pas l'ancienne facture, faites un [avoir](faire-avoir) à la date d'aujourd'hui."
        : "Ce n'est pas une panne : novembre est déclaré. Si l'argent a vraiment bougé en novembre, seul un administrateur peut rouvrir le mois. Demandez d'abord à votre expert-comptable.",
    inputs: [{ key: "what", label: "Vous voulez", type: "choice", value: 0, options: [{ value: 0, label: "Saisir une facture fournisseur en retard" }, { value: 1, label: "Corriger une facture de vente" }, { value: 2, label: "Saisir un règlement oublié" }] }],
    play: (v) => [
      {
        when: "Au moment du refus", title: "Vous comprenez qui a fermé le mois",
        text: "Le plus souvent, c'est {{Marquer déposée}} : les chiffres donnés à l'administration ne doivent plus bouger. Un administrateur peut aussi fermer à la main, avec {{Clôturé jusqu'au}}.",
        open: { to: "/accounting/declarations", label: "Voir les mois déposés", right: "accounting.declaration.view" },
      },
      ...(v.what === 0 ? [{
        when: "Tout de suite", title: "La facture fournisseur entre quand même", tone: "ok" as const,
        steps: ["Laissez la vraie date de la facture.", "{{Date de réception}} : le jour où vous l'avez eue en main, dans un mois ouvert.", "Validez. Elle compte dans le mois de sa réception."],
        open: { to: "/purchases/new/factures", label: "Nouvelle facture fournisseur", right: "purchases.invoice.edit" },
      }] : v.what === 1 ? [{
        when: "Tout de suite", title: "Un avoir, puis la bonne facture", tone: "ok" as const,
        steps: ["Ouvrez l'ancienne facture et faites l'avoir depuis elle.", "Faites la nouvelle facture, à la date du jour.", "La TVA se corrige dans la déclaration de ce mois."],
        open: { to: "/sales/t/factures", label: "Chercher la facture" },
      }] : [{
        when: "D'abord", title: "Vous vérifiez la date", tone: "warn" as const,
        steps: ["Regardez le relevé de banque : un chèque donné en novembre est peut-être passé en décembre.", "C'était bien novembre ? L'administrateur ouvre la déclaration et clique sur {{Rouvrir}}, avec un motif.", "Saisissez le règlement, puis {{Marquer déposée}} de nouveau. Si le total n'a pas changé, il n'y a rien à redéposer."],
      }]),
      { when: "Avant le prochain dépôt", title: "Vous videz les tiroirs", text: "La veille du dépôt, demandez à chacun : une facture dans la voiture, un bon dans une poche, un chèque dans un agenda ? Les brouillons du mois sont listés dans {{Contrôles avant dépôt}}." },
    ],
    whatIf: [
      { q: "C'est une facture de vente fausse", set: { what: 1 } },
      { q: "C'est un règlement oublié", set: { what: 2 } },
      { q: "Le message parle d'écritures « validées »", a: "C'est l'autre verrou : le mois est validé en comptabilité. Datez l'opération du premier mois ouvert. Un administrateur peut aussi le {{Rouvrir}} dans {{Clôture}}." },
      { q: "Les montants déclarés étaient faux", case: "declaration-deja-deposee-fausse" },
    ],
    traps: ["Mettre une fausse date juste pour que l'application accepte.", "Rouvrir un mois pour une facture de 40 DT : il faut ensuite vérifier tous les mois suivants."],
    articles: ["periode-cloturee", "valider-et-cloturer"],
    cases: ["achat-oublie-dans-la-tva", "facture-oubliee", "mauvaise-date"],
  },
  {
    id: "salarie-qui-part",
    group: "people", topic: "core",
    title: "Un salarié quitte l'entreprise",
    asks: ["un salarié part", "employé démissionne que faire", "départ d'un employé", "retirer l'accès d'un vendeur parti", "dernier salaire d'un employé qui part", "khaddem khraj"],
    keywords: "départ démission licenciement quitte accès mot de passe désactiver certificat de travail solde congés dernier salaire clés",
    story: "Walid, vendeur depuis quatre ans à Bizerte, part à la fin du mois. Il a un accès à l'application, une clé du dépôt, le téléphone du magasin, et des clients qui l'appellent lui.",
    answer: (v) => `Trois choses, dans l'ordre : il transmet ses dossiers, vous fermez son accès le **jour même** de son départ, et vous payez son dernier salaire avec ses congés. Ici ${dt(v.gross + v.leave)} DT brut en tout.`,
    inputs: [
      { key: "gross", label: "Dernier salaire brut", type: "amount", value: 1_150_000, fill: "amount" },
      { key: "leave", label: "Congés pas pris, à payer", type: "amount", value: 310_000 },
    ],
    play: (v) => {
      const gross = v.gross + v.leave;
      const cnss = cnssOf(gross);
      return [
        {
          when: "Dès l'annonce", title: "Vous fixez la date par écrit",
          text: "Pour un salarié payé au mois, le préavis du Code du travail est d'un mois. Une convention collective ou le contrat peut prévoir mieux.",
        },
        {
          when: "La dernière semaine", title: "Il transmet ce qu'il a en tête",
          steps: [
            "Ses documents en cours : cherchez-les par la colonne {{Créé par}} dans les listes de ventes.",
            "Ses clients : présentez-leur la personne qui prend la suite. C'est là qu'on perd de l'argent, pas dans les papiers.",
            "Les promesses faites oralement : remises, délais, retours acceptés. Écrivez-les dans la fiche du client.",
            "Comptez la caisse **avec lui**, et signez tous les deux.",
          ],
          open: { to: "/sales/t/devis", label: "Voir les devis" },
        },
        {
          when: "Le dernier jour", title: "Vous fermez son accès", tone: "warn",
          steps: ["Ouvrez son compte et décochez {{Compte actif}}. Il est déconnecté aussitôt ; son nom reste sur ce qu'il a fait.", "Ne supprimez rien et ne donnez pas son compte au remplaçant : créez-en un autre.", "Récupérez clés, téléphone, cachet, carte de carburant. Changez les codes partagés : Wi-Fi, alarme, messagerie."],
          open: { to: "/admin/users", label: "Ouvrir les utilisateurs", right: "core.users.manage" },
        },
        {
          when: "Le même jour", title: "Vous lui payez son solde", by: "you",
          text: "L'application ne fait pas la fiche de paie : prenez les montants de votre comptable. L'impôt retenu n'est pas compté dans cet exemple.",
          steps: ["Dans l'accueil comptable, {{Les salaires du mois}}. En pratique, son salaire est dans le total de l'équipe.", "Une avance déjà versée se déduit du net."],
          open: { to: `/ledger?operation=salaries&gross=${gross}&cnssEmployee=${cnss.employee}&cnssEmployer=${cnss.employer}`, label: "Enregistrer le salaire", right: "ledger.entries.edit" },
          entry: operation("salaries", { gross, cnssEmployee: cnss.employee, cnssEmployer: cnss.employer, treasury: "5321" }, "Dernier salaire et congés"),
        },
        { when: "Avant qu'il parte", title: "Vous lui remettez son certificat de travail", text: "Dates d'entrée et de sortie, postes occupés. Il y a droit. N'ajoutez pas de commentaire sur son travail.", tone: "ok" },
      ];
    },
    whatIf: [
      { q: "Il part fâché, aujourd'hui même", a: "Fermez son accès avant la discussion, pas après. Le [journal d'activité](journal-activite) montre ce qu'il a fait ces derniers jours." },
      { q: "C'est moi qui le licencie", a: "Ne faites rien seul : motif, procédure et indemnités se préparent avec un conseil **avant** l'annonce. Une erreur coûte bien plus qu'une consultation." },
      { q: "C'était le comptable", case: "changer-de-comptable" },
      { q: "Il doit encore de l'argent à l'entreprise", case: "avance-sur-salaire" },
      { q: "Il manque de l'argent dans la caisse", case: "vol-de-caisse" },
    ],
    traps: ["Garder son compte ouvert « au cas où » : tout ce qui s'y passe porte son nom.", "Un seul compte administrateur, et c'était le sien : créez-en un deuxième avant son départ."],
    confirm: "À voir avec votre expert-comptable ou un conseil en droit du travail : le calcul des congés, l'indemnité éventuelle, l'impôt retenu, et la déclaration du départ à la CNSS.",
    sources: ["Code du travail, art. 14, 14 bis et 27"],
    articles: ["creer-utilisateur", "journal-activite"],
    cases: ["salaires-du-mois", "avance-sur-salaire", "changer-de-comptable"],
  },
  {
    id: "papier-perdu",
    group: "late", topic: "purchases",
    title: "J'ai perdu une facture",
    asks: ["facture perdue", "j'ai perdu une facture fournisseur", "papier perdu", "facture fournisseur introuvable", "demander un duplicata de facture", "fatoura dha3et"],
    keywords: "perdu perdue papier duplicata copie original introuvable dégât eau incendie justificatif",
    story: "Un achat de peinture, payé par virement à Couleurs du Golfe : la ligne est sur le relevé de banque, mais la facture a disparu entre le dépôt et le bureau.",
    answer: (v) => `Demandez un duplicata au fournisseur aujourd'hui : il a la facture, c'est l'affaire d'un e-mail. Sans elle, vous perdez ${dt(part(v.ht, 1900))} DT de TVA.`,
    inputs: [{ key: "ht", label: "Montant de l'achat, hors taxes", type: "amount", value: 1_400_000, fill: "amount" }],
    play: (v) => [
      {
        when: "Les dix premières minutes", title: "Vous vérifiez qu'elle est vraiment perdue",
        steps: ["Cherchez dans la liste des factures fournisseurs, par nom : elle est peut-être déjà saisie, et le papier classé.", "Regardez la boîte mail : beaucoup de fournisseurs envoient un PDF."],
        open: { to: "/purchases/t/factures", label: "Chercher la facture" },
      },
      {
        when: "Le même jour", title: "Vous demandez un duplicata",
        text: "Donnez la date et le montant payé. Demandez la mention « Duplicata », avec le même numéro et votre matricule fiscal.",
        steps: ["Profitez-en : demandez un relevé de votre compte chez lui. S'il manque une facture, il en manque parfois deux."],
      },
      {
        when: "Quand il arrive", title: "Vous la saisissez", by: "app", tone: "ok",
        steps: ["Mettez son numéro et sa vraie date. Mois déjà déclaré ? Remplissez {{Date de réception}}.", "Classez le duplicata avec l'échange d'e-mails."],
        open: { to: "/purchases/new/factures", label: "Nouvelle facture fournisseur", right: "purchases.invoice.edit" },
        entry: purchase("Achat de peinture", [{ ht: v.ht, vatBp: 1900 }]),
      },
      { when: "Pour la suite", title: "Un seul endroit pour les papiers", text: "Une pochette par mois, à côté de la caisse. Photographiez chaque facture avec le téléphone le jour où elle arrive : le papier thermique s'efface en quelques mois. Gardez l'original dix ans." },
    ],
    whatIf: [
      { q: "C'est une facture que j'ai faite moi-même", a: "Aucun souci : ouvrez-la dans Ventes et {{Imprimer}}. Ses montants et son numéro n'ont pas changé." },
      { q: "Le fournisseur a fermé ou ne répond pas", case: "depense-sans-facture" },
      { q: "Tout a été détruit : incendie, inondation", a: "Faites constater le sinistre tout de suite (police ou huissier), prévenez l'assurance, puis votre expert-comptable. Vos fournisseurs et la banque peuvent refaire une grande partie des pièces, et l'application garde vos ventes." },
      { q: "Un contrôle est annoncé", case: "controle-fiscal" },
    ],
    traps: ["Saisir l'achat avec sa TVA « en attendant » : sans facture, elle ne se déduit pas.", "Refaire soi-même la facture du fournisseur : c'est un faux."],
    confirm: "À voir avec votre expert-comptable : la valeur d'un duplicata ou d'un PDF en cas de contrôle, et les démarches après la perte de toutes les pièces. Nous n'avons pas trouvé de texte précis.",
    sources: ["Code de la TVA, art. 9 et 18", "Code de l'IRPP et de l'IS, art. 62-IV"],
    articles: ["facture-fournisseur"],
    cases: ["depense-sans-facture", "controle-fiscal"],
  },
];
