import { formatAmount as dt, formatRate } from "@app/shared";
import { ACCOUNTS as A, bounced, cashed, collect, free, operation, part, purchase, pay, refund, sale, saleCredit, saleTotal, vatIn } from "../book";
import type { Case } from "../types";

/** The HT of an invoice that comes to this amount, timbre included. */
const htOf = (ttc: number, bp = 1900) => Math.max(0, ttc - 1000 - vatIn(Math.max(0, ttc - 1000), bp));
const goods = (ht: number, vatBp = 1900) => [{ ht, vatBp }];

export const CLIENTS: Case[] = [
  {
    id: "cheque-impaye",
    group: "client", topic: "payments",
    title: "Le chèque d'un client revient impayé",
    asks: ["cheque impayé", "chèque en bois", "chèque sans provision", "la banque a rejeté un chèque", "cheque rja3", "client chèque retourné que faire"],
    keywords: "rejet provision certificat non paiement huissier frais banque representer remise effet",
    story: "Le client Sanitaire du Nord vous a payé une facture par chèque. Vous l'avez remis à la banque. Une semaine plus tard, la banque vous prévient : pas de provision.",
    answer: (v) => `Déclarez le chèque impayé, avec le bouton {{Impayés}} : la facture redevient due, et le client vous doit de nouveau ${dt(v.amount)} DT. Ne touchez ni à la facture, ni au règlement.`,
    inputs: [
      { key: "amount", label: "Montant du chèque", type: "amount", value: 1_850_000, fill: "amount" },
      { key: "fees", label: "Frais pris par la banque, TVA comprise", type: "amount", value: 23_800, fixed: true },
      { key: "credited", label: "La banque l'avait déjà mis sur le compte", type: "check", value: 1 },
    ],
    play: (v) => {
      const vat = Math.round((v.fees * 1900) / 11_900);
      return [
        { when: "Le 3 mars", title: "Vous recevez le chèque", text: "Un chèque reçu n'est pas encore de l'argent : il attend en portefeuille.", by: "app", entry: collect("Encaissement, chèque", { amount: v.amount, by: "check" }) },
        ...(v.credited ? [{ when: "Le 5 mars", title: "La banque le met sur votre compte", by: "app" as const, entry: cashed("Chèque encaissé", { amount: v.amount, by: "check" }) }] : []),
        {
          when: "Le 12 mars", title: "Il revient impayé", tone: "warn", by: "app",
          steps: ["Dans {{Effets}}, cochez le chèque et cliquez sur {{Impayés}}, avec le motif donné par la banque.", "La facture repasse en « Échu » et le solde du client remonte. Rien d'autre à corriger."],
          open: { to: "/payments/portfolio", label: "Ouvrir les effets", right: "payments.instruments.manage" },
          entry: bounced("Chèque impayé", { amount: v.amount, by: "check", cashed: !!v.credited }),
        },
        ...(v.fees ? [{
          when: "Le même jour", title: "La banque prend ses frais", text: "Ils sont à vous de les payer d'abord. Vous pouvez les réclamer au client.", by: "you" as const,
          steps: ["Dans l'accueil comptable, tapez « frais bancaires », ou laissez le relevé de la banque le proposer."],
          open: { to: `/ledger?operation=expense&kind=bank&amount=${v.fees}&vat=${vat}`, label: "Enregistrer les frais", right: "ledger.entries.edit" },
          entry: operation("expense", { kind: "bank", amount: v.fees, vat }),
        }] : []),
        { when: "Ensuite", title: "Le client vous paie autrement", text: "Demandez un virement ou des espèces. Enregistrez un **nouveau** règlement sur la même facture : l'ancien chèque reste dans l'historique, avec son motif.", by: "app", tone: "ok", entry: collect("Encaissement, virement", { amount: v.amount, by: "transfer" }) },
      ];
    },
    whatIf: [
      { q: "La banque ne l'avait pas encore crédité", set: { credited: 0 } },
      { q: "Je veux le présenter une deuxième fois", a: "Dans {{Effets}}, onglet {{Impayés}}, cliquez sur {{Représenter}}, puis remettez-le en banque. Faites-le seulement si le client confirme que l'argent est là." },
      { q: "Le client ne répond plus", case: "client-ne-paie-pas" },
    ],
    traps: ["Annuler le règlement : on perd la trace du chèque rejeté, utile si l'affaire va plus loin.", "Livrer de nouveau à ce client sans regarder son solde."],
    articles: ["cheques-et-traites", "suivre-les-impayes"],
    signals: ["payments.bounced"],
  },
  {
    id: "client-ne-paie-pas",
    group: "client", topic: "payments",
    title: "Un client ne paie pas, et les mois passent",
    asks: ["client ne paie pas", "facture impayée depuis des mois", "relancer un client en retard", "el client ma khallasch", "mise en demeure client", "client mauvais payeur", "récupérer mon argent d'un client"],
    keywords: "retard impaye relance recouvrement huissier avocat tribunal provision creance douteuse perte irrecouvrable echu",
    story: "En janvier, vous livrez et facturez Bâti-Médenine, payable à 30 jours. En février, rien. Au téléphone, c'est toujours « la semaine prochaine ». Voici toute l'histoire, du premier appel à la fin.",
    answer: (v) => `Agissez dès le premier jour de retard : un appel, puis un relevé, puis une mise en demeure. Arrêtez aussi de livrer à crédit. Les ${dt(saleTotal(goods(htOf(v.amount))))} DT restent dus tant que vous n'encaissez pas, et vous avez déjà versé leur TVA à l'État.`,
    inputs: [
      { key: "amount", label: "Montant de la facture", type: "amount", value: 3_571_000, fill: "amount" },
      { key: "fees", label: "Huissier et avocat, TVA comprise", type: "amount", value: 428_000, fixed: true },
      { key: "end", label: "À la fin", type: "choice", value: 0, options: [{ value: 0, label: "Il paie tout" }, { value: 1, label: "Il paie la moitié" }, { value: 2, label: "Il ne paie jamais" }] },
    ],
    play: (v) => {
      const lines = goods(htOf(v.amount));
      const due = saleTotal(lines);
      const vat = part(lines[0].ht, 1900);
      const paid = v.end === 0 ? due : v.end === 1 ? Math.floor(due / 2) : 0;
      const lost = due - paid;
      const feeVat = vatIn(v.fees, 700);
      return [
        {
          when: "Le 10 janvier", title: "Vous livrez et vous facturez", by: "app",
          text: `Échéance le 9 février. La TVA, ${dt(vat)} DT, part à l'État avec la déclaration de janvier, que le client ait payé ou non.`,
          entry: sale("Facture Bâti-Médenine", lines),
        },
        {
          when: "Le 10 février", title: "Premier jour de retard : vous appelez",
          text: "La facture passe en « Échu ». Le client apparaît dans {{Soldes clients}}, colonne 1–30 jours.",
          steps: ["Ouvrez {{Soldes clients}}, onglet {{En retard}}, puis la ligne du client.", "Appelez avec le relevé sous les yeux. Demandez une **date** et un **mode de paiement**, pas une promesse.", "Notez la réponse dans sa fiche, champ {{Notes}}."],
          open: { to: "/payments/balances/clients?filter=overdue", label: "Voir les clients en retard", right: "payments.customer.view" },
        },
        {
          when: "Mi-mars", title: "Plus de 30 jours : vous écrivez et vous arrêtez le crédit", tone: "warn",
          text: "Le tableau de bord met maintenant ce retard parmi les choses à faire.",
          steps: ["Sur son relevé de compte, {{Imprimer}} : envoyez-le avec une date limite écrite.", "Dans sa fiche, baissez le {{Plafond de crédit}}. Dans Paramètres → Contrôles, choisissez de bloquer les ventes qui le dépassent.", "Vous lui vendez encore ? Seulement payé à la livraison."],
          open: { to: "/customers", label: "Ouvrir les clients", right: "sales.customers.manage" },
        },
        {
          when: "En avril", title: "Mise en demeure, puis justice", by: v.fees ? "you" : undefined,
          text: "Une lettre par huissier donne une date certaine à votre demande. Sans réponse, un avocat engage l'action en justice. Préparez la facture, le bon de livraison signé et le relevé.",
          steps: v.fees ? ["Dans l'accueil comptable, tapez « huissier » ou « avocat » pour enregistrer leurs factures."] : undefined,
          open: v.fees ? { to: `/ledger?operation=expense&kind=legal&amount=${v.fees}&vat=${feeVat}`, label: "Enregistrer les frais", right: "ledger.entries.edit" } : undefined,
          entry: v.fees ? operation("expense", { kind: "legal", amount: v.fees, vat: feeVat }, "Huissier et avocat") : undefined,
        },
        {
          when: "Le 31 décembre", title: "Votre comptable constate le risque", tone: "warn", by: "accountant",
          text: `Le client passe en « douteux », et une **provision** compte la perte probable dans l'année. L'argent n'est pas perdu pour autant : le client vous doit toujours ${dt(due)} DT.`,
          steps: ["Dans l'accueil comptable, {{Écriture libre}} : une pour le client douteux, une pour la provision."],
          open: { to: "/ledger/entries", label: "Ouvrir les écritures", right: "ledger.entries.edit" },
          entry: [free("Client douteux", [["416", due], [A.customers, -due]]), free("Provision pour créance douteuse", [["68174", due], ["491", -due]])],
        },
        {
          when: "L'année suivante", title: v.end === 0 ? "Le client paie enfin" : v.end === 1 ? "Il paie la moitié, le reste est perdu" : "Plus rien à espérer : la perte est définitive", tone: v.end === 0 ? "ok" : "warn", by: "accountant",
          text: paid
            ? `Enregistrez l'encaissement sur la facture, comme d'habitude : ${dt(paid)} DT. Votre comptable enlève ensuite le client des douteux et reprend la provision${lost ? `, puis passe les ${dt(lost)} DT restants en perte` : ""}.`
            : `Votre comptable passe ${dt(lost)} DT en perte et reprend la provision. La perte avait déjà compté l'année d'avant : le bénéfice de cette année ne bouge plus.`,
          steps: lost ? ["L'application n'a pas de bouton « créance perdue » : la facture reste visible dans {{Soldes clients}}. Écrivez-le dans {{Notes}} et décochez {{Actif}} dans la fiche du client."] : undefined,
          open: paid ? { to: "/payments/new/clients", label: "Enregistrer l'encaissement", right: "payments.customer.edit" } : { to: "/ledger/entries", label: "Ouvrir les écritures", right: "ledger.entries.edit" },
          entry: [
            ...(paid ? [collect("Encaissement, virement", { amount: paid, by: "transfer" }), free("Le client n'est plus douteux", [[A.customers, paid], ["416", -paid]])] : []),
            ...(lost ? [free("Créance perdue", [["634", lost], ["416", -lost]])] : []),
            free("Reprise de la provision", [["491", due], ["781", -due]]),
          ],
        },
      ];
    },
    whatIf: [
      { q: "Il ne paie jamais", set: { end: 2 } },
      { q: "Il propose de payer petit à petit", case: "client-paie-en-plusieurs-fois" },
      { q: "Il dit qu'il a déjà payé", a: "Cherchez son paiement dans {{Encaissements}}, d'abord sous son nom, puis par montant. Il a peut-être été enregistré chez un autre client." },
      { q: "Je fais un avoir pour effacer la facture ?", a: "Non. Un avoir dit que la vente est annulée ou que le prix baisse. Ici la vente est réelle : un avoir enlèverait une TVA que vous devez, et votre droit de réclamer l'argent." },
      { q: "Il dépose le bilan", case: "client-en-faillite" },
    ],
    traps: ["Attendre pour ne pas fâcher : plus une facture vieillit, plus elle est difficile à encaisser.", "Continuer à livrer « pour garder le client » : la dette grandit avec lui.", "Livrer sans bon de livraison signé : c'est votre preuve devant le tribunal."],
    confirm: "À voir avec votre expert-comptable : le montant de la provision, et si elle se calcule avec la TVA. Avec votre avocat ou huissier : la procédure à suivre et le délai pour agir.",
    sources: ["Code de l'IRPP et de l'IS, art. 12-4 : la provision se déduit de l'impôt si une action en justice est engagée, et dans la limite de la moitié du bénéfice imposable", "Même code, art. 12-3 : petites créances de 100 DT au plus par client, échues depuis plus d'un an"],
    articles: ["suivre-les-impayes", "plafond-credit"],
    cases: ["client-douteux", "cheque-impaye", "client-depasse-plafond"],
    signals: ["payments.overdue.customer"],
  },
  {
    id: "client-retient-a-la-source",
    group: "client", topic: "payments",
    title: "Le client me paie moins : il a fait une retenue à la source",
    asks: ["client a fait une retenue à la source", "client paie moins que la facture", "retenue subie", "il manque 1,5 % sur le virement", "enregistrer un paiement avec retenue", "el client na9as el retenue"],
    keywords: "retenue subie certificat tej 1% 1,5% net recu virement inferieur attestation acompte impot",
    story: "L'Hôtel Dar Zitouna règle votre facture par virement. Il manque quelques dizaines de dinars. Le client explique : « c'est la retenue à la source ».",
    answer: (v) => {
      const total = saleTotal(goods(v.ht));
      const kept = part(total, v.rate);
      return total < 1_000_000
        ? `Votre facture fait ${dt(total)} DT. Pour des marchandises, la retenue commence à 1 000 DT TTC : sauf si elle fait partie d'un paiement plus gros, demandez-lui de vous verser la différence.`
        : `C'est normal. Le client verse ${dt(kept)} DT à l'État **pour vous**. Enregistrez ${dt(total - kept)} DT reçus et ${dt(kept)} DT de retenue : la facture est réglée en entier, et cette somme se déduira de votre impôt.`;
    },
    inputs: [
      { key: "ht", label: "Montant hors taxes de la facture", type: "amount", value: 5_000_000, fill: "amount" },
      { key: "rate", label: "Taux retenu", type: "choice", value: 150, options: [{ value: 150, label: "1,5 % : cas général" }, { value: 100, label: "1 % : votre société est imposée à 20 %" }, { value: 50, label: "0,5 % : vous êtes imposé à 10 %" }] },
      { key: "paper", label: "Il vous a donné le certificat", type: "check", value: 0 },
    ],
    play: (v) => {
      const total = saleTotal(goods(v.ht));
      const kept = total < 1_000_000 ? 0 : part(total, v.rate);
      return [
        { when: "Le 5 avril", title: `Vous facturez ${dt(total)} DT`, by: "app", entry: sale("Facture Hôtel Dar Zitouna", goods(v.ht)) },
        {
          when: "Le 5 mai", title: `Vous recevez ${dt(total - kept)} DT`, by: "app",
          steps: kept ? [
            "Sur la facture, {{Encaisser}} ([[e]]). Laissez le montant **entier** de la facture.",
            `Cochez {{Retenue subie (client)}} et choisissez ${formatRate(v.rate)}. L'application affiche le net reçu : il doit être égal au virement.`,
            "Une petite différence ? Le client a pu calculer sans le timbre. Corrigez {{Base de la retenue}} d'après son certificat.",
          ] : ["Sur la facture, {{Encaisser}} ([[e]]), sans retenue."],
          open: { to: "/payments/new/clients", label: "Nouvel encaissement", right: "payments.customer.edit" },
          entry: collect("Encaissement, virement", { amount: total - kept, by: "transfer", withheld: kept }),
        },
        ...(kept ? [
          v.paper
            ? { when: "Le même jour", title: "Vous notez le certificat", tone: "ok" as const, steps: ["Tapez son numéro dans {{N° certificat}}, et gardez le document."] }
            : {
              when: "Le mois suivant", title: "Vous réclamez le certificat", tone: "warn" as const,
              text: `Sans lui, vous perdez ${dt(kept)} DT : vous ne pourrez pas les déduire de votre impôt.`,
              steps: ["{{Retenues à la source}}, filtre {{Certificat manquant}}, groupé par client : c'est la liste de qui relancer.", "Quand il arrive, ouvrez l'encaissement et tapez [[r]] pour ajouter son numéro."],
              open: { to: "/payments/withholdings?kind=clients&missing=1", label: "Certificats manquants", right: "payments.customer.view" },
            },
          { when: "En juin, septembre et décembre", title: "Vous payez moins d'impôt", text: `Les retenues subies se déduisent des acomptes provisionnels, puis de l'impôt de l'année. Ces ${dt(kept)} DT sont une avance, pas une perte : votre bénéfice ne change pas.` },
        ] : []),
      ];
    },
    whatIf: [
      { q: "Il applique 1 % au lieu de 1,5 %", set: { rate: 100 } },
      { q: "C'est une administration, et elle garde aussi une partie de la TVA", a: "Les organismes publics gardent 25 % de la TVA à partir de 1 000 DT. L'application ne gère pas encore cette retenue : voyez avec votre expert-comptable comment l'enregistrer et la reprendre dans la déclaration." },
      { q: "Le certificat n'arrive pas", case: "certificat-de-retenue-manquant" },
      { q: "C'est moi qui dois retenir, chez un fournisseur", case: "retenue-sur-fournisseur" },
    ],
    traps: ["Enregistrer seulement la somme reçue : la facture paraît payée en partie, et la retenue est oubliée.", "Accepter un certificat papier sans vérifier qu'il existe sur TEJ : seules les retenues enregistrées sur la plateforme comptent."],
    confirm: "À voir avec votre expert-comptable : le taux qui vous concerne, et si le timbre entre dans la base.",
    sources: ["Code de l'IRPP et de l'IS, art. 52 : retenue sur les achats d'au moins 1 000 DT", "Même code, art. 54 : imputation de la retenue sur les acomptes et l'impôt"],
    articles: ["retenue-source", "encaisser"],
    cases: ["certificat-de-retenue-manquant", "acomptes-provisionnels"],
  },
  {
    id: "client-paie-en-plusieurs-fois",
    group: "client", topic: "payments",
    title: "Le client veut payer en plusieurs fois",
    asks: ["client paie en plusieurs fois", "paiement échelonné client", "facilité de paiement client", "étaler une facture sur 3 mois", "plusieurs traites pour une facture", "el client ykhalles bel ta9sit"],
    keywords: "echelonner fractionner tranches mensualites traites acompte partiel reste echeancier credit",
    story: "Madame Jlassi ouvre un café à Nabeul et prend tout son matériel chez vous. Elle ne peut pas tout payer d'un coup.",
    answer: (v) => `C'est possible : une seule facture, et un encaissement par paiement. À ${v.n} fois, comptez ${dt(Math.floor(saleTotal(goods(htOf(v.amount))) / v.n))} DT à chaque fois. ${v.by ? "Des traites signées le premier jour vous protègent mieux qu'une promesse." : "Sans traite signée, vous n'avez que sa parole : demandez plutôt des traites."}`,
    inputs: [
      { key: "amount", label: "Montant de la facture", type: "amount", value: 3_571_000, fill: "amount" },
      { key: "n", label: "En combien de fois", type: "choice", value: 3, options: [2, 3, 4, 6].map((n) => ({ value: n, label: `${n} fois` })) },
      { key: "by", label: "Comment", type: "choice", value: 1, options: [{ value: 1, label: "Des traites signées le premier jour" }, { value: 0, label: "Un virement chaque mois" }] },
    ],
    play: (v) => {
      const lines = goods(htOf(v.amount));
      const total = saleTotal(lines);
      const each = Math.floor(total / v.n);
      const parts = Array.from({ length: v.n }, (_, i) => (i ? each : total - each * (v.n - 1)));
      const vat = part(lines[0].ht, 1900);
      return [
        { when: "Le 1er mars", title: "Une seule facture, pour le total", by: "app", text: "Ne faites pas une facture par mois : la vente a eu lieu en une fois.", steps: ["Dans {{Échéance}}, mettez la date du **dernier** paiement : l'application n'a qu'une échéance par facture."], open: { to: "/sales/new/factures", label: "Nouvelle facture", right: "sales.invoice.edit" }, entry: sale("Facture Mme Jlassi", lines) },
        ...(v.by ? [{
          when: "Le même jour", title: `Elle signe ${v.n} traites`, by: "app" as const,
          text: "La facture est réglée, mais l'argent n'est pas encore là : les traites attendent leur date dans {{Effets}}.",
          steps: ["Un encaissement **par traite**, avec son numéro et son échéance. L'application affecte chacune à la facture."],
          open: { to: "/payments/new/clients", label: "Nouvel encaissement", right: "payments.customer.edit" },
          entry: parts.map((amount, i) => collect(`Traite ${i + 1} sur ${v.n}`, { amount, by: "draft" })),
        }] : []),
        { when: "Le 20 avril", title: "Vous versez toute la TVA", text: `Les ${dt(vat)} DT de TVA de la facture sont dus avec la déclaration de mars, d'un seul coup. ${vat > parts[0] ? "C'est plus que le premier paiement : prévoyez-le." : "Gardez-les de côté sur le premier paiement."}` },
        {
          when: "Le 1er avril, puis chaque mois", title: `${v.n} paiements`, tone: "ok", by: "app",
          steps: v.by
            ? ["Dans {{Effets}}, onglet {{À remettre}}, remettez chaque traite en banque avant son échéance.", "Quand la banque a crédité le compte, {{Encaissés}}."]
            : ["À chaque virement, {{Encaisser}} sur la facture, avec la somme reçue.", "La facture est « Partiel », et montre ce qui reste à payer."],
          open: v.by ? { to: "/payments/portfolio", label: "Ouvrir les effets", right: "payments.instruments.manage" } : { to: "/payments/new/clients", label: "Nouvel encaissement", right: "payments.customer.edit" },
          entry: parts.map((amount, i) => (v.by ? cashed(`Traite ${i + 1} encaissée`, { amount, by: "draft" }) : collect(`Paiement ${i + 1} sur ${v.n}`, { amount, by: "transfer" }))),
        },
      ];
    },
    whatIf: [
      { q: "Elle préfère des virements, sans rien signer", set: { by: 0 } },
      { q: "Une traite revient impayée", a: "Dans {{Effets}}, cochez-la et cliquez sur {{Impayés}} : cette part de la facture redevient due. Les autres traites ne bougent pas." },
      { q: "Je veux demander un peu plus cher pour ce délai", a: "Calculez d'abord ce que le délai vous coûte, puis mettez-le dans le prix avant de facturer.", case: "accorder-un-delai" },
    ],
    traps: ["Échelonner sans avance : demandez au moins la TVA et votre prix d'achat le premier jour.", "Oublier de remettre une traite en banque à temps."],
    articles: ["encaisser", "cheques-et-traites"],
    cases: ["accorder-un-delai", "client-ne-paie-pas"],
  },
  {
    id: "client-paie-trop",
    group: "client", topic: "payments",
    title: "Un client a payé trop",
    asks: ["client a payé trop", "client a payé deux fois", "trop perçu client", "rembourser un trop-perçu", "solde client négatif", "le client a viré plus que la facture"],
    keywords: "trop percu double paiement avoir disponible rembourser solde crediteur acompte non lettre",
    story: "La Quincaillerie Essalem vous fait un virement plus gros que sa facture. Une erreur de sa part, ou un paiement en double.",
    answer: (v) => `Enregistrez la somme **vraiment reçue**. Les ${dt(v.extra)} DT en trop ne sont pas à vous : ils restent sur son compte, jusqu'à sa prochaine facture ou son remboursement.`,
    inputs: [
      { key: "due", label: "Montant de la facture", type: "amount", value: 1_191_000, fill: "amount" },
      { key: "extra", label: "Payé en trop", type: "amount", value: 200_000, fill: "amount2" },
      { key: "back", label: "Le client préfère", type: "choice", value: 0, options: [{ value: 0, label: "Le garder pour la suite" }, { value: 1, label: "Être remboursé" }] },
    ],
    play: (v) => {
      const lines = goods(htOf(v.due));
      const due = saleTotal(lines);
      return [
        { when: "Le 2 juin", title: "Vous facturez", by: "app", entry: sale("Facture Quincaillerie Essalem", lines) },
        {
          when: "Le 20 juin", title: `Il vire ${dt(due + v.extra)} DT`, by: "app",
          steps: ["Sur la facture, {{Encaisser}}, et changez le montant : mettez celui du relevé de banque.", "{{Lettrage}} affecte à la facture ce qu'elle demande. Le reste n'est affecté à rien : c'est un acompte."],
          text: `Son solde devient **négatif** de ${dt(v.extra)} DT : c'est vous qui lui devez de l'argent.`,
          open: { to: "/payments/new/clients", label: "Nouvel encaissement", right: "payments.customer.edit" },
          entry: collect("Encaissement, virement", { amount: due + v.extra, by: "transfer" }),
        },
        v.back ? {
          when: "Le 25 juin", title: "Vous le remboursez", by: "app", tone: "ok",
          steps: ["Nouvel encaissement, choisissez le client, puis cochez {{Remboursement}} en haut de sa carte.", "Mettez la somme en trop et le mode de paiement."],
          open: { to: "/payments/new/clients?refund=1", label: "Nouveau remboursement", right: "payments.customer.edit" },
          entry: refund("Remboursement du trop-perçu", { amount: v.extra, by: "transfer" }),
        } : {
          when: "À sa prochaine facture", title: "Vous utilisez l'avance", tone: "ok",
          text: `Il ne paiera que la différence. En comptabilité rien ne bouge : l'argent est déjà entré en juin.`,
          steps: ["Ouvrez l'encaissement de juin et modifiez son lettrage ([[l]]) : cochez la nouvelle facture.", "Prévenez le client par écrit, son relevé de compte à l'appui."],
          open: { to: "/payments/t/clients", label: "Voir les encaissements", right: "payments.customer.view" },
        },
      ];
    },
    whatIf: [
      { q: "Il veut être remboursé", set: { back: 1 } },
      { q: "J'ai saisi deux fois le même paiement, c'est mon erreur", a: "Regardez le relevé de banque : un seul virement ? Ouvrez l'encaissement en trop et annulez-le, avec un motif. Il reste dans l'historique." },
      { q: "C'est l'argent d'un autre client", case: "reglement-mauvais-client" },
    ],
    traps: ["Ajuster l'encaissement au montant de la facture : votre banque et l'application ne seront plus d'accord.", "Le compter comme une recette : cet argent appartient toujours au client."],
    articles: ["encaisser", "suivre-les-impayes"],
    cases: ["acompte-client", "virement-inconnu"],
  },
  {
    id: "acompte-client",
    group: "client", topic: "payments",
    title: "Le client verse un acompte à la commande",
    asks: ["acompte client", "client verse une avance", "avance sur commande client", "enregistrer un acompte", "arboun client", "facture d'acompte"],
    keywords: "acompte avance arrhes arboun commande solde reste lettrage 419 livraison",
    story: "L'école Les Jasmins commande vingt bureaux, à fabriquer et à livrer dans six semaines. Vous demandez une avance avant de lancer la commande.",
    answer: (v) => `Enregistrez ${dt(part(saleTotal(goods(v.ht), 0), v.rate))} DT d'encaissement **sans facture**. L'argent reste sur le compte du client, et se déduit le jour de la facture. Pour des marchandises, ce n'est pas encore une vente.`,
    inputs: [
      { key: "ht", label: "Montant hors taxes de la commande", type: "amount", value: 8_000_000, fill: "amount" },
      { key: "rate", label: "Acompte demandé", type: "choice", value: 3000, options: [1000, 2000, 3000, 5000].map((n) => ({ value: n, label: `${n / 100} %` })) },
    ],
    play: (v) => {
      const order = saleTotal(goods(v.ht), 0);
      const first = part(order, v.rate);
      const total = saleTotal(goods(v.ht));
      return [
        { when: "Le 3 août", title: "Vous validez la commande", text: `Total ${dt(order)} DT. La marchandise est réservée. Le client ne doit encore rien.`, steps: ["Créez un {{Bon de commande}} et écrivez l'acompte convenu dans {{Notes (imprimées sur le document)}}."], open: { to: "/sales/new/commandes", label: "Nouveau bon de commande", right: "sales.order.edit" } },
        {
          when: "Le 5 août", title: "L'acompte arrive", by: "app",
          steps: ["Nouvel encaissement ([[c e]]) : le client, la somme, le mode de paiement.", "Il n'a aucune facture ouverte ? Rien à affecter : enregistrez. Écrivez le numéro de la commande dans {{Note}}.", "Il a d'autres factures en retard ? Retirez l'affectation proposée dans {{Lettrage}}, sinon l'acompte les réglera.", "{{Imprimer}} donne un reçu au client."],
          text: "Son solde devient négatif : vous lui devez une livraison.",
          open: { to: "/payments/new/clients", label: "Nouvel encaissement", right: "payments.customer.edit" },
          entry: collect("Acompte reçu, virement", { amount: first, by: "transfer" }),
        },
        { when: "Le 15 septembre", title: "Vous livrez et vous facturez le tout", by: "app", text: "La facture porte sur le **total**, pas sur le reste.", steps: ["Depuis la commande, {{Transformer en…}} → {{Facture}}, puis validez."], open: { to: "/sales/t/commandes", label: "Voir les commandes", right: "sales.order.edit" }, entry: sale("Facture École Les Jasmins", goods(v.ht)) },
        {
          when: "Le même jour", title: "Vous déduisez l'acompte", steps: ["Ouvrez l'encaissement de l'acompte et modifiez son lettrage ([[l]]) : affectez-le à la facture."],
          text: `Reste à payer : ${dt(total - first)} DT. Aucune écriture : l'argent est déjà compté.`,
          open: { to: "/payments/t/clients", label: "Voir les encaissements", right: "payments.customer.edit" },
        },
        { when: "À la livraison", title: "Le client paie le reste", by: "app", tone: "ok", entry: collect("Solde de la facture, virement", { amount: total - first, by: "transfer" }) },
      ];
    },
    whatIf: [
      { q: "Il annule la commande", a: "Sur la commande, {{Plus}} → {{Solder le reste}}. Puis remboursez l'acompte : nouvel encaissement, cochez {{Remboursement}}. Le garder ou non dépend de ce qui est écrit sur le bon de commande signé." },
      { q: "C'est un service, pas de la marchandise", a: "La TVA d'un service est due dès le paiement s'il arrive avant la fin du travail. L'application compte la TVA à la date de la facture : facturez l'acompte le jour où vous le recevez, comme une ligne de service." },
      { q: "Le client veut une facture d'acompte", a: "L'application n'a pas de document « facture d'acompte ». Pour de la marchandise, le reçu de l'encaissement suffit le plus souvent." },
      { q: "L'année se termine avant la livraison", a: "Votre expert-comptable peut déplacer l'acompte sur le compte 419, « Clients créditeurs », pour que le bilan montre que vous devez une livraison." },
    ],
    traps: ["Facturer seulement le reste : une partie de la vente et de sa TVA disparaît.", "Oublier le lettrage : la facture paraît due en entier et vous relancez un client qui a déjà payé une part."],
    sources: ["Code de la TVA, art. 5 : pour les marchandises, la taxe est due à la livraison"],
    articles: ["encaisser", "devis-commande-livraison"],
    cases: ["prendre-un-gros-contrat", "client-paie-trop"],
  },
  {
    id: "client-rend-marchandise",
    group: "client", topic: "sales",
    title: "Un client rend de la marchandise",
    asks: ["client rend marchandise", "retour client", "reprendre un article vendu", "client ramène un produit", "rembourser un article rendu", "el client rajja3 sel3a"],
    keywords: "retour reprise avoir rembourser echange stock casse defaut rendu",
    story: "Le maçon Ridha rapporte quatre robinets qui ne vont pas sur son chantier. Il a sa facture.",
    answer: (v) => `Faites un **avoir** depuis la facture : ${dt(saleTotal(goods(v.ht), 0))} DT. ${v.paid ? "Il a déjà payé : vous le remboursez, ou il l'utilise sur son prochain achat." : "Il n'a pas encore payé : sa dette baisse d'autant."}`,
    inputs: [
      { key: "ht", label: "Prix hors taxes de ce qu'il rend", type: "amount", value: 240_000, fill: "amount" },
      { key: "n", label: "Nombre de pièces", type: "count", value: 4 },
      { key: "paid", label: "Il avait déjà payé, et veut son argent", type: "check", value: 1 },
      { key: "broken", label: "État des pièces", type: "choice", value: 0, options: [{ value: 0, label: "Comme neuves" }, { value: 1, label: "Invendables" }] },
    ],
    play: (v) => {
      const total = saleTotal(goods(v.ht), 0);
      return [
        {
          when: "Le 14 mars", title: "Vous faites l'avoir", by: "app", stock: v.n,
          steps: ["Ouvrez la facture, {{Transformer en…}} → {{Avoir}}.", `Gardez seulement les ${v.n} pièces rendues.`, "Laissez {{Retour en stock}} coché, puis validez."],
          text: "La TVA de ces pièces baisse votre déclaration de **ce mois-ci**, même si la facture est plus ancienne. Le timbre de la facture n'est pas rendu.",
          open: { to: "/sales/t/factures", label: "Choisir la facture", right: "sales.credit_note.edit" },
          entry: saleCredit("Avoir Ridha", goods(v.ht)),
        },
        ...(v.broken ? [{
          when: "Le même jour", title: "Vous sortez les pièces invendables", tone: "warn" as const, stock: -v.n,
          text: "Elles sont revenues, puis elles sortent comme casse : l'historique dit vraiment ce qui s'est passé. La perte se voit dans le stock de fin d'année.",
          steps: ["Nouvel ajustement : les pièces en négatif, motif « Casse »."],
          open: { to: "/stock/operations/new/adjustment", label: "Nouvel ajustement", right: "stock.adjustments.manage" },
        }] : []),
        v.paid
          ? { when: "Le même jour", title: "Vous lui rendez son argent", by: "app" as const, tone: "ok" as const, steps: ["Sur l'avoir validé, {{Rembourser}} ([[e]])."], entry: refund("Remboursement en espèces", { amount: total, by: "cash" }) }
          : { when: "Le même jour", title: "Sa facture baisse", tone: "ok" as const, text: `L'avoir se déduit tout seul de la facture : il doit ${dt(total)} DT de moins.` },
      ];
    },
    whatIf: [
      { q: "Il préfère un autre article", a: "Faites l'avoir, puis une facture pour le nouvel article. Sur cette facture, {{Utiliser l'avoir}} ([[i]]) : il ne paie que la différence." },
      { q: "Les pièces sont abîmées", set: { broken: 1 } },
      { q: "Il n'a plus sa facture", a: "Cherchez-la par son nom dans la liste des factures. Une vente d'avant l'application demande le droit de faire un avoir sans facture, et le numéro de l'ancienne." },
      { q: "C'est une panne sous garantie", case: "retour-garantie" },
    ],
    traps: ["Rendre l'argent sans avoir : la caisse ne tombe plus juste, et vous payez la TVA d'une vente annulée.", "Faire une facture avec une quantité négative : l'application la refuse."],
    sources: ["Code de la TVA, art. 9 : la TVA d'une vente annulée se déduit des déclarations suivantes"],
    articles: ["faire-avoir", "ajuster-transferer"],
    cases: ["retour-garantie", "marchandise-cassee"],
  },
  {
    id: "client-conteste-le-prix",
    group: "client", topic: "sales",
    title: "Le client conteste le prix de sa facture",
    asks: ["client conteste le prix", "prix faux sur la facture", "j'ai facturé trop cher", "baisser le prix après facture", "avoir pour différence de prix", "remise après facturation"],
    keywords: "litige tarif erreur prix devis promis difference avoir correction remise rabais",
    story: "L'atelier Ben Amor reçoit sa facture et vous rappelle : le prix promis sur le devis était plus bas. Vous vérifiez, il a raison.",
    answer: (v) => `La différence est de ${dt(v.gap * v.n)} DT hors taxes, ${dt(saleTotal(goods(v.gap * v.n), 0))} DT avec la TVA. ${v.received ? "Il a la facture en main : faites un avoir de cette différence, sans retour de marchandise." : "Il n'a pas encore la facture : un administrateur peut la corriger, en gardant son numéro."}`,
    inputs: [
      { key: "gap", label: "Trop facturé, par pièce, hors taxes", type: "amount", value: 3_000, fill: "amount" },
      { key: "n", label: "Nombre de pièces", type: "count", value: 40 },
      { key: "received", label: "Le client a déjà reçu la facture", type: "check", value: 1 },
    ],
    play: (v) => {
      const lines = goods(v.gap * v.n);
      return [
        { when: "Le 8 mai", title: "Vous vérifiez avant de répondre", steps: ["Ouvrez la facture. Sous le titre, {{Origine :}} mène au devis : comparez les prix.", "Regardez aussi la {{Liste de prix}} et la {{Remise habituelle}} de sa fiche : l'erreur peut se répéter sur d'autres factures."], open: { to: "/sales/t/factures", label: "Voir les factures", right: "sales.invoice.edit" } },
        v.received ? {
          when: "Le même jour", title: "Vous faites un avoir de la différence", by: "app", tone: "ok",
          steps: ["Sur la facture, {{Transformer en…}} → {{Avoir}}.", "Décochez {{Retour en stock}} : il garde la marchandise.", `Mettez comme prix **la différence**, ${dt(v.gap)} DT par pièce, et gardez les ${v.n} pièces. Validez.`],
          text: "Les pièces pourront encore être rendues plus tard, au prix corrigé.",
          entry: saleCredit("Avoir, différence de prix", lines),
        } : {
          when: "Le même jour", title: "Vous corrigez la facture", by: "app", tone: "ok",
          steps: ["Sur la facture, {{Plus}} → {{Corriger la facture}} ([[m]]).", "Changez le prix, puis {{Enregistrer la correction}} avec un motif.", "Le numéro et la date restent. Le solde du client suit."],
          text: "L'écriture de la facture est remplacée. Voici la différence entre l'ancienne et la nouvelle.",
          entry: saleCredit("Ce que la correction change", lines),
        },
        { when: "Ensuite", title: "Vous évitez que cela recommence", text: "Transformez le devis en facture au lieu de tout retaper : les prix promis suivent tout seuls.", steps: ["Sur le devis, {{Transformer en…}}."] },
      ];
    },
    whatIf: [
      { q: "Il n'a pas encore reçu la facture", set: { received: 0 } },
      { q: "Il a déjà tout payé", a: "L'avoir reste disponible sur son compte. Il l'utilise sur une autre facture avec {{Utiliser l'avoir}}, ou vous le remboursez depuis l'avoir." },
      { q: "C'est moi qui ai facturé trop peu", a: "S'il a la facture, elle ne change plus. Avec son accord, faites une nouvelle facture pour la différence, en ligne libre, qui cite le numéro de la première. Sans son accord, c'est le prix écrit qui compte." },
      { q: "Le mois est déjà déclaré", a: "L'avoir daté d'aujourd'hui marche toujours : il baisse la TVA du mois en cours. La correction, elle, est refusée." },
    ],
    traps: ["Laisser {{Retour en stock}} coché pour une baisse de prix : le stock augmente sans marchandise.", "Mettre le nouveau prix dans l'avoir au lieu de la différence."],
    articles: ["faire-avoir", "corriger-facture", "prix-et-remises"],
    cases: ["client-rend-marchandise", "remise-de-fin-d-annee"],
  },
  {
    id: "livre-pas-facture",
    group: "client", topic: "sales",
    title: "J'ai livré, mais je n'ai pas encore facturé",
    asks: ["livré mais pas facturé", "bon de livraison non facturé", "bl non facturés", "facturer plusieurs bons de livraison", "oublié de facturer une livraison", "facturer en fin de mois"],
    keywords: "bl livraison non facturee regrouper facture mensuelle tva livraison oubli fin de mois",
    story: "Vous livrez le chantier d'Aménagement Ettadhamen au fil du mois, avec des bons de livraison. La facture doit suivre… et personne n'y pense.",
    answer: (v) => v.late
      ? `Facturez maintenant, à la date d'aujourd'hui. Mais la TVA, ${dt(part(v.ht, 1900))} DT, était due le mois de la **livraison** : il faut l'ajouter à cette déclaration-là.`
      : `Regroupez les bons de livraison sur une facture avant la fin du mois : ${dt(saleTotal(goods(v.ht)))} DT à réclamer, et la TVA tombe dans le bon mois.`,
    inputs: [
      { key: "ht", label: "Livré sans facture, hors taxes", type: "amount", value: 1_500_000, fill: "amount" },
      { key: "late", label: "Vous facturez", type: "choice", value: 0, options: [{ value: 0, label: "Le même mois" }, { value: 1, label: "Le mois suivant" }] },
    ],
    play: (v) => {
      const vat = part(v.ht, 1900);
      return [
        { when: "Les 6, 14 et 22 mai", title: "Vous livrez", stock: -30, text: "Chaque bon de livraison sort la marchandise du stock. Il compte dans l'encours du client, mais pas dans son solde : vous ne pouvez encore rien lui réclamer.", open: { to: "/sales/new/livraisons", label: "Nouveau bon de livraison", right: "sales.delivery.edit" } },
        ...(v.late ? [{
          when: "Début juin, avant de déclarer", title: "Vous déclarez la TVA de mai", tone: "warn" as const,
          text: `Les {{Contrôles avant dépôt}} signalent ces livraisons et leur TVA.`,
          steps: [`Dans la déclaration de mai, mettez ${dt(vat)} DT dans {{TVA à reverser}}.`],
          open: { to: "/accounting/declarations", label: "Ouvrir les déclarations", right: "accounting.declaration.view" },
        }] : []),
        {
          when: v.late ? "Le 10 juin" : "Le 31 mai", title: "Une seule facture pour les trois livraisons", by: "app", tone: "ok",
          steps: ["Dans la liste des bons de livraison, cherchez le client et cochez ses bons ([[x]]).", "{{Regrouper en facture}}, vérifiez, puis validez. Le stock ne sort pas une deuxième fois."],
          open: { to: "/sales/t/livraisons", label: "Voir les bons de livraison", right: "sales.invoice.edit" },
          entry: sale("Facture Aménagement Ettadhamen", goods(v.ht)),
        },
        ...(v.late ? [{ when: "Début juillet", title: "Vous évitez de payer la TVA deux fois", text: `La facture de juin contient la même TVA. Dans la déclaration de juin, mettez ${dt(vat)} DT dans {{TVA à déduire}}. L'application vous le rappelle.` }] : []),
      ];
    },
    whatIf: [
      { q: "Je m'en rends compte le mois d'après", set: { late: 1 } },
      { q: "Les livraisons sont de décembre et la facture de janvier", case: "facture-a-cheval" },
      { q: "Le client refuse de payer, il dit n'avoir rien reçu", a: "C'est le bon de livraison **signé** qui le prouve. Imprimez-le en deux exemplaires et gardez celui avec sa signature." },
      { q: "J'ai retapé la facture à la main, sans partir du bon", a: "Tant qu'elle est en brouillon, le bandeau propose {{Rattacher}} : sans ce lien, la marchandise sortirait deux fois. Déjà validée ? Annulez-la et refaites-la depuis le bon." },
    ],
    traps: ["Facturer deux fois la même livraison, une fois à la main et une fois depuis le bon.", "Attendre : le délai de paiement du client ne commence qu'à la facture."],
    sources: ["Code de la TVA, art. 5 : pour les marchandises, la taxe est due à la livraison", "Loi 2015-36, art. 46 : le bon de livraison remplace la facture pendant un délai limité"],
    articles: ["devis-commande-livraison", "rattacher", "declaration-mensuelle"],
    cases: ["facture-a-cheval", "client-depasse-plafond"],
    signals: ["sales.uninvoiced"],
  },
  {
    id: "client-exonere",
    group: "client", topic: "sales",
    title: "Un client me demande une facture sans TVA",
    asks: ["client exonéré de tva", "facture sans tva", "vente en suspension de tva", "attestation d'achat en suspension", "client exportateur facture hors taxe", "fatoura bla tva"],
    keywords: "exoneration suspension attestation exportateur offshore bon de commande zero 0%",
    story: "Textile du Cap Bon exporte presque tout ce qu'il fabrique. Il vous commande des emballages et demande une facture sans TVA.",
    answer: (v) => `Pas d'attestation, pas de facture sans TVA : si elle manque au contrôle, les ${dt(part(v.ht, 1900))} DT sont à votre charge. Avec son attestation d'achat en suspension et son bon de commande, vous facturez ${dt(saleTotal(goods(v.ht, 0)))} DT, timbre compris.`,
    inputs: [
      { key: "ht", label: "Montant hors taxes", type: "amount", value: 6_000_000, fill: "amount" },
      { key: "late", label: "L'attestation arrive", type: "choice", value: 0, options: [{ value: 0, label: "Avant la facture" }, { value: 1, label: "Après une facture avec TVA" }] },
    ],
    play: (v) => {
      const vat = part(v.ht, 1900);
      return [
        ...(v.late ? [{ when: "Le 4 octobre", title: "Sans attestation, vous facturez avec TVA", text: "C'est la bonne réaction : tant que le papier n'est pas là, la TVA est due.", by: "app" as const, entry: sale("Facture avec TVA", goods(v.ht)) }] : []),
        {
          when: v.late ? "Le 18 octobre" : "Le 4 octobre", title: "Vous recevez son attestation",
          steps: ["Vérifiez le nom, le matricule et la date de validité. Gardez une copie, avec son bon de commande « Achats en suspension ».", "Dans sa fiche, cochez {{Exonéré de TVA}} et remplissez {{N° d'attestation d'exonération}}."],
          open: { to: "/customers", label: "Ouvrir les clients", right: "sales.customers.manage" },
        },
        ...(v.late ? [{ when: "Le même jour", title: "Vous annulez la première facture par un avoir", by: "app" as const, steps: ["Sur la facture, {{Transformer en…}} → {{Avoir}}, avec toutes les lignes. L'avoir rend la TVA facturée, même si le client est exonéré depuis.", "Reste 1 DT : le timbre de la première facture n'est pas repris."], stock: 0, entry: saleCredit("Avoir de la facture avec TVA", goods(v.ht)) }] : []),
        {
          when: v.late ? "Le même jour" : "Le 5 octobre", title: "Vous facturez sans TVA", by: "app",
          steps: ["Créez la facture comme d'habitude : toutes les lignes passent à 0 %.", `Dans {{Notes (imprimées sur le document)}}, écrivez : « Vente en suspension de la taxe sur la valeur ajoutée suivant attestation d'achat en suspension n° … du … », et la TVA suspendue : ${dt(vat)} DT. L'application n'imprime pas cette phrase toute seule.`],
          open: { to: "/sales/new/factures", label: "Nouvelle facture", right: "sales.invoice.edit" },
          entry: sale("Facture en suspension de TVA", goods(v.ht, 0)),
        },
        { when: "Dans les 28 jours après le trimestre", title: "Vous déclarez ces ventes", tone: "warn", text: "La liste des factures en suspension se dépose auprès de l'administration. L'application ne fait pas ce fichier : les {{Journaux fiscaux}} vous donnent les factures et les numéros d'attestation, à exporter vers Excel.", open: { to: "/accounting/journals", label: "Ouvrir les journaux", right: "accounting.declaration.view" } },
      ];
    },
    whatIf: [
      { q: "J'ai déjà facturé avec la TVA", set: { late: 1 } },
      { q: "Et la TVA que j'ai payée sur ces marchandises ?", a: "Vous continuez à la déduire de ce que vous devez. Si vous vendez beaucoup sans TVA, vous aurez un crédit de TVA.", case: "credit-de-tva" },
      { q: "Son attestation est périmée", a: "Facturez avec TVA et décochez {{Exonéré de TVA}} dans sa fiche, jusqu'à la nouvelle attestation." },
      { q: "Il veut aussi ne pas payer le timbre", a: "L'exonération de TVA ne supprime pas le timbre. Cochez {{Exonéré du timbre fiscal}} seulement s'il vous montre un texte ou un document qui le dit." },
    ],
    traps: ["Croire le client sur parole : c'est vous que l'administration interroge.", "Oublier de retirer l'exonération quand l'attestation expire : l'application ne connaît pas sa date de fin."],
    confirm: "À voir avec votre expert-comptable : si une attestation reçue après la livraison couvre aussi cette livraison.",
    sources: ["Code de la TVA, art. 11 : achats en suspension et bon de commande", "Code de la TVA, art. 18 : mention sur la facture, liste à déposer dans les 28 jours qui suivent le trimestre"],
    articles: ["creer-client", "faire-avoir"],
    cases: ["credit-de-tva", "tva-fausse"],
  },
  {
    id: "client-de-passage",
    group: "client", topic: "sales",
    title: "Des clients de passage paient en espèces, sans donner leur nom",
    asks: ["client de passage", "vente au comptoir sans nom", "client sans matricule fiscal", "facturer un particulier", "ventes en espèces de la journée", "client anonyme"],
    keywords: "comptoir particulier especes caisse anonyme magasin journee facture globale recette detail",
    story: "Samedi, votre magasin de Bizerte sert une vingtaine de personnes. Un tuyau, une ampoule, un pot de peinture. Personne ne demande de facture.",
    answer: (v) => `Créez une fois un client « Client de passage », de type Particulier. ${v.each ? `Une facture par vente coûte un timbre à chaque fois : ${dt(v.n * 1000)} DT pour la journée.` : "Le soir, une seule facture pour toutes les petites ventes de la journée : un seul timbre, et la caisse tombe juste."}`,
    inputs: [
      { key: "amount", label: "Ventes de la journée, TTC", type: "amount", value: 642_600, fill: "amount" },
      { key: "n", label: "Nombre de clients", type: "count", value: 18 },
      { key: "each", label: "Vous faites", type: "choice", value: 0, options: [{ value: 0, label: "Une facture globale le soir" }, { value: 1, label: "Une facture par client" }] },
    ],
    play: (v) => {
      const lines = goods(Math.max(0, v.amount - vatIn(v.amount, 1900)));
      const stamp = v.each ? v.n * 1000 : 1000;
      const total = saleTotal(lines, stamp);
      return [
        { when: "Une fois pour toutes", title: "Vous créez le client", steps: ["Nouveau client : nom « Client de passage », {{Type}} Particulier. Aucun matricule n'est demandé."], open: { to: "/customers/new", label: "Nouveau client", right: "sales.customers.manage" } },
        {
          when: v.each ? "Toute la journée" : "Samedi soir", title: v.each ? `${v.n} factures` : "Une facture pour la journée", by: "app",
          text: v.each ? "Le timbre de 1 DT s'ajoute au prix de chaque client. Le titre de l'écriture les réunit ici ; l'application en fait une par facture." : "Saisissez les articles vendus et leurs quantités, pour que le stock soit juste.",
          steps: ["Nouvelle facture, client « Client de passage », puis scannez les articles. `3*AMP` en ajoute trois."],
          open: { to: "/sales/new/factures", label: "Nouvelle facture", right: "sales.invoice.edit" },
          entry: sale(v.each ? `${v.n} factures au comptoir` : "Ventes de la journée", lines, stamp),
        },
        {
          when: v.each ? "À chaque vente" : "Samedi soir", title: "Vous encaissez en espèces", by: "app", tone: "ok",
          text: v.each ? undefined : "Le timbre de la facture globale est pour vous, sauf s'il est déjà dans vos prix : il manquera 1 DT en caisse.",
          steps: ["Sur la facture, {{Encaisser}} ([[e]]), mode Espèces.", "Comptez la caisse et comparez avec le solde de l'application."],
          entry: collect("Encaissement, espèces", { amount: total, by: "cash" }),
        },
      ];
    },
    whatIf: [
      { q: "Un client demande sa facture", a: "Faites-la à son nom, avec le timbre, et ne la comptez pas dans la facture globale du soir." },
      { q: "C'est une société", a: "Il faut son nom, son adresse et son matricule fiscal : l'application refuse de valider sans matricule. {{Créer le client}} l'ajoute sans quitter la facture." },
      { q: "Il paie 5 000 DT ou plus en espèces", case: "gros-paiement-especes" },
      { q: "La caisse ne tombe pas juste", case: "ecart-de-caisse" },
    ],
    traps: ["Vendre à crédit au nom de « Client de passage » : vous ne saurez plus qui vous doit quoi.", "Ne rien enregistrer parce que personne ne demande de facture : le stock, la caisse et la TVA deviennent faux."],
    confirm: "À voir avec votre expert-comptable : si votre commerce est bien un « commerce de détail », pour avoir droit à la facture globale, et si elle porte un timbre.",
    sources: ["Code de la TVA, art. 18-II : le commerçant détaillant fait chaque jour une facture globale pour les particuliers qui ne demandent pas de facture"],
    articles: ["vendre-au-comptoir", "creer-client"],
    cases: ["gros-paiement-especes", "ecart-de-caisse", "versement-especes"],
  },
  {
    id: "remise-de-fin-d-annee",
    group: "client", topic: "sales",
    title: "J'accorde une remise de fin d'année à un bon client",
    asks: ["remise de fin d'année client", "ristourne client fidèle", "rfa client", "prime de fidélité sur chiffre d'affaires", "remise sur les achats de l'année", "bonus annuel client"],
    keywords: "ristourne rabais rfa fidelite chiffre affaires objectif avoir pourcentage annuel",
    story: "La Droguerie Centrale de Kairouan a bien acheté cette année. Vous lui aviez promis une remise sur le total, s'il dépassait l'objectif.",
    answer: (v) => `Faites un **avoir** de ${dt(saleTotal(goods(part(v.year, v.rate)), 0))} DT, dont ${dt(part(part(v.year, v.rate), 1900))} DT de TVA que vous récupérez. La remise vous coûte vraiment ${dt(part(v.year, v.rate))} DT.`,
    inputs: [
      { key: "year", label: "Ses achats de l'année, hors taxes", type: "amount", value: 40_000_000, fill: "amount" },
      { key: "rate", label: "Remise promise", type: "rate", value: 300, fill: "rate" },
    ],
    play: (v) => {
      const ht = part(v.year, v.rate);
      return [
        { when: "Mi-décembre", title: "Vous vérifiez ses achats", steps: ["Son relevé de compte montre les factures et les avoirs de l'année. Comptez **hors taxes** et après les retours."], text: `${formatRate(v.rate)} de ${dt(v.year)} DT font ${dt(ht)} DT hors taxes.`, open: { to: "/payments/balances/clients", label: "Ouvrir les soldes clients", right: "payments.customer.view" } },
        {
          when: "Avant le 31 décembre", title: "Vous faites l'avoir", by: "app",
          steps: ["Dans la liste des factures, cochez plusieurs factures de ce client, puis {{Regrouper en avoir}}. Il faut assez de factures pour couvrir la remise.", "Gardez une ligne au bon taux de TVA. Mettez comme prix la remise divisée par la quantité : il doit être **plus bas** que le prix vendu.", "Décochez {{Retour en stock}}, et écrivez « Remise de fin d'année » dans {{Notes (imprimées sur le document)}}. Validez."],
          open: { to: "/sales/t/factures", label: "Choisir les factures", right: "sales.credit_note.edit" },
          text: "Daté de décembre, il compte dans l'année des ventes. Plusieurs taux de TVA dans l'année ? Une ligne par taux.",
          entry: ht ? saleCredit("Avoir, remise de fin d'année", goods(ht)) : undefined,
        },
        { when: "En janvier", title: "Il l'utilise", tone: "ok", text: "L'avoir se déduit des factures choisies si elles sont encore dues. Déjà payées ? Il reste disponible pour ses prochains achats, avec {{Utiliser l'avoir}}." },
        { when: "Avant le 30 avril", title: "Votre comptable la déclare", tone: "warn", text: "Les ristournes se déclarent dans la déclaration annuelle de l'employeur. Sinon, elles ne sont pas déductibles de votre bénéfice imposable." },
      ];
    },
    whatIf: [
      { q: "Je préfère un meilleur prix l'an prochain", a: "Mettez une {{Remise habituelle}} dans sa fiche : chaque facture en tiendra compte, et il n'y a pas d'avoir à faire." },
      { q: "L'avoir est daté de janvier", a: "Il baissera les ventes de janvier. Pour le compter dans l'année finie, votre comptable passe une écriture de fin d'année." },
      { q: "C'est mon fournisseur qui m'accorde la remise", case: "ristourne-fournisseur" },
    ],
    traps: ["Donner la remise en espèces, sans avoir : la TVA est perdue et rien ne la prouve.", "Promettre un pourcentage sans écrire l'objectif ni la base, HT ou TTC."],
    confirm: "À voir avec votre expert-comptable : si une retenue à la source s'applique à la ristourne, et s'il préfère la voir sur le compte 709. L'application la déduit des ventes, 707.",
    sources: ["Code de l'IRPP et de l'IS, art. 14-3 : ristournes non déductibles si elles ne sont pas déclarées"],
    articles: ["faire-avoir", "creer-client"],
    cases: ["ristourne-fournisseur", "faire-une-remise"],
  },
  {
    id: "client-aussi-fournisseur",
    group: "client", topic: "payments",
    title: "Mon client est aussi mon fournisseur : on compense",
    asks: ["client est aussi fournisseur", "compensation client fournisseur", "compenser deux factures", "il me doit et je lui dois", "compensation de dettes", "payer un fournisseur avec ce qu'il me doit"],
    keywords: "compensation echange troc croise dette creance double tiers 401 411",
    story: "Menuiserie El Fell vous achète du bois et vous fabrique des étagères. Vous avez chacun une facture à payer à l'autre. Vous ne voulez régler que la différence.",
    answer: (v) => {
      const [a, b] = [saleTotal(goods(htOf(v.owed))), saleTotal(goods(htOf(v.owing)))];
      return `Compensez ${dt(Math.min(a, b))} DT${a === b ? " : plus personne ne doit rien." : `, puis ${a > b ? "il vous paie" : "vous lui payez"} ${dt(Math.abs(a - b))} DT.`} L'application n'a pas de bouton pour cela : enregistrez un encaissement et un règlement du même montant, en mode « Autre ».`;
    },
    inputs: [
      { key: "owed", label: "Il vous doit", type: "amount", value: 1_786_000, fill: "amount" },
      { key: "owing", label: "Vous lui devez", type: "amount", value: 1_191_000, fill: "amount2" },
    ],
    play: (v) => {
      const [mine, his] = [goods(htOf(v.owed)), goods(htOf(v.owing))];
      const [a, b] = [saleTotal(mine), saleTotal(his)];
      const both = Math.min(a, b);
      return [
        { when: "En avril", title: "Deux factures, deux fiches", by: "app", text: "Le même artisan a une fiche **client** et une fiche **fournisseur**. L'application ne les relie pas : chacune a son solde.", entry: [sale("Facture à Menuiserie El Fell", mine), purchase("Facture de Menuiserie El Fell", his.map((l) => ({ ...l, account: A.purchasesGoods })), 1000)] },
        { when: "Le 10 mai", title: "Vous l'écrivez, et vous signez tous les deux", text: "Une feuille suffit : les deux factures, leurs numéros, le montant compensé, la date, les deux cachets. C'est la preuve que les factures sont payées." },
        {
          when: "Le même jour", title: `Vous enregistrez ${dt(both)} DT des deux côtés`, by: "app",
          steps: ["Sur sa facture, {{Encaisser}} : le montant compensé, mode {{Autre}}, et « Compensation » dans {{Référence de l'opération}}.", "Sur la facture qu'il vous a faite, {{Régler}} : le même montant, la même date, le même mode.", "L'application propose peut-être une retenue à la source sur ce règlement : demandez à votre comptable avant de la retirer."],
          open: { to: "/payments/new/clients", label: "Nouvel encaissement", right: "payments.customer.edit" },
          text: "Les deux écritures passent par la banque et s'annulent : son solde ne bouge pas. L'application demande de vérifier le compte, et elles ne se relient à aucune ligne du relevé. C'est normal.",
          entry: [collect("Compensation, côté client", { amount: both, by: "other" }), pay("Compensation, côté fournisseur", { amount: both, by: "other" })],
        },
        ...(a !== b ? [{
          when: "Le même jour", title: a > b ? `Il vous paie ${dt(a - b)} DT` : `Vous lui payez ${dt(b - a)} DT`, by: "app" as const, tone: "ok" as const,
          entry: a > b ? collect("Reste de la facture, virement", { amount: a - b, by: "transfer" }) : pay("Reste de la facture, virement", { amount: b - a, by: "transfer" }),
        }] : []),
      ];
    },
    whatIf: [
      { q: "C'est moi qui lui dois le plus", set: { owed: 1_191_000, owing: 1_786_000 } },
      { q: "On s'arrange sans factures, service contre service", a: "Non : chacun doit facturer ce qu'il livre, avec sa TVA. La compensation règle les factures, elle ne les remplace pas." },
      { q: "Mon comptable ne veut pas passer par la banque", a: "Il peut reprendre ces deux montants sur un compte d'attente, ou faire une {{Écriture libre}} 401 contre 411. Attention : une écriture libre seule ne change pas les soldes de l'écran {{Soldes clients}}." },
    ],
    traps: ["Ne rien enregistrer parce qu'aucun argent n'a bougé : les deux factures restent dues, et vous serez relancé.", "Compenser sans document signé."],
    confirm: "À voir avec votre expert-comptable : la retenue à la source sur la partie compensée, si votre facture d'achat atteint 1 000 DT, et le compte à utiliser.",
    articles: ["encaisser", "payer-fournisseur"],
    cases: ["retenue-sur-fournisseur", "client-paie-trop"],
  },
  {
    id: "client-en-faillite",
    group: "client", topic: "payments",
    title: "Mon client fait faillite",
    asks: ["client en faillite", "client en redressement judiciaire", "client a fermé et me doit de l'argent", "dépôt de bilan client", "déclarer ma créance au syndic", "liquidation d'un client"],
    keywords: "faillite reglement judiciaire syndic administrateur creance declaration jort tribunal perte irrecouvrable liquidation",
    story: "Vous apprenez que Mobilier Sidi Bou est en procédure devant le tribunal. Il vous doit plusieurs mois de livraisons.",
    answer: (v) => `Ne perdez pas de temps : faites inscrire vos ${dt(saleTotal(goods(htOf(v.amount))))} DT auprès de la procédure. En règlement judiciaire, vous avez **30 jours** après la publication au Journal officiel. Et ne livrez plus rien sans être payé.`,
    inputs: [
      { key: "amount", label: "Ce qu'il vous doit", type: "amount", value: 11_901_000, fill: "amount" },
      { key: "rate", label: "Part récupérée à la fin", type: "choice", value: 1000, options: [{ value: 0, label: "Rien" }, { value: 1000, label: "10 %" }, { value: 3000, label: "30 %" }, { value: 10_000, label: "Tout" }] },
    ],
    play: (v) => {
      const due = saleTotal(goods(htOf(v.amount)));
      const back = part(due, v.rate);
      const lost = due - back;
      return [
        {
          when: "Le jour où vous l'apprenez", title: "Vous arrêtez tout et vous faites le point", tone: "warn",
          steps: ["Arrêtez les livraisons. Dans sa fiche, baissez le {{Plafond de crédit}}.", "Imprimez son relevé de compte, ses factures et ses bons de livraison signés.", "Dans {{Effets}}, regardez ses chèques et ses traites pas encore encaissés : demandez à votre avocat s'il faut les remettre en banque."],
          open: { to: "/payments/balances/clients", label: "Ouvrir son compte", right: "payments.customer.view" },
        },
        {
          when: "Dans les 30 jours", title: "Vous faites inscrire votre créance", tone: "warn",
          text: "En **règlement judiciaire**, le délai est de 30 jours après la publication au Journal officiel ; ensuite il faut une autorisation, et après un an c'est fini. En **faillite**, apportez vos pièces au syndic dans les 15 jours après la publication : sinon il vous prévient, et vous avez 15 derniers jours.",
          steps: ["Joignez le relevé, les factures et les bons signés. Gardez le reçu du dépôt."],
        },
        {
          when: "Le 31 décembre", title: "Votre comptable provisionne", by: "accountant",
          text: "La perte probable compte dans l'année où le risque apparaît, sans attendre la fin de la procédure.",
          open: { to: "/ledger/entries", label: "Ouvrir les écritures", right: "ledger.entries.edit" },
          entry: [free("Client douteux", [["416", due], [A.customers, -due]]), free("Provision pour créance douteuse", [["68174", due], ["491", -due]])],
        },
        {
          when: "Souvent des années plus tard", title: back ? `La procédure vous verse ${dt(back)} DT` : "La procédure se termine sans rien pour vous", by: "accountant", tone: lost ? "warn" : "ok",
          text: lost ? `${dt(lost)} DT sont perdus pour de bon. Comme la provision est reprise en même temps, le bénéfice de cette année-là n'en souffre pas. Gardez le document du tribunal : il justifie la perte.` : "La provision est reprise : votre bénéfice la retrouve.",
          steps: back ? ["Enregistrez l'encaissement sur ses factures, comme d'habitude. Le reste de l'écriture est pour votre comptable."] : undefined,
          entry: [
            ...(back ? [collect("Versement de la procédure", { amount: back, by: "transfer" }), free("Part encaissée, plus douteuse", [[A.customers, back], ["416", -back]])] : []),
            ...(lost ? [free("Créance perdue", [["634", lost], ["416", -lost]])] : []),
            free("Reprise de la provision", [["491", due], ["781", -due]]),
          ],
        },
      ];
    },
    whatIf: [
      { q: "Je ne récupère rien", set: { rate: 0 } },
      { q: "Il veut encore acheter pendant la procédure", a: "Oui, mais payé avant la livraison. Votre ancienne créance, elle, suit la procédure." },
      { q: "Il a juste fermé, sans jugement", a: "Il n'y a alors ni syndic ni délai de déclaration. Suivez le chemin normal : mise en demeure, puis justice.", case: "client-ne-paie-pas" },
      { q: "Je peux reprendre la marchandise ?", a: "C'est une question pour votre avocat, et elle est urgente. Ne reprenez rien vous-même." },
    ],
    traps: ["Attendre des nouvelles du client : le délai court depuis la publication, que vous l'ayez lue ou non.", "Accepter un paiement en cachette pendant la procédure : il peut être remis en cause."],
    confirm: "À voir avec votre avocat : la procédure exacte et ses délais. Avec votre expert-comptable : la déduction fiscale de la provision, et ce que devient la TVA déjà payée sur ces factures. Nous n'avons trouvé aucune règle du code de la TVA qui la rende.",
    sources: ["Loi 2016-36 sur les procédures collectives, art. 445 (règlement judiciaire) et art. 531 (faillite), lus dans le texte arabe", "Code de l'IRPP et de l'IS, art. 12-4 : provisions pour créances douteuses"],
    articles: ["suivre-les-impayes"],
    cases: ["client-ne-paie-pas", "client-douteux"],
  },
  {
    id: "cadeau-a-un-client",
    group: "client", topic: "sales",
    title: "J'offre un article à un client",
    asks: ["offrir un article à un client", "cadeau client pris dans le stock", "article gratuit sur la facture", "donner un échantillon", "produit offert pour un achat", "sortir un cadeau du stock"],
    keywords: "offert gratuit prix zero remise 100 echantillon geste commercial stock cadeau",
    story: "Pour remercier un menuisier de Sousse de sa grosse commande, vous ajoutez deux boîtes de vis à son colis. Offertes.",
    answer: (v) => v.how
      ? `Sortez les ${v.n} pièces par un ajustement de stock. Le client ne voit rien sur sa facture, et votre stock reste juste.`
      : `Mettez les ${v.n} pièces sur sa facture avec 100 % de remise. Il voit le cadeau, le stock sort, et le total ne change pas.`,
    inputs: [
      { key: "ht", label: "Sa commande, hors taxes", type: "amount", value: 2_000_000, fill: "amount" },
      { key: "cost", label: "Ce que vous coûte une pièce offerte", type: "amount", value: 18_000, fixed: true },
      { key: "n", label: "Pièces offertes", type: "count", value: 2 },
      { key: "how", label: "Vous le donnez", type: "choice", value: 0, options: [{ value: 0, label: "Avec sa facture" }, { value: 1, label: "À part, sans facture" }] },
    ],
    play: (v) => [
      {
        when: "Le 9 novembre", title: v.how ? "Vous facturez la commande" : "Vous facturez, cadeau compris", by: "app", stock: v.how ? undefined : -v.n,
        steps: v.how ? ["Faites sa facture comme d'habitude."] : ["Ajoutez l'article offert, et mettez sa remise à 100 %.", "L'application demande si c'est voulu : par défaut elle bloque, et une personne qui a le droit « Valider un article à prix 0 ou remisé à 100 % » peut valider."],
        open: { to: "/sales/new/factures", label: "Nouvelle facture", right: "sales.invoice.edit" },
        text: v.how ? undefined : "La ligne à 0 DT n'ajoute ni vente ni TVA.",
        entry: sale("Facture de la commande", goods(v.ht)),
      },
      ...(v.how ? [{ when: "Le même jour", title: "Vous sortez le cadeau du stock", stock: -v.n, steps: [`Nouvel ajustement : l'article, −${v.n}, motif « Échantillon » ou « Cadeau client ».`], open: { to: "/stock/operations/new/adjustment", label: "Nouvel ajustement", right: "stock.adjustments.manage" } }] : []),
      { when: "À la fin de l'année", title: `Le cadeau vous a coûté ${dt(v.cost * v.n)} DT`, tone: "ok", text: `Ces pièces manquent au stock compté le 31 décembre : c'est là que la dépense apparaît. ${v.ht ? `Sur cette commande, c'est comme une remise de ${formatRate(Math.round((v.cost * v.n * 10_000) / v.ht))}.` : ""}` },
    ],
    whatIf: [
      { q: "Je le donne sans le mettre sur la facture", set: { how: 1 } },
      { q: "J'achète des coffrets ou des agendas pour les fêtes", case: "repas-et-cadeaux" },
      { q: "Je veux annoncer « un acheté, un offert » en magasin", a: "La loi interdit les primes aux consommateurs, sauf si le produit offert est **identique** à celui vendu, ou s'il est de faible valeur ou publicitaire." },
      { q: "Je préfère baisser le prix", case: "faire-une-remise" },
    ],
    traps: ["Donner sans rien écrire : au prochain inventaire, ces pièces passeront pour un vol.", "Offrir un article par erreur : un prix à 0 est souvent un prix oublié."],
    confirm: "À voir avec votre expert-comptable : s'il faut reverser la TVA de la marchandise offerte.",
    sources: ["Code de l'IRPP et de l'IS, art. 14-1 : cadeaux et réceptions déductibles jusqu'à 1 % du chiffre d'affaires brut, et 20 000 DT par an", "Loi 2015-36, art. 30 : primes aux consommateurs"],
    articles: ["controles", "ajuster-transferer"],
    cases: ["repas-et-cadeaux", "article-pour-soi"],
  },
];
