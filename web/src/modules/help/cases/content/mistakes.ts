import { formatAmount as dt, formatRate } from "@app/shared";
import { collect, sale, saleCredit, saleTotal, part, type CaseEntry } from "../book";
import type { Case } from "../types";

const goods = (ht: number, vatBp = 1900) => [{ ht, vatBp }];
/** What is left of an entry once its document is cancelled: nothing, or its opposite when the month is validated. */
const undone = (title: string, e: CaseEntry): CaseEntry => ({ journal: e.journal, title, lines: e.lines.map((l) => ({ ...l, debit: l.credit, credit: l.debit })) });
const GONE = "Dans un mois ouvert, l'ancienne écriture disparaît simplement. Dans un mois validé par le comptable, l'application écrit son contraire, comme ici.";
/** What was invoiced, what it should have been. */
const RATES = [[700, 1900], [1900, 700], [0, 1900]] as const;
const received = { key: "received", label: "Le client a déjà la facture", type: "check" as const };

export const MISTAKES: Case[] = [
  {
    id: "facture-mauvais-client",
    group: "mistake", topic: "sales",
    title: "J'ai fait la facture au mauvais client",
    asks: ["facture au mauvais client", "trompé de client sur la facture", "changer le client d'une facture validée", "facture au mauvais nom", "erreur de client facture", "ghlatt fel client"],
    keywords: "erreur nom client corriger avoir annuler refaire homonyme destinataire",
    story: "Deux clients s'appellent Trabelsi. Vous avez facturé Ali Trabelsi, mais c'est Trabelsi Frères, à Sfax, qui a pris la marchandise.",
    answer: (v) => v.received
      ? `La facture est partie : elle ne change plus. Faites un **avoir** complet au mauvais client, puis une nouvelle facture de ${dt(saleTotal(goods(v.ht)))} DT au bon.`
      : "La facture n'est pas partie : un administrateur peut changer le client avec {{Corriger la facture}}. Le numéro et la date restent.",
    inputs: [
      { key: "ht", label: "Montant hors taxes", type: "amount", value: 850_000, fill: "amount" },
      { ...received, value: 1 },
    ],
    play: (v) => {
      const wrong = sale("Facture à Ali Trabelsi", goods(v.ht));
      return [
        { when: "Le 7 février", title: "La facture part au mauvais nom", by: "app", tone: "warn", entry: wrong },
        ...(v.received ? [
          {
            when: "Le 9 février", title: "Un avoir au mauvais client", by: "app" as const,
            steps: ["Ouvrez la facture, {{Transformer en…}} → {{Avoir}}, avec toutes les lignes.", "Laissez {{Retour en stock}} coché : la nouvelle facture fera ressortir la marchandise, et le stock sera juste.", "Écrivez « Facture faite au mauvais nom » dans {{Notes (imprimées sur le document)}}, validez, et envoyez-lui."],
            text: "Il reste **1 DT** à son compte : le timbre de la fausse facture. L'application ne permet pas de le mettre dans l'avoir.",
            open: { to: "/sales/t/factures", label: "Choisir la facture", right: "sales.credit_note.edit" },
            entry: saleCredit("Avoir à Ali Trabelsi", goods(v.ht)),
          },
          {
            when: "Le même jour", title: "Une nouvelle facture au bon client", by: "app" as const, tone: "ok" as const,
            steps: ["Sur la fausse facture, {{Plus}} → {{Dupliquer}}, puis changez le client.", "Vérifiez les prix : ceux de sa liste et sa remise s'appliquent.", "Validez et envoyez. Elle porte son propre timbre."],
            entry: sale("Facture à Trabelsi Frères", goods(v.ht)),
          },
        ] : [{
          when: "Le même jour", title: "Vous corrigez le nom", by: "app" as const, tone: "ok" as const,
          steps: ["Sur la facture, {{Plus}} → {{Corriger la facture}} ([[m]]), et répondez que le client ne l'a pas reçue.", "Changez le client. Ses prix et sa remise s'appliquent : vérifiez le total.", "{{Enregistrer la correction}}, avec un motif."],
          text: "La dette passe d'un client à l'autre. Les comptes et les montants, eux, sont les mêmes.",
          entry: [undone("L'ancienne écriture est retirée", wrong), sale("Facture à Trabelsi Frères", goods(v.ht))],
        }]),
        { when: "Ensuite", title: "Vous évitez la confusion", steps: ["Dans les deux fiches, ajoutez la ville au nom : « Trabelsi Frères — Sfax »."], open: { to: "/customers", label: "Ouvrir les clients", right: "sales.customers.manage" } },
      ];
    },
    whatIf: [
      { q: "Elle n'est pas encore partie", set: { received: 0 } },
      { q: "Elle vient d'un bon de livraison", a: "Le bon aussi est au mauvais nom : la correction du client est refusée. Annulez la facture, puis le bon de livraison, et refaites les deux. Si le client a la facture, faites l'avoir, puis une facture au bon nom." },
      { q: "Le mauvais client l'a déjà payée", a: "Son argent reste à lui : après l'avoir, remboursez-le ou gardez la somme pour sa prochaine facture." },
      { q: "Je n'ai pas le droit de corriger", a: "Ce droit est réservé à l'administrateur tant qu'il ne l'a pas donné. Vous pouvez aussi annuler la facture, si vous avez ce droit, et la refaire." },
    ],
    traps: ["Changer le nom dans la **fiche** du client : ses autres documents seraient au mauvais nom.", "Faire la nouvelle facture sans l'avoir : la TVA est payée deux fois et deux clients doivent la même somme."],
    confirm: "À voir avec votre expert-comptable : comment solder le timbre de 1 DT resté chez le mauvais client, si vous ne le réclamez pas.",
    articles: ["corriger-facture", "faire-avoir"],
    cases: ["reglement-mauvais-client", "facture-en-double"],
  },
  {
    id: "facture-en-double",
    group: "mistake", topic: "sales",
    title: "J'ai fait deux fois la même facture",
    asks: ["facture en double", "facturé deux fois", "deux factures pour la même vente", "doublon de facture client", "supprimer une facture en double", "nafs el facture marrtin"],
    keywords: "doublon double annuler avoir deux fois meme vente supprimer trou numero stock sorti",
    story: "Deux vendeurs ont facturé la même livraison de la Pâtisserie Mahjoub, l'un le matin, l'autre l'après-midi.",
    answer: (v) => v.received
      ? "Le client a les deux factures : faites un **avoir** complet sur la deuxième, avec retour en stock."
      : "La deuxième n'est pas partie : **annulez-la**. Son numéro reste dans la liste, avec la mention « Annulé ». Une facture validée ne se supprime jamais.",
    inputs: [
      { key: "ht", label: "Montant hors taxes de la facture", type: "amount", value: 640_000, fill: "amount" },
      { ...received, label: "Le client a déjà reçu les deux", value: 0 },
    ],
    play: (v) => {
      const second = sale("La même facture, par erreur", goods(v.ht));
      return [
        { when: "Le 11 mai", title: "La même vente est facturée deux fois", by: "app", tone: "warn", stock: -10, text: `Le client doit deux fois la somme, le stock est sorti deux fois, et vous paieriez ${dt(part(v.ht, 1900))} DT de TVA en trop.`, entry: [sale("Facture Pâtisserie Mahjoub", goods(v.ht)), second] },
        v.received ? {
          when: "Le 12 mai", title: "Un avoir sur la deuxième", by: "app", tone: "ok", stock: 5,
          steps: ["Ouvrez la deuxième facture, {{Transformer en…}} → {{Avoir}}, toutes les lignes.", "Laissez {{Retour en stock}} coché : la marchandise n'est partie qu'une fois.", "Envoyez l'avoir au client avec un mot d'explication."],
          text: "Il reste 1 DT dû sur la deuxième facture, son timbre : l'application ne permet pas de le mettre dans l'avoir. Ne le réclamez pas au client, l'erreur est la vôtre.",
          open: { to: "/sales/t/factures", label: "Choisir la facture", right: "sales.credit_note.edit" },
          entry: saleCredit("Avoir de la facture en double", goods(v.ht)),
        } : {
          when: "Le même jour", title: "Vous annulez la deuxième", by: "app", tone: "ok", stock: 5,
          steps: ["Sur la deuxième facture, {{Plus}} → {{Annuler le document}}.", "Répondez que le client ne l'a pas reçue, et donnez le motif : « facture en double »."],
          text: `La marchandise revient dans le stock et le solde du client baisse. ${GONE}`,
          open: { to: "/sales/t/factures", label: "Voir les factures", right: "sales.documents.cancel" },
          entry: undone("La facture en double est retirée", second),
        },
        { when: "Ensuite", title: "Vous lisez les avertissements", text: "Avant de valider, l'application signale un document identique du même jour, ou un bon de livraison qui attend les mêmes articles. Partir du bon de livraison avec {{Transformer en…}} évite le problème." },
      ];
    },
    whatIf: [
      { q: "Le client a reçu les deux", set: { received: 1 } },
      { q: "Il a payé les deux", a: "Faites l'avoir sur la deuxième : il reste disponible sur son compte. Il l'utilise sur sa prochaine facture, ou vous le remboursez depuis l'avoir." },
      { q: "Le mois est déjà déclaré", a: "L'annulation est refusée. Faites un avoir daté d'aujourd'hui : la TVA en trop se récupère dans la déclaration de ce mois-ci." },
      { q: "La deuxième est encore un brouillon", a: "Alors supprimez-la : {{Plus}} → {{Supprimer le brouillon}}. Elle n'a ni numéro, ni effet sur le stock." },
      { q: "C'est une facture de fournisseur saisie deux fois", case: "facture-fournisseur-fausse" },
    ],
    traps: ["Annuler une facture que le client possède : il pourrait encore déduire sa TVA avec ce papier.", "Annuler la première au lieu de la deuxième : si un règlement ou un avoir y est attaché, l'application refuse."],
    articles: ["corriger-facture", "faire-avoir", "rattacher"],
    cases: ["facture-mauvais-client", "client-paie-trop"],
  },
  {
    id: "tva-fausse",
    group: "mistake", topic: "sales",
    title: "Je me suis trompé de taux de TVA sur une facture",
    asks: ["mauvais taux de tva", "tva fausse", "facturé à 7 % au lieu de 19 %", "erreur de tva facture client", "j'ai oublié la tva sur la facture", "corriger la tva d'une facture"],
    keywords: "taux tva erreur 7 13 19 corriger avoir refaire article fiche declaration",
    story: "Un nouvel article a été créé avec le mauvais taux de TVA. Vous le découvrez sur une facture de la Clinique El Amen.",
    answer: (v) => {
      const [was, is] = RATES[v.kind];
      const gap = part(v.ht, is) - part(v.ht, was);
      return `${gap > 0 ? `Il manque ${dt(gap)} DT de TVA, que l'État peut vous réclamer à vous.` : `Le client a payé ${dt(-gap)} DT de TVA en trop, et vous les devez à l'État tant que la facture existe.`} ${v.received ? "Faites un avoir complet, puis une nouvelle facture au bon taux." : "Corrigez la facture avant de l'envoyer."} Et corrigez la fiche de l'article, sinon l'erreur revient.`;
    },
    inputs: [
      { key: "ht", label: "Montant hors taxes", type: "amount", value: 1_000_000, fill: "amount" },
      { key: "kind", label: "L'erreur", type: "choice", value: 0, options: [{ value: 0, label: "7 % au lieu de 19 %" }, { value: 1, label: "19 % au lieu de 7 %" }, { value: 2, label: "0 % au lieu de 19 %" }] },
      { ...received, value: 1 },
    ],
    play: (v) => {
      const [was, is] = RATES[v.kind];
      const wrong = sale(`Facture à ${formatRate(was)}`, goods(v.ht, was));
      const right = sale(`Facture à ${formatRate(is)}`, goods(v.ht, is));
      return [
        { when: "Le 3 septembre", title: `Vous facturez à ${formatRate(was)}`, by: "app", tone: "warn", entry: wrong },
        {
          when: "Le 5 septembre", title: "Vous corrigez d'abord l'article",
          steps: ["Ouvrez sa fiche et mettez le bon taux de TVA.", "Cherchez les autres factures de cet article : l'erreur y est sans doute aussi."],
          open: { to: "/products", label: "Ouvrir les articles", right: "products.items.edit" },
        },
        ...(v.received ? [
          {
            when: "Le même jour", title: "Un avoir complet", by: "app" as const,
            steps: ["Sur la facture, {{Transformer en…}} → {{Avoir}}, toutes les lignes, {{Retour en stock}} coché."],
            text: `L'avoir rend la TVA au taux **facturé**, ${formatRate(was)}. Le timbre de la première facture, 1 DT, reste dû.`,
            open: { to: "/sales/t/factures", label: "Choisir la facture", right: "sales.credit_note.edit" },
            entry: saleCredit(`Avoir à ${formatRate(was)}`, goods(v.ht, was)),
          },
          {
            when: "Le même jour", title: "Une nouvelle facture au bon taux", by: "app" as const, tone: "ok" as const,
            steps: ["Sur la fausse facture, {{Plus}} → {{Dupliquer}}.", `La copie garde l'ancien taux : mettez ${formatRate(is)} sur les lignes, puis validez. La marchandise ressort du stock : il est juste.`],
            text: `Le client doit maintenant ${dt(saleTotal(goods(v.ht, is)))} DT pour cette facture. Appelez-le avant de l'envoyer.`,
            entry: right,
          },
        ] : [{
          when: "Le même jour", title: "Vous corrigez la facture", by: "app" as const, tone: "ok" as const,
          steps: ["Sur la facture, {{Plus}} → {{Corriger la facture}} ([[m]]).", `Mettez ${formatRate(is)} sur les lignes, puis {{Enregistrer la correction}}.`],
          text: GONE,
          entry: [undone("L'ancienne écriture est retirée", wrong), right],
        }]),
      ];
    },
    whatIf: [
      { q: "La facture n'est pas encore partie", set: { received: 0 } },
      { q: "Le client refuse de payer la différence", a: "C'est alors à vous de la supporter : gardez le même total TTC, et baissez le prix hors taxes de la nouvelle facture. Votre marge diminue d'autant." },
      { q: "J'ai facturé trop de TVA", set: { kind: 1 } },
      { q: "Le mois est déjà déclaré", a: "L'avoir et la nouvelle facture, datés d'aujourd'hui, comptent ce mois-ci. S'il manquait de la TVA, demandez à votre expert-comptable s'il faut une déclaration rectificative.", case: "declaration-deja-deposee-fausse" },
      { q: "Le client dit qu'il est exonéré", case: "client-exonere" },
    ],
    traps: ["Faire un avoir de la seule différence de TVA : l'application calcule la TVA sur un prix, elle ne fait pas d'avoir de TVA seule.", "Passer outre l'avertissement « TVA différente de la fiche article » sans regarder lequel des deux est faux."],
    confirm: "À voir avec votre expert-comptable : le bon taux de l'article, et ce qu'il faut faire pour les mois déjà déclarés.",
    sources: ["Code de la TVA, art. 9 : la TVA d'une vente annulée se déduit des déclarations suivantes"],
    articles: ["corriger-facture", "faire-avoir", "prix-et-remises"],
    cases: ["declaration-deja-deposee-fausse", "client-exonere"],
  },
  {
    id: "reglement-mauvais-client",
    group: "mistake", topic: "payments",
    title: "J'ai enregistré un paiement chez le mauvais client",
    asks: ["règlement au mauvais client", "encaissement chez le mauvais client", "paiement enregistré au mauvais nom", "changer le client d'un encaissement", "trompé de client pour un paiement", "déplacer un paiement vers un autre client"],
    keywords: "erreur encaissement annuler refaire lettrage solde client relance injuste mauvais nom",
    story: "Vous relancez Garage Lac pour une facture en retard. Il est fâché : il a payé la semaine dernière. Son argent est chez Garage Lafayette.",
    answer: (v) => `Annulez l'encaissement de ${dt(v.amount)} DT, avec un motif, puis refaites-le au bon client, **à la date du vrai paiement**. Le client d'un règlement enregistré ne se change pas.`,
    inputs: [
      { key: "amount", label: "Montant du paiement", type: "amount", value: 1_430_000, fill: "amount" },
      { key: "by", label: "Payé par", type: "choice", value: 0, options: [{ value: 0, label: "Virement" }, { value: 1, label: "Espèces" }, { value: 2, label: "Chèque" }] },
    ],
    play: (v) => {
      const by = (["transfer", "cash", "check"] as const)[v.by];
      const wrong = collect("Encaissement de Garage Lafayette", { amount: v.amount, by });
      return [
        { when: "Le 12 octobre", title: "L'argent est mis au mauvais nom", by: "app", tone: "warn", text: "Une facture de Garage Lafayette paraît payée, et Garage Lac paraît en retard. Le total de ce que les clients vous doivent, lui, est juste : c'est pour cela que personne ne le voit.", entry: wrong },
        {
          when: "Le 20 octobre", title: "Vous annulez l'encaissement", by: "app",
          steps: ["Cherchez-le dans {{Encaissements}}, par son montant, et ouvrez-le.", v.by === 2 ? "Le chèque est déjà à la banque ? Cliquez d'abord sur {{Retirer du bordereau}}." : "", "{{Annuler le règlement}}, avec le motif : « enregistré au mauvais client »."].filter(Boolean),
          text: `La facture de Garage Lafayette redevient due. ${GONE}`,
          open: { to: "/payments/t/clients", label: "Voir les encaissements", right: "payments.customer.view" },
          entry: undone("L'encaissement est annulé", wrong),
        },
        {
          when: "Le même jour", title: "Vous le refaites au bon nom", by: "app", tone: "ok",
          steps: ["Nouvel encaissement : Garage Lac, le même montant, le même mode.", "Mettez la date du **12 octobre**, celle du vrai paiement, pour que la banque et la caisse restent justes.", v.by === 2 ? "Retapez le numéro du chèque, sa banque et son échéance." : "Vérifiez le {{Lettrage}} : la bonne facture est-elle cochée ?"],
          open: { to: "/payments/new/clients", label: "Nouvel encaissement", right: "payments.customer.edit" },
          entry: collect("Encaissement de Garage Lac", { amount: v.amount, by }),
        },
        { when: "Le même jour", title: "Vous prévenez les deux clients", text: "Des excuses à celui que vous avez relancé. Et vérifiez si l'autre, lui, n'est pas en retard : sa facture n'avait jamais été payée." },
      ];
    },
    whatIf: [
      { q: "C'est le bon client, mais la mauvaise facture", a: "N'annulez rien : ouvrez l'encaissement, modifiez son lettrage ([[l]]) et cochez la bonne facture." },
      { q: "C'est un chèque", set: { by: 2 } },
      { q: "Le 12 octobre est dans un mois déclaré", a: "L'application refuse d'annuler ou de saisir à cette date. Demandez à votre comptable s'il faut rouvrir le mois. Un paiement seul, sans retenue à la source, ne change pas la déclaration." },
      { q: "Je ne sais pas de qui vient un virement", case: "virement-inconnu" },
    ],
    traps: ["Faire un remboursement à l'un et un encaissement à l'autre : la banque montrerait deux mouvements qui n'existent pas.", "Relancer un client sans avoir regardé les encaissements récents du même montant."],
    articles: ["encaisser", "suivre-les-impayes"],
    cases: ["facture-mauvais-client", "virement-inconnu", "client-paie-trop"],
  },
  {
    id: "mauvaise-date",
    group: "mistake", topic: "sales",
    title: "J'ai mis une mauvaise date",
    asks: ["mauvaise date sur une facture", "changer la date d'une facture validée", "erreur de date règlement", "facture datée du mauvais mois", "trompé de date", "corriger la date d'un encaissement"],
    keywords: "date erreur mois annee corriger anterieure futur cloture numero ordre tva decalage",
    story: "Le 2 avril, vous validez une facture restée en brouillon. Sa date est encore celle du 28 mars, alors que la marchandise est partie ce matin. Sa TVA tombe dans le mauvais mois.",
    answer: (v) => [
      "La date d'une facture validée ne se corrige pas, même par un administrateur. Elle n'est pas partie : **annulez-la** et refaites-la avec la bonne date.",
      "Le client a la facture : si la date change le mois, faites un **avoir**, puis une nouvelle facture. Un ou deux jours d'écart dans le même mois ? Souvent, mieux vaut ne rien toucher.",
      "Un règlement ne change pas de date : **annulez-le** avec un motif, et refaites-le à la bonne date.",
    ][v.what],
    inputs: [
      { key: "ht", label: "Montant hors taxes de la facture", type: "amount", value: 1_200_000, fill: "amount" },
      { key: "what", label: "La date fausse est sur", type: "choice", value: 0, options: [{ value: 0, label: "Une facture pas encore envoyée" }, { value: 1, label: "Une facture que le client a reçue" }, { value: 2, label: "Un encaissement" }] },
    ],
    play: (v) => {
      const lines = goods(v.ht);
      const wrong = sale("Facture datée du 28 mars", lines);
      const vat = dt(part(v.ht, 1900));
      if (v.what === 2) {
        const amount = saleTotal(lines);
        const paid = collect("Encaissement daté du 28 mars", { amount, by: "cash" });
        return [
          { when: "Le 2 avril", title: "Un encaissement saisi au 28 mars", by: "app", tone: "warn", text: `La caisse de fin mars paraît plus pleine de ${dt(amount)} DT : au comptage, rien ne tombe juste.`, entry: paid },
          { when: "Le même jour", title: "Vous l'annulez", by: "app", steps: ["Ouvrez l'encaissement, {{Annuler le règlement}}, avec le motif « mauvaise date »."], text: GONE, open: { to: "/payments/t/clients", label: "Voir les encaissements", right: "payments.customer.view" }, entry: undone("L'encaissement est annulé", paid) },
          { when: "Le même jour", title: "Vous le refaites au 2 avril", by: "app", tone: "ok", steps: ["Nouvel encaissement, même client, même montant, la bonne date. Vérifiez la facture cochée dans {{Lettrage}}."], open: { to: "/payments/new/clients", label: "Nouvel encaissement", right: "payments.customer.edit" }, entry: collect("Encaissement daté du 2 avril", { amount, by: "cash" }) },
        ];
      }
      return [
        { when: "Le 2 avril", title: "La facture est validée au 28 mars", by: "app", tone: "warn", text: `Ses ${vat} DT de TVA entrent dans la déclaration de mars, à payer un mois trop tôt.`, entry: wrong },
        v.what ? {
          when: "Le même jour", title: "Un avoir au client", by: "app",
          steps: ["Sur la facture, {{Transformer en…}} → {{Avoir}}, toutes les lignes, {{Retour en stock}} coché."],
          text: `L'avoir est daté d'aujourd'hui. Mars garde donc la TVA de la facture ; avril reçoit l'avoir et la nouvelle facture, qui s'annulent. Le décalage ne se rattrape pas : cela ne vaut la peine que si le client exige la bonne date. Le timbre de 1 DT reste dû.`,
          open: { to: "/sales/t/factures", label: "Choisir la facture", right: "sales.credit_note.edit" },
          entry: saleCredit("Avoir du 2 avril", lines),
        } : {
          when: "Le même jour", title: "Vous annulez la facture", by: "app",
          steps: ["Sur la facture, {{Plus}} → {{Annuler le document}}. Répondez que le client ne l'a pas reçue, et donnez le motif."],
          text: `Possible tant que mars n'est pas déclaré. ${GONE}`,
          open: { to: "/sales/t/factures", label: "Voir les factures", right: "sales.documents.cancel" },
          entry: undone("La facture est annulée", wrong),
        },
        {
          when: "Le même jour", title: "Vous la refaites au 2 avril", by: "app", tone: "ok",
          steps: ["Sur l'ancienne facture, {{Plus}} → {{Dupliquer}}.", "Vérifiez la {{Date}} et l'{{Échéance}}, puis validez. Elle prend un nouveau numéro."],
          entry: sale("Facture datée du 2 avril", lines),
        },
      ];
    },
    whatIf: [
      { q: "Le client a déjà la facture", set: { what: 1 } },
      { q: "C'est un encaissement", set: { what: 2 } },
      { q: "Je veux mettre une date plus ancienne que ma dernière facture", a: "L'application bloque : les numéros ne suivraient plus l'ordre des dates. Mettez la date d'aujourd'hui. Il faut un droit particulier pour passer outre." },
      { q: "J'ai tapé une date future", a: "Le document ne se valide pas. Changez la date dans le brouillon." },
      { q: "Le mois est déjà clôturé", case: "mois-cloture" },
    ],
    traps: ["Valider un vieux brouillon sans regarder sa date.", "Déplacer une facture d'un mois à l'autre pour payer la TVA plus tard : pour des marchandises, c'est la date de la **livraison** qui compte."],
    confirm: "À voir avec votre expert-comptable : si une facture déjà remise, datée du mauvais mois, doit vraiment être refaite.",
    sources: ["Code de la TVA, art. 5 : pour les marchandises, la taxe est due à la livraison", "Code de la TVA, art. 18-II : la facture porte la date de l'opération"],
    articles: ["corriger-facture", "encaisser", "periode-cloturee"],
    cases: ["mois-cloture", "facture-a-cheval"],
  },
];
