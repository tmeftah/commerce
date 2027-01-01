import { formatAmount as dt } from "@app/shared";
import { ACCOUNTS as A, debited, free, operation, part, pay, purchase, purchaseCredit, purchaseTotal } from "../book";
import type { Case, CaseInput } from "../types";

const STAMP = 1000;
const s = (n: number) => (n > 1 ? "s" : "");
const VAT: CaseInput = { key: "vat", label: "TVA de la facture", type: "choice", value: 1900, options: [{ value: 1900, label: "19 %" }, { value: 700, label: "7 %" }, { value: 0, label: "Sans TVA" }] };
const WITHHELD: CaseInput = { key: "rate", label: "Retenue à la source", type: "choice", value: 150, options: [{ value: 150, label: "1,5 % (cas général)" }, { value: 100, label: "1 % (société imposée à 20 %)" }, { value: 50, label: "0,5 % (imposée à 10 %)" }] };
const receipts = { to: "/purchases/t/receptions", label: "Ouvrir les réceptions", right: "purchases.receipt.edit" };
const orders = { to: "/purchases/t/commandes", label: "Ouvrir les commandes", right: "purchases.order.edit" };
const bills = { to: "/purchases/t/factures", label: "Ouvrir les factures fournisseurs", right: "purchases.invoice.edit" };
const payNow = { to: "/payments/new/fournisseurs", label: "Nouveau règlement", right: "payments.supplier.edit" };

export const SUPPLIERS: Case[] = [
  {
    id: "fournisseur-en-retard",
    group: "supplier", topic: "purchases",
    title: "Mon fournisseur ne livre pas",
    asks: ["fournisseur en retard", "ma commande n'arrive pas", "le fournisseur ne livre pas", "annuler une commande fournisseur en retard", "el fournisseur metakher"],
    keywords: "retard livraison prevue attente commande solder annuler relancer ailleurs penalite",
    story: "Le 3 avril, vous commandez 40 robinets à Robinetterie du Sahel, à Sousse, pour le 12. Le 20, rien n'est arrivé, et un client attend les siens.",
    answer: (v) => v.choice
      ? "Commandez ailleurs tout de suite, puis fermez l'ancienne commande avec {{Solder le reste}}. Sinon l'application croit que la marchandise va venir et ne vous la fait plus recommander."
      : "Gardez la commande ouverte et changez la promesse faite au client. Une commande n'est ni une dépense ni une dette : tant que rien n'est reçu, il n'y a rien à comptabiliser.",
    inputs: [
      { key: "qty", label: "Pièces commandées", type: "count", value: 40 },
      { key: "choice", label: "Vous décidez", type: "choice", value: 1, options: [{ value: 0, label: "D'attendre encore" }, { value: 1, label: "De commander ailleurs" }] },
    ],
    play: (v) => [
      { when: "Le 3 avril", title: "Vous commandez", text: `Les ${v.qty} pièces sont « attendues ». Le stock ne bouge pas, les comptes non plus.`, steps: ["Remplissez {{Livraison prévue}} sur la commande : c'est cette date qui fait compter la commande en retard sur le tableau de bord."], open: { to: "/purchases/new/commandes", label: "Nouvelle commande", right: "purchases.order.edit" } },
      { when: "Le 20 avril", title: "Rien n'est arrivé", tone: "warn", text: "Appelez, puis écrivez. Demandez une date ferme, et gardez la réponse : elle sert si vous réclamez un dédommagement.", steps: ["Dans {{Commandes}}, ouvrez la commande et imprimez-la avec [[mod+p]] pour la renvoyer au fournisseur."], open: orders },
      ...(v.choice ? [
        { when: "Le 21 avril", title: "Vous commandez ailleurs", steps: ["Ouvrez l'ancienne commande, menu {{Plus}} → {{Solder le reste}}, avec le motif « non livré ».", `Faites la commande des ${v.qty} pièces chez un autre fournisseur.`], open: { to: "/purchases/new/commandes", label: "Commander ailleurs", right: "purchases.order.edit" } },
        { when: "Le 24 avril", title: "Le second fournisseur livre", tone: "ok" as const, text: "Vous recevez et vendez. Si le premier arrive quand même, refusez sa livraison, ou faites {{Rouvrir la commande}} et recevez-la.", steps: ["Sur la nouvelle commande, {{Transformer en…}} → {{Bon de réception}}."], stock: v.qty },
      ] : [
        { when: "Le 21 avril", title: "Vous prévenez le client", text: "Un client prévenu attend. Un client qui découvre le retard part ailleurs. Proposez une nouvelle date, ou un article équivalent." },
        { when: "Le 30 avril", title: "La marchandise arrive enfin", tone: "ok" as const, steps: ["Sur la commande, {{Transformer en…}} → {{Bon de réception}}.", "Servez d'abord les clients qui attendent."], stock: v.qty },
      ]),
    ],
    whatIf: [
      { q: "Je lui ai déjà versé une avance", case: "avance-au-fournisseur" },
      { q: "Il livre, mais seulement une partie", case: "recu-moins-que-commande" },
      { q: "J'ai des frais à cause de son retard", a: "Demandez-lui un avoir ou une remise sur la facture. Vous ne pouvez pas baisser vous-même sa facture : il faut un papier de sa part." },
      { q: "Mon client attend et s'impatiente", case: "client-attend-rupture" },
    ],
    traps: ["Laisser ouverte une commande qui ne viendra jamais : l'article paraît déjà commandé et manque au réapprovisionnement.", "Recevoir dans l'application « pour avancer » une marchandise qui n'est pas là : le stock devient faux et vous vendez du vide."],
    articles: ["commander-fournisseur", "reapprovisionner"],
    cases: ["client-attend-rupture"],
  },
  {
    id: "recu-moins-que-commande",
    group: "supplier", topic: "purchases",
    title: "J'ai reçu moins que ce que j'ai commandé",
    asks: ["reçu moins que commandé", "livraison incomplète du fournisseur", "il manque des pièces dans la livraison", "réception partielle", "le fournisseur a livré la moitié"],
    keywords: "partiel reste reliquat manquant incomplet solder bon de reception quantite",
    story: "Vous avez commandé 100 disjoncteurs à Électro Centre Sfax. Le camion en apporte 70. Le livreur dit que « le reste viendra ».",
    answer: (v) => `Recevez ${v.received}, pas ${v.ordered}. Le reste garde sa place sur la commande${v.rest ? ", jusqu'à la prochaine livraison" : " : fermez-le avec {{Solder le reste}} s'il ne viendra plus"}. Ne payez que ce qui est arrivé.`,
    inputs: [
      { key: "ordered", label: "Pièces commandées", type: "count", value: 100 },
      { key: "received", label: "Pièces reçues", type: "count", value: 70 },
      { key: "price", label: "Prix d'une pièce, hors taxes", type: "amount", value: 12_500, fill: "amount" },
      { key: "rest", label: "Le reste", type: "choice", value: 1, options: [{ value: 1, label: "Viendra plus tard" }, { value: 0, label: "Ne viendra pas" }] },
    ],
    play: (v) => {
      const missing = Math.max(0, v.ordered - v.received);
      const bill = (n: number) => [{ ht: n * v.price, vatBp: 1900 }];
      return [
        { when: "Le 6 mai", title: "Vous comptez avant de signer", stock: v.received, steps: [`Sur le bon du livreur, écrivez « reçu ${v.received}, manque ${missing} ». Gardez-en une copie.`, "Ouvrez la commande, {{Transformer en…}} → {{Bon de réception}}.", `Corrigez la quantité : ${v.received}. Notez le numéro du BL, puis {{Valider}}.`], open: orders },
        { when: "Le 10 mai", title: "La facture arrive", by: "app", text: `Elle doit compter ${v.received} pièce${s(v.received)}, soit ${dt(purchaseTotal(bill(v.received), STAMP))} DT TTC, timbre compris.`, steps: ["Ouvrez la réception, puis {{Transformer en…}} → {{Facture fournisseur}}. Seules les pièces reçues y sont."], open: receipts, entry: purchase("Facture des pièces reçues", bill(v.received), STAMP) },
        ...(missing ? [v.rest
          ? { when: "Le 18 mai", title: "Le reste arrive", tone: "ok" as const, stock: missing, by: "app" as const, steps: ["Repartez de la **même commande** : l'application ne propose que ce qui manque encore.", "Puis faites la facture du reste, depuis cette deuxième réception."], open: orders, entry: purchase("Facture du reste", bill(missing), STAMP) }
          : { when: "Le 18 mai", title: "Vous fermez la commande", tone: "ok" as const, steps: ["Ouvrez la commande, menu {{Plus}} → {{Solder le reste}}, avec le motif.", `Les ${missing} pièces ne sont plus attendues : elles reviennent dans ce qu'il faut commander.`], open: orders }] : []),
      ];
    },
    whatIf: [
      { q: "Le reste ne viendra jamais", set: { rest: 0 } },
      { q: "Il m'a facturé toute la commande", case: "facture-fournisseur-fausse" },
      { q: "J'ai validé 100 au lieu de 70", a: "Annulez la réception (menu {{Plus}} → {{Annuler le document}}) et refaites-la depuis la commande. Si une facture en vient déjà, annulez d'abord la facture." },
      { q: "J'ai reçu plus que commandé", a: "La réception tirée de la commande ne dépasse pas la quantité commandée. Rendez le surplus, ou ajoutez-le sur une nouvelle ligne si vous le gardez et acceptez de le payer." },
    ],
    traps: ["Signer le bon du livreur sans compter : après, c'est votre parole contre la sienne.", "Payer la facture entière en attendant le reste."],
    articles: ["receptionner", "facture-fournisseur"],
  },
  {
    id: "recu-abime",
    group: "supplier", topic: "purchases",
    title: "La marchandise reçue est abîmée",
    asks: ["marchandise reçue abîmée", "colis cassé à la livraison", "article défectueux à rendre au fournisseur", "retour fournisseur avoir", "sel3a mkassra men 3and el fournisseur"],
    keywords: "defectueux casse transport rendre refuser reserve avoir retour camion",
    story: "Carreaux du Cap vous livre 50 boîtes de carrelage. En ouvrant la palette, vous en trouvez 6 cassées.",
    answer: (v) => v.seen
      ? `Notez la casse sur le bon du livreur et recevez seulement les ${Math.max(0, v.qty - v.bad)} boîtes bonnes. Ce qui n'entre pas n'est ni en stock, ni à payer.`
      : `Demandez un **avoir** au fournisseur et faites-le dans l'application depuis sa facture. Le stock sort et votre dette baisse de ${dt(purchaseTotal([{ ht: v.bad * v.price, vatBp: 1900 }]))} DT, TVA comprise.`,
    inputs: [
      { key: "qty", label: "Boîtes livrées", type: "count", value: 50 },
      { key: "bad", label: "dont abîmées", type: "count", value: 6 },
      { key: "price", label: "Prix d'une boîte, hors taxes", type: "amount", value: 28_000, fill: "amount" },
      { key: "seen", label: "Vous l'avez vu", type: "choice", value: 0, options: [{ value: 1, label: "Devant le livreur" }, { value: 0, label: "Après la facture" }] },
    ],
    play: (v) => {
      const good = Math.max(0, v.qty - v.bad);
      const lines = (n: number) => [{ ht: n * v.price, vatBp: 1900 }];
      return v.seen ? [
        { when: "Le 2 juin", title: "Vous refusez les boîtes cassées", tone: "warn", steps: [`Écrivez sur son bon : « ${v.bad} boîte${s(v.bad)} cassée${s(v.bad)}, refusée${s(v.bad)} ». Prenez une photo.`, "Faites signer le livreur et gardez une copie."] },
        { when: "Le même jour", title: "Vous recevez les bonnes", stock: good, steps: [`Sur la commande, {{Transformer en…}} → {{Bon de réception}}, quantité ${good}.`, "Le fournisseur remplacera les autres ? Laissez la commande ouverte. Sinon, {{Solder le reste}}."], open: orders },
        { when: "Le 5 juin", title: "La facture compte seulement les bonnes", by: "app", tone: "ok", steps: ["Ouvrez la réception, {{Transformer en…}} → {{Facture fournisseur}}."], open: receipts, entry: purchase("Facture des boîtes gardées", lines(good), STAMP) },
      ] : [
        { when: "Le 2 juin", title: "Vous avez tout reçu et saisi la facture", stock: v.qty, by: "app", entry: purchase("Facture fournisseur", lines(v.qty), STAMP), open: bills },
        { when: "Le 4 juin", title: "Vous découvrez la casse", tone: "warn", text: "Prévenez le fournisseur tout de suite et par écrit, avec des photos. Ne jetez rien avant son accord. Plus vous attendez, plus il dira que la casse vient de chez vous." },
        { when: "Le 9 juin", title: "Il accepte et vous rendez les boîtes", by: "app", stock: -v.bad, tone: "ok", steps: ["Ouvrez sa facture, {{Transformer en…}} → {{Avoir fournisseur}}.", `Gardez les ${v.bad} boîtes abîmées, laissez {{Retour de marchandise}} coché, puis {{Valider}}.`, "L'avoir est déduit de la facture. Vous payez le reste."], open: bills, entry: purchaseCredit("Avoir pour les boîtes rendues", lines(v.bad)) },
      ];
    },
    whatIf: [
      { q: "Je l'ai vu devant le livreur", set: { seen: 1 } },
      { q: "Je garde les boîtes contre une remise", a: "Faites l'avoir depuis la facture, décochez {{Retour de marchandise}} et mettez seulement la remise comme prix. Le coût moyen baisse, les boîtes restent en stock." },
      { q: "Il refuse de reprendre la casse", case: "marchandise-cassee" },
      { q: "C'est un client qui me rend un article en panne", case: "retour-garantie" },
    ],
    traps: ["Sortir la casse par un ajustement **et** faire l'avoir : elle sort deux fois du stock.", "Déduire la casse du paiement sans avoir : la facture reste due et la TVA est fausse."],
    articles: ["avoir-fournisseur", "receptionner"],
  },
  {
    id: "recu-sans-facture",
    group: "supplier", topic: "purchases",
    title: "J'ai reçu la marchandise, mais pas la facture",
    asks: ["reçu sans facture", "marchandise reçue facture pas encore arrivée", "réception sans facture fournisseur", "bl fournisseur sans facture", "sel3a jet sans fatoura"],
    keywords: "facture non parvenue 408 bon livraison tva dette attente reclamer fin annee",
    story: "Le 10 décembre, Quincaillerie de Gros Ben Arous vous livre avec un simple bon de livraison. La facture « suivra ».",
    answer: "Validez la réception : vous pouvez vendre tout de suite. Mais sans facture, pas de TVA à récupérer, et la dette ne se voit pas encore dans les comptes. Réclamez-la.",
    inputs: [
      { key: "ht", label: "Valeur reçue, hors taxes", type: "amount", value: 3_200_000, fill: "amount" },
      { key: "year", label: "La facture arrive", type: "choice", value: 1, options: [{ value: 0, label: "Le même mois" }, { value: 1, label: "L'année suivante" }] },
    ],
    play: (v) => {
      const bill = [{ ht: v.ht, vatBp: 1900 }];
      const late = !!v.year;
      return [
        { when: "Le 10 décembre", title: "La marchandise entre en stock", text: "Le stock et le coût moyen sont à jour. Aucune écriture : en comptabilité, c'est la facture qui compte l'achat.", steps: ["Depuis la commande, {{Transformer en…}} → {{Bon de réception}}. Sans commande, créez la réception avec [[c r]].", "Recopiez le numéro du BL, et les prix convenus."], open: { to: "/purchases/new/receptions", label: "Nouvelle réception", right: "purchases.receipt.edit" } },
        { when: late ? "Fin décembre" : "Le 20 décembre", title: "Vous réclamez la facture", tone: "warn", text: "Le tableau de bord signale les réceptions sans facture depuis plus de 30 jours (ce délai se règle). N'attendez pas l'alerte pour une grosse somme." },
        ...(late ? [
          { when: "Le 31 décembre", title: "L'achat compte dans l'année", by: "you" as const, text: `Ces ${dt(v.ht)} DT sont dans votre stock de fin d'année. Ils doivent aussi être dans vos achats, sinon votre bénéfice est trop grand d'autant.`, steps: ["Dans {{Clôture}}, onglet {{Fin d'exercice}}, l'étape {{Rattacher à l'année}} trouve toute seule les réceptions sans facture. Cliquez sur {{Enregistrer le rattachement}}."], open: { to: "/ledger/closing?tab=year", label: "Ouvrir la fin d'exercice", right: "ledger.books.close" }, entry: operation("accrued-charge", { kind: "607", amount: v.ht }, "Reçu, pas encore facturé") },
          { when: "Le 1er janvier", title: "L'écriture contraire se fait seule", by: "app" as const, text: "Ainsi, la facture ne comptera pas une deuxième fois quand vous la saisirez.", entry: free("Reprise : reçu l'an dernier, pas encore facturé", [[A.accruedCharges, v.ht], [A.purchasesGoods, -v.ht]]) },
        ] : []),
        { when: late ? "Le 14 janvier" : "Le 28 décembre", title: "La facture arrive", by: "app", tone: "ok", text: "La dette apparaît et la TVA devient récupérable.", steps: ["Ouvrez la réception, {{Transformer en…}} → {{Facture fournisseur}}. Le stock n'entre pas une deuxième fois.", ...(late ? ["Elle est datée de décembre ? Remplissez {{Date de réception}} avec le jour où vous l'avez eue."] : []), "Un prix différent ? C'est la facture qui corrige le coût moyen."], open: receipts, entry: purchase("Facture fournisseur", bill, STAMP) },
      ];
    },
    whatIf: [
      { q: "Elle arrive le même mois", set: { year: 0 } },
      { q: "Il ne veut pas me faire de facture", case: "fournisseur-sans-matricule" },
      { q: "Puis-je le payer sans facture ?", a: "Oui, comme une avance : le règlement reste en acompte sur son compte, et vous le rattachez à la facture ensuite. Mais payer avant d'avoir la facture, c'est perdre votre moyen de la réclamer." },
      { q: "Sa facture est datée du mois dernier", case: "facture-fournisseur-en-retard" },
    ],
    traps: ["Saisir la facture à part, sans partir de la réception : la marchandise entrerait deux fois. L'application vous prévient, lisez l'avertissement.", "Récupérer la TVA d'après le bon de livraison."],
    confirm: "À voir avec votre expert-comptable : le montant à rattacher en fin d'année si les prix du bon de livraison ne sont pas définitifs.",
    sources: ["Code de la TVA, art. 9-I-2 : il faut détenir la facture pour déduire la TVA"],
    articles: ["receptionner", "facture-fournisseur", "valider-et-cloturer"],
    signals: ["purchases.uninvoiced"],
  },
  {
    id: "facture-fournisseur-en-retard",
    group: "late", topic: "purchases",
    title: "La facture du fournisseur arrive avec deux mois de retard",
    asks: ["facture fournisseur en retard", "facture d'achat reçue en retard", "facture fournisseur datée du mois dernier", "date de réception facture", "facture ancienne mois déjà déclaré"],
    keywords: "deductible cloture declaration reception tardive ancienne periode echeance",
    story: "Le 8 mai, vous recevez une facture de Câbles de Mégrine datée du 25 mars. La déclaration de mars est déjà déposée.",
    answer: (v) => `Gardez la date écrite sur la facture et remplissez {{Date de réception}} avec le 8 mai. Vos ${dt(part(v.ht, v.vat))} DT de TVA se récupèrent en mai. La déclaration de mars ne bouge pas.`,
    inputs: [{ key: "ht", label: "Montant hors taxes", type: "amount", value: 2_400_000, fill: "amount" }, VAT],
    play: (v) => {
      const bill = [{ ht: v.ht, vatBp: v.vat }];
      return [
        { when: "Le 25 mars", title: "Le fournisseur date sa facture", text: "Vous ne le savez pas encore. Si vous aviez la marchandise, elle est en stock grâce à la réception." },
        { when: "Le 8 mai", title: "Vous la saisissez", by: "app", steps: ["Partez de la réception : {{Transformer en…}} → {{Facture fournisseur}}. Sans réception, créez la facture.", "Date : 25 mars, comme sur le papier. {{Date de réception}} : 8 mai.", "Recopiez le numéro du fournisseur, puis {{Valider}}."], text: "Gardez l'enveloppe ou l'e-mail : c'est la preuve du jour où elle est arrivée.", open: { to: "/purchases/new/factures", label: "Nouvelle facture fournisseur", right: "purchases.invoice.edit" }, entry: purchase("Facture de mars, reçue en mai", bill, STAMP) },
        { when: "Le même jour", title: "Regardez l'échéance", tone: "warn", text: "Elle est calculée depuis la date de la facture : elle est peut-être déjà passée. Demandez au fournisseur de compter le délai depuis le jour où vous l'avez reçue, puis corrigez {{Échéance}} avant de valider." },
        { when: "En juin", title: "La TVA est dans la déclaration de mai", tone: "ok", text: `La facture est comptée avec les achats de mai${v.vat ? ` : ${dt(part(v.ht, v.vat))} DT de TVA à déduire` : ""}. Rien à ajouter à la main.`, open: { to: "/accounting/declarations", label: "Ouvrir les déclarations", right: "accounting.declaration.view" } },
      ];
    },
    whatIf: [
      { q: "Elle date de l'année dernière", case: "facture-a-cheval" },
      { q: "Je l'avais depuis mars, je l'ai oubliée dans un tiroir", case: "achat-oublie-dans-la-tva" },
      { q: "J'ai oublié la date de réception", a: "Si le mois de la facture est clos, l'application la demande et refuse de valider sans elle. S'il est encore ouvert, c'est la date de la facture qui compte : annulez la facture et refaites-la si la TVA est partie dans le mauvais mois." },
      { q: "Il me l'a déjà envoyée, je crois", a: "L'application refuse deux fois le même numéro, pour le même fournisseur et la même année. Recopiez donc le numéro exactement, sans rien ajouter." },
    ],
    traps: ["Changer la date de la facture pour qu'elle « passe » : vos livres ne correspondent plus au papier.", "Rouvrir la déclaration de mars pour une facture que vous n'aviez pas."],
    confirm: "À voir avec votre expert-comptable : la déduction dans le mois de réception. Le texte demande d'avoir la facture, mais ne parle pas précisément du retard.",
    sources: ["Code de la TVA, art. 9-I-2"],
    articles: ["facture-fournisseur", "periode-cloturee"],
  },
  {
    id: "prix-fournisseur-augmente",
    group: "supplier", topic: "purchases",
    title: "Mon fournisseur augmente ses prix",
    asks: ["le fournisseur a augmenté ses prix", "prix d'achat a augmenté", "hausse du prix fournisseur marge", "mettre à jour le prix de vente après hausse", "coût moyen après augmentation"],
    keywords: "augmentation hausse tarif marge cmp cout moyen prix vente revient",
    story: "Peintures du Lac vous vendait le pot à 40 DT. À la nouvelle livraison, il est à 46 DT. Vous le vendez toujours au même prix.",
    answer: (v) => {
      const cost = average(v);
      const margin = v.sell - v.next;
      return `Votre coût moyen passe à ${dt(cost)} DT, mais c'est le prochain achat qui compte : sur un pot à ${dt(v.next)} DT, il vous reste ${margin < 0 ? "une perte de " : ""}${dt(Math.abs(margin))} DT. Décidez du prix de vente maintenant, pas à la fin du stock.`;
    },
    inputs: [
      { key: "old", label: "Ancien prix d'achat, HT", type: "amount", value: 40_000, fill: "amount" },
      { key: "next", label: "Nouveau prix d'achat, HT", type: "amount", value: 46_000, fill: "amount2" },
      { key: "sell", label: "Votre prix de vente, HT", type: "amount", value: 52_000 },
      { key: "have", label: "Pots encore en stock (et autant reçus)", type: "count", value: 30 },
    ],
    play: (v) => {
      const cost = average(v);
      const now = v.sell - v.old, then = v.sell - v.next;
      return [
        { when: "Le 1er septembre", title: "La livraison arrive au nouveau prix", by: "app", stock: v.have, text: "Avant la validation, l'application signale que le prix facturé n'est pas celui de la commande ou de la réception. Un prix deux fois plus grand que d'habitude est signalé aussi.", steps: ["Comparez avec la commande. Le prix n'était pas convenu ? Appelez avant de valider.", "Validez : le nouveau prix s'inscrit dans la fiche de l'article, pour ce fournisseur, sauf si vous avez désactivé cette mise à jour."], open: receipts, entry: purchase("Facture au nouveau prix", [{ ht: v.have * v.next, vatBp: 1900 }], STAMP) },
        { when: "Le même jour", title: "Le coût moyen suit", text: `Vous aviez ${v.have} pots à ${dt(v.old)} DT, vous en recevez ${v.have} à ${dt(v.next)} DT. Chaque pot vaut maintenant ${dt(cost)} DT.` },
        { when: "Le lendemain", title: "Vous revoyez votre prix de vente", tone: then <= 0 ? "warn" : "ok", text: `Votre marge par pot passe de ${dt(now)} à ${dt(then)} DT sur les pots achetés au nouveau prix.`, steps: ["Ouvrez l'article, onglet {{Prix de vente}}. Dans {{Coût + %}}, tapez votre pourcentage : le prix se calcule.", "Ce calcul part du coût **moyen**. Si tout votre stock suivant sera au nouveau prix, visez plutôt celui-là.", "Un prix enregistré ne suit pas le coût. Une liste calculée depuis le prix d'achat, oui."], open: { to: "/products", label: "Ouvrir les articles", right: "products.items.edit" } },
        { when: "Ensuite", title: "Vous prévenez et vous comparez", steps: ["Les devis déjà envoyés gardent leur ancien prix : regardez ceux qui ne sont pas encore acceptés.", "Demandez un prix à un autre fournisseur et ajoutez-le dans l'onglet {{Fournisseurs}} de l'article."] },
      ];
    },
    whatIf: [
      { q: "Le prix facturé n'est pas celui de ma commande", case: "facture-fournisseur-fausse" },
      { q: "Mes clients n'accepteront pas la hausse", case: "vendre-a-perte" },
      { q: "Et si je stocke avant la hausse ?", a: "Cela vaut le coup si l'article se vend vite. Regardez {{Stock pour}} dans l'état du stock : au-delà de deux ou trois mois, votre argent dort, et il peut manquer pour le reste." },
    ],
    traps: ["Attendre d'avoir vendu l'ancien stock : vous rachetez plus cher avec l'argent de l'ancien prix.", "Saisir un prix TTC ou un prix de carton : le coût moyen devient faux pour longtemps."],
    articles: ["creer-article", "listes-de-prix", "prix-et-remises"],
  },
  {
    id: "facture-fournisseur-fausse",
    group: "supplier", topic: "purchases",
    title: "La facture du fournisseur est fausse",
    asks: ["facture fournisseur fausse", "le fournisseur a facturé trop cher", "erreur de prix sur une facture d'achat", "facture d'achat avec mauvais montant", "le fournisseur m'a facturé plus que reçu"],
    keywords: "erreur prix quantite trop facture avoir remplacer contester litige difference",
    story: "Matériaux d'Enfidha vous facture du ciment plus cher que le prix convenu. Vous le voyez en comparant avec le bon de commande.",
    answer: (v) => v.how
      ? "Il remplace sa facture : annulez la fausse dans l'application, puis saisissez la nouvelle depuis la même réception. Un seul des deux papiers doit compter."
      : `Ne changez pas sa facture vous-même. Saisissez-la telle quelle et demandez un avoir de ${dt(purchaseTotal([{ ht: v.extra, vatBp: 1900 }]))} DT, TVA comprise. Vous payez la différence.`,
    inputs: [
      { key: "ht", label: "Le juste montant, hors taxes", type: "amount", value: 4_000_000, fill: "amount" },
      { key: "extra", label: "Facturé en trop, hors taxes", type: "amount", value: 360_000 },
      { key: "how", label: "Le fournisseur", type: "choice", value: 0, options: [{ value: 0, label: "Envoie un avoir" }, { value: 1, label: "Remplace sa facture" }] },
    ],
    play: (v) => {
      const wrong = [{ ht: v.ht + v.extra, vatBp: 1900 }], right = [{ ht: v.ht, vatBp: 1900 }];
      const check = { when: "Le 7 octobre", title: "Vous comparez avant de payer", tone: "warn" as const, steps: ["Partez de la réception : {{Transformer en…}} → {{Facture fournisseur}}. Les prix et quantités convenus sont déjà là.", "Le total ne tombe pas sur celui du papier ? Cherchez la ligne qui diffère, et écrivez au fournisseur."], open: receipts };
      return v.how ? [
        check,
        { when: "Le 12 octobre", title: "Il annule et refait sa facture", steps: ["Vous n'aviez pas encore validé la fausse ? Supprimez le brouillon.", "Déjà validée, mois encore ouvert ? Menu {{Plus}} → {{Annuler le document}}. Son écriture disparaît et la réception peut être facturée de nouveau.", "Déjà déclarée ? Faites un avoir de tout : décochez {{Retour de marchandise}} et cochez {{Nous gardons la marchandise, nouvelle facture attendue}}."], text: "Demandez-lui un écrit qui dit que la première facture est annulée.", open: bills },
        { when: "Le 13 octobre", title: "Vous saisissez la bonne", by: "app", tone: "ok", text: `À payer : ${dt(purchaseTotal(right, STAMP))} DT. Le coût moyen suit cette facture.`, entry: purchase("Facture juste", right, STAMP), open: receipts },
      ] : [
        check,
        { when: "Le même jour", title: "Vous la saisissez telle qu'elle est", by: "app", text: "Vos livres doivent dire la même chose que son papier. L'erreur se corrige avec un autre papier.", entry: purchase("Facture du fournisseur", wrong, STAMP), open: bills },
        ...(v.extra ? [{ when: "Le 15 octobre", title: "Son avoir arrive", by: "app" as const, tone: "ok" as const, text: `Il reste à payer ${dt(purchaseTotal(wrong, STAMP) - purchaseTotal([{ ht: v.extra, vatBp: 1900 }]))} DT.`, steps: ["Ouvrez la facture, {{Transformer en…}} → {{Avoir fournisseur}}.", "Erreur de prix : décochez {{Retour de marchandise}} et mettez seulement la différence comme prix. Le coût moyen baisse.", "Pièces facturées mais jamais venues : gardez-les sur l'avoir et laissez {{Retour de marchandise}} coché. Ce qui était entré en stock avec la facture en ressort."], entry: purchaseCredit("Avoir du fournisseur", [{ ht: v.extra, vatBp: 1900 }]), open: bills }] : []),
      ];
    },
    whatIf: [
      { q: "Il préfère refaire sa facture", set: { how: 1 } },
      { q: "Je l'ai déjà payée en entier", a: "L'avoir reste alors à votre crédit : sur sa prochaine facture, {{Utiliser l'avoir}} ([[i]]). Ou il vous rembourse : ouvrez l'avoir et enregistrez le remboursement." },
      { q: "Il refuse de corriger", a: "Écrivez-lui, avec le bon de commande et le bon de réception. Payez la partie que vous ne contestez pas : enregistrez ce montant seulement, la facture restera partiellement réglée." },
      { q: "Le taux de TVA est faux", a: "Demandez une facture corrigée. N'ajustez pas le taux vous-même : la TVA que vous déduisez doit être celle du papier." },
    ],
    traps: ["Corriger les prix dans l'application pour tomber sur le bon montant : votre TVA ne correspond plus à la facture.", "Payer moins sans demander l'avoir : il vous relancera pour la différence."],
    confirm: "À voir avec votre expert-comptable : si la TVA de la facture fausse est déjà déclarée, le mois où l'avoir la corrige.",
    articles: ["avoir-fournisseur", "facture-fournisseur"],
  },
  {
    id: "avance-au-fournisseur",
    group: "supplier", topic: "payments",
    title: "Mon fournisseur demande une avance",
    asks: ["avance au fournisseur", "acompte versé à un fournisseur", "payer le fournisseur avant la livraison", "payer fournisseur avant la facture", "3arboun lel fournisseur"],
    keywords: "acompte arrhes commande lettrage reste proforma anticipe depot",
    story: "Menuiserie Alu de Nabeul fabrique vos fenêtres sur mesure. Il demande 30 % à la commande et le reste à la livraison.",
    answer: (v) => `Enregistrez ces ${dt(v.adv)} DT comme un règlement **sans facture** : ils restent en acompte sur son compte. Quand la facture arrive, vous les affectez et payez le reste. Ce n'est pas encore une dépense.`,
    inputs: [
      { key: "adv", label: "Avance demandée", type: "amount", value: 1_500_000, fill: "amount" },
      { key: "ht", label: "Facture finale, hors taxes", type: "amount", value: 4_200_000 },
      WITHHELD,
    ],
    play: (v) => {
      const bill = [{ ht: v.ht, vatBp: 1900 }], total = purchaseTotal(bill, STAMP);
      const due = total >= 1_000_000 || v.adv >= 1_000_000;
      const adv = Math.min(v.adv, total), kept = due ? part(adv, v.rate) : 0;
      const rest = total - adv, keptRest = due ? part(rest, v.rate) : 0;
      return [
        { when: "Le 4 février", title: "Vous versez l'avance", by: "app", text: kept ? `L'achat atteint 1 000 DT : la retenue à la source se fait déjà sur l'avance. Vous versez ${dt(adv - kept)} DT et vous gardez ${dt(kept)} DT pour l'État.` : "Aucune retenue : l'achat est sous 1 000 DT.", steps: ["Nouveau règlement, choisissez le fournisseur et le montant. Sans facture, l'application annonce que le montant restera en acompte.", ...(kept ? ["Vérifiez que {{Retenir à la source}} est coché, même si l'avance seule est petite."] : []), "Notez le numéro du devis dans la note, et demandez-lui un reçu."], open: payNow, entry: pay("Avance au fournisseur", { amount: adv - kept, by: "transfer", withheld: kept }) },
        { when: "Le 2 mars", title: "Il livre et envoie sa facture", by: "app", text: `Elle doit porter le prix entier, ${dt(total)} DT, et mentionner l'avance.`, steps: ["Saisissez la facture **entière**, pas seulement le reste."], open: bills, entry: purchase("Facture finale", bill, STAMP) },
        { when: "Le même jour", title: "Vous affectez l'avance", steps: ["Ouvrez le règlement de l'avance, puis {{Modifier le lettrage}} ([[l]]).", "Mettez son montant en face de la facture. Il n'y a pas de nouvelle écriture : l'avance est déjà au nom du fournisseur."], open: { to: "/payments/t/fournisseurs", label: "Ouvrir les règlements", right: "payments.supplier.edit" } },
        ...(rest > 0 ? [{ when: "Le 5 mars", title: "Vous payez le reste", by: "app" as const, tone: "ok" as const, steps: ["Sur la facture, {{Régler}} ([[e]]) : seul le reste est proposé."], open: bills, entry: pay("Solde de la facture", { amount: rest - keptRest, by: "transfer", withheld: keptRest }) }] : []),
      ];
    },
    whatIf: [
      { q: "Il ne livre jamais", a: "L'avance reste visible dans {{Soldes fournisseurs}} : il vous doit cet argent. Réclamez-le par écrit. S'il vous rembourse, nouveau règlement fournisseur, cochez {{Remboursement}}." },
      { q: "Puis-je récupérer la TVA de l'avance ?", a: "Non, pas avec un simple reçu. Il faut une facture avec la TVA. S'il vous fait une facture d'acompte, montrez-la à votre expert-comptable." },
      { q: "Il veut l'avance en espèces", case: "gros-paiement-especes" },
      { q: "Ma trésorerie ne suit pas", case: "manque-de-tresorerie" },
    ],
    traps: ["Enregistrer l'avance comme une dépense : elle compterait deux fois avec la facture.", "Saisir la facture pour le reste seulement : il manque de l'achat et de la TVA."],
    confirm: "À voir avec votre expert-comptable : la retenue sur une avance, et la présentation des avances en fin d'année (compte 409 au lieu de 401).",
    sources: ["Code de l'IRPP et de l'IS, art. 52-I-g"],
    articles: ["payer-fournisseur", "retenue-source"],
  },
  {
    id: "payer-par-traite",
    group: "supplier", topic: "payments",
    title: "Je paie un fournisseur par traite",
    asks: ["payer un fournisseur par traite", "traite émise à échéance", "traite fournisseur comptabilité", "donner une traite à 90 jours", "honorer une traite"],
    keywords: "effet lettre de change echeance domiciliation debite approvisionner 403 emise",
    story: "Vous devez une facture à Fer et Aciers de Bizerte. Il accepte une traite à 90 jours, payable à votre banque.",
    answer: (v) => `Enregistrez la traite le jour où vous la signez : la facture est réglée, mais ${dt(v.amount)} DT sortiront de la banque à l'échéance. Ce jour-là, l'argent doit être sur le compte.`,
    inputs: [
      { key: "amount", label: "Montant de la traite", type: "amount", value: 3_600_000, fill: "amount" },
      { key: "days", label: "Délai, en jours", type: "choice", value: 90, options: [{ value: 30, label: "30 jours" }, { value: 60, label: "60 jours" }, { value: 90, label: "90 jours" }] },
    ],
    play: (v) => [
      { when: "Le 1er avril", title: "Vous signez la traite", by: "app", text: "Vous ne devez plus la facture, vous devez la traite. La banque ne bouge pas encore.", steps: ["Sur la facture, {{Régler}} ([[e]]), mode traite.", "Remplissez le numéro, votre banque et {{Échéance}}.", "S'il y a une retenue à la source, elle se compte à la date de la traite, pas à l'échéance."], open: payNow, entry: pay("Traite remise au fournisseur", { amount: v.amount, by: "draft" }) },
      { when: "Une dizaine de jours avant", title: "L'application vous prévient", tone: "warn", text: `Le tableau de bord annonce les chèques et traites à honorer. Vérifiez que ${dt(v.amount)} DT seront bien sur le compte, chèques de clients réellement encaissés compris.`, open: { to: "/payments/portfolio?tab=payable", label: "Ouvrir les effets émis", right: "payments.instruments.manage" } },
      { when: `${v.days} jours après`, title: "La banque la débite", by: "app", tone: "ok", steps: ["Quand le débit est sur votre relevé, {{Effets}}, onglet {{Effets émis}} : cochez-la, puis {{Débités}}."], open: { to: "/payments/portfolio?tab=payable", label: "Marquer la traite débitée", right: "payments.instruments.manage" }, entry: debited("Traite débitée", v.amount) },
    ],
    whatIf: [
      { q: "Je n'aurai pas l'argent à l'échéance", a: "Appelez le fournisseur **avant** le jour dit, pas après : il peut accepter de remplacer la traite par une autre, plus loin. Annulez alors l'ancien règlement et enregistrez la nouvelle traite. Une traite impayée abîme votre nom auprès de lui et de la banque." },
      { q: "La banque l'a rejetée", a: "Dans {{Effets émis}}, marquez-la {{Impayés}} avec le motif. La facture redevient due et vous devez régler autrement." },
      { q: "Il préfère un chèque daté de plus tard", case: "cheque-post-date" },
      { q: "J'ai plusieurs traites le même mois", case: "manque-de-tresorerie" },
    ],
    traps: ["Signer des traites qui tombent toutes le même jour, sur la foi de chèques de clients pas encore encaissés.", "Oublier de la marquer débitée : votre banque et l'application ne disent plus la même chose."],
    articles: ["cheques-et-traites", "payer-fournisseur"],
    signals: ["payments.instruments.supplier"],
  },
  {
    id: "cheque-post-date",
    group: "supplier", topic: "payments",
    title: "On me demande un chèque daté de plus tard",
    asks: ["chèque post daté", "chèque antidaté", "donner un chèque de garantie au fournisseur", "chèque à encaisser plus tard", "payer fournisseur avec plusieurs chèques datés"],
    keywords: "antidate postdate garantie facilite echelonne loi 2024-41 tunicheque presentation vue date",
    story: "Un fournisseur de Ksar Hellal vous propose trois mois de délai, contre un chèque daté de juin. « Je ne le mettrai pas avant. »",
    answer: (v) => `Évitez : un chèque se paie dès qu'il est présenté, même si sa date n'est pas arrivée. Il peut donc prendre ces ${dt(v.amount)} DT demain. Pour payer plus tard, proposez une **traite**, faite pour cela.`,
    inputs: [
      { key: "amount", label: "Montant du chèque", type: "amount", value: 2_800_000, fill: "amount" },
      { key: "early", label: "Le fournisseur le présente", type: "choice", value: 1, options: [{ value: 1, label: "Avant la date" }, { value: 0, label: "À la date écrite" }] },
    ],
    play: (v) => [
      { when: "Le 10 mars", title: "Vous avez déjà donné le chèque", by: "app", tone: "warn", text: "Une date fausse sur un chèque est punie par la loi. L'application suit quand même l'engagement, pour que vous ne l'oubliiez pas.", steps: ["Enregistrez-le avec sa date dans {{Échéance}} : il attend dans {{Effets émis}}, la banque n'est pas encore débitée."], open: payNow, entry: pay("Chèque à échéance remis", { amount: v.amount, by: "check", later: true }) },
      v.early
        ? { when: "Le 2 avril", title: "Il le présente sans attendre", by: "app", tone: "warn", text: `La banque doit payer. Si le compte n'a pas ${dt(v.amount)} DT, c'est un chèque sans provision, même si la date écrite est en juin.`, steps: ["Marquez-le {{Débités}} dans {{Effets émis}}, à la date du relevé."], open: { to: "/payments/portfolio?tab=payable", label: "Ouvrir les effets émis", right: "payments.instruments.manage" }, entry: debited("Chèque débité avant sa date", v.amount) }
        : { when: "Le 10 juin", title: "Il le présente à la date dite", by: "app", tone: "ok", steps: ["Marquez-le {{Débités}} dans {{Effets émis}}."], open: { to: "/payments/portfolio?tab=payable", label: "Ouvrir les effets émis", right: "payments.instruments.manage" }, entry: debited("Chèque débité", v.amount) },
      { when: "La prochaine fois", title: "Vous proposez une traite", text: "Elle dit le montant et la vraie date. Le fournisseur peut aussi la remettre à sa banque, et personne ne signe une date fausse." },
    ],
    whatIf: [
      { q: "Il attend bien la date", set: { early: 0 } },
      { q: "Comment payer par traite ?", case: "payer-par-traite" },
      { q: "C'est un client qui me donne un chèque daté de plus tard", a: "Le risque est le même dans l'autre sens : vous tenez un papier à la date fausse. Demandez une traite, ou un virement à chaque échéance. Si vous l'avez déjà, enregistrez-le avec son échéance." },
      { q: "Je n'ai pas d'argent avant juin", case: "manque-de-tresorerie" },
    ],
    traps: ["Donner un chèque « de garantie » : pour la banque, c'est un chèque comme un autre.", "Le saisir sans échéance : l'application croit que l'argent est déjà parti."],
    confirm: "À voir avec votre banque ou un avocat : les sanctions et les délais exacts. Les règles des chèques ont changé le 2 février 2025 (loi n° 2024-41) et nous avons lu un commentaire d'avocat, pas le texte officiel.",
    articles: ["cheques-et-traites", "payer-fournisseur"],
    cases: ["payer-par-traite", "cheque-impaye"],
  },
  {
    id: "retenue-sur-fournisseur",
    group: "supplier", topic: "payments",
    title: "Je dois retenir une part du paiement d'un fournisseur",
    asks: ["retenue à la source fournisseur", "combien retenir sur un fournisseur", "retenue 1,5 % sur un achat", "faire un certificat de retenue au fournisseur", "payer un fournisseur avec retenue à la source"],
    keywords: "1% 1,5% seuil 1000 dinars certificat tej etat 432 net a payer",
    story: "Vous réglez une facture de Sanitaires du Golfe, à Gabès. Elle dépasse 1 000 DT : vous ne versez pas tout, une petite part va à l'État.",
    answer: (v) => {
      const total = purchaseTotal([{ ht: v.ht, vatBp: 1900 }], STAMP);
      const kept = total >= 1_000_000 ? part(total, v.rate) : 0;
      return kept ? `Sur ${dt(total)} DT, retenez ${dt(kept)} DT et versez ${dt(total - kept)} DT. La facture est réglée en entier : le reste, vous le devez à l'État, pas à lui.` : `Cette facture fait ${dt(total)} DT : sous 1 000 DT TTC, un achat se paie en entier, sans retenue.`;
    },
    inputs: [{ key: "ht", label: "Facture, hors taxes", type: "amount", value: 5_000_000, fill: "amount" }, WITHHELD],
    play: (v) => {
      const bill = [{ ht: v.ht, vatBp: 1900 }], total = purchaseTotal(bill, STAMP);
      const kept = total >= 1_000_000 ? part(total, v.rate) : 0;
      return [
        { when: "Le 3 juillet", title: "Vous recevez la facture", by: "app", text: "Rien à retenir à ce moment : la retenue naît quand vous payez.", open: bills, entry: purchase("Facture fournisseur", bill, STAMP) },
        { when: "Le 31 juillet", title: "Vous payez", by: "app", steps: ["Sur la facture, {{Régler}} ([[e]]).", kept ? "L'application propose {{Retenir à la source}}. Vérifiez le {{Taux}}. Pour ne plus y penser, fixez {{Retenue à la source habituelle}} dans la fiche du fournisseur." : "Sous 1 000 DT, l'application ne propose pas de retenue.", kept ? `Virez ${dt(total - kept)} DT, pas ${dt(total)} DT.` : `Virez ${dt(total)} DT.`], open: bills, entry: pay("Règlement du fournisseur", { amount: total - kept, by: "transfer", withheld: kept }) },
        ...(kept ? [
          { when: "En août", title: "Vous faites le certificat", steps: ["Préparez le fichier du mois dans {{Certificats TEJ}} et déposez-le sur la plateforme, avant la fin du mois qui suit le paiement.", "Il manque une adresse ou un matricule ? L'application dit quoi compléter dans la fiche."], text: "Avec le certificat, le fournisseur déduit cette somme de son propre impôt. C'est pourquoi il vous le réclamera.", open: { to: "/accounting/tej", label: "Ouvrir les certificats TEJ", right: "accounting.tej.file" } },
          { when: "Le 20 août au plus tard", title: "Vous versez la retenue à l'État", by: "app" as const, tone: "ok" as const, text: "Elle est dans la déclaration de juillet, avec la TVA. (Le 20 vaut pour une société qui déclare en ligne.)", steps: ["Une fois la déclaration déposée, {{Enregistrer le paiement}}."], open: { to: "/accounting/declarations", label: "Ouvrir les déclarations", right: "accounting.declaration.view" }, entry: { ...free("Retenue versée avec la déclaration", [[A.withheldByUs, kept], [A.bank, -kept]]), journal: "BQ" } },
        ] : []),
      ];
    },
    whatIf: [
      { q: "Son bénéfice est imposé à 20 %", set: { rate: 100 } },
      { q: "Je paie en deux fois, 800 DT à chaque fois", a: "Le seuil regarde aussi la facture : si elle atteint 1 000 DT TTC, chaque paiement porte sa retenue, même petit. Cochez {{Retenir à la source}} vous-même si besoin." },
      { q: "J'ai oublié de retenir", case: "retenue-oubliee" },
      { q: "Ce sont des honoraires ou un loyer", a: "Le taux est différent : 3 % pour les honoraires d'une société ou d'une personne au régime réel, 10 % pour les autres et pour les loyers. Choisissez le bon {{Taux}}, sans seuil de 1 000 DT." },
      { q: "Il refuse la retenue", a: "Ce n'est pas un choix : si vous ne la faites pas, c'est vous qui payez l'amende. Montrez-lui le certificat, il ne perd rien." },
    ],
    traps: ["Verser la facture entière puis retenir « la prochaine fois ».", "Retenir sur une facture STEG, d'eau, de téléphone ou d'assurance : il n'y a pas de retenue sur ces paiements."],
    confirm: "À voir avec votre expert-comptable : le taux de chaque fournisseur, et si le timbre entre dans la base. Ici il y est ; cela se règle dans les paramètres.",
    sources: ["Code de l'IRPP et de l'IS, art. 52-I-a et 52-I-g"],
    articles: ["retenue-source", "payer-fournisseur", "fichier-tej"],
  },
  {
    id: "import-et-douane",
    group: "supplier", topic: "purchases",
    title: "J'importe de la marchandise et je paie la douane",
    asks: ["importation et douane", "facture fournisseur étranger", "tva payée à la douane", "droits de douane comptabilité", "diwana enregistrer import"],
    keywords: "import etranger euro devise transitaire quittance dedouanement conteneur avance 10% droits",
    story: "Vous achetez des perceuses à un fabricant turc. Au port de Radès, la douane demande des droits, la TVA et une avance sur l'impôt avant de vous rendre le conteneur.",
    answer: (v) => `Trois choses à séparer. Les droits (${dt(part(v.value, v.duty))} DT) font partie du **coût**. La TVA (${dt(customsVat(v))} DT) se **récupère**, avec la quittance. L'avance de 10 %${v.adv ? ` (${dt(customsAdvance(v))} DT)` : ", si vos produits y sont soumis,"} se **déduit de l'impôt** de l'année.`,
    inputs: [
      { key: "value", label: "Valeur en douane, en dinars", type: "amount", value: 20_000_000, fill: "amount" },
      { key: "duty", label: "Droits de douane, selon le produit", type: "rate", value: 2000, fill: "rate" },
      { key: "adv", label: "Produits de consommation : avance de 10 %", type: "check", value: 1 },
    ],
    play: (v) => {
      const duty = part(v.value, v.duty), vat = customsVat(v), adv = customsAdvance(v);
      return [
        { when: "Le 5 février", title: "Vous saisissez la facture étrangère", by: "app", text: "L'application ne gère pas les devises : tout se saisit en dinars.", steps: ["Dans Achats, une {{Facture fournisseur}} au nom du fabricant, en dinars au cours du jour. TVA à 0 %.", "Décochez le timbre fiscal."], open: { to: "/purchases/new/factures", label: "Nouvelle facture fournisseur", right: "purchases.invoice.edit" }, entry: purchase("Facture du fabricant", [{ ht: v.value, vatBp: 0 }]) },
        { when: "Le 20 février", title: "Vous payez la douane", by: "accountant", text: `En tout ${dt(duty + vat + adv)} DT. Aucun écran de l'application ne fait cette écriture toute seule : c'est une {{Écriture libre}}, à faire d'après la quittance, avec votre comptable.`, steps: ["Recopiez les montants **de la quittance**, pas ceux d'ici : la douane peut ajouter d'autres taxes."], open: { to: "/ledger/entries", label: "Ouvrir les écritures", right: "ledger.entries.edit" }, entry: { ...free("Quittance de douane", [[A.purchasesGoods, duty, "Droits de douane"], [A.vatDeductible, vat, "TVA payée à la douane"], [A.instalments, adv, "Avance sur l'impôt"], [A.bank, -(duty + vat + adv)]]), journal: "BQ" } },
        { when: "Le même jour", title: "La marchandise entre en stock", tone: "warn", text: "Le coût moyen ne connaît que le prix du fabricant : ni les droits, ni le fret. L'application ne sait pas les ajouter au coût d'un article.", steps: [`Comptez-les dans votre prix de vente : ici, ajoutez au moins ${v.value ? (100 * duty / v.value).toFixed(1).replace(".", ",") : "0"} % au coût, en plus de votre marge.`, "L'avertissement de vente à perte se base sur ce coût trop bas : ne vous y fiez pas pour ces articles."], open: { to: "/products", label: "Ouvrir les articles", right: "products.items.edit" } },
        { when: "En mars", title: "Vous récupérez la TVA", tone: "ok", steps: [`Dans la déclaration de février, {{TVA sur les achats hors application}}, ligne {{Marchandises importées}} : ${dt(v.value + duty)} DT et ${dt(vat)} DT de TVA.`, "Gardez la quittance de douane : c'est elle qui donne droit à la déduction, pas la facture étrangère."], open: { to: "/accounting/declarations", label: "Ouvrir les déclarations", right: "accounting.declaration.view" } },
      ];
    },
    whatIf: [
      { q: "Mes produits ne sont pas soumis à l'avance", set: { adv: 0 } },
      { q: "C'est mon transitaire qui a tout payé", a: "Demandez-lui la quittance au nom de votre société. Seuls ses honoraires et leur TVA se saisissent comme sa facture ; les droits et la TVA de la douane suivent la quittance. Ce que vous lui remboursez n'est pas une dépense de plus." },
      { q: "L'euro a changé entre la facture et le paiement", a: "Vous payez un peu plus ou un peu moins de dinars que prévu. La différence est une perte ou un gain de change (comptes 655 et 756) : votre comptable la passe en {{Écriture libre}}." },
      { q: "J'ai aussi payé un transporteur", case: "frais-de-transport-sur-achat" },
    ],
    traps: ["Saisir la quittance dans Achats **et** en écriture : la TVA serait déduite deux fois.", "Fixer le prix de vente sur le prix du fabricant, sans les droits ni le fret.", "Oublier l'avance de 10 % à la fin de l'année : c'est de l'impôt déjà payé."],
    confirm: "À voir avec votre expert-comptable et votre transitaire : le taux des droits, le FODEC et les autres taxes de la quittance, la liste des produits soumis à l'avance, et la valeur du stock importé en fin d'année, droits et fret compris.",
    sources: ["Code de la TVA, art. 6-II et 9-I-2-b", "Code de l'IRPP et de l'IS, art. 51 ter (avance de 10 %, portée à 15 % si vos déclarations ou impôts sont en retard)"],
    articles: ["facture-fournisseur", "declaration-mensuelle", "ecritures"],
  },
  {
    id: "ristourne-fournisseur",
    group: "supplier", topic: "purchases",
    title: "Mon fournisseur m'accorde une ristourne",
    asks: ["ristourne fournisseur", "remise de fin d'année du fournisseur", "le fournisseur me donne un avoir pour mes achats", "bonus sur achats fournisseur", "rabais obtenu d'un fournisseur"],
    keywords: "remise avoir annuel objectif chiffre 609 rfa prime volume",
    story: "Vous avez beaucoup acheté cette année à Outillage de Ben Arous. En décembre, il vous accorde une ristourne sur vos achats et envoie un avoir.",
    answer: (v) => `Saisissez son avoir : ${dt(part(v.bought, v.rate))} DT hors taxes, et la TVA avec. Votre dette baisse, vos achats coûtent moins. Le stock ne bouge pas.`,
    inputs: [
      { key: "bought", label: "Achats de l'année, hors taxes", type: "amount", value: 60_000_000, fill: "amount" },
      { key: "rate", label: "Ristourne", type: "rate", value: 300, fill: "rate" },
    ],
    play: (v) => {
      const back = part(v.bought, v.rate), credit = [{ ht: back, vatBp: 1900 }];
      return [
        { when: "Le 10 décembre", title: "Vous vérifiez le calcul", text: `Comparez le total qu'il annonce avec vos achats de l'année chez lui. Sur ${dt(v.bought)} DT, la ristourne est de ${dt(back)} DT hors taxes.`, steps: ["Dans {{Factures fournisseurs}}, cherchez son nom et l'année : le total est en bas de la liste. N'oubliez pas d'enlever les avoirs."], open: bills },
        ...(back ? [{ when: "Le 20 décembre", title: "Son avoir arrive", by: "app" as const, text: "Il porte sur beaucoup de factures : faites un avoir à part, avec une ligne libre.", steps: ["Nouvel avoir fournisseur, une ligne « Ristourne de l'année » ([[shift+enter]] pour une ligne libre), avec le montant et le taux de TVA du papier.", "Décochez {{Retour de marchandise}} : rien ne repart.", "L'accueil comptable vous demandera de confirmer le compte : gardez 607, ou prenez 609 (rabais obtenus)."], open: { to: "/purchases/new/avoirs", label: "Nouvel avoir fournisseur", right: "purchases.credit_note.edit" }, entry: purchaseCredit("Ristourne de l'année", credit) },
        { when: "En janvier", title: "Vous l'utilisez", tone: "ok" as const, steps: [`Sur la prochaine facture de ce fournisseur, {{Utiliser l'avoir}} ([[i]]) : ${dt(purchaseTotal(credit))} DT de moins à payer.`, "Il vous verse plutôt l'argent ? Ouvrez l'avoir et enregistrez le remboursement."], open: bills }] : []),
      ];
    },
    whatIf: [
      { q: "Il me donne de la marchandise gratuite à la place", a: "Recevez-la avec un prix de 0 : l'application prévient et ne change pas le coût moyen. Vous gagnez la totalité à la vente." },
      { q: "L'avoir arrive en janvier, pour l'année passée", a: "La ristourne appartient à l'année des achats. Demandez à votre comptable s'il faut l'ajouter aux comptes de décembre : l'application ne trouve pas ce cas toute seule." },
      { q: "C'est moi qui accorde la ristourne à un client", case: "remise-de-fin-d-annee" },
    ],
    traps: ["La compter avant d'avoir le papier : une promesse du commercial n'est pas un avoir.", "Oublier sa TVA : vous aviez déduit celle des achats, une partie est à rendre."],
    confirm: "À voir avec votre expert-comptable : le compte (607 ou 609), et l'effet sur la valeur du stock qui reste. Un avoir en ligne libre ne change pas le coût moyen.",
    articles: ["avoir-fournisseur"],
  },
  {
    id: "fournisseur-sans-matricule",
    group: "supplier", topic: "purchases",
    title: "Mon fournisseur n'a pas de matricule fiscal",
    asks: ["fournisseur sans matricule", "acheter à une personne sans patente", "achat à un particulier sans facture", "fournisseur ne veut pas donner de facture", "artisan sans matricule fiscal"],
    keywords: "particulier artisan cin patente non assujetti tva non recuperable sans facture preuve forfaitaire",
    story: "Un artisan de Kairouan vous vend des paniers à revendre. Il n'a pas de matricule fiscal et vous donne un simple reçu.",
    answer: (v) => `Vous pouvez acheter, mais pas récupérer de TVA : les ${dt(v.amount)} DT sont votre coût, en entier. Gardez une preuve avec son nom, sa CIN et sa signature.`,
    inputs: [
      { key: "amount", label: "Prix payé", type: "amount", value: 1_300_000, fill: "amount" },
    ],
    play: (v) => {
      const kept = v.amount >= 1_000_000 ? part(v.amount, 150) : 0;
      return [
        { when: "Le 8 mars", title: "Vous créez sa fiche", steps: ["Nouveau fournisseur : nom, adresse, et sa CIN avec sa date de naissance, puisqu'il n'a pas de matricule. TEJ les demande s'il y a une retenue."], open: { to: "/suppliers/new", label: "Nouveau fournisseur", right: "products.suppliers.manage" } },
        { when: "Le même jour", title: "Vous saisissez l'achat", by: "app", text: "Le prix entier devient le coût de la marchandise.", steps: ["Une {{Facture fournisseur}}, TVA à 0 % sur chaque ligne. Décochez le timbre fiscal.", "Mettez le numéro du reçu. Pas de numéro ? Donnez-en un vous-même et écrivez-le sur le papier."], open: { to: "/purchases/new/factures", label: "Nouvelle facture fournisseur", right: "purchases.invoice.edit" }, entry: purchase("Achat à l'artisan", [{ ht: v.amount, vatBp: 0 }]) },
        { when: "Le 10 mars", title: "Vous le payez", by: "app", tone: "ok", text: kept ? `L'achat atteint 1 000 DT : retenez 1,5 %, soit ${dt(kept)} DT. Il reçoit ${dt(v.amount - kept)} DT.` : "Sous 1 000 DT, pas de retenue sur un achat.", steps: ["Payez par virement ou chèque plutôt qu'en espèces : c'est une preuve de plus."], open: payNow, entry: pay("Règlement de l'artisan", { amount: v.amount - kept, by: "transfer", withheld: kept }) },
      ];
    },
    whatIf: [
      { q: "Il a écrit de la TVA sur son papier", a: "Sans matricule fiscal, cette TVA ne se déduit pas. Saisissez le total payé à 0 %, et demandez-lui pourquoi il la compte." },
      { q: "C'est un auto-entrepreneur", a: "Il a un identifiant : demandez-le. Depuis le 1er janvier 2027, il n'y a plus de retenue à la source sur les paiements aux auto-entrepreneurs." },
      { q: "Il ne veut rien signer du tout", case: "depense-sans-facture" },
      { q: "Il fait partie de mes gros fournisseurs", a: "Comparez son prix à celui d'un fournisseur avec facture, **hors taxes** : 119 DT avec facture vous coûtent 100 DT, parce que la TVA revient. Chez lui, 110 DT coûtent 110 DT." },
    ],
    traps: ["Mettre la TVA « pour la récupérer » : en cas de contrôle, elle est à rendre, avec des pénalités.", "Acheter sans aucun papier : la dépense elle-même peut être refusée."],
    confirm: "À voir avec votre expert-comptable : la preuve acceptée pour ce type d'achat, et le taux de retenue de cette personne.",
    sources: ["Code de la TVA, art. 9-I-2 et 18", "Code de l'IRPP et de l'IS, art. 52-I-g"],
    articles: ["creer-fournisseur", "retenue-source"],
  },
  {
    id: "frais-de-transport-sur-achat",
    group: "supplier", topic: "purchases",
    title: "J'ai payé le transport de mes achats",
    asks: ["frais de transport sur achat", "facture du transporteur pour mes achats", "ajouter le transport au coût de l'article", "frais de livraison fournisseur", "coût de revient avec transport"],
    keywords: "port fret camion livraison cout moyen revient 624 repartir approche",
    story: "Un transporteur de Sfax vous amène 200 sacs de colle. Il envoie sa propre facture. Le sac ne vous coûte donc pas seulement le prix du fournisseur.",
    answer: (v) => v.same
      ? "Le transport est sur la facture du fournisseur, au même taux de TVA : répartissez-le dans le prix des articles. Le coût moyen sera juste."
      : `Saisissez la facture du transporteur à part : c'est une dépense. L'application ne l'ajoute **pas** au coût moyen. Retenez vous-même que chaque pièce coûte ${dt(per(v))} DT de plus.`,
    inputs: [
      { key: "freight", label: "Transport, hors taxes", type: "amount", value: 300_000, fill: "amount" },
      { key: "goods", label: "Marchandise, hors taxes", type: "amount", value: 3_000_000 },
      { key: "qty", label: "Pièces reçues", type: "count", value: 200 },
      { key: "same", label: "Le transport est facturé", type: "choice", value: 0, options: [{ value: 0, label: "Par un transporteur" }, { value: 1, label: "Par le fournisseur" }] },
    ],
    play: (v) => {
      const unit = v.qty ? Math.round(v.goods / v.qty) : 0;
      const sell = { when: "Le lendemain", title: "Vous fixez le prix de vente", tone: "ok" as const, text: `Le vrai coût d'une pièce : ${dt(unit)} + ${dt(per(v))} = ${dt(unit + per(v))} DT.`, steps: v.same ? ["Ouvrez l'article, {{Prix de vente}} : {{Coût + %}} part déjà du coût complet."] : [`Dans {{Coût + %}}, ajoutez ${v.goods ? (100 * v.freight / v.goods).toFixed(1).replace(".", ",") : "0"} points à votre pourcentage habituel pour couvrir le transport.`], open: { to: "/products", label: "Ouvrir les articles", right: "products.items.edit" } };
      return v.same ? [
        { when: "Le 14 mai", title: "Vous saisissez une seule facture", by: "app", stock: v.qty, text: "Le total doit rester celui du papier, au millime près.", steps: [`Augmentez le prix de chaque pièce de ${dt(per(v))} DT, au lieu d'ajouter une ligne de transport.`, "Gardez une note sur la facture, pour comprendre plus tard pourquoi le prix diffère du papier.", "L'application signale que le prix facturé n'est pas celui reçu : c'est voulu."], open: bills, entry: purchase("Facture, transport compris", [{ ht: v.goods + v.freight, vatBp: 1900 }], STAMP) },
        sell,
      ] : [
        { when: "Le 14 mai", title: "La marchandise arrive", by: "app", stock: v.qty, entry: purchase("Facture de la marchandise", [{ ht: v.goods, vatBp: 1900 }], STAMP), open: receipts },
        { when: "Le 16 mai", title: "Le transporteur envoie sa facture", by: "app", text: "Le transport de marchandises est souvent à 7 % de TVA : recopiez le taux du papier.", steps: ["Une {{Facture fournisseur}} au nom du transporteur, avec une ligne libre ([[shift+enter]]) « Transport ». Le compte est trouvé d'après ce mot."], open: { to: "/purchases/new/factures", label: "Nouvelle facture fournisseur", right: "purchases.invoice.edit" }, entry: purchase("Facture du transporteur", [{ ht: v.freight, vatBp: 700, account: "624" }], STAMP) },
        sell,
      ];
    },
    whatIf: [
      { q: "C'est mon fournisseur qui facture le transport", set: { same: 1 } },
      { q: "Il l'a mis sur sa facture, avec un autre taux de TVA", a: "Ne le mélangez pas aux articles : la TVA serait fausse. Laissez une ligne de transport à son taux, et comptez-le vous-même dans votre prix de vente." },
      { q: "Je paie le camion en espèces, sans facture", case: "depense-sans-facture" },
      { q: "C'est mon propre camion", case: "carburant" },
    ],
    traps: ["Vendre avec une marge calculée sans le transport : sur un produit lourd et bon marché, elle disparaît.", "Mettre le transport en article « stocké » : il apparaîtrait dans votre stock."],
    confirm: "À voir avec votre expert-comptable : en fin d'année, la part du transport qui revient au stock restant. Vous pouvez corriger {{Valeur du stock}} dans la clôture.",
    articles: ["facture-fournisseur", "creer-article"],
  },
];

/** Half old, half new: the stock on hand and as much received. */
function average(v: Record<string, number>) {
  return v.have ? Math.round((v.old + v.next) / 2) : v.next;
}
function per(v: Record<string, number>) {
  return v.qty ? Math.round(v.freight / v.qty) : 0;
}
/** The TVA at customs is counted on the value and the duties. */
function customsVat(v: Record<string, number>) {
  return part(v.value + part(v.value, v.duty), 1900);
}
function customsAdvance(v: Record<string, number>) {
  return v.adv ? part(v.value + part(v.value, v.duty) + customsVat(v), 1000) : 0;
}
