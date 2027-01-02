import { formatAmount as dt, roundHalfUp } from "@app/shared";
import { ACCOUNTS as A, collect, entry, free, operation, part, pay, vatIn } from "../book";
import type { Case, CaseValues } from "../types";

/** From this amount, a payment in cash has consequences. */
const CASH_LIMIT = 5_000_000;
const fine = (amount: number) => (amount >= CASH_LIMIT ? Math.max(2_000_000, part(amount, 2000)) : 0);

/** The monthly payment of a loan, and what its first month holds of interest. */
function loan(v: CaseValues) {
  const months = Math.max(1, Math.round(v.months));
  const r = v.rate / 10_000 / 12;
  const monthly = r ? roundHalfUp((v.amount * r) / (1 - (1 + r) ** -months)) : roundHalfUp(v.amount / months);
  const interest = roundHalfUp(v.amount * r);
  return { months, monthly, interest, principal: monthly - interest, cost: Math.max(0, monthly * months - v.amount) };
}
/** What is missing to pay everybody, and who covers it. */
function gap(v: CaseValues) {
  const missing = Math.max(0, v.topay - v.have);
  const fromClients = Math.min(missing, v.late);
  return { missing, fromClients, left: missing - fromClients };
}

export const MONEY: Case[] = [
  {
    id: "ecart-de-caisse",
    group: "money", topic: "ledger",
    title: "La caisse ne tombe pas juste",
    asks: ["écart de caisse", "il manque de l'argent dans la caisse", "erreur de caisse", "la caisse n'est pas juste", "trop d'argent dans la caisse", "compter la caisse le soir"],
    keywords: "écart différence caisse manque excédent comptage fond tiroir solde négatif 541 636 736",
    story: "Vous comptez la caisse un soir. Le tiroir et l'application ne disent pas la même chose, et personne ne sait pourquoi.",
    answer: (v) => `Cherchez d'abord l'oubli : c'est presque toujours une dépense ou un encaissement pas saisi. Si rien n'explique les ${dt(v.amount)} DT, une ${v.more ? "recette" : "écriture"} d'écart remet la caisse au montant compté.`,
    inputs: [
      { key: "amount", label: "Différence", type: "amount", value: 45_000, fill: "amount" },
      { key: "more", label: "Dans le tiroir, il y a", type: "choice", value: 0, options: [{ value: 0, label: "Moins que prévu" }, { value: 1, label: "Plus que prévu" }] },
    ],
    play: (v) => [
      {
        when: "Le soir même", title: "Vous comptez à deux",
        steps: ["Comptez les billets et les pièces, notez le total et signez à deux.", "Ouvrez le compte Caisse : le solde doit être celui du tiroir."],
        open: { to: `/ledger/accounts/${A.cash}`, label: "Ouvrir le compte Caisse", right: "ledger.books.view" },
      },
      {
        when: "Le lendemain", title: "Vous cherchez l'oubli",
        text: v.more ? "Il y a trop d'argent : un client a payé sans que l'encaissement soit saisi, ou une dépense a été comptée deux fois." : "Il manque de l'argent : une petite dépense pas notée, une avance à un salarié, un versement à la banque oublié, ou un encaissement saisi en espèces alors que c'était un chèque.",
        steps: ["Relisez les mouvements des derniers jours, et comparez-les aux tickets et aux reçus.", "Vous trouvez ? Saisissez ce qui manque à sa vraie date, et l'écart disparaît. Arrêtez-vous là."],
      },
      v.more
        ? {
          when: "Si rien n'explique", title: "Vous enregistrez l'excédent", by: "you" as const,
          steps: ["Dans {{Une autre recette}}, choisissez {{Indemnité ou autre recette}}, reçue dans la caisse.", "Écrivez « Écart de caisse » et la date du comptage dans {{Précision}}."],
          open: { to: `/ledger?operation=other-income&kind=other&amount=${v.amount}&treasury=${A.cash}&label=${encodeURIComponent("Écart de caisse")}`, label: "Enregistrer l'excédent", right: "ledger.entries.edit" },
          entry: operation("other-income", { kind: "other", amount: v.amount, treasury: A.cash, label: "Écart de caisse" }),
        }
        : {
          when: "Si rien n'explique", title: "Vous enregistrez le manque", by: "accountant" as const, tone: "warn" as const,
          steps: ["Dans l'accueil comptable, {{Écriture libre}} : compte 636 au débit, compte 541 au crédit.", "Écrivez « Écart de caisse » et la date du comptage. Gardez la feuille signée."],
          open: { to: "/ledger", label: "Ouvrir l'accueil comptable", right: "ledger.entries.edit" },
          entry: free("Écart de caisse", [["636", v.amount, "Écart de caisse"], [A.cash, -v.amount]]),
        },
    ],
    whatIf: [
      { q: "Il y a trop d'argent, pas trop peu", set: { more: 1 } },
      { q: "L'application affiche une caisse négative", a: "C'est impossible en vrai : un encaissement, un retrait de la banque ou un apport n'a pas été saisi. L'accueil comptable donne le premier jour où cela arrive, cherchez à partir de là." },
      { q: "Je pense que quelqu'un s'est servi", case: "vol-de-caisse" },
      { q: "C'est une dépense sans ticket", case: "depense-sans-facture" },
    ],
    traps: ["Corriger sans chercher : on efface la trace d'un client qui a payé et qu'on relancera à tort.", "Attendre la fin de l'année pour compter : après un mois, plus personne ne se souvient."],
    confirm: "À voir avec votre expert-comptable : le compte des écarts (nous proposons 636 et 736), et si l'impôt accepte un manque sans explication.",
    articles: ["saisir-operation", "ecritures", "comptes-et-balance"],
  },
  {
    id: "versement-especes",
    group: "money", topic: "ledger",
    title: "Je dépose les espèces à la banque",
    asks: ["versement espèces banque", "déposer l'argent de la caisse à la banque", "verser la recette", "retrait de la banque pour la caisse", "alimenter la caisse", "nhot flous fil banka"],
    keywords: "versement dépôt espèces caisse banque retrait distributeur virement interne bordereau",
    story: "La caisse est pleine après une bonne semaine. Vous portez les billets à l'agence, et vous gardez un peu de monnaie pour lundi.",
    answer: (v) => `L'argent change seulement de place : ${dt(v.amount)} DT ${v.back ? "sortent de la banque et entrent dans la caisse" : "sortent de la caisse et entrent à la banque"}. Ce n'est ni une vente, ni une dépense.`,
    inputs: [
      { key: "amount", label: "Montant", type: "amount", value: 3_200_000, fill: "amount" },
      { key: "back", label: "Sens", type: "choice", value: 0, options: [{ value: 0, label: "De la caisse à la banque" }, { value: 1, label: "De la banque à la caisse" }] },
    ],
    play: (v) => {
      const [from, to] = v.back ? [A.bank, A.cash] : [A.cash, A.bank];
      return [
        {
          when: "Le samedi", title: v.back ? "Vous retirez à la banque" : "Vous versez à la banque", by: "you",
          steps: ["Dans l'accueil comptable, choisissez {{Versement ou retrait}}.", `Mettez le montant, depuis ${v.back ? "la banque vers la caisse" : "la caisse vers la banque"}.`, "Recopiez le numéro du bordereau dans {{N° de pièce}}, puis {{Enregistrer}}."],
          open: { to: `/ledger?operation=transfer&amount=${v.amount}&treasury=${from}&to=${to}`, label: "Enregistrer le mouvement", right: "ledger.entries.edit" },
          entry: operation("transfer", { amount: v.amount, treasury: from, to }),
        },
        {
          when: "En fin de mois", title: "Le relevé le confirme", tone: "ok",
          text: "L'application retrouve le même montant dans vos écritures : répondez {{Oui}}. Vous ne l'aviez pas saisi ? Elle reconnaît le mot « versement » ou « retrait » et propose l'écriture elle-même.",
          open: { to: "/ledger/bank", label: "Ouvrir la banque", right: "ledger.bank.manage" },
        },
      ];
    },
    whatIf: [
      { q: "C'est un retrait pour la caisse", set: { back: 1 } },
      { q: "La banque a compté moins que moi", a: "Le bordereau de la banque a raison. Mettez son montant, et traitez la différence comme un écart de caisse." },
      { q: "La caisse devient négative après le versement", a: "Un encaissement en espèces n'a pas été saisi. Cherchez-le avant de verser de nouveau." },
      { q: "C'est mon argent personnel que je verse", a: "Ce n'est pas la caisse. Prenez {{L'associé apporte de l'argent}}, reçu sur la banque." },
    ],
    traps: ["L'enregistrer comme une vente : le chiffre d'affaires serait compté deux fois, et la TVA aussi.", "Saisir le versement **et** accepter une deuxième écriture depuis le relevé."],
    articles: ["saisir-operation", "rapprocher-banque"],
    cases: ["ecart-de-caisse", "virement-inconnu"],
  },
  {
    id: "credit-bancaire",
    group: "money", topic: "ledger",
    title: "La banque nous accorde un crédit",
    asks: ["crédit bancaire", "emprunt à la banque", "mensualité du crédit", "remboursement du prêt", "intérêts du crédit en comptabilité", "kredi mel banka", "échéance de prêt"],
    keywords: "crédit prêt emprunt échéance mensualité capital intérêt tableau amortissement 162 651 garantie dossier",
    story: "Votre banque finance des rayonnages pour le dépôt. L'argent arrive d'un coup, puis part chaque mois pendant des années.",
    answer: (v) => `L'argent reçu n'est **pas un bénéfice** : vous devez ${dt(v.amount)} DT. Chaque mois, environ ${dt(loan(v).monthly)} DT sortent, et seuls les intérêts sont une dépense : ${dt(loan(v).interest)} DT le premier mois.`,
    inputs: [
      { key: "amount", label: "Montant du crédit", type: "amount", value: 30_000_000, fill: "amount" },
      { key: "rate", label: "Taux annuel de votre contrat", type: "rate", value: 1100, fill: "rate" },
      { key: "months", label: "Durée", type: "count", value: 48, suffix: "mois" },
    ],
    play: (v) => {
      const l = loan(v);
      return [
        {
          when: "Le 1er avril", title: "L'argent arrive", by: "you",
          steps: ["Dans l'accueil comptable, choisissez {{Un crédit reçu de la banque}}.", "Mettez le montant **du contrat**. La banque a retiré des frais de dossier ? Enregistrez-les à part, en frais bancaires."],
          open: { to: `/ledger?operation=loan-in&amount=${v.amount}&treasury=${A.bank}`, label: "Enregistrer le crédit reçu", right: "ledger.entries.edit" },
          entry: operation("loan-in", { amount: v.amount }),
        },
        {
          when: "Le 1er mai", title: "La première échéance part", by: "you",
          text: `Sur ${dt(l.monthly)} DT, ${dt(l.principal)} DT remboursent la dette et ${dt(l.interest)} DT paient la banque. Le mois d'après, la part d'intérêts baisse un peu.`,
          steps: ["Prenez le tableau d'amortissement donné par la banque : c'est lui qui a raison au millime.", "Dans {{Une échéance de crédit}}, recopiez le capital et les intérêts de la ligne du mois."],
          open: { to: `/ledger?operation=loan-pay&principal=${l.principal}&interest=${l.interest}&treasury=${A.bank}`, label: "Enregistrer l'échéance", right: "ledger.entries.edit" },
          entry: operation("loan-pay", { principal: l.principal, interest: l.interest }),
        },
        {
          when: "Chaque mois", title: "Vous refaites le même geste", tone: "ok",
          text: `Sur ${l.months} mois, ce crédit vous coûtera environ ${dt(l.cost)} DT d'intérêts. Si vous oubliez un mois, l'accueil comptable le rappelle dans {{À faire}} : corrigez alors la part d'intérêts, elle change à chaque échéance.`,
          open: { to: "/ledger/accounts/162", label: "Voir ce qu'il reste à rembourser", right: "ledger.books.view" },
        },
      ];
    },
    whatIf: [
      { q: "Je rembourse en moins de temps", set: { months: 24 } },
      { q: "Le relevé ne donne qu'un seul montant", a: "L'application propose alors tout en capital. Répondez {{Autre}} et reliez la ligne à l'échéance que vous avez saisie, avec ses intérêts séparés." },
      { q: "J'ai sauté une échéance", a: "N'enregistrez rien tant que rien n'est sorti. Appelez la banque : elle ajoutera des intérêts de retard, à compter avec les intérêts quand ils seront prélevés." },
      { q: "C'est le gérant qui prête, pas la banque", a: "Prenez {{L'associé apporte de l'argent}}, sur son compte courant. La société le lui rendra." },
      { q: "La fin du mois est difficile à cause des échéances", case: "manque-de-tresorerie" },
    ],
    traps: ["Compter toute la mensualité en dépense : le bénéfice paraît trop petit, et la dette ne baisse jamais dans vos livres.", "Croire que le bénéfice suffit à payer : le capital remboursé sort de la banque sans jamais être une dépense."],
    confirm: "Les mensualités affichées supposent des échéances égales. Seul le tableau de votre banque fait foi.",
    articles: ["saisir-operation", "rapprocher-banque"],
    cases: ["agios-et-decouvert"],
  },
  {
    id: "manque-de-tresorerie",
    group: "money", topic: "payments",
    title: "Je n'ai pas de quoi payer la fin du mois",
    asks: ["manque de trésorerie", "pas assez d'argent pour payer", "fin de mois difficile", "comment payer les salaires et les fournisseurs", "bénéfice mais pas d'argent", "ma fammech flous"],
    keywords: "trésorerie manque liquidité fin de mois priorité relance découvert délai fournisseur traite apport",
    story: "Nous sommes le 20. Les salaires, une traite et un fournisseur tombent dans dix jours, et le compte ne suffit pas. Pourtant, vous vendez bien.",
    answer: (v) => {
      const g = gap(v);
      if (!g.missing) return "Vous avez assez pour tout payer. Gardez quand même un œil sur les clients en retard.";
      return `Il manque **${dt(g.missing)} DT**. ${v.late ? `Vos clients en retard vous doivent ${dt(v.late)} DT : commencez par eux, aujourd'hui.` : "Aucun client n'est en retard : il faut gagner du temps ou apporter de l'argent."}${g.left ? ` Il restera ${dt(g.left)} DT à trouver.` : ""}`;
    },
    inputs: [
      { key: "topay", label: "À payer avant la fin du mois", type: "amount", value: 14_500_000, fill: "amount" },
      { key: "have", label: "Argent disponible", type: "amount", value: 6_200_000 },
      { key: "late", label: "Dû par les clients en retard", type: "amount", value: 5_800_000 },
    ],
    play: (v) => {
      const g = gap(v);
      return [
        {
          when: "Le 20", title: "Vous regardez ce qui vient",
          steps: ["Sur le tableau de bord, « Entrées moins sorties, 30 jours » dit si l'argent attendu couvre ce qui part.", "Les salaires, les crédits et les dépenses sans facture n'y sont pas : ajoutez-les vous-même.", "Dans {{Effets}}, regardez les chèques à remettre : c'est de l'argent qui dort dans un tiroir."],
          open: { to: "/payments/portfolio?tab=receivable", label: "Chèques à remettre", right: "payments.customer.view" },
        },
        ...(g.fromClients ? [{
          when: "Le même jour", title: "Vous relancez les clients en retard", by: "app" as const,
          steps: ["Dans {{Soldes clients}}, onglet {{En retard}}, commencez par les plus gros montants.", "Appelez, puis envoyez le relevé de compte imprimé. Proposez un virement dans la semaine, même partiel.", "Dès qu'il arrive, {{Encaisser}} sur la facture."],
          open: { to: "/payments/balances/clients?filter=overdue", label: "Clients en retard", right: "payments.customer.view" },
          entry: collect("Virements des clients relancés", { amount: g.fromClients, by: "transfer" }),
        }] : []),
        {
          when: "Le 22", title: "Vous choisissez qui attend",
          text: "D'abord les salaires et les traites ou chèques déjà signés : une traite impayée abîme votre nom à la banque. Ensuite les impôts et la CNSS, où le retard coûte des pénalités. Les fournisseurs sans traite viennent après, mais **prévenez-les avant** la date.",
          steps: ["Dans les soldes fournisseurs, voyez les factures à échoir.", "Appelez celui qui peut attendre et proposez une date précise, que vous tiendrez."],
          open: { to: "/payments/balances/fournisseurs", label: "Soldes fournisseurs", right: "payments.supplier.edit" },
        },
        ...(g.left ? [{
          when: "Le 28", title: "Il manque encore de l'argent", tone: "warn" as const, by: "you" as const,
          text: `${dt(g.left)} DT à trouver : un délai du fournisseur, une facilité de la banque demandée **avant** le découvert, ou un apport du gérant, que la société lui rendra.`,
          steps: ["Pour un apport : {{L'associé apporte de l'argent}}, en échange de son compte courant."],
          open: { to: `/ledger?operation=owner-in&kind=current&amount=${g.left}&treasury=${A.bank}`, label: "Enregistrer un apport", right: "ledger.entries.edit" },
          entry: operation("owner-in", { kind: "current", amount: g.left }),
        }] : []),
        {
          when: "Le mois suivant", title: "Vous évitez que cela revienne", tone: "ok",
          text: "Demandez un acompte sur les grosses commandes, raccourcissez le délai des clients qui paient tard, et n'achetez pas ce qui dort déjà en stock. L'onglet {{Flux de trésorerie}} montre où l'argent est parti.",
          open: { to: "/ledger/statements", label: "Ouvrir les états financiers", right: "ledger.books.view" },
        },
      ];
    },
    whatIf: [
      { q: "Aucun client n'est en retard", set: { late: 0 } },
      { q: "Un gros client paie tout", set: { late: 12_000_000 } },
      { q: "Je donne un chèque en espérant qu'il passe", a: "Ne le faites pas. Un chèque sans provision vous expose à des poursuites et à une interdiction de chéquier. Une date honnête au fournisseur vaut mieux." },
      { q: "Le client ne répond pas à mes relances", case: "client-ne-paie-pas" },
      { q: "C'est la déclaration que je ne peux pas payer", case: "declaration-en-retard" },
    ],
    traps: ["Confondre bénéfice et argent : une vente à 60 jours fait un bénéfice aujourd'hui et de l'argent dans deux mois.", "Payer celui qui crie le plus fort, et laisser revenir une traite.", "Vendre à perte pour faire rentrer de l'argent : le trou revient plus grand le mois d'après."],
    confirm: "À voir avec votre expert-comptable et votre banque : les conditions d'une facilité de caisse, et les suites d'un chèque sans provision selon son montant.",
    articles: ["suivre-les-impayes", "cheques-et-traites", "etats-financiers"],
    cases: ["cnss-en-retard", "payer-par-traite", "stock-qui-dort"],
    signals: ["cash.net"],
  },
  {
    id: "agios-et-decouvert",
    group: "money", topic: "ledger",
    title: "La banque a pris des agios",
    asks: ["agios", "frais de découvert", "compte en rouge à la banque", "commission de la banque", "intérêts de découvert", "la banque a prélevé des frais"],
    keywords: "agios découvert rouge intérêts débiteurs commission tenue de compte frais bancaires trimestre relevé 651 627",
    story: "Le compte est resté dans le rouge une partie du trimestre. Le relevé montre deux lignes : des agios, et une commission avec sa TVA.",
    answer: (v) => `Ce sont deux dépenses : ${dt(v.interest)} DT d'intérêts, et ${dt(v.fees - feeVat(v))} DT de frais. Seule la commission porte une TVA à récupérer : ${dt(feeVat(v))} DT. Le découvert lui-même ne s'enregistre pas.`,
    inputs: [
      { key: "interest", label: "Agios (intérêts)", type: "amount", value: 186_400, fill: "amount" },
      { key: "fees", label: "Commission, TVA comprise", type: "amount", value: 35_700, fill: "amount2" },
      { key: "vat", label: "TVA écrite sur le relevé", type: "amount", value: 5_700, fixed: true },
    ],
    play: (v) => {
      const vat = feeVat(v);
      return [
        {
          when: "Le 31 mars", title: "Vous importez le relevé",
          text: "L'application reconnaît les mots « agios », « intérêts » et « commission », et propose une réponse pour chaque ligne.",
          steps: ["Dans Banque, {{Importer un relevé}}, puis ouvrez {{À traiter}}."],
          open: { to: "/ledger/bank", label: "Ouvrir la banque", right: "ledger.bank.manage" },
        },
        ...(v.interest ? [{
          when: "Le même jour", title: "Les agios", by: "you" as const,
          steps: ["Proposition : compte 651, sans TVA. Répondez {{Oui}}."],
          entry: operation("expense", { kind: "651", amount: v.interest }, "Agios du trimestre"),
        }] : []),
        ...(v.fees ? [{
          when: "Le même jour", title: "La commission", by: "you" as const,
          steps: [`Proposition : frais bancaires. Vérifiez que la TVA est bien celle du relevé, ${dt(vat)} DT, puis {{Oui}}. Sinon, {{Autre}}.`, "Sans relevé importé, passez par {{Une dépense}}, frais bancaires."],
          open: { to: `/ledger?operation=expense&kind=bank&amount=${v.fees}${vat ? `&vat=${vat}` : ""}&treasury=${A.bank}`, label: "Enregistrer la commission à la main", right: "ledger.entries.edit" },
          entry: operation("expense", { kind: "bank", amount: v.fees, vat }, "Commission de la banque"),
        }] : []),
        {
          when: "Ensuite", title: "Vous comparez avec votre contrat", tone: "ok",
          text: "Le taux, le plafond de découvert et les commissions sont écrits dans vos conditions de banque. Une ligne que vous ne comprenez pas se demande par écrit : une erreur se rembourse.",
        },
      ];
    },
    whatIf: [
      { q: "Le compte est encore dans le rouge au 31 décembre", a: "Rien à saisir. Le solde négatif de la banque est une dette : vérifiez seulement qu'il est le même que sur le relevé." },
      { q: "La banque m'a remboursé une commission", a: "Dans {{À traiter}}, répondez {{Autre}} et mettez le même compte de frais bancaires : la dépense est annulée." },
      { q: "Le découvert revient chaque mois", case: "manque-de-tresorerie" },
      { q: "Les frais viennent d'un chèque impayé", case: "cheque-impaye" },
    ],
    traps: ["Mettre agios et commission ensemble, avec une TVA calculée sur le tout.", "Ne regarder les agios qu'en fin d'année : à ce moment-là, ils sont déjà payés quatre fois."],
    confirm: "À voir avec votre expert-comptable : la pièce que la banque doit vous donner pour récupérer la TVA de ses commissions.",
    articles: ["rapprocher-banque", "saisir-operation"],
    cases: ["credit-bancaire"],
  },
  {
    id: "virement-inconnu",
    group: "money", topic: "ledger",
    title: "J'ai reçu un virement et je ne sais pas de qui",
    asks: ["virement inconnu", "virement reçu sans nom", "argent reçu je ne sais pas de qui", "ligne du relevé pas reconnue", "compte d'attente", "qui m'a fait ce virement"],
    keywords: "virement inconnu non identifié attente 461 relevé banque donneur d'ordre erreur rendre",
    story: "Sur le relevé, une entrée avec pour seul libellé « VIR RECU 00417 ». Aucun client ne vous a prévenu.",
    answer: (v) => `Mettez les ${dt(v.amount)} DT en **compte d'attente**, pas en vente. Demandez à la banque le nom de l'émetteur, puis ${v.end ? "rendez l'argent par la banque" : "enregistrez le vrai règlement du client"}.`,
    inputs: [
      { key: "amount", label: "Montant reçu", type: "amount", value: 1_785_000, fill: "amount" },
      { key: "end", label: "Finalement, c'était", type: "choice", value: 0, options: [{ value: 0, label: "Un client qui payait" }, { value: 1, label: "Une erreur, à rendre" }] },
    ],
    play: (v) => {
      const wait = entry("BQ", "Virement reçu, à identifier", [[A.bank, v.amount], [A.suspense, -v.amount]]);
      return [
        {
          when: "Le 31 mars", title: "Vous cherchez, puis vous le mettez de côté", by: "you",
          steps: ["Cherchez le montant exact dans les soldes clients : souvent, c'est une facture, ou deux ensemble.", "Rien ? Dans {{À traiter}}, {{Autre}} : choisissez le compte 461, compte d'attente.", "Décochez {{Retenir pour les lignes qui se ressemblent}} : le prochain inconnu sera peut-être quelqu'un d'autre."],
          open: { to: "/ledger/bank", label: "Ouvrir la banque", right: "ledger.bank.manage" },
          entry: wait,
        },
        { when: "Le lendemain", title: "Vous demandez à la banque", text: "L'agence peut donner le nom de l'émetteur et le motif complet. Tant que ce n'est pas réglé, l'accueil comptable garde le montant dans {{À faire}}." },
        v.end
          ? {
            when: "Une semaine plus tard", title: "C'était une erreur, l'argent repart", by: "you", tone: "ok",
            steps: ["Ne rendez rien en espèces ni sur un autre compte : demandez à la banque de retourner le virement à son émetteur.", "Quand la ligne sort sur le relevé, répondez {{Autre}}, compte 461."],
            open: { to: "/ledger/bank", label: "Ouvrir la banque", right: "ledger.bank.manage" },
            entry: entry("BQ", "Virement reçu par erreur, rendu", [[A.suspense, v.amount], [A.bank, -v.amount]]),
          }
          : {
            when: "Une semaine plus tard", title: "C'était un client, vous le remettez à sa place", by: "you", tone: "ok",
            steps: ["Dans Banque, onglet des lignes rapprochées, cliquez sur {{Défaire}}.", "Dans Écritures, supprimez l'écriture d'attente. Le mois est déjà validé ? {{Écriture inverse}}.", "De retour dans {{À traiter}}, répondez {{Règlement d'un client}} : sa facture est payée."],
            open: { to: "/ledger/bank", label: "Ouvrir la banque", right: "ledger.bank.manage" },
            entry: [entry("BQ", "L'attente est retirée", [[A.suspense, v.amount], [A.bank, -v.amount]]), collect("Règlement du client, virement", { amount: v.amount, by: "transfer" })],
          },
      ];
    },
    whatIf: [
      { q: "C'était une erreur, pas un client", set: { end: 1 } },
      { q: "Le montant est un peu plus petit que la facture", a: "Le client a peut-être gardé une retenue à la source. Saisissez alors l'encaissement dans Règlements, avec {{Retenue subie (client)}}, et demandez-lui le certificat." },
      { q: "Le client a payé plus que sa facture", case: "client-paie-trop" },
      { q: "Je ne trouve jamais qui c'est", a: "Laissez-le en attente et gardez la réponse écrite de la banque. Le compte doit être vide à la clôture : votre expert-comptable décidera." },
    ],
    traps: ["L'enregistrer comme une vente sans facture : vous payez de la TVA et de l'impôt dessus, et le vrai client reste en retard.", "Rendre l'argent à quelqu'un qui appelle et dit s'être trompé : passez toujours par la banque."],
    articles: ["rapprocher-banque", "encaisser"],
    cases: ["versement-especes"],
  },
  {
    id: "gros-paiement-especes",
    group: "money", topic: "payments",
    title: "Un gros paiement en espèces",
    asks: ["payer en espèces plus de 5000 dinars", "limite paiement espèces", "client veut payer en liquide", "paiement cash fournisseur", "amende paiement espèces", "5000 dinars cash"],
    keywords: "espèces liquide cash plafond 5000 amende 20% fournisseur client identité déclaration employeur",
    story: "Une affaire importante se conclut un vendredi soir, et l'argent est là, en billets. C'est rapide, mais à partir de 5 000 DT, la loi s'en mêle.",
    answer: (v) => v.who
      ? v.amount >= CASH_LIMIT ? `Vous pouvez encaisser ces ${dt(v.amount)} DT, mais notez l'**identité complète** du client : le montant est à déclarer dans la déclaration de l'employeur.` : `Moins de 5 000 DT : vous encaissez ces ${dt(v.amount)} DT normalement.`
      : fine(v.amount) ? `Ne payez pas ces ${dt(v.amount)} DT en espèces : l'amende serait de **${dt(fine(v.amount))} DT**. Faites un virement ou un chèque.` : `Moins de 5 000 DT : vous pouvez payer ces ${dt(v.amount)} DT en espèces. Un virement laisse quand même une meilleure trace.`,
    inputs: [
      { key: "amount", label: "Montant", type: "amount", value: 7_500_000, fill: "amount" },
      { key: "who", label: "Qui paie en espèces ?", type: "choice", value: 0, options: [{ value: 0, label: "Moi, un fournisseur" }, { value: 1, label: "Un client, chez moi" }] },
    ],
    play: (v) => v.who ? [
      {
        when: "Le 12 mars", title: "Vous encaissez", by: "app",
        steps: ["Comptez les billets à deux.", "{{Encaisser}} sur la facture, en espèces, et imprimez le reçu.", ...(v.amount >= CASH_LIMIT ? ["Complétez la fiche du client : nom entier, matricule ou CIN, adresse."] : [])],
        open: { to: "/payments/new/clients", label: "Nouvel encaissement", right: "payments.customer.edit" },
        entry: collect("Encaissement en espèces", { amount: v.amount, by: "cash" }),
      },
      {
        when: "Le lendemain", title: "Vous portez l'argent à la banque", by: "you",
        text: "Une grosse somme dans un tiroir est un risque, et le versement laisse une trace.",
        open: { to: `/ledger?operation=transfer&amount=${v.amount}&treasury=${A.cash}&to=${A.bank}`, label: "Enregistrer le versement", right: "ledger.entries.edit" },
        entry: operation("transfer", { amount: v.amount, treasury: A.cash, to: A.bank }),
      },
      ...(v.amount >= CASH_LIMIT ? [{
        when: "Avant le 30 avril de l'année suivante", title: "Vous le déclarez", tone: "warn" as const,
        text: "La déclaration du mois signale déjà l'encaissement, dans {{Contrôles avant dépôt}}. Il va ensuite, avec le nom du client, dans la déclaration annuelle de l'employeur, à faire hors de l'application.",
        open: { to: "/accounting/obligations", label: "Voir les échéances", right: "accounting.declaration.view" },
      }] : []),
    ] : [
      {
        when: "Avant de payer", title: fine(v.amount) ? "Vous proposez un autre moyen" : "Vous vérifiez le montant", tone: fine(v.amount) ? "warn" : "ok",
        text: fine(v.amount) ? `L'amende est de 20 % du montant, 2 000 DT au moins : ici ${dt(fine(v.amount))} DT, pour vous qui payez. La TVA de l'achat, elle, reste déductible.` : "Sous 5 000 DT, pas d'amende.",
      },
      {
        when: "Le même jour", title: fine(v.amount) ? "Vous payez par virement" : "Vous payez en espèces", by: "app",
        text: "Pas de retenue dans cet exemple. Pour un achat d'au moins 1 000 DT, l'application la propose : gardez-la si elle s'applique.",
        steps: ["Sur la facture fournisseur, {{Régler}} ([[e]]).", `Mode de paiement : ${fine(v.amount) ? "virement, ou chèque avec son numéro" : "espèces"}.`],
        open: { to: "/payments/new/fournisseurs", label: "Nouveau règlement", right: "payments.supplier.edit" },
        entry: pay(fine(v.amount) ? "Règlement par virement" : "Règlement en espèces", { amount: v.amount, by: fine(v.amount) ? "transfer" : "cash" }),
      },
    ],
    whatIf: [
      { q: "C'est un client qui me paie en espèces", set: { who: 1 } },
      { q: "Je paie en deux fois, 2 500 et 2 500", a: "N'y comptez pas pour passer sous la limite : un contrôleur peut regarder l'achat entier. Payez par virement." },
      { q: "J'ai déjà payé en espèces", a: "Gardez le reçu et la facture, et ne changez pas le mode de paiement dans l'application : il doit dire la vérité. La déclaration du mois vous le signale. Parlez-en à votre expert-comptable." },
      { q: "Le fournisseur n'accepte que les espèces", a: "Demandez-vous pourquoi. Sans facture ni trace, vous portez seul le risque : amende, TVA perdue, et aucune preuve si la marchandise est mauvaise." },
    ],
    traps: ["Écrire « chèque » dans l'application alors que c'était des espèces : la banque ne montrera jamais ce chèque."],
    confirm: "À voir avec votre expert-comptable : un achat payé en plusieurs fois en espèces. Le texte parle des « montants » payés, sans dire comment les additionner.",
    sources: ["Code des droits et procédures fiscaux, art. 83 ter (amende de 20 %)", "Code de l'IRPP et de l'IS, art. 55-IV (encaissements à déclarer)"],
    articles: ["payer-fournisseur", "encaisser", "echeances"],
    cases: ["versement-especes"],
  },
  {
    id: "vol-de-caisse",
    group: "money", topic: "ledger",
    title: "On a volé l'argent de la caisse",
    asks: ["vol dans la caisse", "la caisse a été volée", "cambriolage argent", "sar9ou el caisse", "un employé a volé la caisse", "argent volé déclaration"],
    keywords: "vol cambriolage caisse plainte police pv assurance indemnité perte 636 employé",
    story: "Un lundi matin, la porte du magasin est forcée et le tiroir est vide. La recette du week-end a disparu.",
    answer: (v) => `Portez plainte le jour même : sans procès-verbal, ni l'assurance ni le fisc ne vous croiront. Les ${dt(v.amount)} DT volés sont une **perte**, mais vos ventes restent des ventes, avec leur TVA.`,
    inputs: [
      { key: "amount", label: "Argent volé", type: "amount", value: 1_340_000, fill: "amount" },
      { key: "refund", label: "Remboursé par l'assurance", type: "amount", value: 1_000_000 },
    ],
    play: (v) => [
      { when: "Le lundi matin", title: "Vous ne touchez à rien", steps: ["Appelez la police et portez plainte. Demandez une copie du procès-verbal.", "Prévenez l'assurance tout de suite : votre contrat fixe un délai, souvent très court."] },
      {
        when: "Le même jour", title: "Vous prouvez le montant",
        steps: ["Imprimez les mouvements de la caisse jusqu'au dernier comptage : le solde est ce qui devait être dans le tiroir.", "Saisissez d'abord les ventes et dépenses pas encore notées."],
        open: { to: `/ledger/accounts/${A.cash}`, label: "Ouvrir le compte Caisse", right: "ledger.books.view" },
      },
      {
        when: "Dans la semaine", title: "La perte entre dans les livres", by: "accountant", tone: "warn",
        steps: ["{{Écriture libre}} : compte 636 au débit, compte 541 au crédit, avec le numéro du procès-verbal."],
        open: { to: "/ledger", label: "Ouvrir l'accueil comptable", right: "ledger.entries.edit" },
        entry: free("Vol de la caisse, procès-verbal", [["636", v.amount, "Vol d'espèces"], [A.cash, -v.amount]]),
      },
      ...(v.refund ? [{
        when: "Deux mois plus tard", title: "L'assurance rembourse", by: "you" as const, tone: "ok" as const,
        text: v.refund < v.amount ? `Il reste ${dt(v.amount - v.refund)} DT à votre charge : la franchise, ou la limite du contrat.` : "La perte est entièrement couverte.",
        steps: ["Dans l'accueil comptable, {{Une autre recette}}, puis {{Indemnité ou autre recette}}."],
        open: { to: `/ledger?operation=other-income&kind=other&amount=${v.refund}&treasury=${A.bank}&label=${encodeURIComponent("Assurance, vol de la caisse")}`, label: "Enregistrer le remboursement", right: "ledger.entries.edit" },
        entry: operation("other-income", { kind: "other", amount: v.refund, label: "Assurance, vol de la caisse" }),
      }] : []),
    ],
    whatIf: [
      { q: "L'assurance ne rembourse rien", set: { refund: 0 } },
      { q: "C'est un employé qui s'est servi", a: "Ne retenez rien sur son salaire de vous-même. Réunissez les preuves, demandez conseil à un avocat, et portez plainte. Dans les livres, c'est la même perte." },
      { q: "Ils ont aussi pris de la marchandise", case: "marchandise-volee" },
      { q: "Il y avait aussi des chèques de clients", a: "Prévenez ces clients tout de suite pour qu'ils fassent opposition et vous paient autrement. Dans {{Effets}}, leurs chèques ne pourront plus être remis." },
      { q: "Il manque juste un peu, sans effraction", case: "ecart-de-caisse" },
    ],
    traps: ["Baisser les ventes du jour pour cacher le trou : la TVA est due sur ce que vous avez vendu, volé ou non.", "Laisser la recette du week-end au magasin. Versez-la à la banque, ou gardez-la au coffre."],
    confirm: "À voir avec votre expert-comptable : si la perte est acceptée pour l'impôt et avec quelles preuves, et le compte à utiliser (nous proposons 636).",
    articles: ["ecritures", "saisir-operation"],
  },
];

/** TVA of the fees, never more than they can hold. */
function feeVat(v: CaseValues) { return Math.min(v.vat, vatIn(v.fees, 1900)); }
