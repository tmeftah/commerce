import { depreciationPlan, formatAmount as dt, LOW_VALUE_ASSET, roundHalfUp } from "@app/shared";
import { ACCOUNTS as A, entry, operation, part, pay, purchase, purchaseTotal, vatIn, type CaseEntry } from "../book";
import type { Case, CaseValues } from "../types";

/** The opposite entry, the day after the year ends. */
const opposite = (title: string, e: CaseEntry): CaseEntry => ({ ...e, title, lines: e.lines.map((l) => ({ ...l, debit: l.credit, credit: l.debit })) });
/** Charge of the first year for something bought on 12 March. */
const firstYear = (cost: number, rateBp: number) => depreciationPlan({ cost, rateBp, startDate: "2027-03-12" }).years[0]?.amount ?? 0;
/** Yearly vignette in dinars, by fiscal horsepower: décret du 31 mars 1955, art. 19. */
const VIGNETTE = [{ cv: "4 CV ou moins", dt: 65 }, { cv: "5 à 7 CV", dt: 130 }, { cv: "8 ou 9 CV", dt: 180 }, { cv: "10 ou 11 CV", dt: 230 }, { cv: "12 ou 13 CV", dt: 1050 }, { cv: "14 ou 15 CV", dt: 1400 }, { cv: "16 CV et plus", dt: 2100 }] as const;

export const ROUTINE: Case[] = [
  {
    id: "facture-steg",
    group: "routine", topic: "ledger",
    title: "La facture STEG est arrivée",
    asks: ["facture steg", "ajouter une facture steg", "comment enregistrer la steg", "payer l'électricité", "fatourt dhaw", "steg en comptabilité"],
    keywords: "steg electricite gaz energie compteur 6061 charge tva recuperer prelevement quittance",
    story: "Le 12 mars, la STEG vous envoie la facture du dépôt. Elle porte votre matricule fiscal, de la TVA, et quelques taxes sans TVA.",
    answer: (v) => v.later
      ? `Saisissez-la dans Achats, avec la STEG comme fournisseur : vous la devez dès maintenant, et l'application vous rappellera de la payer.`
      : `C'est une **dépense** : ${dt(v.total - vatIn(v.total - v.untaxed, 1900))} DT de charge et ${dt(vatIn(v.total - v.untaxed, 1900))} DT de TVA à récupérer. Une seule saisie suffit, dans {{Que s'est-il passé ?}}.`,
    inputs: [
      { key: "total", label: "Montant à payer", type: "amount", value: 240_000, fill: "amount" },
      { key: "untaxed", label: "dont sans TVA (taxes, redevances)", type: "amount", value: 10_000 },
      { key: "later", label: "Vous la paierez", type: "choice", value: 0, options: [{ value: 0, label: "Le jour même" }, { value: 1, label: "Plus tard" }] },
    ],
    play: (v) => {
      const vat = vatIn(Math.max(0, v.total - v.untaxed), 1900);
      const bill = [{ ht: v.total - v.untaxed - vat, vatBp: 1900, account: "6061" }, { ht: v.untaxed, vatBp: 0, account: "6061" }];
      if (v.later) return [
        {
          when: "Le 12 mars", title: "Vous saisissez la facture", by: "app",
          steps: ["Dans Achats, créez une {{Facture fournisseur}} au nom de la STEG.", "Une ligne par taux de TVA, comme sur la facture. Écrivez « STEG » ou « électricité » : le compte est trouvé d'après ce mot.", "Mettez la date limite de paiement dans {{Échéance}}, puis {{Valider}}."],
          open: { to: "/purchases/new/factures", label: "Nouvelle facture fournisseur", right: "purchases.invoice.edit" },
          entry: purchase("Facture STEG", bill),
        },
        { when: "Le 31 mars", title: "Vous la payez par virement", by: "app", steps: ["Sur la facture, {{Régler}} ([[e]])."], entry: pay("Règlement STEG", { amount: v.total, by: "transfer" }) },
      ];
      return [
        {
          when: "Le 12 mars", title: "Vous la payez et vous l'enregistrez", by: "you",
          steps: ["Dans l'accueil comptable, tapez « steg ».", `Mettez le montant payé, puis la TVA **écrite sur la facture** : ici ${dt(vat)} DT. Ne la calculez pas sur le total, une partie est sans TVA.`, "Choisissez la banque ou la caisse, puis {{Enregistrer}}."],
          open: { to: `/ledger?operation=expense&kind=energy&amount=${v.total}&vat=${vat}`, label: "Enregistrer cette dépense", right: "ledger.entries.edit" },
          entry: operation("expense", { kind: "energy", amount: v.total, vat }),
        },
        {
          when: "Le mois suivant", title: "Vous récupérez la TVA",
          text: `Dans la déclaration de mars, l'application affiche la TVA de vos dépenses. Cliquez sur {{Reprendre}} : ces ${dt(vat)} DT sont déduits de ce que vous devez.`,
          open: { to: "/accounting/declarations", label: "Ouvrir les déclarations", right: "accounting.declaration.view" },
        },
      ];
    },
    whatIf: [
      { q: "Je la paie seulement à la fin du mois", set: { later: 1 } },
      { q: "Elle est au nom du propriétaire, pas au mien", a: "Sa TVA ne se récupère pas : il faut une facture au nom et au matricule de votre société. Enregistrez le total en dépense, sans TVA, et demandez le transfert du compteur à votre nom." },
      { q: "C'est la facture de décembre, reçue en janvier", case: "facture-a-cheval" },
      { q: "Il y a plusieurs taux de TVA dessus", a: "Prenez {{Une facture à détailler}} : une ligne par taux, hors taxes. Le total doit tomber sur celui de la facture." },
    ],
    traps: ["Saisir la même facture dans Achats **et** dans l'accueil comptable : elle compterait deux fois.", "Récupérer la TVA d'un simple avis de paiement : gardez la facture elle-même."],
    articles: ["saisir-operation", "declaration-mensuelle"],
  },
  {
    id: "loyer",
    group: "routine", topic: "purchases",
    title: "Je paie le loyer du local",
    asks: ["payer le loyer", "loyer du magasin", "retenue sur le loyer", "kraya local", "le propriétaire ne fait pas de facture", "loyer du dépôt en comptabilité"],
    keywords: "loyer bail propriétaire quittance retenue source 10% certificat tej 613 local dépôt magasin",
    story: "Votre société loue un local à Sfax, à M. Ben Romdhane. Le loyer se paie au début du mois, par virement. Le propriétaire attend le montant du contrat.",
    answer: (v) => `Ne versez pas tout : la société garde **10 %** de retenue à la source, ${dt(part(rentDue(v), 1000))} DT, et verse ${dt(rentDue(v) - part(rentDue(v), 1000))} DT au propriétaire. Passez par une facture fournisseur et un règlement : une simple dépense ne sait pas garder la retenue.`,
    inputs: [
      { key: "rent", label: "Loyer du mois, sans TVA", type: "amount", value: 1_200_000, fill: "amount" },
      { key: "vat", label: "Le propriétaire", type: "choice", value: 0, options: [{ value: 0, label: "Ne facture pas de TVA" }, { value: 1, label: "Facture 19 % de TVA" }] },
    ],
    play: (v) => {
      const due = rentDue(v);
      const kept = part(due, 1000);
      return [
        {
          when: "La première fois", title: "Vous préparez la fiche du propriétaire",
          steps: ["Créez-le comme fournisseur, avec son matricule fiscal ou sa CIN.", "Dans {{Retenue à la source habituelle}}, choisissez les loyers, à 10 %. Elle sera proposée à chaque règlement à partir du seuil."],
          open: { to: "/suppliers/new", label: "Nouveau fournisseur", right: "products.suppliers.manage" },
        },
        {
          when: "Le 1er mars", title: "Vous saisissez le loyer", by: "app",
          steps: ["Dans Achats, créez une {{Facture fournisseur}}. Écrivez « Loyer mars » sur la ligne : le compte est trouvé d'après ce mot.", v.vat ? "Mettez la TVA à 19 %, comme sur sa facture." : "Mettez la TVA à 0 %.", "Il ne donne qu'une quittance ? Le numéro est obligatoire : mettez le sien, ou « LOYER-03-2027 ». Puis {{Valider}}."],
          open: { to: "/purchases/new/factures", label: "Nouvelle facture fournisseur", right: "purchases.invoice.edit" },
          entry: purchase("Loyer de mars", rentBill(v)),
        },
        {
          when: "Le 2 mars", title: "Vous payez, moins la retenue", by: "app",
          text: `Sur ${dt(due)} DT, ${dt(due - kept)} DT partent au propriétaire et ${dt(kept)} DT restent chez vous, pour l'État.`,
          steps: ["Sur la facture, {{Régler}} ([[e]]).", "Vérifiez que {{Retenir à la source}} est coché, au taux de 10 %. Loyer sous le seuil des réglages ? Cochez-le vous-même.", "Enregistrez, puis imprimez le certificat pour le propriétaire."],
          open: { to: "/payments/new/fournisseurs", label: "Nouveau règlement", right: "payments.supplier.edit" },
          entry: pay("Loyer de mars, virement", { amount: due - kept, by: "transfer", withheld: kept }),
        },
        {
          when: "En avril", title: "Vous versez la retenue à l'État", tone: "ok", by: "app",
          text: `Les ${dt(kept)} DT sont déjà dans la déclaration de mars. Le certificat va aussi dans le fichier [TEJ](fichier-tej) du mois.`,
          open: { to: "/accounting/declarations", label: "Ouvrir les déclarations", right: "accounting.declaration.view" },
          entry: entry("BQ", "Déclaration de mars payée, part du loyer", [[A.withheldByUs, kept], [A.bank, -kept]]),
        },
      ];
    },
    whatIf: [
      { q: "Le propriétaire est une société qui facture la TVA", set: { vat: 1 } },
      { q: "Il veut recevoir le montant entier", a: "Montrez-lui le certificat : cette somme est une avance sur son propre impôt, elle n'est pas perdue. Si vous versez tout, la retenue reste due par vous." },
      { q: "Je l'ai déjà payé sans retenue", case: "retenue-oubliee" },
      { q: "J'ai payé trois mois d'avance en décembre", case: "charge-payee-d-avance" },
      { q: "J'ai aussi donné une caution", a: "Une caution n'est pas une dépense : elle vous sera rendue. Enregistrez-la par une {{Écriture libre}}, du compte 265 vers la banque. L'application n'a pas d'opération guidée pour elle." },
    ],
    traps: ["Enregistrer le loyer dans {{Une dépense}} : la retenue n'y est pas, ni le certificat, ni la ligne TEJ. La déclaration ne la saurait pas.", "Récupérer une TVA que le propriétaire n'a pas écrite sur une facture à votre nom."],
    confirm: "À voir avec votre expert-comptable : la TVA de votre bail. Un particulier qui loue un local nu n'en facture en principe pas, une société oui.",
    sources: ["Code de l'IRPP et de l'IS, art. 52-I-a (retenue de 10 % sur les loyers)", "Code de la TVA, tableau A, services, n° 12 (locations exonérées)"],
    articles: ["payer-fournisseur", "retenue-source", "fichier-tej"],
  },
  {
    id: "facture-telephone",
    group: "routine", topic: "ledger",
    title: "La facture de téléphone est prélevée à la banque",
    asks: ["facture téléphone", "facture internet", "abonnement fibre prélevé", "payer ooredoo", "forfait mobile de la société", "facture telecom comptabilité"],
    keywords: "téléphone internet fibre mobile opérateur prélèvement abonnement 626 tva relevé",
    story: "L'opérateur prélève chaque mois la fibre et les lignes mobiles du magasin. Vous voyez passer la ligne sur le relevé, et la facture arrive par e-mail.",
    answer: (v) => `C'est une **dépense** de ${dt(v.total - phoneVat(v))} DT, et ${dt(phoneVat(v))} DT de TVA à récupérer avec la facture. Saisissez-la une seule fois : ici, ou en répondant à la ligne du relevé.`,
    inputs: [
      { key: "total", label: "Montant prélevé", type: "amount", value: 142_800, fill: "amount" },
      { key: "vat", label: "TVA écrite sur la facture", type: "amount", value: 22_800 },
      { key: "how", label: "Vous la saisissez", type: "choice", value: 0, options: [{ value: 0, label: "Dès que la facture arrive" }, { value: 1, label: "Depuis le relevé de la banque" }] },
    ],
    play: (v) => {
      const vat = phoneVat(v);
      const spent = operation("expense", { kind: "telecom", amount: v.total, vat });
      const last = { when: "Le mois suivant", title: "Vous récupérez la TVA", tone: "ok" as const, text: `Dans la déclaration, cliquez sur {{Reprendre}} : ${dt(vat)} DT viennent en moins de la TVA à payer.`, open: { to: "/accounting/declarations", label: "Ouvrir les déclarations", right: "accounting.declaration.view" } };
      if (v.how) return [
        {
          when: "Le 31 mars", title: "Vous importez le relevé", by: "you",
          steps: ["Dans Banque, {{Importer un relevé}}.", "Dans {{À traiter}}, la ligne de l'opérateur est reconnue comme téléphone. Comparez la TVA proposée avec la facture.", "Elle est juste ? {{Oui}}. Sinon, {{Autre}}, et corrigez-la."],
          open: { to: "/ledger/bank", label: "Ouvrir la banque", right: "ledger.bank.manage" },
          entry: spent,
        },
        last,
      ];
      return [
        {
          when: "Le 8 mars", title: "Vous enregistrez la facture", by: "you",
          steps: ["Dans l'accueil comptable, tapez « téléphone ».", "Mettez le total, la TVA écrite sur la facture, et la date du prélèvement.", "Payé avec : la banque. Puis {{Enregistrer}}."],
          open: { to: `/ledger?operation=expense&kind=telecom&amount=${v.total}&vat=${vat}`, label: "Enregistrer cette dépense", right: "ledger.entries.edit" },
          entry: spent,
        },
        { when: "Le 31 mars", title: "Le relevé arrive", text: "L'application retrouve votre écriture du même montant. Répondez {{Oui}} : la ligne est reliée, rien n'est compté de nouveau.", open: { to: "/ledger/bank", label: "Ouvrir la banque", right: "ledger.bank.manage" } },
        last,
      ];
    },
    whatIf: [
      { q: "Je préfère partir du relevé de la banque", set: { how: 1 } },
      { q: "La ligne mobile est au nom du gérant", a: "La TVA ne se récupère pas : la facture doit être au nom et au matricule de la société. Faites transférer la ligne. Payée par lui, voyez plutôt la situation suivante." },
      { q: "Le gérant l'a payée avec sa carte", case: "gerant-paie-de-sa-poche" },
      { q: "Faut-il faire une retenue à la source ?", a: "Non. Les abonnements de téléphone en sont dispensés, comme l'eau, l'électricité et le gaz." },
    ],
    traps: ["Oublier le mois où la facture ne vient pas : l'accueil comptable vous le rappelle dans {{À faire}}, d'après le mois d'avant."],
    sources: ["Code de l'IRPP et de l'IS, art. 52 (abonnements sans retenue)"],
    articles: ["saisir-operation", "rapprocher-banque"],
    cases: ["facture-steg"],
  },
  {
    id: "carburant",
    group: "routine", topic: "ledger",
    title: "Le plein de carburant de la société",
    asks: ["facture essence", "plein de gasoil", "mazout de la camionnette", "ticket station service", "tva sur le carburant", "essence karhba"],
    keywords: "carburant gasoil essence station carte bon ticket voiture camionnette 6063 tva non récupérable",
    story: "Chaque semaine, quelqu'un fait le plein et rapporte un ticket. En fin de mois, la station de Mégrine vous fait une facture au nom de la société.",
    answer: (v) => v.car
      ? `C'est une dépense de ${dt(v.total)} DT, **sans TVA à récupérer** : pour une voiture de tourisme, ni le carburant ni l'entretien n'y donnent droit.`
      : `C'est une dépense de ${dt(v.total - fuelVat(v))} DT. Pour un véhicule utilitaire, les ${dt(fuelVat(v))} DT de TVA se récupèrent, avec une facture à votre nom.`,
    inputs: [
      { key: "total", label: "Montant payé", type: "amount", value: 320_000, fill: "amount" },
      { key: "vat", label: "TVA écrite sur la facture", type: "amount", value: 51_092 },
      { key: "car", label: "Véhicule", type: "choice", value: 0, options: [{ value: 0, label: "Camionnette, camion" }, { value: 1, label: "Voiture de tourisme" }] },
    ],
    play: (v) => {
      const vat = v.car ? 0 : fuelVat(v);
      return [
        { when: "Pendant le mois", title: "Vous gardez les tickets", text: "Écrivez dessus l'immatriculation. Un ticket prouve la dépense, mais il ne suffit pas pour la TVA : demandez une facture mensuelle avec votre matricule fiscal." },
        {
          when: "Le 31 mars", title: "Vous enregistrez la facture du mois", by: "you",
          steps: ["Dans l'accueil comptable, tapez « essence ».", v.car ? "Mettez le total et laissez la TVA **vide**, même si elle est écrite sur la facture." : `Mettez le total et la TVA écrite sur la facture : ${dt(vat)} DT.`, "Dans {{Précision}}, notez le véhicule. Puis {{Enregistrer}}."],
          open: { to: `/ledger?operation=expense&kind=fuel&amount=${v.total}${vat ? `&vat=${vat}` : ""}`, label: "Enregistrer cette dépense", right: "ledger.entries.edit" },
          entry: operation("expense", { kind: "fuel", amount: v.total, vat }),
        },
        v.car
          ? { when: "En fin d'année", title: "Regardez la puissance de la voiture", tone: "warn", text: "Plus de 9 CV : le carburant, l'entretien et la vignette ne sont pas acceptés pour l'impôt. Ajoutez-les sur la ligne {{Voitures de tourisme de plus de 9 CV}} du résultat fiscal.", open: { to: "/ledger/statements?tab=tax", label: "Ouvrir le résultat fiscal", right: "ledger.books.view" } }
          : { when: "Le mois suivant", title: "Vous récupérez la TVA", tone: "ok", text: `Dans la déclaration, {{Reprendre}} ajoute les ${dt(vat)} DT à votre TVA déductible.`, open: { to: "/accounting/declarations", label: "Ouvrir les déclarations", right: "accounting.declaration.view" } },
      ];
    },
    whatIf: [
      { q: "C'est pour la voiture de tourisme", set: { car: 1 } },
      { q: "Je n'ai que des tickets, pas de facture", a: "Enregistrez le total sans TVA. Gardez les tickets avec l'immatriculation et le nom du conducteur." },
      { q: "Le salarié a payé avec son argent", a: "Rendez-lui l'argent de la caisse contre le ticket, et enregistrez la dépense ce jour-là, payée avec la caisse." },
      { q: "Je recharge une carte carburant", a: "La recharge est une avance, pas encore une dépense. Le plus simple : enregistrez la dépense d'après la facture mensuelle de la station, à la date de la recharge." },
    ],
    traps: ["Récupérer la TVA du carburant d'une voiture de tourisme : en cas de contrôle, il faudra la rendre, avec des pénalités.", "Mélanger le plein personnel du gérant et celui de la société sur la même facture."],
    confirm: "À voir avec votre expert-comptable : si votre véhicule compte comme voiture de tourisme. Montrez-lui la carte grise.",
    sources: ["Code de la TVA, art. 10-1 (voitures de tourisme, leur location et leurs frais)", "Code de l'IRPP et de l'IS, art. 14-5 (plus de 9 CV)"],
    articles: ["saisir-operation", "resultat-fiscal"],
    cases: ["achat-voiture", "vignette-et-taxes"],
  },
  {
    id: "assurance-annuelle",
    group: "routine", topic: "ledger",
    title: "L'assurance se paie pour douze mois",
    asks: ["payer l'assurance", "assurance annuelle", "prime d'assurance du local", "assurance payée pour un an", "assurance camion comptabilité", "attestation assurance renouvellement"],
    keywords: "assurance prime multirisque incendie vol véhicule police avenant 616 471 payé d'avance",
    story: "Le 1er juillet, vous renouvelez l'assurance du dépôt et de la camionnette. La compagnie encaisse l'année entière, jusqu'au 30 juin prochain.",
    answer: (v) => `Enregistrez ${dt(v.total)} DT en dépense le jour du paiement, **sans TVA** : une assurance n'en porte pas. Au 31 décembre, ${next(v) ? `${dt(next(v))} DT passent à l'année suivante, parce qu'ils paient des mois de l'an prochain` : "rien ne passe à l'année suivante"}.`,
    inputs: [
      { key: "total", label: "Prime payée pour douze mois", type: "amount", value: 1_800_000, fill: "amount" },
      { key: "months", label: "Mois qui tombent l'an prochain", type: "count", value: 6, suffix: "mois" },
    ],
    play: (v) => {
      const later = next(v);
      const cut = later ? operation("prepaid", { kind: "insurance", amount: later }) : null;
      return [
        {
          when: "Le 1er juillet", title: "Vous payez la compagnie", by: "you",
          steps: ["Dans l'accueil comptable, tapez « assurance ».", "Mettez le total, laissez la TVA vide. Notez la période dans {{Précision}} : « 07/2027 à 06/2028 ».", "{{Enregistrer}}."],
          open: { to: `/ledger?operation=expense&kind=insurance&amount=${v.total}`, label: "Enregistrer cette dépense", right: "ledger.entries.edit" },
          entry: operation("expense", { kind: "insurance", amount: v.total }),
        },
        ...(cut ? [
          {
            when: "Le 31 décembre", title: "Vous coupez l'année", by: "you" as const,
            text: `Les mois de l'an prochain ne sont pas une dépense de cette année : ${dt(later)} DT en sortent.`,
            steps: ["Dans Clôture, étape {{Rattacher à l'année}}, choisissez {{Une dépense payée d'avance}}.", "Mettez la part de l'an prochain."],
            open: { to: `/ledger?operation=prepaid&kind=insurance&amount=${later}`, label: "Enregistrer la part de l'an prochain", right: "ledger.entries.edit" },
            entry: cut,
          },
          { when: "Le 1er janvier", title: "La dépense revient toute seule", tone: "ok" as const, by: "app" as const, text: "L'application écrit l'inverse : la nouvelle année porte sa part.", entry: opposite("Assurance, part de la nouvelle année", cut) },
        ] : []),
      ];
    },
    whatIf: [
      { q: "Je la paie en deux fois", a: "Enregistrez chaque versement à sa date. Au 31 décembre, ne comptez d'avance que les mois déjà payés qui tombent l'an prochain." },
      { q: "Il y a eu un vol, l'assurance me rembourse", case: "marchandise-volee" },
      { q: "Je ne fais pas le partage, c'est grave ?", a: "L'argent et la TVA ne changent pas. Le bénéfice de l'année est un peu trop bas, celui d'après un peu trop haut. Votre expert-comptable le corrigera s'il est important." },
      { q: "Faut-il une retenue à la source ?", a: "Non. Les contrats d'assurance en sont dispensés." },
    ],
    traps: ["Récupérer une TVA sur la prime : les taxes écrites sur la quittance ne sont pas de la TVA.", "Oublier la date de renouvellement : notez-la, un sinistre sans assurance coûte bien plus que la prime."],
    sources: ["Code de la TVA, tableau A, services, n° 13 (assurances)", "Code de l'IRPP et de l'IS, art. 52 (assurances sans retenue)"],
    articles: ["saisir-operation", "valider-et-cloturer"],
    cases: ["charge-payee-d-avance"],
  },
  {
    id: "honoraires-comptable",
    group: "routine", topic: "purchases",
    title: "La note d'honoraires du comptable",
    asks: ["honoraires comptable", "payer l'expert comptable", "facture du comptable", "retenue sur honoraires", "facture d'un consultant", "note d'honoraires 3% ou 10%"],
    keywords: "honoraires expert-comptable conseil consultant avocat retenue source 3% 10% 622 certificat régime réel",
    story: "Le cabinet qui suit vos comptes à Sousse vous envoie sa note du trimestre, avec la TVA.",
    answer: (v) => `Saisissez-la comme facture fournisseur, puis réglez-la avec une retenue de **${v.rate === 300 ? "3" : "10"} %** : vous versez ${dt(feeDue(v) - part(feeDue(v), v.rate))} DT au cabinet et gardez ${dt(part(feeDue(v), v.rate))} DT pour l'État.`,
    inputs: [
      { key: "total", label: "Montant de la note, TVA comprise", type: "amount", value: 714_000, fill: "amount" },
      { key: "rate", label: "Le cabinet est", type: "choice", value: 300, options: [{ value: 300, label: "Une société, ou au régime réel" }, { value: 1000, label: "Hors régime réel" }] },
    ],
    play: (v) => {
      const due = feeDue(v);
      const kept = part(due, v.rate);
      return [
        {
          when: "Le 5 avril", title: "Vous saisissez la note", by: "app",
          steps: ["Dans Achats, créez une {{Facture fournisseur}} au nom du cabinet.", "Écrivez « Honoraires » sur la ligne, hors taxes, avec la TVA de la facture. Puis {{Valider}}."],
          open: { to: "/purchases/new/factures", label: "Nouvelle facture fournisseur", right: "purchases.invoice.edit" },
          entry: purchase("Honoraires du trimestre", feeBill(v)),
        },
        {
          when: "Le 10 avril", title: "Vous la réglez, moins la retenue", by: "app",
          text: "Pour des honoraires, la retenue se fait dès le premier dinar. Le seuil de 1 000 DT ne vaut que pour les achats.",
          steps: ["Sur la facture, {{Régler}} ([[e]]).", `Cochez {{Retenir à la source}} et choisissez le taux de ${v.rate === 300 ? "3" : "10"} % pour honoraires. Sous le seuil des réglages, l'application ne le coche pas toute seule.`, "Enregistrez et donnez le certificat au cabinet."],
          open: { to: "/payments/new/fournisseurs", label: "Nouveau règlement", right: "payments.supplier.edit" },
          entry: pay("Honoraires, virement", { amount: due - kept, by: "transfer", withheld: kept }),
        },
        {
          when: "En mai", title: "La retenue part avec la déclaration", tone: "ok", by: "app",
          text: "La déclaration d'avril contient la retenue, et la TVA des honoraires est déduite. Le certificat va dans le fichier [TEJ](fichier-tej).",
          open: { to: "/accounting/declarations", label: "Ouvrir les déclarations", right: "accounting.declaration.view" },
          entry: entry("BQ", "Déclaration d'avril payée, part des honoraires", [[A.withheldByUs, kept], [A.bank, -kept]]),
        },
      ];
    },
    whatIf: [
      { q: "Le consultant n'est pas au régime réel", set: { rate: 1000 } },
      { q: "C'est un avocat ou un huissier", a: "Même chemin, même retenue. Seule la TVA change : 7 % depuis le 1er janvier 2027, 19 % avant." },
      { q: "C'est un auto-entrepreneur", a: "Depuis le 1er janvier 2027, ses encaissements pour son activité déclarée sont dispensés de retenue. Gardez une copie de son inscription." },
      { q: "J'ai payé sans faire la retenue", case: "retenue-oubliee" },
      { q: "La note de l'année arrive en janvier", case: "facture-a-cheval" },
    ],
    traps: ["Prendre 3 % sans preuve : pour une personne physique, demandez sa carte d'identification fiscale qui montre le régime réel. Sinon, c'est 10 %.", "Oublier de déclarer ces honoraires dans la déclaration de l'employeur : la dépense n'est alors pas acceptée pour l'impôt."],
    sources: ["Code de l'IRPP et de l'IS, art. 52-I-a (3 % et 10 %) et art. 14-3 (honoraires non déclarés)", "Loi de finances 2027, art. 24 (auto-entrepreneurs) et art. 66 (TVA à 7 %)"],
    articles: ["payer-fournisseur", "retenue-source"],
    cases: ["retenue-sur-fournisseur"],
  },
  {
    id: "repas-et-cadeaux",
    group: "routine", topic: "ledger",
    title: "J'invite un client au restaurant",
    asks: ["repas avec un client", "note de restaurant", "invitation client restaurant", "frais de réception", "cadeaux de fin d'année aux clients limite", "combien de cadeaux je peux déduire"],
    keywords: "restaurant repas réception cadeau client limite 1% 20000 réintégration 625 invitation mission",
    story: "Vous déjeunez à La Goulette avec un client important, et la société paie. Sur l'année, il y a aussi des coffrets de fin d'année et un cocktail.",
    answer: (v) => `C'est une dépense normale de la société. Mais pour l'impôt, cadeaux et réceptions de l'année ne passent que jusqu'à 1 % du chiffre d'affaires, 20 000 DT au plus : chez vous, **${dt(giftCap(v))} DT**.`,
    inputs: [
      { key: "total", label: "Addition payée", type: "amount", value: 186_000, fill: "amount" },
      { key: "vat", label: "TVA de la facture (0 pour un ticket)", type: "amount", value: 0 },
      { key: "year", label: "Autres cadeaux et réceptions de l'année", type: "amount", value: 9_400_000, fixed: true },
      { key: "turnover", label: "Chiffre d'affaires de l'année", type: "amount", value: 900_000_000, fixed: true },
    ],
    play: (v) => {
      const vat = Math.min(v.vat, Math.floor(v.total / 2));
      const all = v.year + v.total - vat;
      const over = Math.max(0, all - giftCap(v));
      return [
        {
          when: "Le jour même", title: "Vous enregistrez l'addition", by: "you",
          steps: ["Écrivez au dos de la note le nom du client et la raison du repas.", "Dans l'accueil comptable, tapez « restaurant ».", "Dans {{Précision}}, mettez le nom du client. La TVA seulement si vous avez une vraie facture au nom de la société."],
          open: { to: `/ledger?operation=expense&kind=travel&amount=${v.total}${vat ? `&vat=${vat}` : ""}`, label: "Enregistrer cette dépense", right: "ledger.entries.edit" },
          entry: operation("expense", { kind: "travel", amount: v.total, vat }),
        },
        {
          when: "En fin d'année", title: "Vous comparez avec la limite", tone: over ? "warn" : "ok",
          text: over
            ? `Total de l'année : ${dt(all)} DT, pour une limite de ${dt(giftCap(v))} DT. Les ${dt(over)} DT de trop restent une dépense dans vos livres, mais l'impôt se calcule comme s'ils n'existaient pas.`
            : `Total de l'année : ${dt(all)} DT, pour une limite de ${dt(giftCap(v))} DT. Rien à corriger.`,
          ...(over ? { steps: [`Dans le résultat fiscal, mettez ${dt(over)} DT sur la ligne {{Cadeaux et réceptions au-delà de la limite}}.`] } : {}),
          open: { to: "/ledger/statements?tab=tax", label: "Ouvrir le résultat fiscal", right: "ledger.books.view" },
        },
      ];
    },
    whatIf: [
      { q: "J'ai une année plus chargée en réceptions", set: { year: 14_000_000 } },
      { q: "J'offre un article de mon stock", case: "cadeau-a-un-client" },
      { q: "J'achète des coffrets pour les offrir", a: "Enregistrez-les dans {{Une dépense}}, en {{Publicité}}, avec « cadeaux clients » dans la précision. Ils comptent dans la même limite." },
      { q: "C'était un repas de famille", a: "Ce n'est pas une dépense de la société. Si elle a payé, enregistrez-le comme de l'argent repris par le gérant." },
    ],
    traps: ["Une note sans nom de client : en cas de contrôle, vous ne saurez plus dire avec qui c'était.", "Attendre décembre pour faire le total : suivez le compte 625 dans la balance."],
    confirm: "À voir avec votre expert-comptable : la TVA des repas, et ce qui compte comme réception ou comme frais de mission d'un salarié.",
    sources: ["Code de l'IRPP et de l'IS, art. 14-1 (1 % du chiffre d'affaires brut, 20 000 DT au plus)"],
    articles: ["saisir-operation", "resultat-fiscal"],
    cases: ["gerant-prend-de-l-argent"],
  },
  {
    id: "depense-sans-facture",
    group: "routine", topic: "ledger",
    title: "J'ai payé quelque chose sans facture",
    asks: ["dépense sans facture", "payé sans facture", "plombier pas de facture", "petit achat sans reçu", "pas de justificatif pour une dépense"],
    keywords: "sans facture reçu ticket justificatif bon de caisse pièce réparation artisan pourboire",
    story: "Une fuite au dépôt, un samedi. Le plombier du quartier répare, vous le payez de la caisse, et il n'a ni facture ni matricule.",
    answer: (v) => `Enregistrez-la quand même : la caisse a vraiment perdu ${dt(v.total)} DT. Mais **sans TVA**, et avec une preuve que vous faites vous-même, signée par lui.`,
    inputs: [
      { key: "total", label: "Montant payé", type: "amount", value: 90_000, fill: "amount" },
      { key: "from", label: "Payé avec", type: "choice", value: 0, options: [{ value: 0, label: "La caisse" }, { value: 1, label: "La banque" }] },
    ],
    play: (v) => [
      { when: "Le jour même", title: "Vous fabriquez une preuve", steps: ["Sur une feuille : la date, le travail fait, le montant, son nom, son téléphone et son numéro de CIN.", "Faites-la signer. Une photo de la réparation aide aussi."] },
      {
        when: "Le même jour", title: "Vous enregistrez la dépense", by: "you",
        steps: ["Dans l'accueil comptable, tapez « réparation ».", "Mettez le montant et laissez la TVA vide.", "Écrivez « sans facture, reçu signé » dans {{Précision}}, puis {{Enregistrer}}."],
        open: { to: `/ledger?operation=expense&kind=repair&amount=${v.total}&treasury=${v.from ? A.bank : A.cash}&label=${encodeURIComponent("Sans facture, reçu signé")}`, label: "Enregistrer cette dépense", right: "ledger.entries.edit" },
        entry: operation("expense", { kind: "repair", amount: v.total, treasury: v.from ? A.bank : A.cash }),
      },
      { when: "En fin d'année", title: "Vous montrez la liste à l'expert-comptable", tone: "warn", text: "Une dépense sans vraie pièce peut être refusée pour l'impôt. Il décidera de la garder ou de l'ajouter au résultat fiscal, sur {{Autres montants à ajouter}}.", open: { to: "/ledger/statements?tab=tax", label: "Ouvrir le résultat fiscal", right: "ledger.books.view" } },
    ],
    whatIf: [
      { q: "Il me donnera une facture plus tard", a: "Tant mieux. Quand elle arrive, ouvrez l'écriture, {{Modifier}}, et ajoutez la TVA si elle y est. Ne saisissez pas une deuxième dépense." },
      { q: "C'est quelqu'un que je paie souvent à la journée", a: "Ce n'est peut-être plus un artisan, mais un salarié, avec une fiche de paie et la CNSS. Parlez-en à votre expert-comptable avant un contrôle." },
      { q: "C'est un achat de marchandise", case: "fournisseur-sans-matricule" },
      { q: "J'ai perdu la facture", case: "papier-perdu" },
    ],
    traps: ["Ne rien enregistrer : la caisse de l'application ne tombera plus jamais juste.", "Inventer une TVA à partir du total : sans facture, il n'y en a pas."],
    confirm: "À voir avec votre expert-comptable : jusqu'où ces petites dépenses sont acceptées pour l'impôt, et s'il faut une retenue à la source sur un travail payé à un particulier.",
    sources: ["Code de la TVA, art. 9 (déduction avec une facture)"],
    articles: ["saisir-operation", "ecritures"],
    cases: ["ecart-de-caisse"],
  },
  {
    id: "achat-ordinateur",
    group: "routine", topic: "purchases",
    title: "J'achète un ordinateur pour le bureau",
    asks: ["achat ordinateur", "acheter un pc pour le bureau", "imprimante pour la société", "amortir un ordinateur", "laptop immobilisation ou dépense", "facture d'un pc portable"],
    keywords: "ordinateur pc imprimante matériel informatique immobilisation amortissement 500 dinars 22822 trois ans",
    story: "Un magasin d'informatique de Tunis vous vend un ordinateur pour la caisse. Il servira plusieurs années, et vous ne le revendrez pas.",
    answer: (v) => pcHt(v) < LOW_VALUE_ASSET
      ? `Moins de 500 DT hors taxes : c'est une simple **dépense** de l'année, ${dt(pcHt(v))} DT d'un coup. La TVA se récupère.`
      : `C'est un **bien durable** : ${dt(pcHt(v))} DT répartis sur trois ans, et non une dépense d'un coup. La TVA, elle, se récupère en entier dès maintenant.`,
    inputs: [
      { key: "total", label: "Prix payé, TVA comprise", type: "amount", value: 2_856_000, fill: "amount" },
      { key: "rate", label: "Le vendeur est", type: "choice", value: 100, options: [{ value: 100, label: "Une société imposée à 20 %" }, { value: 150, label: "Un autre cas (1,5 %)" }] },
    ],
    play: (v) => {
      const small = pcHt(v) < LOW_VALUE_ASSET;
      const bill = [{ ht: pcHt(v), vatBp: 1900, account: small ? A.purchasesConsumables : "22822" }];
      const due = purchaseTotal(bill);
      const kept = due >= 1_000_000 ? part(due, v.rate) : 0;
      const year = firstYear(pcHt(v), 3333);
      return [
        {
          when: "Le 12 mars", title: "Vous saisissez la facture", by: "app",
          steps: ["Dans Achats, créez une {{Facture fournisseur}}.", "Écrivez « Ordinateur portable » sur la ligne : l'application comprend que ce n'est pas de la marchandise. Puis {{Valider}}."],
          open: { to: "/purchases/new/factures", label: "Nouvelle facture fournisseur", right: "purchases.invoice.edit" },
          entry: purchase("Ordinateur portable", bill),
        },
        {
          when: "Le même jour", title: "Vous payez", by: "app",
          text: kept ? `À partir de 1 000 DT TTC, vous gardez une retenue : ${dt(kept)} DT. Le magasin reçoit ${dt(due - kept)} DT.` : "Moins de 1 000 DT TTC : pas de retenue à la source.",
          steps: ["Sur la facture, {{Régler}} ([[e]])."],
          entry: pay("Règlement de l'ordinateur", { amount: due - kept, by: "transfer", withheld: kept }),
        },
        ...(small ? [] : [
          {
            when: "Dans la semaine", title: "Vous l'inscrivez dans les biens durables",
            steps: ["Sur la facture validée, carte {{Gardé pour l'entreprise}}, cliquez sur {{Inscrire un bien durable}}.", "Vérifiez la date de mise en service et le taux, 33,33 % par an."],
            open: { to: "/ledger/assets", label: "Ouvrir les immobilisations", right: "ledger.assets.manage" },
          },
          {
            when: "Le 31 décembre", title: "La première part devient une dépense", by: "app" as const, tone: "ok" as const,
            text: `Mis en service le 12 mars, il compte pour ${dt(year)} DT cette année. Le reste suit les années d'après.`,
            steps: ["Dans Clôture, étape {{Amortir les immobilisations}} : un clic."],
            open: { to: "/ledger/closing?tab=year", label: "Ouvrir la clôture", right: "ledger.books.close" },
            entry: entry("OD", "Amortissement de l'ordinateur", [[A.depreciation, year], ["28282", -year]]),
          },
        ]),
      ];
    },
    whatIf: [
      { q: "C'est une petite imprimante à 450 DT", set: { total: 450_000 } },
      { q: "J'en vends aussi dans mon magasin", a: "Alors c'est de la marchandise, sauf celui que vous gardez. Voyez l'article de stock que l'on prend pour soi." },
      { q: "Je prends un ordinateur de mon stock", case: "article-pour-soi" },
      { q: "Il est tombé en panne définitive l'an prochain", a: "Dans Immobilisations, ouvrez-le et cliquez sur {{Vendu ou mis au rebut}}, prix vide. Ce qui n'est pas encore amorti devient une perte." },
    ],
    traps: ["Le laisser en achat de marchandises : il gonfle vos achats et fausse votre marge.", "Compter l'ordinateur et ses accessoires sur une seule ligne : une cartouche ou un câble est une dépense."],
    sources: ["Code de l'IRPP et de l'IS, art. 12 bis (biens de 500 DT au plus) et art. 52 (retenue sur les achats)", "Décret 2008-492 (taux d'amortissement)"],
    articles: ["immobilisations", "facture-fournisseur"],
  },
  {
    id: "achat-voiture",
    group: "routine", topic: "purchases",
    title: "La société achète une voiture",
    asks: ["achat voiture", "acheter une voiture au nom de la société", "tva sur une voiture", "achat camionnette", "chrina karhba", "amortir un véhicule neuf"],
    keywords: "voiture véhicule camionnette utilitaire concessionnaire immobilisation tva non récupérable tourisme chevaux 9 cv leasing 2244 2241",
    story: "Vous commandez un véhicule chez un concessionnaire de la route de La Marsa, au nom de la société.",
    answer: (v) => v.kind === 2
      ? `Pour une camionnette de livraison, la TVA se récupère : ${dt(carVat(v))} DT. Le prix hors taxes, ${dt(v.total - carVat(v))} DT, se répartit sur cinq ans.`
      : `La TVA d'une voiture de tourisme **ne se récupère pas** : son coût est le prix entier, ${dt(v.total)} DT, réparti sur cinq ans.${v.kind === 1 ? " Et au-dessus de 9 CV, l'impôt n'accepte ni cet amortissement, ni ses frais." : ""}`,
    inputs: [
      { key: "total", label: "Prix payé, TVA comprise", type: "amount", value: 68_000_000, fill: "amount" },
      { key: "kind", label: "Véhicule", type: "choice", value: 0, options: [{ value: 0, label: "Voiture, 9 CV ou moins" }, { value: 1, label: "Voiture, plus de 9 CV" }, { value: 2, label: "Camionnette de livraison" }] },
    ],
    play: (v) => {
      const van = v.kind === 2;
      const bill = van ? [{ ht: v.total - carVat(v), vatBp: 1900, account: "2241" }] : [{ ht: v.total, vatBp: 0, account: "2244" }];
      const due = purchaseTotal(bill);
      const kept = due >= 1_000_000 ? part(due, 100) : 0;
      const year = firstYear(bill[0].ht, 2000);
      return [
        {
          when: "Le 12 mars", title: "Vous saisissez la facture du concessionnaire", by: "app",
          steps: van
            ? ["Dans Achats, créez une {{Facture fournisseur}}. Écrivez « Camionnette » sur la ligne, prix hors taxes, avec la TVA de la facture.", "{{Valider}}."]
            : ["Dans Achats, créez une {{Facture fournisseur}}. Écrivez « Voiture » sur la ligne.", `Mettez le prix **TVA comprise**, ${dt(v.total)} DT, et le taux de TVA à **0 %**. Sinon l'application déduirait la TVA : elle ne sait pas la refuser toute seule.`, "{{Valider}}."],
          open: { to: "/purchases/new/factures", label: "Nouvelle facture fournisseur", right: "purchases.invoice.edit" },
          entry: purchase(van ? "Camionnette" : "Voiture", bill),
        },
        {
          when: "À la livraison", title: "Vous payez", by: "app",
          text: kept ? `Une retenue s'applique à partir de 1 000 DT : ici 1 %, soit ${dt(kept)} DT, pour un concessionnaire imposé à 20 %. Sinon, 1,5 %.` : undefined,
          steps: ["Sur la facture, {{Régler}} ([[e]]). Jamais en espèces pour une telle somme."],
          entry: pay("Règlement du véhicule", { amount: due - kept, by: "transfer", withheld: kept }),
        },
        {
          when: "Dans la semaine", title: "Vous l'inscrivez dans les biens durables",
          steps: ["Sur la facture validée, {{Inscrire un bien durable}}. Taux : 20 % par an.", "Assurance, carte grise et vignette se saisissent à part."],
          open: { to: "/ledger/assets", label: "Ouvrir les immobilisations", right: "ledger.assets.manage" },
        },
        {
          when: "Le 31 décembre", title: "La première part devient une dépense", by: "app", tone: v.kind === 1 ? "warn" : "ok",
          text: v.kind === 1 ? `${dt(year)} DT cette année dans vos livres, à rajouter pour l'impôt sur la ligne {{Amortissements non admis}}.` : `${dt(year)} DT cette année, d'après la date de mise en service.`,
          open: v.kind === 1 ? { to: "/ledger/statements?tab=tax", label: "Ouvrir le résultat fiscal", right: "ledger.books.view" } : { to: "/ledger/closing?tab=year", label: "Ouvrir la clôture", right: "ledger.books.close" },
          entry: entry("OD", "Amortissement du véhicule", [[A.depreciation, year], ["2824", -year]]),
        },
      ];
    },
    whatIf: [
      { q: "C'est une camionnette de livraison", set: { kind: 2 } },
      { q: "Elle fait plus de 9 CV", set: { kind: 1 } },
      { q: "Je l'achète à crédit", case: "credit-bancaire" },
      { q: "Je la prends en leasing", a: "La voiture n'est pas à vous, elle n'est donc pas inscrite. Chaque loyer de leasing est une dépense, sans retenue à la source. Pour une voiture de tourisme, sa TVA ne se récupère pas non plus." },
      { q: "Je revends l'ancienne", a: "Dans Immobilisations, ouvrez-la, puis {{Vendu ou mis au rebut}} avec le prix. L'application calcule le gain ou la perte. Pour la TVA de la vente, demandez à votre expert-comptable." },
    ],
    traps: ["Déduire la TVA parce qu'elle est écrite sur la facture : en cas de contrôle, il faudra la rendre, avec des pénalités.", "Immatriculer la voiture au nom du gérant et la payer avec la société : ce n'est alors pas un bien de la société."],
    confirm: "À voir avec votre expert-comptable : si votre modèle est une voiture de tourisme ou un utilitaire, et comment compter les loyers d'un leasing.",
    sources: ["Code de la TVA, art. 10-1", "Code de l'IRPP et de l'IS, art. 14-5 et 15-5 (plus de 9 CV)", "Décret 2008-492 (taux d'amortissement)"],
    articles: ["immobilisations", "resultat-fiscal"],
    cases: ["carburant", "vignette-et-taxes"],
  },
  {
    id: "vignette-et-taxes",
    group: "routine", topic: "ledger",
    title: "La vignette des voitures est à payer",
    asks: ["payer la vignette", "vignette voiture société", "taxe de circulation", "date limite vignette", "vignette karhba charika", "prix vignette 2027"],
    keywords: "vignette taxe circulation février mars avril chevaux puissance 6655 société double tarif visite technique",
    story: "L'année commence, et la voiture de la société doit avoir sa taxe de circulation. Une société ne paie ni au même tarif, ni à la même date qu'un particulier.",
    answer: (v) => `${v.owner ? "Au nom d'une personne" : "Au nom de la société, le tarif double"} : **${dt(vignette(v))} DT** pour une voiture de ${VIGNETTE[v.cv]?.cv ?? VIGNETTE[0].cv}. À payer ${v.owner ? "jusqu'au 5 mars (numéro pair) ou au 5 avril (numéro impair)" : "jusqu'au **5 février**"}. C'est une dépense sans TVA.`,
    inputs: [
      { key: "cv", label: "Puissance fiscale", type: "choice", value: 1, options: VIGNETTE.map((x, value) => ({ value, label: x.cv })) },
      { key: "owner", label: "Carte grise au nom", type: "choice", value: 0, options: [{ value: 0, label: "De la société" }, { value: 1, label: "D'une personne" }] },
    ],
    play: (v) => {
      const big = v.cv > 2;
      return [
        { when: "En janvier", title: "Vous préparez la carte grise", text: "Le tarif dépend de la puissance fiscale qui y est écrite. La taxe se paie à la recette des finances ou en ligne, sur le site du ministère des Finances." },
        {
          when: v.owner ? "Avant le 5 mars ou le 5 avril" : "Avant le 5 février", title: "Vous payez et vous enregistrez", by: "you",
          steps: ["Dans l'accueil comptable, tapez « vignette ».", `Mettez ${dt(vignette(v))} DT, sans TVA, et le numéro de la voiture dans {{Précision}}.`, "Gardez la quittance avec la carte grise."],
          open: { to: `/ledger?operation=expense&kind=vehicle-tax&amount=${vignette(v)}`, label: "Enregistrer la vignette", right: "ledger.entries.edit" },
          entry: operation("expense", { kind: "vehicle-tax", amount: vignette(v) }),
        },
        ...(big ? [{ when: "En fin d'année", title: "Plus de 9 CV : l'impôt ne l'accepte pas", tone: "warn" as const, text: `Ajoutez ces ${dt(vignette(v))} DT, avec le carburant et l'entretien, sur la ligne {{Voitures de tourisme de plus de 9 CV}}.`, open: { to: "/ledger/statements?tab=tax", label: "Ouvrir le résultat fiscal", right: "ledger.books.view" } }] : []),
      ];
    },
    whatIf: [
      { q: "La voiture est au nom du gérant", set: { owner: 1 } },
      { q: "C'est une camionnette de livraison", a: "Un véhicule de marchandises de plus de 300 kg de charge utile ne paie pas cette vignette, mais la taxe unique de compensation de transports routiers. Enregistrez-la de la même façon, sur la même dépense." },
      { q: "Elle est en leasing", a: "La date limite est alors le 5 mai. Regardez votre contrat pour savoir qui la paie." },
      { q: "La voiture est électrique", a: "La taxe est réduite de moitié." },
      { q: "J'ai dépassé la date", a: "Payez tout de suite : sans elle, la voiture ne doit pas rouler, et la recette poursuit le paiement 30 jours après la date limite. Une amende se met à part, elle n'est pas acceptée pour l'impôt." },
    ],
    traps: ["Attendre mars comme pour sa voiture personnelle : pour une société, c'est le 5 février.", "Payer le tarif simple pour une voiture de société."],
    confirm: "Tarifs lus dans le recueil officiel de 2026 ; nous n'avons pas trouvé de changement dans la loi de finances 2027. Vérifiez le montant affiché au moment de payer.",
    sources: ["Décret du 31 mars 1955, art. 19, 20 et 20 bis (recueil des textes 2026, DGI)", "Code de l'IRPP et de l'IS, art. 14-5"],
    articles: ["saisir-operation", "resultat-fiscal"],
    cases: ["carburant"],
  },
];

/* ───────────── figures the answer and the moments share ───────────── */

function rentBill(v: CaseValues) { return [{ ht: v.rent, vatBp: v.vat ? 1900 : 0, account: "613" }]; }
function rentDue(v: CaseValues) { return purchaseTotal(rentBill(v)); }
function feeBill(v: CaseValues) { return [{ ht: v.total - vatIn(v.total, 1900), vatBp: 1900, account: "622" }]; }
function feeDue(v: CaseValues) { return purchaseTotal(feeBill(v)); }
/** TVA typed by the user: never more than what the total can hold. */
function phoneVat(v: CaseValues) { return Math.min(v.vat, vatIn(v.total, 1900)); }
function fuelVat(v: CaseValues) { return Math.min(v.vat, vatIn(v.total, 1900)); }
function carVat(v: CaseValues) { return vatIn(v.total, 1900); }
function pcHt(v: CaseValues) { return v.total - vatIn(v.total, 1900); }
/** Part of the premium that pays months of next year. */
function next(v: CaseValues) { return roundHalfUp((v.total * Math.min(12, Math.max(0, v.months))) / 12); }
function giftCap(v: CaseValues) { return Math.min(part(v.turnover, 100), 20_000_000); }
function vignette(v: CaseValues) { return (VIGNETTE[v.cv] ?? VIGNETTE[0]).dt * 1000 * (v.owner ? 1 : 2); }
