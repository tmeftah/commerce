import { cnssOf, formatAmount as dt } from "@app/shared";
import { ACCOUNTS as A, free, operation, part } from "../book";
import type { Case, CaseValues } from "../types";

/** The pay slips of a month, added up. Taxes typed for another salary never eat this one. */
function payroll(v: CaseValues) {
  const c = cnssOf(v.gross);
  const tax = Math.min(v.tax ?? 0, Math.floor(v.gross / 2));
  return { ...c, tax, net: v.gross - c.employee - tax, cost: v.gross + c.employer };
}
const salaries = (v: CaseValues) => {
  const p = payroll(v);
  return operation("salaries", { gross: v.gross, cnssEmployee: p.employee, cnssEmployer: p.employer, incomeTax: p.tax });
};
const salariesUrl = (v: CaseValues) => {
  const p = payroll(v);
  return `/ledger?operation=salaries&gross=${v.gross}&cnssEmployee=${p.employee}&cnssEmployer=${p.employer}${p.tax ? `&incomeTax=${p.tax}` : ""}`;
};

export const PEOPLE: Case[] = [
  {
    id: "salaires-du-mois",
    group: "people", topic: "ledger",
    title: "J'enregistre les salaires du mois",
    asks: ["salaires du mois", "enregistrer la paie", "fiche de paie en comptabilité", "combien coûte un salarié", "salaire brut et net", "chahria khaddema", "payer les employés"],
    keywords: "salaire paie brut net cnss irpp css tfp foprolos fiche employé coût 640 647 425 45311",
    story: "Vous avez trois employés. Votre comptable vous envoie les fiches de paie à la fin du mois, et vous virez les salaires le lendemain.",
    answer: (v) => {
      const p = payroll(v);
      return `Recopiez les totaux des fiches de paie : l'application ne les calcule pas. Pour ${dt(v.gross)} DT de brut, vos employés reçoivent ${dt(p.net)} DT et la société dépense **${dt(p.cost)} DT**, sans compter la TFP et le FOPROLOS.`;
    },
    inputs: [
      { key: "gross", label: "Total des salaires bruts", type: "amount", value: 3_600_000, fill: "amount" },
      { key: "tax", label: "Impôt retenu sur les fiches", type: "amount", value: 214_000 },
    ],
    play: (v) => {
      const p = payroll(v);
      const extra = part(v.gross, 200) + part(v.gross, 100);
      return [
        {
          when: "Le 31 mars", title: "Vous enregistrez la paie", by: "you",
          text: `La dépense est de mars, même si l'argent part en avril. Les cotisations proposées suivent les taux habituels : remplacez-les par celles des fiches.`,
          steps: ["Dans l'accueil comptable, {{Les salaires du mois}}.", "Mettez le brut, la CNSS des salariés, l'impôt et la part de l'employeur. Une contribution sociale de solidarité est écrite sur les fiches ? Elle a sa case.", "Laissez {{Net payé avec}} vide si les virements partent plus tard. {{Enregistrer}}."],
          open: { to: salariesUrl(v), label: "Enregistrer les salaires", right: "ledger.entries.edit" },
          entry: salaries(v),
        },
        {
          when: "Le 1er avril", title: "Vous virez les salaires", by: "you",
          steps: [`{{Paiement des salaires}} : ${dt(p.net)} DT, depuis la banque.`],
          open: { to: `/ledger?operation=pay-salaries&amount=${p.net}&treasury=${A.bank}`, label: "Enregistrer le paiement", right: "ledger.entries.edit" },
          entry: operation("pay-salaries", { amount: p.net }),
        },
        {
          when: "Le 15 avril", title: "La CNSS du trimestre", by: "you",
          text: `Elle se paie dans les quinze jours après le trimestre. Dans ce paiement, la part de mars est de ${dt(p.employee + p.employer)} DT. Ajoutez janvier et février.`,
          steps: ["{{Paiement à la CNSS}}, avec le total de la déclaration."],
          open: { to: "/ledger?operation=pay-cnss", label: "Enregistrer le paiement à la CNSS", right: "ledger.entries.edit" },
          entry: operation("pay-cnss", { amount: p.employee + p.employer }, "Paiement à la CNSS, part de mars"),
        },
        {
          when: "En avril, avec la déclaration", title: "L'impôt des salaires et les taxes", tone: "ok",
          text: `Dans la déclaration de mars, carte Salaires, cliquez sur {{Reprendre}}. Elle ajoute la TFP (2 %) et le FOPROLOS (1 %), à votre charge : ${dt(extra)} DT.${p.tax ? ` Les ${dt(p.tax)} DT d'impôt retenus partent en même temps.` : ""}`,
          open: { to: "/accounting/declarations", label: "Ouvrir les déclarations", right: "accounting.declaration.view" },
        },
      ];
    },
    whatIf: [
      { q: "Un seul employé, sans impôt à retenir", set: { gross: 900_000, tax: 0 } },
      { q: "Il a pris une avance pendant le mois", case: "avance-sur-salaire" },
      { q: "Un salarié s'en va", case: "salarie-qui-part" },
      { q: "Je paie quelqu'un de la main à la main", a: "Un employé non déclaré coûte cher : cotisations réclamées après coup, pénalités, et toute la charge pour vous en cas d'accident. Déclarez-le, et voyez avec votre expert-comptable comment régulariser." },
    ],
    traps: ["Enregistrer seulement le net viré : il manque la CNSS et l'impôt, et vous croyez gagner plus que vous ne gagnez.", "Attendre le paiement pour enregistrer : la paie de décembre tomberait dans l'année suivante."],
    confirm: "À voir avec votre expert-comptable : vos taux. Nous proposons 9,68 % pour le salarié et 17,47 % pour l'employeur, avec l'accident du travail le plus bas. L'industrie paie la TFP à 1 %.",
    sources: ["Formulaire d'affiliation F1 de la CNSS (paiement dans les 15 jours après le trimestre)", "Déclaration mensuelle 2026, DGI (TFP 2 %, FOPROLOS 1 %)"],
    articles: ["saisir-operation", "declaration-mensuelle"],
    cases: ["cnss-en-retard"],
  },
  {
    id: "avance-sur-salaire",
    group: "people", topic: "ledger",
    title: "Un employé demande une avance sur salaire",
    asks: ["avance sur salaire", "acompte à un employé", "tasbi9a 3al chahria", "un salarié veut être payé avant", "prêter de l'argent à un employé", "avance personnel en comptabilité"],
    keywords: "avance acompte salaire employé prêt retenir net 425 421 caisse reçu signé",
    story: "Le 12 du mois, Anis, votre magasinier, a besoin d'argent pour une urgence. Vous lui donnez une partie de son salaire, de la caisse.",
    answer: (v) => `L'avance n'est pas une dépense de plus : elle se retire de ce que vous lui devrez. Donnez ${dt(advance(v))} DT aujourd'hui, et ${dt(payroll(v).net - advance(v))} DT à la fin du mois.`,
    inputs: [
      { key: "amount", label: "Avance donnée", type: "amount", value: 250_000, fill: "amount" },
      { key: "gross", label: "Son salaire brut du mois", type: "amount", value: 1_150_000, fixed: true },
      { key: "tax", label: "Impôt retenu sur sa fiche", type: "amount", value: 38_000, fixed: true },
    ],
    play: (v) => {
      const a = advance(v);
      const rest = payroll(v).net - a;
      return [
        {
          when: "Le 12 mars", title: "Vous donnez l'avance", by: "you",
          steps: ["Faites signer un reçu : date, montant, « avance sur le salaire de mars ».", "Dans l'accueil comptable, {{Paiement des salaires}}, payé avec la caisse. Mettez son nom dans {{N° de pièce}}."],
          open: { to: `/ledger?operation=pay-salaries&amount=${a}&treasury=${A.cash}`, label: "Enregistrer l'avance", right: "ledger.entries.edit" },
          entry: operation("pay-salaries", { amount: a, treasury: A.cash }, "Avance sur le salaire de mars"),
        },
        {
          when: "Le 31 mars", title: "Vous enregistrez la paie entière", by: "you",
          text: "Le brut ne change pas : il a travaillé tout le mois. Ni la CNSS, ni l'impôt ne baissent à cause de l'avance.",
          steps: ["{{Les salaires du mois}}, avec {{Net payé avec}} vide.", "Demandez que l'avance soit écrite sur la fiche de paie."],
          open: { to: salariesUrl(v), label: "Enregistrer les salaires", right: "ledger.entries.edit" },
          entry: salaries(v),
        },
        ...(rest > 0 ? [{
          when: "Le 1er avril", title: "Vous versez le reste", by: "you" as const, tone: "ok" as const,
          text: `Il reste ${dt(rest)} DT. Après ce virement, vous ne lui devez plus rien.`,
          open: { to: `/ledger?operation=pay-salaries&amount=${rest}&treasury=${A.bank}`, label: "Enregistrer le paiement", right: "ledger.entries.edit" },
          entry: operation("pay-salaries", { amount: rest }),
        }] : []),
      ];
    },
    whatIf: [
      { q: "Il rembourse sur plusieurs mois", a: "C'est alors un prêt. Mettez-le par une {{Écriture libre}} sur le compte 421, avances au personnel, et faites un papier signé avec les mensualités. Chaque mois, la part retenue vient en moins sur 421. L'application ne suit pas cet échéancier : gardez un tableau." },
      { q: "Il demande plus que son salaire", a: "L'exemple s'arrête au net du mois. Au-delà, c'est un prêt : voyez avec votre expert-comptable avant d'accepter." },
      { q: "Il quitte la société avant la fin du mois", case: "salarie-qui-part" },
      { q: "Je n'ai pas assez en caisse", case: "manque-de-tresorerie" },
    ],
    traps: ["L'enregistrer dans {{Une dépense}} : le salaire serait compté deux fois, une fois en avance, une fois en paie.", "Donner l'argent sans reçu : à la fin du mois, personne ne se souvient du même montant."],
    confirm: "À voir avec votre expert-comptable : combien vous pouvez retenir chaque mois sur un salaire pour un prêt. Nous n'avons pas trouvé le texte officiel.",
    articles: ["saisir-operation"],
    cases: ["salaires-du-mois"],
  },
  {
    id: "cnss-en-retard",
    group: "people", topic: "ledger",
    title: "J'ai oublié de payer la CNSS",
    asks: ["cnss en retard", "oublié de payer la cnss", "pénalité cnss", "déclaration cnss trimestre", "payer la cnss du trimestre", "échéancier cnss", "date limite cnss"],
    keywords: "cnss cotisation trimestre retard pénalité majoration échéancier 15 avril juillet octobre janvier 45311",
    story: "Le 15 avril est passé, et la CNSS du premier trimestre n'a été ni déclarée, ni payée. Vous vous en rendez compte en juin.",
    answer: (v) => `Déposez la déclaration **tout de suite**, même sans payer : le retard continue de coûter. Payez ${dt(v.amount)} DT de cotisations${v.penalty ? `, et ${dt(v.penalty)} DT de pénalité à part : elle est une dépense de plus, que l'impôt n'accepte pas` : ""}.`,
    inputs: [
      { key: "amount", label: "Cotisations du trimestre", type: "amount", value: 2_930_000, fill: "amount" },
      { key: "penalty", label: "Pénalité demandée par la CNSS", type: "amount", value: 90_000 },
    ],
    play: (v) => [
      {
        when: "Le 15 avril", title: "La date limite", tone: "warn",
        text: "Un employeur déclare et paie dans les quinze jours après chaque trimestre : 15 janvier, 15 avril, 15 juillet, 15 octobre. L'application rappelle ces dates, mais ne prépare pas la déclaration.",
        open: { to: "/accounting/obligations", label: "Voir les échéances", right: "accounting.declaration.view" },
      },
      {
        when: "Le 8 juin", title: "Vous déposez et vous vérifiez le montant",
        steps: ["Faites la déclaration des salaires avec votre comptable, à partir des fiches de paie.", `Ouvrez le compte 45311 : il doit montrer ${dt(v.amount)} DT à payer pour ce trimestre. Sinon, une paie n'a pas été saisie.`],
        open: { to: `/ledger/accounts/${A.socialDue}`, label: "Ouvrir le compte CNSS", right: "ledger.books.view" },
      },
      {
        when: "Le même jour", title: "Vous payez les cotisations", by: "you",
        steps: ["Dans l'accueil comptable, {{Paiement à la CNSS}}, sans la pénalité."],
        open: { to: `/ledger?operation=pay-cnss&amount=${v.amount}&treasury=${A.bank}`, label: "Enregistrer le paiement", right: "ledger.entries.edit" },
        entry: operation("pay-cnss", { amount: v.amount }),
      },
      ...(v.penalty ? [{
        when: "Quand la CNSS la réclame", title: "Vous payez la pénalité", by: "accountant" as const,
        steps: ["{{Écriture libre}} : compte 636 au débit, banque au crédit.", "En fin d'année, mettez-la sur la ligne {{Amendes et pénalités}} du résultat fiscal."],
        open: { to: "/ledger", label: "Ouvrir l'accueil comptable", right: "ledger.entries.edit" },
        entry: free("Pénalité de retard CNSS", [["636", v.penalty, "Pénalité de retard CNSS"], [A.bank, -v.penalty]]),
      }] : []),
    ],
    whatIf: [
      { q: "La CNSS n'a pas encore réclamé de pénalité", set: { penalty: 0 } },
      { q: "Je ne peux pas tout payer", a: "Déposez la déclaration quand même, puis demandez un échéancier au bureau régional. Des remises de pénalités ont existé ces dernières années : demandez ce qui est ouvert aujourd'hui." },
      { q: "J'ai plusieurs trimestres de retard", case: "trois-mois-de-retard" },
      { q: "Je n'ai pas enregistré les salaires non plus", case: "salaires-du-mois" },
      { q: "La banque a déjà prélevé le montant total", a: "Dans {{À traiter}}, la ligne CNSS est proposée en entier sur le compte 45311. Enregistrez plutôt les deux écritures ci-dessus, puis reliez-les ensemble à la ligne avec {{Autre}}." },
    ],
    traps: ["Mettre cotisations et pénalité ensemble : le compte CNSS ne tombe plus à zéro.", "Oublier que la part des salariés a été retenue sur leur paie : cet argent n'est pas à vous."],
    confirm: "Le site de la CNSS donne 1 % par mois de retard pour plusieurs régimes, mais nous n'avons pas lu le taux du régime des salariés non agricoles : prenez le montant qu'elle vous réclame. À voir aussi avec votre expert-comptable : le compte de la pénalité.",
    sources: ["Formulaire d'affiliation F1 de la CNSS (15 jours après le trimestre)", "Code de l'IRPP et de l'IS, art. 14-8 (pénalités non déductibles)"],
    articles: ["saisir-operation", "echeances", "resultat-fiscal"],
    cases: ["manque-de-tresorerie"],
    signals: ["accounting.obligation.cnss"],
  },
  {
    id: "gerant-paie-de-sa-poche",
    group: "people", topic: "ledger",
    title: "J'ai payé une dépense de la société de ma poche",
    asks: ["le gérant paie de sa poche", "payé avec ma carte personnelle", "dépense payée par l'associé", "me faire rembourser par la société", "note de frais du gérant", "avancer de l'argent à la société"],
    keywords: "gérant associé poche personnel carte remboursement note frais compte courant 442 apport",
    story: "La caisse était fermée, et il fallait de l'encre pour imprimer les factures. Vous l'avez achetée avec votre carte personnelle. La facture est au nom de la société.",
    answer: (v) => `La société vous doit **${dt(v.total)} DT**. Dites-le en deux gestes : vous apportez cette somme, puis la société paie la dépense. Elle vous rembourse quand elle veut, sans impôt ni cotisation.`,
    inputs: [
      { key: "total", label: "Montant que vous avez payé", type: "amount", value: 238_000, fill: "amount" },
      { key: "vat", label: "TVA écrite sur la facture", type: "amount", value: 38_000 },
      { key: "back", label: "La société vous rembourse", type: "check", value: 1 },
    ],
    play: (v) => {
      const vat = Math.min(v.vat, Math.floor(v.total / 2));
      return [
        {
          when: "Le 12 mars", title: "Votre argent entre dans la caisse", by: "you",
          text: "Aucun billet ne bouge : la caisse reçoit et rend le même montant le même jour. C'est une façon simple de dire que la société vous doit cette somme.",
          steps: ["{{L'associé apporte de l'argent}}, en échange de votre compte courant, reçu dans la caisse."],
          open: { to: `/ledger?operation=owner-in&kind=current&amount=${v.total}&treasury=${A.cash}`, label: "Enregistrer l'apport", right: "ledger.entries.edit" },
          entry: operation("owner-in", { kind: "current", amount: v.total, treasury: A.cash }),
        },
        {
          when: "Le même jour", title: "La caisse paie la dépense", by: "you",
          steps: ["{{Une dépense}}, avec la même date et le même montant, payée avec la caisse.", "Ajoutez la TVA si la facture est au nom de la société. Elle se reprend dans la déclaration, comme d'habitude."],
          open: { to: `/ledger?operation=expense&kind=office&amount=${v.total}${vat ? `&vat=${vat}` : ""}&treasury=${A.cash}`, label: "Enregistrer la dépense", right: "ledger.entries.edit" },
          entry: operation("expense", { kind: "office", amount: v.total, vat, treasury: A.cash }),
        },
        ...(v.back ? [{
          when: "Le 31 mars", title: "La société vous rembourse", by: "you" as const, tone: "ok" as const,
          steps: ["{{L'associé reprend de l'argent}}, pris sur son compte courant. Un virement laisse une trace claire."],
          open: { to: `/ledger?operation=owner-out&kind=current&amount=${v.total}&treasury=${A.bank}`, label: "Enregistrer le remboursement", right: "ledger.entries.edit" },
          entry: operation("owner-out", { kind: "current", amount: v.total }),
        }] : []),
      ];
    },
    whatIf: [
      { q: "Je laisse l'argent à la société", set: { back: 0 } },
      { q: "La facture est à mon nom", a: "Enregistrez-la sans TVA. La prochaine fois, donnez le matricule fiscal de la société au vendeur." },
      { q: "C'est une facture saisie dans Achats", a: "Faites le premier geste, puis {{Régler}} sur la facture, en espèces. Ne créez pas de dépense en plus. À partir de 5 000 DT, apportez l'argent sur la banque et payez par virement." },
      { q: "C'est un employé qui a payé", a: "Remboursez-le de la caisse contre la facture, et enregistrez la dépense ce jour-là." },
      { q: "Je suis en personne physique, pas en société", a: "Choisissez le compte de l'exploitant au lieu du compte courant : votre argent et celui du commerce sont au même nom." },
    ],
    traps: ["Ne rien enregistrer parce que « c'est mon argent » : la société perd la dépense et la TVA, et vous perdez votre remboursement.", "Se rembourser de la caisse sans l'écrire : c'est l'écart de caisse du lendemain."],
    articles: ["saisir-operation"],
    cases: ["gerant-prend-de-l-argent", "ecart-de-caisse"],
  },
  {
    id: "gerant-prend-de-l-argent",
    group: "people", topic: "ledger",
    title: "Je prends de l'argent de la société pour moi",
    asks: ["le gérant prend de l'argent", "retirer de l'argent pour moi", "prélèvement de l'associé", "argent personnel du patron", "me payer en tant que gérant", "prendre dans la caisse pour la maison"],
    keywords: "gérant associé prélèvement retrait compte courant débiteur exploitant 442 108 8% dividende personnel maison",
    story: "Les vacances approchent, et vous prenez de l'argent sur le compte de la société pour la maison. Ce n'est ni un salaire, ni une dépense du commerce.",
    answer: (v) => v.form
      ? `En personne physique, c'est un **prélèvement de l'exploitant** : ${dt(v.amount)} DT sortent, et votre bénéfice imposable ne baisse pas.`
      : owes(v) ? `C'est un **retrait sur votre compte courant**, pas une dépense. La société vous devait ${dt(v.owed)} DT : avec ce retrait, c'est vous qui lui devez ${dt(owes(v))} DT. Rendez-les avant la fin de l'année.`
        : `C'est un **retrait sur votre compte courant**, pas une dépense. La société vous devait ${dt(v.owed)} DT : il vous restera ${dt(v.owed - v.amount)} DT à reprendre.`,
    inputs: [
      { key: "amount", label: "Montant pris", type: "amount", value: 2_000_000, fill: "amount" },
      { key: "form", label: "Votre entreprise est", type: "choice", value: 0, options: [{ value: 0, label: "Une société (SARL, SUARL…)" }, { value: 1, label: "Une personne physique" }] },
      { key: "owed", label: "Ce que la société vous devait", type: "amount", value: 1_500_000, fixed: true },
    ],
    play: (v) => {
      const kind = v.form ? "exploitant" : "current";
      const debt = v.form ? 0 : owes(v);
      return [
        ...(v.form ? [] : [{
          when: "Avant de prendre", title: "Vous regardez votre compte courant",
          text: "Il garde tout ce que vous avez apporté et repris. Tant que la société vous doit de l'argent, vous reprenez seulement le vôtre.",
          open: { to: `/ledger/accounts/${A.partner}`, label: "Ouvrir le compte courant", right: "ledger.books.view" },
        }]),
        {
          when: "Le 20 juin", title: "Vous prenez l'argent", by: "you" as const,
          steps: ["Faites un virement vers votre compte personnel, plutôt qu'une poignée de billets.", `{{L'associé reprend de l'argent}}, pris sur ${v.form ? "le compte de l'exploitant" : "son compte courant"}.`],
          open: { to: `/ledger?operation=owner-out&kind=${kind}&amount=${v.amount}&treasury=${A.bank}`, label: "Enregistrer le retrait", right: "ledger.entries.edit" },
          entry: operation("owner-out", { kind, amount: v.amount }),
        },
        ...(debt ? [
          {
            when: "Jusqu'à la fin de l'année", title: "Vous devez de l'argent à la société", tone: "warn" as const,
            text: `L'impôt fait comme si la société vous prêtait ces ${dt(debt)} DT à 8 % par an : sur une année entière, ${dt(part(debt, 800))} DT s'ajoutent au résultat imposable. L'application calcule le montant jour par jour.`,
            open: { to: "/ledger/statements?tab=tax", label: "Ouvrir le résultat fiscal", right: "ledger.books.view" },
          },
          {
            when: "Avant le 31 décembre", title: "Vous remettez l'argent", by: "you" as const, tone: "ok" as const,
            steps: ["{{L'associé apporte de l'argent}}, sur son compte courant. Votre compte revient à zéro."],
            open: { to: `/ledger?operation=owner-in&kind=current&amount=${debt}&treasury=${A.bank}`, label: "Enregistrer le retour", right: "ledger.entries.edit" },
            entry: operation("owner-in", { kind: "current", amount: debt }),
          },
        ] : []),
      ];
    },
    whatIf: [
      { q: "Je suis en personne physique", set: { form: 1 } },
      { q: "La société me devait assez", set: { owed: 5_000_000 } },
      { q: "Je veux un revenu chaque mois", a: "Un gérant de société peut recevoir une rémunération, avec une fiche de paie : elle est une dépense de la société. Il peut aussi toucher des dividendes, une fois l'année clôturée. Demandez à votre expert-comptable ce qui vous convient." },
      { q: "J'ai pris un article du magasin", case: "article-pour-soi" },
      { q: "J'ai payé les courses avec la carte de la société", a: "Même chose : c'est un retrait, pas une dépense. Enregistrez le montant comme ici, et gardez la carte pour la société." },
    ],
    traps: ["Cacher le retrait dans une dépense « divers » : elle sera refusée en cas de contrôle, avec des pénalités.", "Prendre dans la caisse sans rien écrire, et chercher l'écart ensuite avec ses employés."],
    confirm: "À voir avec votre expert-comptable : si la loi sur les sociétés vous permet de devoir de l'argent à la vôtre. Elle encadre les avances aux gérants et aux associés, selon la forme de la société.",
    sources: ["Code de l'IRPP et de l'IS, art. 48-VII (8 % sur les sommes laissées aux associés) et art. 14-7 (salaire de l'exploitant)"],
    articles: ["saisir-operation", "resultat-fiscal"],
    cases: ["gerant-paie-de-sa-poche"],
  },
];

/** The advance, at most the net of the month. */
function advance(v: CaseValues) { return Math.min(v.amount, payroll(v).net); }
/** What the partner owes once the money is taken. */
function owes(v: CaseValues) { return Math.max(0, v.amount - v.owed); }
