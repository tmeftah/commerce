import { computeTaxResult, DEFAULT_TAX_INPUT, formatAmount as dt } from "@app/shared";
import { ACCOUNTS as A, collect, free, operation, part, pay, purchase, purchaseTotal, type CaseEntry } from "../book";
import type { Case, CaseValues } from "../types";

/** What the application writes by itself on 1 January after a cut-off entry. */
const opposite = (e: CaseEntry): CaseEntry => ({ ...e, title: `Écriture contraire : ${e.title}`, lines: e.lines.map((l) => ({ ...l, debit: l.credit, credit: l.debit })) });
const CLOSING = { to: "/ledger/closing?tab=year", label: "Ouvrir la fin d'exercice", right: "ledger.books.view" };
const clamp = (n: number, max: number) => Math.min(max, Math.max(0, Math.round(n)));

/** An ordinary company at 20 %, in a year of loss. */
const lossYear = (v: CaseValues) =>
  computeTaxResult({ year: "2026", profit: -v.loss, turnover: v.turnover, depreciation: v.depreciation, proposed: {}, carried: { losses: [], depreciation: 0 } }, { ...DEFAULT_TAX_INPUT, exempt: !!v.fresh });

export const YEAR: Case[] = [
  {
    id: "facture-a-cheval",
    group: "year", topic: "ledger",
    title: "Une facture de décembre arrive en janvier",
    asks: ["facture de décembre reçue en janvier", "facture à cheval sur deux ans", "dépense de l'année dernière facturée cette année", "facture non parvenue", "facture à recevoir fin d'année", "facture de l'année dernière"],
    keywords: "cheval décembre janvier rattacher année charge à payer 408 cut-off régularisation non parvenue exercice",
    story: "Le 31 décembre, le cabinet de conseil a fini son travail, mais sa facture arrivera le 18 janvier. De quelle année est cette dépense ?",
    answer: (v) => `De l'année où le travail a été fait. Comptez ${dt(v.ht)} DT hors taxes au 31 décembre avec {{Une facture pas encore reçue}}, puis saisissez la facture normalement en janvier. L'application évite de la compter deux fois.`,
    inputs: [
      { key: "ht", label: "Montant hors taxes", type: "amount", value: 1_200_000, fill: "amount" },
      { key: "kind", label: "De quoi s'agit-il ?", type: "choice", value: 0, options: [{ value: 0, label: "Honoraires" }, { value: 1, label: "Électricité" }, { value: 2, label: "Téléphone" }] },
    ],
    play: (v) => {
      const [kind, account] = ([["fees", "622"], ["energy", "6061"], ["telecom", "626"]] as const)[v.kind] ?? (["fees", "622"] as const);
      const accrued = operation("accrued-charge", { date: "2026-12-31", kind, amount: v.ht });
      const bill = [{ ht: v.ht, vatBp: 1900, account }];
      return [
        {
          when: "Le 31 décembre", title: "Vous comptez la dépense dans la bonne année", by: "you",
          text: "Vous n'avez pas la facture, mais vous connaissez à peu près le montant : un devis, un relevé, la facture du mois d'avant. Hors taxes : la TVA attend la facture.",
          steps: ["{{Clôture}}, onglet {{Fin d'exercice}}, étape {{Rattacher à l'année}} : {{Une facture pas encore reçue}}."],
          open: { to: `/ledger?operation=accrued-charge&kind=${kind}&amount=${v.ht}`, label: "Préparer l'écriture (date à vérifier)", right: "ledger.entries.edit" },
          entry: accrued,
        },
        { when: "Le 1er janvier", title: "L'application écrit le contraire, toute seule", text: "La nouvelle année commence donc avec cette dépense **en moins**. C'est voulu : la vraie facture va la remettre à zéro.", by: "app", entry: opposite(accrued) },
        {
          when: "Le 18 janvier", title: "La facture arrive : vous la saisissez comme les autres", by: "app",
          text: `La dépense entre en janvier et annule le « moins » : l'effet sur la nouvelle année est nul. Seule la TVA, ${dt(part(v.ht, 1900))} DT, se déduit en janvier.`,
          steps: ["Mettez sa vraie date. Si elle est datée de décembre et que le mois est déclaré, remplissez {{Date de réception}}."],
          open: { to: "/purchases/new/factures", label: "Nouvelle facture fournisseur", right: "purchases.invoice.edit" },
          entry: purchase("La facture, reçue en janvier", bill),
        },
        { when: "Fin janvier", title: "Vous la payez", by: "app", tone: "ok", entry: pay("Règlement de la facture", { amount: purchaseTotal(bill), by: "transfer" }), ...(v.kind === 0 && { text: "Honoraires : pensez à la retenue à la source, qui n'est pas comptée dans cet exemple." }) },
      ];
    },
    whatIf: [
      { q: "J'ai reçu la marchandise, mais pas la facture", a: "Ne le saisissez pas à la main : l'application trouve toute seule les réceptions pas encore facturées, à l'étape {{Rattacher à l'année}}. {{Enregistrer le rattachement}} suffit." },
      { q: "La facture finale est différente de mon estimation", a: "L'écart reste dans la nouvelle année. C'est normal s'il est petit. S'il est gros et que l'année n'est pas clôturée, corrigez l'écriture du 31 décembre." },
      { q: "C'est moi qui ai travaillé en décembre, et je facture en janvier", a: "C'est l'inverse : {{Une vente pas encore facturée}}. Pour une livraison de marchandise, l'application la trouve seule. Et la TVA est due en décembre, à la livraison." },
      { q: "J'ai payé d'avance pour l'an prochain", case: "charge-payee-d-avance" },
    ],
    traps: ["Attendre toutes les factures pour clôturer : c'est à cela que sert l'estimation.", "Supprimer l'écriture du 1er janvier parce qu'elle paraît bizarre : la dépense compterait deux fois."],
    sources: ["NC 01, norme comptable générale : rattachement des charges à l'exercice"],
    articles: ["valider-et-cloturer", "facture-fournisseur"],
    cases: ["charge-payee-d-avance", "cloturer-l-annee", "facture-fournisseur-en-retard"],
  },
  {
    id: "charge-payee-d-avance",
    group: "year", topic: "ledger",
    title: "J'ai payé cette année une dépense de l'an prochain",
    asks: ["charge payée d'avance", "charge constatée d'avance", "loyer payé d'avance fin d'année", "assurance à cheval sur deux années", "j'ai payé pour l'année prochaine", "abonnement annuel payé en cours d'année"],
    keywords: "avance assurance loyer abonnement à cheval 471 régularisation prorata répartir année prochaine douze mois",
    story: "Le 1er juillet, la société paie l'assurance du dépôt pour douze mois. Six de ces mois sont sur l'année prochaine.",
    answer: (v) => {
      const next = Math.round((v.amount * clamp(v.months, 12)) / 12);
      return next ? `Les ${clamp(v.months, 12)} mois de l'an prochain, soit ${dt(next)} DT, ne sont pas une dépense de cette année. Au 31 décembre, mettez-les de côté avec {{Une dépense payée d'avance}} : ils reviennent tout seuls au 1er janvier.` : "Rien ne déborde sur l'an prochain : toute la dépense compte cette année, il n'y a rien à faire.";
    },
    inputs: [
      { key: "amount", label: "Payé pour douze mois, hors taxes", type: "amount", value: 2_400_000, fill: "amount" },
      { key: "months", label: "Mois qui tombent l'an prochain", type: "count", value: 6, suffix: "mois" },
    ],
    play: (v) => {
      const next = Math.round((v.amount * clamp(v.months, 12)) / 12);
      const first = { when: "Le 1er juillet", title: "Vous payez l'année entière", by: "you" as const, text: "Enregistrez-la normalement, en une fois. On ne s'en occupe plus jusqu'en décembre.", open: { to: `/ledger?operation=expense&kind=insurance&amount=${v.amount}`, label: "Enregistrer l'assurance", right: "ledger.entries.edit" }, entry: operation("expense", { kind: "insurance", amount: v.amount }) };
      if (!next) return [first];
      const kept = operation("prepaid", { date: "2026-12-31", kind: "insurance", amount: next });
      return [
        first,
        {
          when: "Le 31 décembre", title: "Vous sortez la part de l'an prochain", by: "you",
          text: `${dt(v.amount)} ÷ 12 × ${clamp(v.months, 12)} = ${dt(next)} DT. Le bénéfice de cette année remonte d'autant. L'argent, lui, est déjà parti : la banque ne bouge pas.`,
          steps: ["{{Clôture}}, onglet {{Fin d'exercice}}, {{Rattacher à l'année}} : {{Une dépense payée d'avance}}."],
          open: { to: `/ledger?operation=prepaid&kind=insurance&amount=${next}`, label: "Préparer l'écriture (date à vérifier)", right: "ledger.entries.edit" },
          entry: kept,
        },
        { when: "Le 1er janvier", title: "Elle revient toute seule", text: "L'écriture contraire met ces mois dans la nouvelle année. Vous n'avez rien à saisir.", by: "app", tone: "ok", entry: opposite(kept) },
      ];
    },
    whatIf: [
      { q: "Trois mois seulement débordent", set: { months: 3 } },
      { q: "C'est un petit montant", a: "Un abonnement de 60 DT ne change rien à votre résultat. Demandez à votre expert-comptable à partir de quelle somme il le fait, et tenez-vous-y chaque année." },
      { q: "C'est un client qui m'a payé d'avance", a: "S'il est **facturé** pour un travail de l'an prochain : {{Une recette encaissée d'avance}}. S'il n'a donné qu'un acompte sans facture, il n'y a rien à faire : ce n'est pas encore une vente." },
      { q: "C'est une facture qui arrivera l'an prochain", case: "facture-a-cheval" },
    ],
    traps: ["Compter la TVA dans la part reportée : elle est déjà déduite, prenez le montant hors taxes."],
    sources: ["NC 01, norme comptable générale : rattachement des charges à l'exercice"],
    articles: ["valider-et-cloturer"],
    cases: ["assurance-annuelle", "facture-a-cheval", "cloturer-l-annee"],
  },
  {
    id: "inventaire-de-fin-d-annee",
    group: "year", topic: "stock",
    title: "Je dois faire l'inventaire de fin d'année",
    asks: ["inventaire de fin d'année", "inventaire du 31 décembre", "compter le stock fin d'année", "valeur du stock au 31 décembre", "jard fin d'année", "organiser l'inventaire annuel"],
    keywords: "inventaire annuel décembre compter stock valeur variation 37 6037 fin d'année clôture comptage",
    story: "Le 30 décembre, 2 300 articles à compter dans deux rayons et une réserve. L'an dernier, il a fallu trois jours, et personne n'a retrouvé les feuilles.",
    answer: (v) => `Comptez à deux, rayon par rayon, sans fermer le magasin : l'application suit les ventes pendant le comptage. Si le stock passe de ${dt(v.before)} à ${dt(v.after)} DT, votre bénéfice ${v.after < v.before ? `baisse de ${dt(v.before - v.after)}` : `monte de ${dt(v.after - v.before)}`} DT.`,
    inputs: [
      { key: "after", label: "Valeur comptée au 31 décembre", type: "amount", value: 68_500_000, fill: "amount" },
      { key: "before", label: "Valeur du stock un an plus tôt", type: "amount", value: 61_000_000 },
    ],
    play: (v) => {
      const change = v.after - v.before;
      return [
        {
          when: "Une semaine avant", title: "Vous rendez le comptage possible",
          steps: ["Validez les réceptions et les bons de livraison en brouillon : un brouillon oublié, c'est un faux écart.", "Rangez, et mettez à part le cassé, le périmé et ce qui appartient à un client.", "Regardez les articles en stock négatif : ils disent déjà où chercher."],
          open: { to: "/stock", label: "Ouvrir l'état du stock", right: "stock.levels.view" },
        },
        {
          when: "Le 30 et le 31 décembre", title: "Vous comptez à deux",
          text: "L'un compte à voix haute, l'autre scanne. Celui qui range le rayon toute l'année ne devrait pas être seul à le compter.",
          steps: ["Ouvrez {{Nouvel inventaire}}, choisissez le dépôt, et enregistrez souvent : le brouillon tient plusieurs jours.", "Collez une pastille sur chaque étagère finie.", "Recomptez seulement les gros {{Écart}}, par une autre personne.", "Cochez {{Inventaire complet du dépôt}} uniquement si **tout** est compté : le reste passe à zéro."],
          open: { to: "/stock/operations/new/count", label: "Nouvel inventaire", right: "stock.counts.manage" },
        },
        { when: "Le soir du 31", title: "Vous validez et vous gardez la preuve", steps: ["Validez : l'application n'enregistre que les écarts.", "Faites signer la liste par ceux qui ont compté, et classez-la : elle se garde dix ans."] },
        {
          when: "À la clôture", title: "La valeur entre dans les comptes", by: "app", tone: "ok",
          text: "Pendant l'année, tout achat est compté comme une dépense. Ce qui reste en rayon n'est pas dépensé : l'inventaire remet les choses en place.",
          steps: ["Dans {{Compter le stock}}, comparez la valeur proposée avec votre inventaire, puis {{Enregistrer le stock}}.", "L'application propose les quantités du 31 décembre au coût moyen **d'aujourd'hui**. Si vos prix ont bougé depuis, mettez la bonne valeur."],
          open: CLOSING,
          ...(change ? { entry: free("Variation du stock de l'année", [[A.stock, change], [A.stockChange, -change]]) } : {}),
        },
      ];
    },
    whatIf: [
      { q: "Le stock a baissé", set: { after: 52_000_000 } },
      { q: "On n'a pas pu compter le 31", a: "Comptez dans les premiers jours de janvier et datez l'inventaire du **31 décembre**. L'application compare avec le stock au moment du comptage, puis met l'écart en décembre. Faites-le avant de marquer la déclaration de décembre déposée : ensuite, le mois est fermé." },
      { q: "Il y a beaucoup d'écarts", case: "ecart-inventaire" },
      { q: "Une partie ne se vendra jamais", case: "stock-qui-dort" },
      { q: "Je n'ai pas le module Comptabilité", a: "Faites l'inventaire de la même façon, et donnez la valeur du stock au 31 décembre à votre expert-comptable." },
    ],
    traps: ["Compter avec le stock théorique sous les yeux : on « trouve » toujours le bon chiffre.", "Gonfler ou réduire la valeur pour arranger le bénéfice : l'écart revient l'année suivante, en double."],
    confirm: "À voir avec votre expert-comptable : la méthode de valeur, et ce qui est abîmé ou invendable.",
    sources: ["Loi n° 96-112, système comptable des entreprises (livre d'inventaire)"],
    articles: ["faire-inventaire", "valider-et-cloturer"],
    cases: ["ecart-inventaire", "stock-qui-dort", "cloturer-l-annee"],
  },
  {
    id: "client-douteux",
    group: "year", topic: "ledger",
    title: "Je ne suis pas sûr qu'un client me paie un jour",
    asks: ["client douteux", "provision pour créance douteuse", "passer un client en douteux", "créance douteuse fin d'année", "risque de ne jamais être payé", "provision client douteux"],
    keywords: "douteux litigieux provision dépréciation créance 416 491 68174 risque perte probable justice reprise",
    story: "Fin décembre. Le café Le Jasmin doit une facture depuis neuf mois. Il promet, il change de numéro. L'affaire est chez l'avocat, mais rien n'est encore perdu.",
    answer: (v) => `Ne l'effacez pas : mettez-le à part, et comptez dès cette année la perte probable. À ${clamp(v.risk, 100)} % de risque, c'est ${dt(Math.round((v.owed * clamp(v.risk, 100)) / 100))} DT de bénéfice en moins. Le client vous doit toujours tout.`,
    inputs: [
      { key: "owed", label: "Ce qu'il doit", type: "amount", value: 5_950_000, fill: "amount" },
      { key: "risk", label: "Part que vous pensez perdre", type: "choice", value: 50, options: [{ value: 25, label: "25 % : il paie lentement" }, { value: 50, label: "50 % : une chance sur deux" }, { value: 100, label: "100 % : presque aucun espoir" }] },
    ],
    play: (v) => {
      const lost = Math.round((v.owed * clamp(v.risk, 100)) / 100);
      return [
        {
          when: "Le 31 décembre", title: "Le comptable met le client à part", by: "accountant", tone: "warn",
          text: "C'est un simple changement de tiroir : « clients » devient « clients douteux ». Dans {{Soldes clients}}, rien ne change, il doit toujours la même somme.",
          steps: ["{{Écriture libre}} à la date du 31 décembre. Sur les lignes 411 et 416, choisissez le client."],
          open: { to: "/ledger/entries", label: "Ouvrir les écritures", right: "ledger.entries.edit" },
          entry: free("Client Le Jasmin passé en douteux", [["416", v.owed], [A.customers, -v.owed]]),
        },
        {
          when: "Le même jour", title: "Il compte la perte probable", by: "accountant",
          text: "C'est une provision : une dépense prudente, que l'on retire si le client paie. Aucun argent ne bouge.",
          steps: ["Notez la raison dans le libellé : numéro de dossier de l'avocat, date de la mise en demeure."],
          entry: free("Provision pour le client Le Jasmin", [["68174", lost], ["491", -lost]]),
        },
        {
          when: "Avant le 25 mars", title: "Le fisc ne l'accepte que si vous êtes en justice",
          text: "Dans {{Résultat fiscal}}, la provision est d'abord rajoutée au bénéfice. La part admise se retire dans {{Provisions admises}} : action en justice engagée, et la moitié du bénéfice au plus.",
          open: { to: "/ledger/statements?tab=tax", label: "Ouvrir le résultat fiscal", right: "ledger.books.view" },
        },
        {
          when: "En mai", title: "Bonne surprise : il paie tout", by: "app", tone: "ok",
          steps: ["Saisissez l'encaissement comme d'habitude.", "Prévenez le comptable : il remet le client dans son tiroir et retire la provision."],
          open: { to: "/payments/new/clients", label: "Nouvel encaissement", right: "payments.customer.edit" },
          entry: [collect("Encaissement, virement", { amount: v.owed, by: "transfer" }), free("Par le comptable : le client n'est plus douteux", [[A.customers, v.owed], ["416", -v.owed]]), free("Par le comptable : provision retirée", [["491", lost], ["781", -lost]])],
        },
      ];
    },
    whatIf: [
      { q: "Il n'y a plus aucun espoir", set: { risk: 100 } },
      { q: "C'est perdu pour de bon", case: "client-en-faillite" },
      { q: "Je n'ai pas encore porté l'affaire en justice", a: "Vous pouvez compter la provision dans vos comptes, mais le fisc la rajoute au bénéfice. Comparez le prix d'une action avec l'impôt économisé, et la chance d'être payé." },
      { q: "Je n'ai encore rien tenté", case: "client-ne-paie-pas" },
    ],
    traps: ["Faire un avoir pour « nettoyer » le compte : vous renoncez à la somme.", "Continuer à lui livrer à crédit pendant ce temps : mettez un plafond dans sa fiche."],
    confirm: "À voir avec votre expert-comptable : le montant de la provision, avec ou sans la TVA, et le détail à joindre à la déclaration annuelle. L'application n'a pas d'écran pour les provisions : elles passent par une écriture libre.",
    sources: ["Code de l'IRPP et de l'IS, art. 12 (4) et 48", "NC 01, comptes 416, 491 et 68174"],
    articles: ["ecritures", "resultat-fiscal", "suivre-les-impayes"],
    cases: ["client-ne-paie-pas", "client-en-faillite"],
  },
  {
    id: "annee-en-perte",
    group: "year", topic: "ledger",
    title: "L'année se termine par une perte",
    asks: ["année en perte", "j'ai perdu de l'argent cette année impôt", "payer l'impôt même en perte", "impôt minimum", "déficit reportable", "entreprise déficitaire que faire"],
    keywords: "perte déficit déficitaire impôt minimum 0,2 % report cinq ans résultat négatif css mauvaise année",
    story: "Mauvaise année pour la société Électro Plaza, à Monastir : les comptes montrent une perte. Le gérant pense qu'au moins, il n'aura pas d'impôt.",
    answer: (v) => {
      const r = lossYear(v);
      return `Il y a quand même un minimum : ${dt(r.tax)} DT d'impôt et ${dt(r.solidarity)} DT de contribution sociale. En échange, la perte n'est pas oubliée : elle se déduira de vos prochains bénéfices.`;
    },
    inputs: [
      { key: "loss", label: "Perte de l'année, avant impôt", type: "amount", value: 18_000_000, fill: "amount" },
      { key: "turnover", label: "Ventes de l'année, TTC", type: "amount", value: 420_000_000 },
      { key: "depreciation", label: "dont amortissements, dans la perte", type: "amount", value: 5_000_000 },
      { key: "fresh", label: "Entreprise nouvelle, dispensée du minimum", type: "check", value: 0 },
    ],
    play: (v) => {
      const r = lossYear(v);
      const five = r.next.losses.reduce((n, l) => n + l.amount, 0);
      return [
        {
          when: "En janvier", title: "Vous vérifiez que la perte est vraie",
          text: "Une perte vient parfois d'un oubli. Trois suspects habituels : le stock de fin d'année pas enregistré, une facture comptée deux fois, un ordinateur ou une voiture passés en dépense.",
          steps: ["Lisez l'étape {{Vérifier}} dans {{Clôture}}, puis l'état de résultat, ligne par ligne."],
          open: { to: "/ledger/statements", label: "Ouvrir les états financiers", right: "ledger.books.view" },
        },
        {
          when: "En février", title: "Vous calculez l'impôt de la perte", by: "app",
          text: `L'impôt minimum est de 0,2 % des ventes TTC, 500 DT au moins pour une société à 20 %${v.fresh ? " : une entreprise nouvelle en est dispensée, trois ans au plus" : ""}. La contribution sociale a son propre minimum. Total : **${dt(r.total)} DT**.`,
          steps: ["Dans {{Résultat fiscal}}, choisissez le régime et rajoutez ce que le fisc n'accepte pas.", "{{Enregistrer le résultat fiscal}}, puis {{Enregistrer l'impôt}} dans {{Clôture}}."],
          open: { to: "/ledger/statements?tab=tax", label: "Ouvrir le résultat fiscal", right: "ledger.books.view" },
          entry: free("Impôt minimum et contribution sociale", [[A.incomeTax, r.total], [A.incomeTaxDue, -r.total]]),
        },
        {
          when: "Avant le 25 mars", title: "Vous déclarez et vous payez",
          text: "Les acomptes et les retenues subies se déduisent : vous avez peut-être déjà trop payé. L'excédent se reporte. Attention au retard : plus d'un mois après la date limite, l'impôt minimum augmente de moitié.",
        },
        {
          when: "Les années suivantes", title: "La perte se déduit des bénéfices", tone: "ok",
          text: `${five ? `${dt(five)} DT se déduisent pendant **cinq ans**, les plus anciennes pertes d'abord. ` : ""}${r.next.depreciation ? `La part qui vient des amortissements, ${dt(r.next.depreciation)} DT, n'a pas de limite de durée. ` : ""}L'application les reprend toute seule d'une année à l'autre.`,
        },
        { when: "Dès maintenant", title: "Vous cherchez d'où elle vient", text: "Une perte a une cause : marge trop basse, charges trop lourdes, ventes en baisse, ou un seul gros accident. Regardez la marge sur le tableau de bord et vos cinq plus grosses dépenses. Une décision prise en février vaut mieux que la même en octobre.", open: { to: "/", label: "Ouvrir le tableau de bord" } },
      ];
    },
    whatIf: [
      { q: "Mon entreprise est nouvelle", set: { fresh: 1 } },
      { q: "Je suis une personne physique", a: "Le minimum est aussi de 0,2 % des ventes, mais 300 DT au moins. Choisissez {{Personne physique, au barème}} dans {{Résultat fiscal}}. La date limite est le 25 avril." },
      { q: "La banque demande mon bilan", a: "Allez-y avant elle, avec l'explication et un plan chiffré sur six mois. Une perte expliquée inquiète moins qu'un silence." },
      { q: "La perte dépasse la moitié du capital", a: "Une société a des obligations particulières quand ses pertes mangent son capital. Appelez votre expert-comptable sans attendre l'assemblée." },
      { q: "Je n'arrive plus à payer", case: "manque-de-tresorerie" },
    ],
    traps: ["Ne pas déclarer parce qu'on a perdu de l'argent : sans déclaration, comment prouver la perte les années suivantes ?.", "Confondre perte et manque d'argent : on peut gagner de l'argent et avoir la caisse vide, et l'inverse."],
    confirm: "À voir avec votre expert-comptable : le taux de votre activité (10, 20 ou 35 %), la contribution sociale due en cas de perte, et la dispense d'une entreprise nouvelle.",
    sources: ["Code de l'IRPP et de l'IS, art. 48-IX et 49-II"],
    articles: ["resultat-fiscal", "etats-financiers"],
    cases: ["acomptes-provisionnels", "manque-de-tresorerie", "cloturer-l-annee"],
  },
  {
    id: "changer-de-comptable",
    group: "year", topic: "ledger",
    title: "Je change de comptable",
    asks: ["changer de comptable", "changer d'expert-comptable", "mon comptable est parti", "récupérer mes dossiers chez l'ancien comptable", "nouveau comptable que lui donner", "nbadel el comptable"],
    keywords: "changer comptable cabinet expert remplacer départ transmettre dossier balance codes tej récupérer reprise",
    story: "Le cabinet qui suivait la société depuis dix ans ferme. Un nouveau commence en janvier. Personne ne sait où sont les déclarations de 2023, ni qui a le mot de passe de TEJ.",
    answer: "Récupérez quatre choses **avant** le dernier jour : la balance de clôture, les déclarations avec leurs quittances, les livres, et les codes d'accès. Donnez ensuite au nouveau un compte à son nom dans l'application.",
    play: () => [
      {
        when: "Un mois avant", title: "Vous demandez vos documents, par écrit",
        text: "Ils sont à vous. Faites une liste et cochez ce qui revient.",
        steps: [
          "La **balance au 31 décembre**, en Excel, et le détail des clients et fournisseurs.",
          "Les déclarations mensuelles et annuelles déposées, avec les quittances. Remontez à dix ans si vous pouvez, quatre au minimum.",
          "Les livres cotés et paraphés, le tableau des immobilisations, les pertes des années d'avant.",
          "Les dossiers CNSS et les contrats.",
        ],
      },
      {
        when: "La même semaine", title: "Vous reprenez les clés", tone: "warn",
        text: "Télédéclaration, TEJ, CNSS, banque en ligne : les comptes doivent être au nom de la société, avec **votre** e-mail et votre téléphone.",
        steps: ["Changez les mots de passe le jour du départ.", "Dans l'application, décochez {{Compte actif}} sur l'ancien compte."],
        open: { to: "/admin/users", label: "Ouvrir les utilisateurs", right: "core.users.manage" },
      },
      {
        when: "Le premier jour du nouveau", title: "Vous lui donnez de quoi démarrer",
        steps: ["Un compte à son nom, avec le rôle **Comptable**. Ajoutez les droits de la comptabilité s'il la tient ici.", "{{Dossier fiscal}} de l'année, et {{Livres (Excel)}} si vos livres sont dans l'application.", "Les {{Points à vérifier}} : il voit tout de suite ce qui traîne."],
        open: { to: "/accounting/dossier?span=year", label: "Préparer le dossier", right: "accounting.dossier.export" },
      },
      {
        when: "Avant de valider janvier", title: "Vous reprenez les soldes de départ",
        text: "Seulement si la comptabilité commence ici cette année. Sinon, elle continue sans rien faire.",
        steps: ["{{Importer une balance}}, lisez les remarques avec lui, puis {{Enregistrer les soldes}}. Après la validation du premier mois, ils ne changent plus."],
        open: { to: "/ledger/closing?tab=opening", label: "Ouvrir les soldes de départ", right: "ledger.books.close" },
      },
      { when: "Un mois plus tard", title: "Vous faites un premier point", tone: "ok", text: "Trois questions : qu'avez-vous trouvé d'anormal ? Qu'est-ce qui n'est pas déposé ? Que dois-je vous envoyer, et quel jour du mois ? Écrivez les réponses." },
    ],
    whatIf: [
      { q: "L'ancien ne veut rien rendre", a: "Écrivez-lui en recommandé, avec la liste. En attendant, l'administration et la CNSS peuvent vous redonner l'accès à vos comptes, et l'application garde vos ventes, achats et règlements." },
      { q: "Il reste des honoraires à payer", a: "Réglez ou contestez par écrit, mais séparément : ne mélangez pas la facture et vos documents." },
      { q: "On découvre des mois jamais déclarés", case: "trois-mois-de-retard" },
      { q: "On change en milieu d'année", a: "C'est possible. Demandez en plus une balance à la date du changement, et validez les mois terminés : le nouveau part d'une base qui ne bouge plus." },
    ],
    traps: ["Un seul compte partagé par les deux comptables : on ne saura plus qui a fait quoi.", "Découvrir le mot de passe perdu de TEJ le jour du dépôt."],
    confirm: "À voir avec le nouveau cabinet : la lettre de mission, et ce que l'ancien doit transmettre selon les règles de sa profession.",
    sources: ["Code de l'IRPP et de l'IS, art. 62-IV (conservation dix ans)"],
    articles: ["soldes-de-depart", "dossier-expert", "roles-et-droits"],
    cases: ["salarie-qui-part", "trois-mois-de-retard", "honoraires-comptable"],
  },
  {
    id: "cloturer-l-annee",
    group: "year", topic: "ledger",
    title: "Je veux clôturer l'année",
    asks: ["clôturer l'année", "clôture de l'exercice", "fermer l'année comptable", "étapes de clôture annuelle", "préparer le bilan", "fin d'exercice comptable"],
    keywords: "clôture exercice année bilan étapes fermer à nouveaux liasse résultat impôt 25 mars assistant",
    story: "Mi-janvier. Les douze mois sont saisis. Le gérant veut connaître son bénéfice, et l'expert-comptable veut des livres propres avant la date du 25 mars.",
    answer: (v) => {
      const profit = v.before + v.stock - v.depreciation;
      return `Suivez les six étapes de {{Fin d'exercice}}, dans l'ordre. Elles changent le résultat : ici, ${dt(v.before)} DT au départ deviennent ${dt(profit)} DT avant impôt. Ne clôturez qu'après l'accord de votre expert-comptable.`;
    },
    inputs: [
      { key: "before", label: "Bénéfice affiché avant la clôture", type: "amount", value: 46_000_000, fill: "amount" },
      { key: "stock", label: "Hausse du stock dans l'année", type: "amount", value: 7_500_000 },
      { key: "depreciation", label: "Amortissements de l'année", type: "amount", value: 9_200_000 },
    ],
    play: (v) => {
      const profit = v.before + v.stock - v.depreciation;
      const r = computeTaxResult({ year: "2026", profit, turnover: 0, depreciation: v.depreciation, proposed: {}, carried: { losses: [], depreciation: 0 } }, DEFAULT_TAX_INPUT);
      return [
        {
          when: "Semaine 1", title: "Vous vérifiez, puis vous rattachez",
          text: "L'application liste ce qui fausserait le résultat : relevé pas traité, caisse négative, déclaration pas déposée. Réglez-les d'abord.",
          steps: ["{{Vérifier}} : ouvrez chaque point.", "{{Rattacher à l'année}} : {{Enregistrer le rattachement}}, puis ajoutez ce que l'application ne peut pas deviner (STEG de décembre, assurance payée d'avance)."],
          open: CLOSING,
        },
        { when: "Semaine 2", title: "Vous comptez le stock", by: "app", steps: ["Comparez avec l'inventaire, puis {{Enregistrer le stock}}."], ...(v.stock ? { entry: free("Variation du stock de l'année", [[A.stock, v.stock], [A.stockChange, -v.stock]]) } : {}) },
        { when: "Le même jour", title: "Vous comptez l'usure des biens", by: "app", text: "Voitures, ordinateurs, rayonnages : une part de leur prix devient une dépense de l'année. L'écriture réelle a une ligne par sorte de bien.", steps: ["{{Enregistrer les amortissements}}."], ...(v.depreciation ? { entry: free("Amortissements de l'année", [[A.depreciation, v.depreciation], ["2824", -v.depreciation]]) } : {}) },
        {
          when: "Semaine 3", title: "Vous calculez l'impôt", by: "app",
          text: `Bénéfice avant impôt : ${dt(profit)} DT. Sans autre correction, et pour une société à 20 % : ${dt(r.total)} DT d'impôt et de contribution sociale. Les acomptes et les retenues subies s'en déduisent ensuite.`,
          steps: ["Passez par {{Résultat fiscal}} pour les amendes et les pertes d'avant, puis {{Enregistrer l'impôt}}."],
          open: { to: "/ledger/statements?tab=tax", label: "Ouvrir le résultat fiscal", right: "ledger.books.view" },
          entry: free("Impôt sur les bénéfices", [[A.incomeTax, r.total], [A.incomeTaxDue, -r.total]]),
        },
        {
          when: "Semaine 4", title: "L'expert-comptable relit, puis vous clôturez", tone: "ok",
          steps: ["Envoyez-lui {{Livres (Excel)}}.", "Avec son accord : {{Clôturer l'exercice}}. Les douze mois sont validés et les soldes passent au 1er janvier.", "La liasse, les notes et le dépôt se font avec lui : l'application ne les envoie pas."],
          open: CLOSING,
        },
      ];
    },
    whatIf: [
      { q: "Je découvre une erreur après la clôture", a: "Petite : corrigez-la dans la nouvelle année. Grosse : un administrateur peut {{Rouvrir}} l'exercice, avec un motif. Ne le faites pas si les livres sont déjà remis." },
      { q: "Je n'ai pas tout, mais la nouvelle année a commencé", a: "Travaillez normalement : les deux années avancent côte à côte. Il faut seulement clôturer l'ancienne avant de **valider** un mois de la nouvelle." },
      { q: "Le résultat est une perte", case: "annee-en-perte" },
      { q: "Le bénéfice est là, mais pas l'argent", a: "Ouvrez {{Flux de trésorerie}} : il montre où il est passé. Souvent dans le stock, chez les clients, ou dans un crédit remboursé." },
    ],
    traps: ["Clôturer pour « voir le bilan » : il s'affiche avant, marqué {{Provisoire}}.", "Oublier le stock : c'est l'erreur qui change le plus le résultat d'un commerce."],
    confirm: "À voir avec votre expert-comptable : tout le résultat. Le choix des comptes et des lignes du bilan n'a pas encore été validé par un professionnel.",
    sources: ["NC 01, norme comptable générale", "Code de l'IRPP et de l'IS, art. 48, 49 et 60"],
    articles: ["valider-et-cloturer", "resultat-fiscal", "etats-financiers"],
    cases: ["inventaire-de-fin-d-annee", "facture-a-cheval", "charge-payee-d-avance", "client-douteux"],
    signals: ["accounting.obligation.is"],
  },
];
