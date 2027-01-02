import { formatAmount as dt, latePenalty, monthlyDeadline, periodEnd } from "@app/shared";
import { ACCOUNTS as A, collect, entry, filed, operation, part, pay, purchase, sale, type Move } from "../book";
import type { Case } from "../types";

/**
 * Late penalty of a month paid in another one, for a company that files online. The calculation is the one of the
 * application; the law counts until the end of the month of the payment (art. 87 CDPF), so that day is given.
 */
export const penaltyOf = (tax: number, period: string, paidIn: string) => latePenalty(tax, monthlyDeadline(period, "company_online"), periodEnd(paidIn));
/** A filed declaration with what was added in « Autres taxes »: a late penalty, or the least amount to pay. */
export const declared = (title: string, x: Parameters<typeof filed>[1], other = 0) =>
  entry("OD", title, [...filed(title, x).lines.map((l): Move => [l.account, l.debit - l.credit]), ["6658", other, "Pénalité ou minimum de perception"], [A.taxesDue, -other]]);
/** What « Enregistrer le paiement » writes. */
export const paidToState = (title: string, x: { vat?: number; withheld?: number; other?: number }) => {
  const [vat, withheld, other] = [x.vat ?? 0, x.withheld ?? 0, x.other ?? 0];
  return entry("BQ", title, [[A.vatDue, vat], [A.withheldByUs, withheld], [A.taxesDue, other], [A.bank, -(vat + withheld + other)]]);
};

const DECLARATIONS = { to: "/accounting/declarations", label: "Ouvrir les déclarations", right: "accounting.declaration.view" };

export const TAX: Case[] = [
  {
    id: "declaration-en-retard",
    group: "tax", topic: "accounting",
    title: "J'ai raté la date de la déclaration du mois",
    asks: ["déclaration en retard", "pénalité de retard impôts", "j'ai oublié de déposer la déclaration", "date limite déclaration dépassée", "combien coûte un retard de déclaration", "declaration m3atla"],
    keywords: "retard pénalité amende dgi recette mensuelle dépôt 20 du mois oubli délai dépassé spontané",
    story: "Quincaillerie El Amen, à Sousse, déclare en ligne. La déclaration de novembre 2026 était à déposer le 21 décembre, parce que le 20 tombait un dimanche. Nous sommes en janvier, et rien n'est parti.",
    answer: (v) => `Déposez et payez maintenant, sans attendre un courrier. Payée ${v.when === 1 ? "en janvier" : v.when === 2 ? "en février" : "en mars"}, elle coûte environ ${dt(penaltyOf(v.due, "2026-11", `2027-0${v.when}`))} DT de plus. Chaque mois commencé ajoute 1,25 %.`,
    inputs: [
      { key: "due", label: "TVA à payer du mois", type: "amount", value: 2_400_000, fill: "amount" },
      { key: "when", label: "Vous la payez", type: "choice", value: 1, options: [{ value: 1, label: "En janvier" }, { value: 2, label: "En février" }, { value: 3, label: "En mars" }] },
    ],
    play: (v) => {
      const fee = penaltyOf(v.due, "2026-11", `2027-0${v.when}`);
      return [
        { when: "Le 21 décembre", title: "La date limite passe", text: "Le mois s'affiche {{Non déposée}}, et le tableau de bord vous alerte avec une pénalité estimée.", tone: "warn", open: DECLARATIONS },
        {
          when: "Dès que vous le voyez", title: "Vous préparez la déclaration",
          steps: ["Ouvrez novembre et lisez {{Contrôles avant dépôt}}.", "Complétez les salaires et les dépenses, puis faites relire si vous avez un doute. Un jour de vérification coûte moins cher qu'une déclaration fausse."],
          open: { to: "/accounting/declarations/2026-11", label: "Ouvrir novembre 2026", right: "accounting.declaration.view" },
        },
        {
          when: v.when === 1 ? "En janvier" : v.when === 2 ? "En février" : "En mars", title: "Vous déposez, puis vous le dites à l'application", by: "app",
          text: `L'administration calcule la pénalité : ici environ **${dt(fee)} DT**.${v.when === 3 ? " Le retard dépasse 60 jours : 3 % s'ajoutent." : ""}`,
          steps: ["Sous {{Autres taxes}}, cliquez sur {{Ajouter une taxe}} : « Pénalité de retard », avec le montant écrit sur la quittance. Le total tombe ainsi sur ce que la banque a débité.", "{{Marquer déposée}}, avec la date et le numéro."],
          entry: declared("Déclaration de novembre, pénalité comprise (TVA seule)", { collected: v.due, deductible: 0 }, fee),
        },
        {
          when: "Le même jour", title: "Vous enregistrez le paiement", by: "app", tone: "ok",
          steps: ["Dans la déclaration déposée, {{Enregistrer le paiement}} : la date et la banque."],
          entry: paidToState("Paiement de la déclaration de novembre", { vat: v.due, other: fee }),
        },
      ];
    },
    whatIf: [
      { q: "J'attends encore un mois", set: { when: 2 } },
      { q: "J'attends mars", set: { when: 3 } },
      { q: "J'ai plusieurs mois de retard", case: "trois-mois-de-retard" },
      { q: "Le contrôleur m'écrit avant que je dépose", a: "La pénalité passe à 2,25 % par mois, plus 10 % ou 20 % (20 % pour la TVA et les retenues). Elle redescend si vous reconnaissez la dette et payez dans les 30 jours." },
      { q: "Je n'ai pas l'argent ce mois-ci", a: "Ne laissez pas le silence s'installer. Allez voir votre receveur des finances avec les chiffres et proposez des dates. Demandez-lui ce qu'il accepte avant de déposer." },
    ],
    traps: ["Attendre d'avoir « tout fini » : la pénalité avance pendant ce temps.", "Oublier que la pénalité n'est pas une dépense acceptée par le fisc : en fin d'année, elle se rajoute au bénéfice dans {{Amendes et pénalités}}."],
    confirm: "À voir avec votre expert-comptable : le montant exact, que l'administration calcule elle-même, et le compte de la pénalité. Il y a un minimum de 10 DT. L'application compte au jour du paiement, la loi jusqu'à la fin du mois : l'estimation affichée peut donc être un peu basse.",
    sources: ["Code des droits et procédures fiscaux, art. 81, 82, 86 et 87", "Code de la TVA, art. 18"],
    articles: ["declaration-mensuelle", "echeances"],
    cases: ["trois-mois-de-retard", "mois-sans-activite"],
    signals: ["late:accounting.declaration.2"],
  },
  {
    id: "tva-plus-que-prevu",
    group: "tax", topic: "accounting",
    title: "La TVA à payer est plus élevée que prévu",
    asks: ["pourquoi je paie autant de tva", "tva trop élevée", "trop de tva à payer", "payer la tva alors que le client n'a pas payé", "tva barcha", "baisser la tva à payer"],
    keywords: "tva collectée déductible différence élevée beaucoup client pas payé facture encaissement surprise trésorerie",
    story: "Lina tient un magasin de carrelage à Nabeul. Bon mois : beaucoup de ventes, peu d'achats. Mais les clients paient à 60 jours, et la TVA est à verser le 20.",
    answer: (v) => {
      const gap = part(v.sales, 1900) - part(v.bought, 1900);
      return gap > 0
        ? `C'est normal : vous devez la TVA de ce que vous avez **facturé**, même pas encore encaissé, moins celle de vos achats. Ici ${dt(part(v.sales, 1900))} − ${dt(part(v.bought, 1900))} = ${dt(gap)} DT. Vérifiez surtout qu'il ne manque aucun achat.`
        : `Avec ces chiffres, il n'y a rien à payer : vos achats donnent ${dt(-gap)} DT de crédit de TVA, reporté au mois suivant.`;
    },
    inputs: [
      { key: "sales", label: "Ventes du mois, hors taxes", type: "amount", value: 40_000_000, fill: "amount" },
      { key: "bought", label: "Achats du mois, hors taxes", type: "amount", value: 15_000_000 },
    ],
    play: (v) => {
      const [out, back] = [part(v.sales, 1900), part(v.bought, 1900)];
      const due = Math.max(0, out - back);
      return [
        { when: "Pendant le mois", title: "Vous vendez et vous achetez", text: "La TVA de vos clients n'est pas à vous : vous la gardez pour l'État. Celle de vos achats s'en déduit.", by: "app", entry: [sale("Ventes du mois (en une facture)", [{ ht: v.sales, vatBp: 1900 }]), purchase("Achats du mois", [{ ht: v.bought, vatBp: 1900 }])] },
        {
          when: "Le 1er du mois suivant", title: "Vous cherchez ce qui manque",
          steps: [
            "Dans la déclaration, lisez {{Contrôles avant dépôt}} : factures fournisseurs en brouillon, sans matricule fiscal…",
            "Regardez {{TVA sur les achats hors application}} : loyer, téléphone, carburant saisis en comptabilité. Cliquez sur {{Reprendre}}.",
            "Ouvrez {{Journaux fiscaux}}, {{Achats}} : un fournisseur habituel est absent ? Sa facture n'est pas saisie.",
          ],
          open: { to: "/accounting/journals?kind=purchases", label: "Voir les achats déclarés", right: "accounting.declaration.view" },
        },
        { when: "Avant le 20", title: due ? "Vous déposez et vous payez" : "Vous déposez, sans TVA à payer", by: "app", entry: [filed("Déclaration du mois (TVA seule)", { collected: out, deductible: back }), ...(due ? [paidToState("Paiement de la TVA", { vat: due })] : [])], open: DECLARATIONS },
        { when: "Tous les mois", title: "Vous mettez cette somme de côté", text: `Sur 100 DT hors taxes vendus à 19 %, 19 DT passent seulement par votre compte. Le tableau de bord montre la TVA du mois en cours : regardez-la le 10, pas le 19.`, tone: "ok" },
      ];
    },
    whatIf: [
      { q: "J'avais acheté deux fois plus", set: { bought: 30_000_000 } },
      { q: "J'ai acheté plus que je n'ai vendu", set: { bought: 50_000_000 } },
      { q: "Le client ne paiera jamais", case: "client-ne-paie-pas" },
      { q: "J'ai oublié une facture d'achat", case: "achat-oublie-dans-la-tva" },
      { q: "Mon client est un organisme public", a: "Il garde 25 % de la TVA à partir de 1 000 DT et vous donne un certificat. Saisissez ce montant dans {{TVA retenue par des clients publics}}. La loi compte cette TVA à l'encaissement ; l'application la compte à la facture. Voyez ces factures avec votre expert-comptable." },
    ],
    traps: ["Retarder une facture pour payer la TVA plus tard : pour de la marchandise, elle est due dès la livraison.", "Acheter pour « faire baisser la TVA » : vous dépensez 119 DT pour en déduire 19.", "Déduire la TVA d'une voiture de tourisme ou de son entretien : elle ne se récupère pas."],
    sources: ["Code de la TVA, art. 5, 9, 10 et 19 bis"],
    articles: ["declaration-mensuelle", "saisir-operation"],
    cases: ["manque-de-tresorerie", "credit-de-tva"],
  },
  {
    id: "credit-de-tva",
    group: "tax", topic: "accounting",
    title: "J'ai un crédit de TVA : qu'est-ce que j'en fais ?",
    asks: ["crédit de tva", "credit tva que faire", "remboursement crédit de tva", "récupérer un crédit de tva", "l'état me doit de la tva", "reporter le crédit de tva"],
    keywords: "crédit report reporter restitution rembourser excédent déductible six mois stock achat gros",
    story: "Avant la saison, un grossiste de Sfax remplit son dépôt. Ce mois-là, la TVA de ses achats dépasse celle de ses ventes.",
    answer: (v) => {
      const credit = Math.max(0, v.in1 - v.out1);
      return credit
        ? `Vous avez ${dt(credit)} DT de crédit. Il n'y a rien à demander : il se déduit tout seul de la TVA du mois suivant, aussi longtemps qu'il en reste.`
        : "Avec ces chiffres, vous n'avez pas de crédit : la TVA des ventes couvre celle des achats.";
    },
    inputs: [
      { key: "in1", label: "TVA des achats, ce mois-ci", type: "amount", value: 5_700_000, fill: "amount" },
      { key: "out1", label: "TVA des ventes, ce mois-ci", type: "amount", value: 3_800_000 },
      { key: "out2", label: "TVA des ventes, le mois d'après", type: "amount", value: 4_500_000 },
      { key: "in2", label: "TVA des achats, le mois d'après", type: "amount", value: 1_200_000 },
    ],
    play: (v) => {
      const credit = Math.max(0, v.in1 - v.out1);
      const next = v.out2 - v.in2 - credit;
      return [
        {
          when: "Le 20 du mois suivant", title: credit ? "Vous déposez une déclaration avec un crédit" : "Vous déposez la déclaration", by: "app",
          text: "Le crédit ne paie que de la TVA. Timbre, TCL et retenues restent à payer, et au moins 30 DT par déclaration pour une société.",
          steps: ["{{Marquer déposée}} : c'est ce qui fait passer le crédit au mois d'après."], open: DECLARATIONS,
          entry: filed("Déclaration du premier mois (TVA seule)", { collected: v.out1, deductible: v.in1 }),
        },
        {
          when: "Un mois plus tard", title: credit ? "Le crédit se déduit" : "Le mois d'après se compte seul", by: "app", tone: "ok",
          text: `${dt(v.out2)} − ${dt(v.in2)}${credit ? ` − ${dt(credit)} de crédit` : ""} : ${next > 0 ? `il reste ${dt(next)} DT de TVA à payer` : `rien à payer, et ${dt(-next)} DT de crédit passent encore au mois suivant`}.`,
          steps: ["Vérifiez le champ {{Crédit de TVA du mois précédent}} : il est rempli d'après la déclaration déposée."],
          entry: filed("Déclaration du deuxième mois (TVA seule)", { collected: v.out2, deductible: v.in2, credit }),
        },
        ...(credit ? [{ when: "Si le crédit dure six mois", title: "Vous pouvez demander un remboursement", text: "Un commerçant peut le demander quand ses déclarations montrent un crédit pendant **six mois de suite**. La demande se fait par écrit, au centre de contrôle, et toutes vos déclarations doivent être déposées. L'administration vérifie avant de payer. L'application ne prépare pas cette demande : sortez-lui le {{Dossier fiscal}} des six mois.", open: { to: "/accounting/dossier", label: "Préparer le dossier", right: "accounting.dossier.export" } }] : []),
      ];
    },
    whatIf: [
      { q: "Je n'ai jamais d'autres ventes à 19 %", a: "Le crédit grossit chaque mois. C'est souvent le cas quand vous vendez en suspension ou à l'export : là, le remboursement peut se demander dès la première déclaration qui montre ce crédit." },
      { q: "Le crédit vient de mon ancien logiciel", a: "Tapez-le une seule fois dans {{Crédit de TVA du mois précédent}}, pour le premier mois déclaré ici. Ensuite, il suit tout seul." },
      { q: "Le mois d'après, je vends deux fois plus", set: { out2: 9_000_000 } },
    ],
    traps: ["Ne pas déposer parce qu'il n'y a « rien à payer » : la déclaration est obligatoire, et le crédit n'est pas reporté.", "Oublier de marquer un mois déposé : le suivant part avec un crédit de 0."],
    confirm: "À voir avec votre expert-comptable : l'intérêt de demander un remboursement, qui amène une vérification, et les délais réels.",
    sources: ["Code de la TVA, art. 15, II-3", "Code des droits et procédures fiscaux, art. 28 à 32"],
    articles: ["declaration-mensuelle"],
    cases: ["tva-plus-que-prevu", "mois-sans-activite"],
  },
  {
    id: "achat-oublie-dans-la-tva",
    group: "tax", topic: "accounting",
    title: "J'ai oublié une facture d'achat dans la TVA",
    asks: ["facture d'achat oubliée dans la tva", "achat oublié dans la déclaration", "tva d'un achat pas déduite", "facture fournisseur retrouvée après la déclaration", "récupérer la tva d'une facture en retard"],
    keywords: "oublié achat déductible réception mois suivant déposée fournisseur tiroir retrouvée déduire",
    story: "En rangeant le bureau mi-janvier, Sami trouve une facture de novembre de son fournisseur Boulonnerie du Cap. La déclaration de novembre est déposée depuis longtemps.",
    answer: (v) => v.open
      ? `Le mois n'est pas encore déposé : saisissez-la à sa date. Ses ${dt(part(v.ht, 1900))} DT de TVA entrent toute seule dans la déclaration.`
      : `Rien n'est perdu. Saisissez-la avec sa vraie date et la {{Date de réception}} d'aujourd'hui : ses ${dt(part(v.ht, 1900))} DT de TVA se déduisent ce mois-ci, sans toucher à la déclaration de novembre.`,
    inputs: [
      { key: "ht", label: "Montant de la facture, hors taxes", type: "amount", value: 3_200_000, fill: "amount" },
      { key: "open", label: "La déclaration de novembre n'est pas encore déposée", type: "check", value: 0 },
    ],
    play: (v) => {
      const vat = part(v.ht, 1900);
      return [
        {
          when: v.open ? "Le jour même" : "Le 15 janvier", title: "Vous saisissez la facture", by: "app",
          steps: [
            "Dans Achats, créez une {{Facture fournisseur}}, ou partez de la réception si la marchandise est déjà entrée.",
            "Recopiez le numéro et la **vraie date** de la facture.",
            ...(v.open ? [] : ["Mettez la date du jour où elle vous est parvenue dans {{Date de réception}} : c'est ce mois-là qui déduit la TVA."]),
            "{{Valider}}.",
          ],
          open: { to: "/purchases/new/factures", label: "Nouvelle facture fournisseur", right: "purchases.invoice.edit" },
          entry: purchase("Facture Boulonnerie du Cap", [{ ht: v.ht, vatBp: 1900 }]),
        },
        {
          when: v.open ? "Au dépôt" : "Le 20 février", title: v.open ? "La déclaration de novembre la compte" : "La déclaration de janvier la compte", tone: "ok",
          text: `Vous payez ${dt(vat)} DT de TVA en moins.`, steps: ["Pour vérifier : {{Journaux fiscaux}}, {{Achats}}. La colonne {{Reçue le}} explique pourquoi elle est dans ce mois."],
          open: { to: "/accounting/journals?kind=purchases", label: "Voir les achats du mois", right: "accounting.declaration.view" },
        },
      ];
    },
    whatIf: [
      { q: "Novembre n'est pas encore déposé", set: { open: 1 } },
      { q: "En fait, je l'avais reçue à temps", a: "La date de réception doit rester vraie. Demandez à votre expert-comptable s'il faut une déclaration rectificative pour novembre, ou si la TVA peut se déduire maintenant. Ne choisissez pas seul." },
      { q: "C'est une dépense sans facture dans Achats (carburant, téléphone)", a: "Saisissez-la en comptabilité à la date d'un mois ouvert, puis cliquez sur {{Reprendre}} dans la déclaration de ce mois." },
      { q: "C'est une vente que j'ai oubliée", case: "facture-oubliee" },
    ],
    traps: ["Changer la date de la facture pour la faire passer : elle ne correspond plus au papier.", "La saisir une deuxième fois sous un autre numéro : vérifiez d'abord dans la liste, avec le nom du fournisseur."],
    confirm: "À voir avec votre expert-comptable : la déduction dans le mois de réception est une lecture de la loi, pas une phrase écrite telle quelle.",
    sources: ["Code de la TVA, art. 9-I-2"],
    articles: ["facture-fournisseur", "periode-cloturee"],
    cases: ["facture-fournisseur-en-retard", "declaration-deja-deposee-fausse"],
  },
  {
    id: "declaration-deja-deposee-fausse",
    group: "tax", topic: "accounting",
    title: "La déclaration est déposée, mais elle est fausse",
    asks: ["déclaration rectificative", "déclaration déposée fausse", "corriger une déclaration déjà déposée", "erreur dans la déclaration de tva", "rouvrir une déclaration"],
    keywords: "rectificative rectifier rouvrir erreur complément déposée changé montants dépôt corriger",
    story: "Novembre est déposé et payé. En janvier, le comptable voit qu'une vente au comptoir n'a jamais été saisie : il manque sa TVA.",
    answer: (v) => v.more
      ? `Déposez une déclaration rectificative et payez la différence : ${dt(v.vat)} DT, plus environ ${dt(penaltyOf(v.vat, "2026-11", "2027-01"))} DT de pénalité en janvier. Dans l'application, l'administrateur doit d'abord {{Rouvrir}} le mois.`
      : `Vous avez payé ${dt(v.vat)} DT de trop. Ne les retirez pas tout seul du mois suivant : voyez avec votre expert-comptable la rectificative à déposer, puis l'administrateur pourra {{Rouvrir}} le mois.`,
    inputs: [
      { key: "vat", label: "TVA en erreur", type: "amount", value: 380_000, fill: "amount" },
      { key: "more", label: "Vous aviez déclaré", type: "choice", value: 1, options: [{ value: 1, label: "Trop peu" }, { value: 0, label: "Trop" }] },
    ],
    play: (v) => {
      const fee = penaltyOf(v.vat, "2026-11", "2027-01");
      return [
        {
          when: "Le 12 janvier", title: "Vous mesurez l'erreur", tone: "warn",
          text: "Si des documents ont changé après le dépôt, la déclaration affiche « Des montants ont changé depuis le dépôt », avec les deux chiffres côte à côte.",
          steps: ["Notez la ligne fausse, le bon montant et pourquoi.", "Montrez-le à votre expert-comptable avant de rouvrir."],
          open: { to: "/accounting/declarations/2026-11", label: "Ouvrir novembre 2026", right: "accounting.declaration.view" },
        },
        {
          when: "Le même jour", title: "L'administrateur rouvre le mois",
          steps: ["Si décembre est déjà déposé, rouvrez-le **d'abord** : chaque mois reprend le crédit du précédent.", "Dans novembre, {{Rouvrir}}, avec un motif. L'application garde les anciens chiffres dans le journal d'activité.", "Corrigez ou ajoutez le document, à sa vraie date."],
        },
        v.more
          ? {
              when: "Le 15 janvier", title: "Vous déposez la rectificative et vous payez la différence", by: "app" as const, tone: "ok" as const,
              steps: ["Déposez-la auprès de l'administration : l'application n'envoie rien.", "Ajoutez la pénalité sous {{Autres taxes}}, puis {{Marquer déposée}}.", "{{Payer le reste}} ne demande que la différence, pas le total."],
              entry: [declared("Ce que la rectificative ajoute", { collected: v.vat, deductible: 0 }, fee), paidToState("Complément de la déclaration de novembre", { vat: v.vat, other: fee })],
            }
          : {
              when: "Le 15 janvier", title: "Vous déposez la rectificative", text: `L'application recalcule le mois, mais ne sait pas enregistrer un remboursement de l'État. Les ${dt(v.vat)} DT payés en trop restent visibles sur le compte {{TVA à payer}}, jusqu'à ce que votre expert-comptable dise comment les récupérer.`,
            },
        { when: "Ensuite", title: "Vous refermez les mois rouverts", steps: ["Remarquez décembre comme déposé, s'il l'était. Son crédit de TVA a peut-être changé : dans ce cas, il se rectifie aussi."], open: DECLARATIONS },
      ];
    },
    whatIf: [
      { q: "J'ai déclaré trop, pas trop peu", set: { more: 0 } },
      { q: "C'est un achat que j'ai oublié", case: "achat-oublie-dans-la-tva" },
      { q: "L'erreur date d'avant octobre 2026", a: "C'est le moment : la loi de finances 2027 efface les pénalités des rectificatives déposées du 1er janvier au 30 septembre 2027, pour les déclarations dont la date limite était avant le 31 octobre 2026. L'impôt lui-même se paie au dépôt." },
      { q: "C'est une facture fausse, pas un oubli", a: "Le plus simple est un [avoir](faire-avoir) daté d'aujourd'hui. Il se déduit dans le mois de l'avoir, et la déclaration déposée ne bouge pas." },
    ],
    traps: ["Corriger l'application sans déposer de rectificative : vos chiffres ne sont plus ceux de l'administration.", "« Rattraper » une vente oubliée en la datant d'aujourd'hui, sans en parler à personne."],
    confirm: "À voir avec votre expert-comptable : s'il faut une rectificative, pour quel mois, et comment récupérer un trop-payé.",
    sources: ["Code des droits et procédures fiscaux, art. 28, 81 et 87", "Loi de finances 2027 (loi n° 2026-22), art. 82-II"],
    articles: ["periode-cloturee", "declaration-mensuelle"],
    cases: ["facture-oubliee", "mois-cloture"],
    signals: ["accounting.drift"],
  },
  {
    id: "retenue-oubliee",
    group: "tax", topic: "payments",
    title: "J'ai payé un fournisseur sans faire la retenue à la source",
    asks: ["retenue à la source oubliée", "payé un fournisseur sans retenue", "j'ai oublié la retenue", "oubli de retenue à la source amende", "nsit retenue fournisseur"],
    keywords: "retenue source oubliée amende 1,5 1 % fournisseur 1000 dinars virement intégral certificat",
    story: "Le 8 du mois, vous virez à Métal Service la totalité de sa facture. Le 10, en préparant la déclaration, vous voyez « règlement fournisseur sans retenue à la source ».",
    answer: (v) => v.total < 1_000_000
      ? "Sous 1 000 DT, il n'y a pas de retenue sur un achat de marchandises. Vous n'avez rien à corriger."
      : `Réparez-le avant de déposer le mois. Versez quand même ${dt(part(v.total, v.bp))} DT à l'État, et entendez-vous avec le fournisseur : il vous les rend, ou les déduit de la prochaine facture.`,
    inputs: [
      { key: "total", label: "Montant payé, TTC", type: "amount", value: 2_380_000, fill: "amount" },
      { key: "bp", label: "Retenue à faire", type: "choice", value: 100, options: [{ value: 100, label: "1 % : société imposée à 20 %" }, { value: 150, label: "1,5 % : cas général, personne physique" }, { value: 50, label: "0,5 % : fournisseur imposé à 10 %" }] },
    ],
    play: (v) => {
      const held = part(v.total, v.bp);
      const first = { when: "Le 8", title: "Vous payez tout", by: "app" as const, entry: pay("Règlement de la facture, en entier", { amount: v.total, by: "transfer" }) };
      if (v.total < 1_000_000) return [first, { when: "Ensuite", title: "Rien à corriger", text: "Le seuil de 1 000 DT vaut pour la facture comme pour le paiement : une grosse facture payée en petits morceaux reste soumise.", tone: "ok" }];
      return [
        first,
        {
          when: "Le 10", title: "Vous refaites le règlement, tel qu'il aurait dû être", by: "app", tone: "warn",
          steps: [
            "Ouvrez le règlement et {{Annuler le règlement}}, avec le motif « retenue oubliée ».",
            `Saisissez-le de nouveau à la même date, **avec** la retenue : ${dt(v.total - held)} DT versés, ${dt(held)} DT retenus. La facture est réglée en entier.`,
            `Les ${dt(held)} DT partis en trop s'enregistrent comme un deuxième règlement, sans facture : c'est une avance au fournisseur. La banque tombe juste.`,
          ],
          open: { to: "/payments/new/fournisseurs", label: "Nouveau règlement fournisseur", right: "payments.supplier.edit" },
          entry: [pay("Le règlement, avec sa retenue", { amount: v.total - held, by: "transfer", withheld: held }), pay("Le trop-versé, en avance", { amount: held, by: "transfer" })],
        },
        { when: "Le 11", title: "Vous prévenez le fournisseur", text: "Envoyez-lui le certificat : il déduira cette somme de son impôt, il n'y perd rien. L'avance paiera une partie de sa prochaine facture." },
        {
          when: "Le 20 du mois suivant", title: "Vous versez la retenue à l'État", by: "app", tone: "ok",
          steps: ["Elle est dans la déclaration, et son certificat dans {{Certificats TEJ}}."],
          open: { to: "/payments/withholdings?kind=fournisseurs", label: "Voir les retenues opérées" },
          entry: paidToState("Paiement de la retenue, avec la déclaration", { withheld: held }),
        },
      ];
    },
    whatIf: [
      { q: "Le fournisseur est au taux de 1,5 %", set: { bp: 150 } },
      { q: "Le mois est déjà déposé", a: "Le règlement ne peut plus être annulé. Parlez-en à votre expert-comptable avant de rouvrir : il faut en général une rectificative, et un certificat TEJ de plus." },
      { q: "Le fournisseur refuse de rendre la somme", a: "Vous la devez quand même à l'État. Gardez votre demande écrite, et retenez-la sur la prochaine facture." },
      { q: "C'était la STEG, le téléphone ou l'assurance", a: "Pas de retenue sur l'eau, l'électricité, le téléphone et l'assurance. Indiquez-le dans la fiche du fournisseur : l'application ne vous le signalera plus." },
    ],
    traps: ["Ne rien faire : si un contrôle la trouve, l'amende est **égale à la retenue**, et double en cas de récidive dans les deux ans.", "Fabriquer un certificat sans avoir versé la somme."],
    confirm: "À voir avec votre expert-comptable : le taux exact du fournisseur, et si l'amende s'applique quand vous corrigez vous-même à temps.",
    sources: ["Code de l'IRPP et de l'IS, art. 52", "Code des droits et procédures fiscaux, art. 83"],
    articles: ["retenue-source", "payer-fournisseur"],
    cases: ["retenue-sur-fournisseur", "tej-refuse"],
  },
  {
    id: "certificat-de-retenue-manquant",
    group: "tax", topic: "payments",
    title: "Un client a retenu une somme et ne m'envoie pas le certificat",
    asks: ["certificat de retenue manquant", "le client n'envoie pas le certificat de retenue", "attestation de retenue pas reçue", "retenue subie sans certificat", "réclamer un certificat de retenue"],
    keywords: "certificat attestation retenue subie client réclamer tej déduire impôt perdu manquant",
    story: "La société Hôtel des Palmiers vous a payé une facture en gardant une retenue à la source. Trois mois plus tard, toujours pas de certificat.",
    answer: (v) => `Réclamez-le tout de suite : ces ${dt(part(v.total, v.bp))} DT sont une avance sur **votre** impôt. Si le client ne les a pas déclarés sur TEJ, vous ne pourrez pas les déduire, et vous paierez deux fois.`,
    inputs: [
      { key: "total", label: "Facture, TTC", type: "amount", value: 4_760_000, fill: "amount" },
      { key: "bp", label: "Retenue faite par le client", type: "choice", value: 100, options: [{ value: 100, label: "1 %" }, { value: 150, label: "1,5 %" }, { value: 300, label: "3 % (honoraires)" }] },
    ],
    play: (v) => {
      const held = part(v.total, v.bp);
      return [
        {
          when: "Le 10 octobre", title: "Le client paie moins que la facture", by: "app",
          steps: ["Dans l'encaissement, cochez {{Retenue subie (client)}} et laissez le numéro du certificat vide. La facture est réglée en entier."],
          open: { to: "/payments/new/clients", label: "Nouvel encaissement", right: "payments.customer.edit" },
          entry: collect("Encaissement, virement", { amount: v.total - held, by: "transfer", withheld: held }),
        },
        {
          when: "Fin novembre", title: "Vous cherchez les certificats qui manquent", tone: "warn",
          text: "Le client avait jusqu'à la fin du mois qui suit le paiement. Passé ce délai, relancez.",
          steps: ["Ouvrez les retenues des clients, avec le filtre des certificats manquants. Groupez par client : une seule relance pour plusieurs factures.", "Regardez aussi votre espace TEJ : si le client vous y a déclaré, le certificat vous attend."],
          open: { to: "/payments/withholdings?kind=clients&missing=1", label: "Voir les certificats manquants", right: "payments.customer.view" },
        },
        { when: "En décembre", title: "Vous écrivez au client", text: `Donnez-lui tout pour qu'il n'ait rien à chercher : numéro de facture, date du paiement, base ${dt(v.total)} DT, retenue ${dt(held)} DT, votre matricule fiscal. Son comptable a besoin de ce certificat aussi.` },
        { when: "Quand il arrive", title: "Vous notez son numéro", steps: ["Ouvrez le règlement, {{Ajouter le n°}} ([[r]]). Il sort de la liste des manquants."], tone: "ok" },
      ];
    },
    whatIf: [
      { q: "L'année se termine et il ne l'a toujours pas envoyé", a: "Relancez avant le 25 mars, date de la déclaration annuelle d'une société. Sinon, votre expert-comptable laissera cette somme de côté : elle ne se déduit pas sans TEJ." },
      { q: "Le certificat porte un autre montant", a: "Comparez la base : souvent, le client a compté le timbre, ou non. Corrigez votre règlement si c'est lui qui a raison, sinon demandez-lui un certificat corrigé." },
      { q: "Il ne répond pas", a: "Rappelez-lui que la loi punit celui qui retient sans donner de certificat : 200 % de la retenue, entre 100 et 5 000 DT. Dit poliment, cela suffit souvent." },
      { q: "Je n'étais pas d'accord avec cette retenue", case: "client-retient-a-la-source" },
    ],
    traps: ["Attendre mars pour trier : le comptable du client ne retrouvera pas un paiement d'avril.", "Accepter un certificat fait à la main : depuis 2026, tous les certificats passent par TEJ."],
    sources: ["Code de l'IRPP et de l'IS, art. 54-I et 55-I", "Code des droits et procédures fiscaux, art. 105"],
    articles: ["retenue-source"],
    cases: ["client-retient-a-la-source", "acomptes-provisionnels"],
  },
  {
    id: "tej-refuse",
    group: "tax", topic: "accounting",
    title: "TEJ refuse mon fichier",
    asks: ["tej refuse le fichier", "fichier tej rejeté", "erreur tej", "certificat tej incomplet", "tej ma khdhach el fichier", "fichier xml tej invalide"],
    keywords: "tej plateforme xml refusé rejeté erreur incomplet matricule adresse email téléphone certificats déposer",
    story: "Vous envoyez sur TEJ les certificats du mois dernier. La plateforme répond par une erreur. Chez vous, trois fournisseurs ont une fiche à moitié vide.",
    answer: "Dites-le d'abord à l'application avec {{Refusé ou non envoyé}}, corrigez la fiche du fournisseur, puis préparez un nouveau fichier. Ne modifiez pas le fichier à la main.",
    play: () => [
      {
        when: "Avant d'envoyer", title: "Vous regardez ce qui est incomplet",
        text: "TEJ demande le matricule fiscal, l'adresse, l'e-mail et le téléphone. Pour une personne sans matricule : la CIN et la date de naissance.",
        steps: ["Les lignes {{Incomplet}} ne partent pas dans le fichier. Le message sous le nom dit ce qui manque : cliquez dessus pour le compléter."],
        open: { to: "/accounting/tej", label: "Ouvrir les certificats TEJ", right: "accounting.declaration.view" },
      },
      {
        when: "TEJ refuse", title: "Vous retirez le fichier", tone: "warn",
        steps: ["Gardez une capture du message de TEJ : il nomme souvent la ligne fausse.", "Cliquez sur {{Refusé ou non envoyé}}. Sans cela, l'application croit le fichier en route et n'en prépare pas d'autre."],
      },
      {
        when: "Le même jour", title: "Vous corrigez et vous recommencez",
        steps: ["Comparez le matricule avec une facture du fournisseur : une lettre ou un chiffre faux suffit.", "{{Préparer le fichier}}, téléchargez-le, puis envoyez-le."],
      },
      { when: "TEJ accepte", title: "Vous le notez", steps: ["{{Accepté par TEJ}}, avec la date. À partir de là, un règlement modifié ira dans un fichier rectificatif."], tone: "ok" },
    ],
    whatIf: [
      { q: "La date limite est dépassée", a: "Envoyez quand même, au plus vite. La limite est la fin du mois qui suit le paiement. Donner un certificat établi **hors** de TEJ coûte 30 % de la retenue, 50 DT au moins." },
      { q: "Le fournisseur ne me donne pas ses informations", a: "Le certificat est dans son intérêt : sans TEJ, il ne déduit pas la retenue de son impôt. Dites-le-lui. En attendant, les autres certificats peuvent partir." },
      { q: "J'ai changé un règlement après l'envoi", a: "L'application prépare un fichier rectificatif, avec seulement ce qui a changé : {{Préparer le rectificatif}}." },
      { q: "Le fournisseur est à l'étranger", a: "L'application ne met pas les non-résidents dans le fichier. Saisissez ce certificat directement sur TEJ." },
    ],
    traps: ["Marquer {{Accepté par TEJ}} avant d'avoir la réponse de la plateforme.", "Ouvrir le fichier dans un éditeur pour « corriger vite » : l'application n'en saura rien."],
    confirm: "Nous n'avons pas la liste des messages d'erreur de TEJ. Si le vôtre reste incompréhensible, envoyez-le au support avec le nom du fichier.",
    sources: ["Code de l'IRPP et de l'IS, art. 55", "Code des droits et procédures fiscaux, art. 105"],
    articles: ["fichier-tej", "retenue-source"],
    cases: ["retenue-oubliee", "fournisseur-sans-matricule"],
    signals: ["accounting.tej"],
  },
  {
    id: "controle-fiscal",
    group: "tax", topic: "accounting",
    title: "Je reçois un avis de contrôle fiscal",
    asks: ["contrôle fiscal", "avis de vérification fiscale", "le contrôleur des impôts vient", "que préparer pour un contrôle fiscal", "el contrôle jey", "combien de temps garder les factures"],
    keywords: "contrôle vérification approfondie contrôleur visite avis documents dix ans garder conserver archives imprimer redressement",
    story: "Un avis arrive pour la société Ben Youssef Matériaux : vérification approfondie de 2024 et 2025. Le gérant dort mal. Pourtant, ses factures sont là.",
    answer: "Respirez : vous avez au moins 15 jours avant le début, et le droit de vous faire assister. Appelez votre expert-comptable aujourd'hui, puis préparez un dossier par année : l'application en sort l'essentiel en quelques clics.",
    play: () => [
      {
        when: "Le jour de l'avis", title: "Vous le lisez en entier",
        text: "Il dit quels impôts, quelles années, quel agent et quelle date. Gardez l'enveloppe et notez le jour où vous l'avez reçu.",
        steps: ["Appelez votre expert-comptable : il peut être présent, ou vous représenter.", "Pas prêt ? Demandez un report par écrit : l'administration peut décaler de 60 jours au plus."],
      },
      {
        when: "La première semaine", title: "Vous sortez les impôts de l'application",
        steps: [
          "{{Dossier fiscal}}, {{Année}}, une fois par année contrôlée : {{Télécharger (Excel)}}. Ventes, achats, retenues et règlements y sont, ligne par ligne.",
          "Chaque déclaration du mois : {{Imprimer}}. Joignez la quittance de la recette.",
          "Lisez les {{Points à vérifier}} avant le contrôleur. C'est votre meilleure préparation.",
        ],
        open: { to: "/accounting/dossier?span=year", label: "Préparer le dossier de l'année", right: "accounting.dossier.export" },
      },
      {
        when: "La deuxième semaine", title: "Vous rassemblez les papiers",
        text: "Le fichier montre les chiffres, le papier les prouve. Classez par mois : factures d'achat originales, relevés de banque, attestations de vente sans TVA, certificats de retenue, bons de livraison, inventaires signés.",
        steps: ["Si vous tenez la comptabilité ici : {{Livres (Excel)}} dans {{Clôture}}, onglet {{Fin d'exercice}}. Journal, grand livre, balances, bilan et résultat.", "Votre expert-comptable garde peut-être les livres cotés et paraphés : demandez-les."],
        open: { to: "/ledger/closing?tab=year", label: "Sortir les livres", right: "ledger.books.export" },
      },
      {
        when: "Pendant la vérification", title: "Vous répondez, calmement et par écrit",
        steps: ["Une seule personne parle au contrôleur, et note ce qui est demandé et remis.", "Donnez des copies. Si un original sort, demandez un reçu.", "Une question écrite ? Vous avez 20 jours pour répondre. « Je vérifie et je vous réponds » est une bonne phrase."],
      },
      {
        when: "À la fin", title: "Vous recevez les résultats", tone: "ok",
        text: "Une vérification approfondie dure six mois au plus avec une comptabilité en règle. Vous avez ensuite **45 jours** pour accepter ou contester par écrit, point par point.",
      },
    ],
    whatIf: [
      { q: "Combien de temps faut-il garder les papiers ?", a: "**Dix ans** pour les livres et les pièces. L'administration peut en général revenir sur les quatre années précédentes, et sur dix ans pour un impôt jamais déclaré." },
      { q: "Il me manque des factures", case: "papier-perdu" },
      { q: "Je découvre une erreur avant la visite", a: "Parlez-en à votre expert-comptable tout de suite. Jusqu'au 30 septembre 2027, une rectificative d'une déclaration dont la date limite était avant le 31 octobre 2026 ne coûte pas de pénalité, **même après un avis**, si l'impôt est payé au dépôt." },
      { q: "On me demande l'accès au logiciel", a: "L'administration y a droit : programmes, fichiers et données de gestion. Créez un utilisateur avec un rôle qui **consulte** seulement, et désactivez-le ensuite. Vérifiez aussi avec votre expert-comptable que le programme a été déposé au bureau de contrôle." },
      { q: "Je n'ai pas de comptabilité à montrer", a: "C'est urgent : après une demande écrite, vous avez 30 jours pour la présenter. Passé ce délai, elle n'est plus admise. Appelez votre expert-comptable aujourd'hui." },
    ],
    traps: ["Modifier ou antidater des documents après l'avis : le journal d'activité garde la trace, et vous perdez votre crédibilité.", "Signer une reconnaissance de dette le jour même, sans l'avoir fait relire.", "Laisser passer les 45 jours sans répondre."],
    confirm: "À voir avec votre expert-comptable : tout ce qui touche à la réponse aux résultats. Un contrôle ponctuel a un délai de réponse plus court, 10 jours d'après l'article 43.",
    sources: ["Code des droits et procédures fiscaux, art. 9, 19, 20, 38 à 44", "Code de l'IRPP et de l'IS, art. 62", "Loi n° 96-112, système comptable des entreprises", "Loi de finances 2027 (loi n° 2026-22), art. 82-II"],
    articles: ["dossier-expert", "journal-activite", "creer-utilisateur"],
    cases: ["papier-perdu", "trois-mois-de-retard"],
  },
  {
    id: "acomptes-provisionnels",
    group: "tax", topic: "accounting",
    title: "Je dois payer un acompte provisionnel",
    asks: ["acompte provisionnel", "calculer les acomptes provisionnels", "payer l'acompte de juin", "acompte de 30 % de l'impôt", "avance sur l'impôt de l'année", "acomptes impôt sur les sociétés"],
    keywords: "acompte provisionnel tiers juin septembre décembre 30 % impôt société avance is irpp retenue subie 28",
    story: "La SARL Atlas Bureautique a payé son impôt de l'année dernière en mars. En juin, l'État demande déjà une avance sur celui de cette année. Ses clients lui ont aussi fait des retenues.",
    answer: (v) => {
      const each = part(v.tax, 3000);
      return `Trois fois 30 % de l'impôt de l'année dernière, soit ${dt(each)} DT en juin, septembre et décembre. Les retenues que vos clients vous ont faites se déduisent : en juin, vous versez ${dt(Math.max(0, each - v.held))} DT.`;
    },
    inputs: [
      { key: "tax", label: "Impôt de l'année dernière", type: "amount", value: 9_000_000, fill: "amount" },
      { key: "held", label: "Retenues subies, pas encore déduites", type: "amount", value: 850_000 },
    ],
    play: (v) => {
      const each = part(v.tax, 3000);
      let left = v.held;
      const due = ["juin", "septembre", "décembre"].map((month) => {
        const used = Math.min(each, left);
        left -= used;
        return { month, used, pay: each - used };
      });
      return [
        {
          when: "Début juin", title: "Vous comptez les retenues de vos clients",
          text: "L'application ne calcule pas l'acompte : prenez l'impôt de votre dernière déclaration annuelle. Elle connaît en revanche les retenues subies.",
          steps: ["{{Journaux fiscaux}}, {{Retenues subies}}. Ne comptez que celles qui ont un certificat."],
          open: { to: "/accounting/journals?kind=suffered", label: "Voir les retenues subies", right: "accounting.declaration.view" },
        },
        ...due.map((d) => ({
          when: `Avant le 28 ${d.month}`, title: d.pay ? `Vous versez ${dt(d.pay)} DT` : "Rien à verser, mais vous déclarez",
          text: `30 % de ${dt(v.tax)} DT, soit ${dt(each)} DT${d.used ? `, moins ${dt(d.used)} DT de retenues` : ""}.`,
          ...(d.pay ? {
            by: "you" as const, steps: ["Dans l'accueil comptable, tapez « acompte », puis {{Enregistrer}}."],
            open: { to: `/ledger?operation=instalment&amount=${d.pay}`, label: "Enregistrer l'acompte", right: "ledger.entries.edit" },
            entry: operation("instalment", { amount: d.pay }, `Acompte provisionnel de ${d.month}`),
          } : {}),
        })),
        { when: "En mars de l'année suivante", title: "Tout se déduit de l'impôt réel", text: "L'assistant de clôture retire les retenues, puis les acomptes. Vous ne payez que le reste. Trop versé ? L'excédent se reporte.", tone: "ok" },
      ];
    },
    whatIf: [
      { q: "Mes clients ne m'ont rien retenu", set: { held: 0 } },
      { q: "C'est ma première année", a: "Pas d'acompte : ils commencent la deuxième année d'activité." },
      { q: "Je suis une personne physique", a: "Même calcul, mais avant le **25** de juin, septembre et décembre." },
      { q: "L'année dernière était en perte", a: "Vous avez payé l'impôt minimum : les acomptes se calculent sur lui. Voyez « L'année se termine par une perte »." },
      { q: "Cette année va mal, c'est trop", a: "L'acompte se calcule quand même sur l'année dernière. Le trop-versé se retrouve l'année suivante. Parlez-en à votre expert-comptable avant de payer moins." },
    ],
    traps: ["Le saisir comme une dépense : c'est une avance, pas une charge.", "Oublier de le mettre dans le budget de décembre, qui a déjà la TVA et les primes."],
    sources: ["Code de l'IRPP et de l'IS, art. 51 et 54"],
    articles: ["echeances", "saisir-operation"],
    cases: ["certificat-de-retenue-manquant", "annee-en-perte", "manque-de-tresorerie"],
    signals: ["accounting.obligation.instalments"],
  },
  {
    id: "mois-sans-activite",
    group: "tax", topic: "accounting",
    title: "Je n'ai rien vendu ce mois-ci : dois-je déclarer ?",
    asks: ["déclaration sans activité", "aucune vente ce mois faut-il déclarer", "déclaration néant", "déclaration à zéro", "fermé tout le mois d'août impôts", "mois sans chiffre d'affaires"],
    keywords: "néant zéro minimum 30 dinars fermé congé vacances août rien vendu obligatoire sans activité",
    story: "En août, l'atelier ferme. Pas une facture, pas un salaire, pas un achat. Le 20 septembre approche quand même.",
    answer: (v) => `Oui, il faut déclarer, même à zéro, et payer le minimum : ${dt(v.least)} DT. Cela prend deux minutes.`,
    inputs: [{ key: "least", label: "Vous êtes", type: "choice", value: 30_000, options: [{ value: 30_000, label: "Une société (30 DT)" }, { value: 20_000, label: "Une personne physique au réel (20 DT)" }] }],
    play: (v) => [
      {
        when: "Début septembre", title: "Vous vérifiez que le mois est vraiment vide",
        text: "Un loyer, une facture de téléphone, une retenue ou un avoir suffisent : ils doivent y figurer.",
        steps: ["Ouvrez août et lisez {{Contrôles avant dépôt}}. « Aucun salaire saisi » est une simple information."], open: DECLARATIONS,
      },
      {
        when: v.least === 20_000 ? "Avant le 15 septembre" : "Avant le 20 septembre", title: "Vous déposez la déclaration à zéro", by: "app",
        text: `L'application ajoute toute seule la ligne {{Complément pour atteindre le minimum de perception}}.${v.least === 20_000 ? " Elle est réglée pour une société au départ : mettez 20 DT dans Paramètres, avec les taxes." : ""}`,
        steps: ["{{Marquer déposée}}, avec le numéro de quittance."],
        entry: declared("Déclaration d'août, minimum", { collected: 0, deductible: 0 }, v.least),
      },
      { when: "Le même jour", title: "Vous payez", steps: ["{{Enregistrer le paiement}}."], by: "app", tone: "ok", entry: paidToState("Paiement de la déclaration d'août", { other: v.least }) },
    ],
    whatIf: [
      { q: "Je suis une personne physique", set: { least: 20_000 } },
      { q: "J'ai eu des achats, mais pas de ventes", a: "Saisissez-les : leur TVA devient un crédit pour le mois suivant. Le minimum reste à payer." },
      { q: "Je ferme pour de bon", a: "Il faut le déclarer : tant que la cessation n'est pas faite, les déclarations restent dues. Voyez votre expert-comptable avant de fermer." },
      { q: "J'ai oublié d'en déposer plusieurs", case: "trois-mois-de-retard" },
    ],
    traps: ["« Rien à payer, donc rien à déclarer » : la pénalité minimum est de 10 DT par déclaration, même sans impôt.", "Sauter le mois : le crédit de TVA du mois précédent n'est plus repris."],
    sources: ["Code de la TVA, art. 18", "Code des droits et procédures fiscaux, art. 86"],
    articles: ["declaration-mensuelle", "regler-les-taxes"],
    cases: ["credit-de-tva", "declaration-en-retard"],
  },
];
