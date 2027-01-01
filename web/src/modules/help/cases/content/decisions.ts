import { formatAmount as dt, formatRate } from "@app/shared";
import { ACCOUNTS as A, collect, entry, filed, part, pay, purchase, purchaseTotal, sale, saleTotal } from "../book";
import type { Case } from "../types";

const goods = (ht: number, vatBp = 1900) => [{ ht, vatBp }];
const stock = (ht: number) => [{ ht, vatBp: 1900, account: A.purchasesGoods }];
/** To the dinar: an estimate that shows millimes looks more certain than it is. */
const about = (n: number) => dt(Math.round(n / 1000) * 1000);
const times = (n: number) => n.toLocaleString("fr-FR", { maximumFractionDigits: 1 });

export const DECISIONS: Case[] = [
  {
    id: "accorder-un-delai",
    group: "decision", topic: "payments",
    title: "Un client me demande plus de temps pour payer",
    asks: ["accorder un délai de paiement", "client demande 60 jours", "combien coûte un délai de paiement", "vendre à crédit à un client", "payer à 90 jours", "donner plus de temps pour payer"],
    keywords: "delai credit jours echeance tresorerie decouvert cout financement 30 60 90 conditions",
    story: "Le Restaurant La Marsa Plage vous achète chaque mois et paie à la livraison. Il veut maintenant payer plus tard. Il laisse entendre qu'un concurrent accepte.",
    answer: (v) => {
      const month = saleTotal(goods(v.month), 0);
      const out = Math.round((month * v.days) / 30);
      const cost = part(out, v.rate);
      return `Il vous manquera en permanence environ ${about(out)} DT, tant qu'il sera client à ce délai. Si la banque vous les prête à ${formatRate(v.rate)}, cela coûte ${about(cost)} DT par an. ${v.margin ? `Il faudrait lui vendre ${about((cost * 10_000) / v.margin)} DT de plus par an pour y gagner.` : ""}`;
    },
    inputs: [
      { key: "month", label: "Il vous achète par mois, hors taxes", type: "amount", value: 5_000_000, fill: "amount" },
      { key: "days", label: "Délai demandé", type: "choice", value: 60, options: [30, 45, 60, 90].map((n) => ({ value: n, label: `${n} jours` })) },
      { key: "margin", label: "Votre marge sur ses achats", type: "rate", value: 2000 },
      { key: "rate", label: "Taux de votre découvert, par an", type: "rate", value: 1200, fill: "rate" },
    ],
    play: (v) => {
      const total = saleTotal(goods(v.month));
      const vat = part(v.month, 1900);
      const out = Math.round((saleTotal(goods(v.month), 0) * v.days) / 30);
      const mine = v.month - part(v.month, v.margin);
      return [
        {
          when: "Avant de répondre", title: "Vous regardez comment il paie",
          steps: ["Son relevé de compte montre s'il a respecté ses échéances jusqu'ici.", `À ${v.days} jours, il vous devra jusqu'à ${about(out)} DT : pourriez-vous perdre cette somme sans danger ?`],
          open: { to: "/payments/balances/clients", label: "Ouvrir les soldes clients", right: "payments.customer.view" },
        },
        {
          when: "Le 1er mars", title: "Première vente au nouveau délai", by: "app",
          text: `La marchandise part, l'argent non. Elle vous a coûté environ ${about(mine)} DT, que votre fournisseur vous réclame peut-être déjà.`,
          entry: sale("Facture La Marsa Plage", goods(v.month)),
        },
        {
          when: "Le 20 avril", title: v.days > 50 ? "Vous payez la TVA avant d'être payé" : "Vous payez la TVA, et il vient juste de payer", tone: v.days > 50 ? "warn" : undefined,
          text: `La TVA de la facture, ${dt(vat)} DT, part avec la déclaration de mars, moins celle de vos achats. ${v.days > 50 ? `Le client, lui, ne paiera qu'à ${v.days} jours.` : ""}`,
        },
        { when: `À ${v.days} jours`, title: "Il paie", by: "app", text: "Entre-temps, d'autres factures sont parties. Le trou ne se referme pas : il reste le même chaque mois.", entry: collect("Encaissement, virement", { amount: total, by: "transfer" }) },
        {
          when: "Si vous dites oui", title: "Vous mettez une limite", tone: "ok",
          steps: [`Dans sa fiche : {{Délai de paiement}} ${v.days} jours, et {{Plafond de crédit}} autour de ${about(out)} DT. Chaque facture aura la bonne échéance.`, "Écrivez-lui les conditions, et ce qui se passe s'il paie en retard.", "Essayez d'obtenir quelque chose en échange : une traite, un volume, un prix."],
          open: { to: "/customers", label: "Ouvrir les clients", right: "sales.customers.manage" },
        },
      ];
    },
    whatIf: [
      { q: "Et à 30 jours seulement ?", set: { days: 30 } },
      { q: "Je n'ai pas de découvert, j'ai l'argent", a: "Il ne vous coûte pas d'intérêts, mais il dort chez votre client. Demandez-vous ce qu'il rapporterait dans votre stock, ou en payant un fournisseur comptant contre une remise." },
      { q: "Mes fournisseurs me donnent aussi 60 jours", a: "Alors ils financent une bonne partie du trou, sauf votre marge et la TVA. Le risque que le client ne paie pas reste entier." },
      { q: "Il veut plutôt une remise pour payer comptant", a: "Comparez le coût du délai avec la remise.", case: "faire-une-remise" },
      { q: "Je suis déjà juste en trésorerie", case: "manque-de-tresorerie" },
    ],
    traps: ["Accorder le délai pour une facture, et découvrir qu'il vaut pour toujours.", "Regarder seulement la marge : une vente rentable peut vous mettre à découvert."],
    articles: ["creer-client", "plafond-credit", "suivre-les-impayes"],
    cases: ["client-depasse-plafond", "client-paie-en-plusieurs-fois", "agios-et-decouvert"],
  },
  {
    id: "faire-une-remise",
    group: "decision", topic: "sales",
    title: "Est-ce que je peux baisser mon prix ?",
    asks: ["faire une remise à un client", "baisser mes prix", "combien vendre en plus pour compenser une remise", "accorder 10 % de remise", "est-ce rentable de faire une promotion", "remise commerciale marge"],
    keywords: "remise rabais promotion marge benefice volume rentable negociation prix baisse pourcentage solde",
    story: "Un client vous demande une remise « pour faire plus de volume ». La question n'est pas ce que vous perdez par pièce, mais combien il faudra vendre en plus.",
    answer: (v) => {
      const left = v.margin - v.discount;
      if (left <= 0) return `Non : une remise de ${formatRate(v.discount)} mange toute votre marge de ${formatRate(v.margin)}. Vendre plus ne fera ${left ? "que creuser la perte" : "rien gagner"}.`;
      return `Avec ${formatRate(v.margin)} de marge, ${formatRate(v.discount)} de remise vous obligent à vendre **${times((100 * v.discount) / left)} % de plus** pour gagner la même chose. Au même volume, vous perdez ${dt(part(v.month, v.discount))} DT par mois.`;
    },
    inputs: [
      { key: "month", label: "Vos ventes par mois, hors taxes", type: "amount", value: 4_000_000, fill: "amount" },
      { key: "margin", label: "Votre marge sur le prix de vente", type: "rate", value: 2500 },
      { key: "discount", label: "Remise demandée", type: "rate", value: 1000, fill: "rate" },
    ],
    play: (v) => {
      const cost = v.month - part(v.month, v.margin);
      const now = v.month - cost;
      const net = v.month - part(v.month, v.discount);
      const after = net - cost;
      const left = v.margin - v.discount;
      const need = left > 0 ? Math.round((net * v.margin) / left) : 0;
      return [
        {
          when: "Aujourd'hui", title: `Vous gagnez ${dt(now)} DT par mois`,
          text: `Vous vendez pour ${dt(v.month)} DT une marchandise qui vous coûte ${dt(cost)} DT. Attention : la marge se compte ici sur le prix de **vente**. Acheté 75, vendu 100, c'est 25 %.`,
          open: { to: "/products", label: "Voir mes articles et leurs coûts", right: "products.items.view" },
        },
        {
          when: "Avec la remise, au même volume", title: after > 0 ? `Il vous reste ${dt(after)} DT` : after ? `Vous perdez ${dt(-after)} DT par mois` : "Vous ne gagnez plus rien", tone: "warn", by: "app",
          text: "La remise vient entièrement de votre poche : le coût de la marchandise, lui, n'a pas baissé.",
          entry: sale(`Ventes du mois, remise ${formatRate(v.discount)}`, goods(net)),
        },
        {
          when: "Pour gagner autant qu'avant", title: left > 0 ? `Il faut vendre pour ${about(need)} DT` : "Aucun volume ne suffit", tone: left > 0 ? undefined : "warn",
          text: left > 0
            ? `C'est ${times(v.margin / left)} fois les quantités d'aujourd'hui, à acheter, à stocker et à livrer. Le client peut-il vraiment en prendre autant ?`
            : "Chaque pièce vendue coûte autant ou plus qu'elle ne rapporte.",
        },
        {
          when: "Si vous dites oui", title: "Vous la limitez", tone: "ok",
          steps: ["Pour une seule vente : la colonne {{Remise}} de la ligne.", "Pour une période : un prix avec une date de fin dans la fiche de l'article. Il s'arrête tout seul.", "Pour récompenser le volume : un prix par quantité dans la liste de prix. Il n'a la remise que s'il achète vraiment plus.", "Évitez la {{Remise habituelle}} de sa fiche au début : elle s'applique à tout, pour toujours."],
          open: { to: "/sales/new/devis", label: "Faire un devis", right: "sales.quote.edit" },
        },
      ];
    },
    whatIf: [
      { q: "Et si je ne donne que 5 % ?", set: { discount: 500 } },
      { q: "Et si ma marge est de 40 % ?", set: { margin: 4000 } },
      { q: "Je donne la remise à la fin de l'année, s'il a vraiment acheté", case: "remise-de-fin-d-annee" },
      { q: "C'est pour vider un stock qui ne part pas", a: "Le calcul change : la marchandise est déjà payée, et elle perd de la valeur.", case: "stock-qui-dort" },
    ],
    traps: ["Confondre la marge sur le prix d'achat et sur le prix de vente : 33 % sur l'achat font 25 % sur la vente.", "Oublier que les autres clients finiront par connaître le prix."],
    articles: ["prix-et-remises", "listes-de-prix"],
    cases: ["vendre-a-perte", "accorder-un-delai", "remise-de-fin-d-annee"],
  },
  {
    id: "vendre-a-perte",
    group: "decision", topic: "sales",
    title: "Vendre moins cher que ce que j'ai payé",
    asks: ["vendre à perte", "vendre en dessous du prix d'achat", "vente à perte bloquée", "brader un article", "liquider de la marchandise", "marge négative"],
    keywords: "perte cout revient brader destockage liquidation prix achat interdit marge article sous son cout",
    story: "Il vous reste un lot de radiateurs achetés trop cher. Un client vous en propose un prix plus bas que votre prix d'achat. L'application bloque la vente.",
    answer: (v) => {
      const gap = v.cost - v.price;
      if (gap <= 0) return `Ce n'est pas une vente à perte : vous gagnez ${dt(-gap * v.n)} DT sur les ${v.n} pièces.`;
      return `Vous perdez ${dt(gap * v.n)} DT, mais vous récupérez ${dt(v.price * v.n)} DT bloqués dans le dépôt. Attention : la loi **interdit** de revendre à perte, sauf quelques cas comme les invendus, les périssables ou les soldes réglementaires.`;
    },
    inputs: [
      { key: "cost", label: "Une pièce vous a coûté, hors taxes", type: "amount", value: 210_000, fill: "amount" },
      { key: "price", label: "Le client propose, hors taxes", type: "amount", value: 170_000, fill: "amount2" },
      { key: "n", label: "Nombre de pièces", type: "count", value: 12 },
    ],
    play: (v) => {
      const got = v.price * v.n;
      const gap = (v.cost - v.price) * v.n;
      return [
        {
          when: "Avant de décider", title: "Vous vérifiez le coût",
          text: "L'application compare le prix au coût moyen de votre stock. Une erreur sur une réception peut le fausser : regardez la dernière facture du fournisseur.",
          steps: ["Laissez la souris sur le triangle orange de la ligne : il montre la perte.", "Le prix du fournisseur a baissé depuis ? Alors c'est le **nouveau** prix d'achat qui compte pour la loi."],
          open: { to: "/products", label: "Ouvrir les articles", right: "products.items.view" },
        },
        {
          when: "Si la loi le permet", title: gap > 0 ? `Vous vendez, avec ${dt(gap)} DT de perte` : "Vous vendez avec un bénéfice", tone: gap > 0 ? "warn" : "ok", by: "app", stock: -v.n,
          steps: gap > 0 ? ["Selon Paramètres → Contrôles, l'application avertit ou bloque. Une personne qui a le droit « Valider une vente sous le prix de revient » peut valider.", "Écrivez la raison dans {{Notes internes}} : « fin de série », « produit abîmé »…"] : ["Faites la facture comme d'habitude."],
          open: { to: "/sales/new/factures", label: "Nouvelle facture", right: "sales.invoice.edit" },
          text: "La TVA se calcule sur le prix réellement vendu.",
          entry: sale("Facture du lot", goods(got)),
        },
        { when: "Le même jour", title: "L'argent rentre", by: "app", entry: collect("Encaissement, virement", { amount: saleTotal(goods(got)), by: "transfer" }) },
        {
          when: "À la fin de l'année", title: gap > 0 ? "La perte apparaît dans le résultat" : "Le bénéfice apparaît dans le résultat",
          text: `L'écriture de vente montre ${dt(got)} DT de produit. Le coût, ${dt(v.cost * v.n)} DT, compte quand le stock est inventorié, le 31 décembre. Le tableau de bord, lui, vous montre la marge tout de suite.`,
          open: { to: "/", label: "Ouvrir le tableau de bord" },
        },
      ];
    },
    whatIf: [
      { q: "Et si je les garde ?", a: "Comptez la place, le risque de casse, et l'argent immobilisé. Si personne n'en a acheté depuis un an, le prix que vous espérez n'existe sans doute plus.", case: "stock-qui-dort" },
      { q: "Et si je les vends par lot avec un article rentable ?", a: "Dans un devis, regardez la marge de l'ensemble. Mais chaque ligne reste contrôlée : celle vendue sous son coût est signalée." },
      { q: "Je peux les rendre au fournisseur ?", a: "Demandez-lui d'abord : s'il accepte, un avoir fournisseur vous rend le prix d'achat et la TVA." },
      { q: "C'était une erreur de prix, la facture est partie", case: "client-conteste-le-prix" },
    ],
    traps: ["Mettre le contrôle sur « ne rien faire » pour passer une vente : les erreurs de prix passeront aussi, sans bruit.", "Annoncer une vente à perte : la publicité est interdite elle aussi."],
    confirm: "À voir avec votre conseil : si votre lot entre bien dans une exception. La loi compare au prix d'achat de la facture, remises déduites, **avec** les taxes et le transport.",
    sources: ["Loi 2015-36 sur la concurrence et les prix, art. 34 : revente à perte interdite, sauf périssables, cessation d'activité, prix de réapprovisionnement en baisse, soldes réglementaires et « rossignols »", "Même loi, art. 48 : amende de 500 à 30 000 DT"],
    articles: ["prix-et-remises", "controles"],
    cases: ["stock-qui-dort", "faire-une-remise"],
    signals: ["sales.margin"],
  },
  {
    id: "client-depasse-plafond",
    group: "decision", topic: "payments",
    title: "Un client dépasse son plafond et veut encore commander",
    asks: ["client dépasse son plafond", "plafond de crédit dépassé", "vente bloquée plafond client", "client doit déjà trop d'argent", "livrer un client qui doit déjà beaucoup", "augmenter le plafond d'un client"],
    keywords: "plafond credit encours depassement bloquer livrer dette solde cheques en attente risque",
    story: "L'entreprise Chaabane appelle : il lui faut de la marchandise ce matin. Elle vous doit déjà beaucoup, et un de ses chèques n'est pas encore encaissé.",
    answer: (v) => {
      const after = v.owed + v.paper + saleTotal(goods(v.ht));
      const over = after - v.limit;
      return over > 0
        ? `Avec cette commande, vous risquez ${dt(after)} DT chez ce client, soit ${dt(over)} DT de trop. Demandez-lui ${dt(over)} DT maintenant, par virement ou en espèces : c'est le prix de la livraison de ce matin.`
        : `Il reste sous son plafond, avec ${dt(after)} DT en tout. Vous pouvez livrer.`;
    },
    inputs: [
      { key: "limit", label: "Son plafond", type: "amount", value: 10_000_000, fixed: true },
      { key: "owed", label: "Il vous doit déjà", type: "amount", value: 8_500_000, fixed: true },
      { key: "paper", label: "Chèques pas encore encaissés", type: "amount", value: 1_200_000, fixed: true },
      { key: "ht", label: "Nouvelle commande, hors taxes", type: "amount", value: 2_000_000, fill: "amount" },
    ],
    play: (v) => {
      const order = saleTotal(goods(v.ht));
      const over = v.owed + v.paper + order - v.limit;
      const ask = Math.min(over, v.owed + order);
      return [
        {
          when: "À 8 h 30", title: "Vous lisez son compte avant de répondre",
          text: `Le plafond est comparé à tout ce qui est en jeu : ${dt(v.owed)} DT dus, ${dt(v.paper)} DT de chèques en attente, et cette commande, ${dt(order)} DT. Les livraisons pas encore facturées comptent aussi.`,
          steps: ["Ces chiffres sont sous le nom du client, dans le devis ou la facture.", "Regardez s'il a des factures **échues** : c'est plus grave qu'un plafond dépassé."],
          open: { to: "/payments/balances/clients", label: "Ouvrir les soldes clients", right: "payments.customer.view" },
        },
        ...(over > 0 ? [{
          when: "À 9 h", title: `Il paie ${dt(ask)} DT`, by: "app" as const,
          text: "Un chèque de plus ne changerait rien : tant qu'il n'est pas encaissé, il compte dans le risque.",
          steps: ["Nouvel encaissement. La somme règle ses factures les plus anciennes."],
          open: { to: "/payments/new/clients", label: "Nouvel encaissement", right: "payments.customer.edit" },
          entry: collect("Encaissement, virement", { amount: ask, by: "transfer" }),
        }] : []),
        { when: "À 10 h", title: "Vous livrez et vous facturez", by: "app", tone: "ok", text: over > 0 ? "Il est revenu à son plafond : la validation passe." : undefined, open: { to: "/sales/new/factures", label: "Nouvelle facture", right: "sales.invoice.edit" }, entry: sale("Facture Chaabane", goods(v.ht)) },
        {
          when: "Le soir, au calme", title: "Vous décidez du plafond",
          text: "Un bon plafond répond à une question : combien puis-je perdre chez ce client sans mettre ma société en danger ?",
          steps: ["Il paie toujours à l'heure et il grandit ? Montez le {{Plafond de crédit}} dans sa fiche.", "Il paie en retard ? Ne le montez pas.", "Dans Paramètres → Contrôles, choisissez si le dépassement avertit ou bloque."],
          open: { to: "/settings/controls", label: "Ouvrir les contrôles", right: "payments.settings.manage" },
        },
      ];
    },
    whatIf: [
      { q: "Il ne peut rien payer aujourd'hui", a: "Livrez une partie, ou faites payer cette commande-ci à la livraison : sa dette n'augmente pas. S'il ne peut pas payer du tout, c'est un signal.", case: "client-ne-paie-pas" },
      { q: "La commande est plus petite", set: { ht: 200_000 } },
      { q: "C'est urgent et je lui fais confiance", a: "Si le contrôle avertit, vous pouvez valider. S'il bloque, une personne qui a le droit de dépasser le plafond doit le faire : c'est le but, la décision n'est pas prise par le vendeur au comptoir." },
      { q: "Il propose une traite", a: "Elle le lie davantage, mais elle compte dans l'encours jusqu'à son encaissement." },
    ],
    traps: ["Monter le plafond à chaque dépassement : il ne protège plus de rien.", "Oublier les livraisons non facturées quand on fait le compte de tête."],
    articles: ["plafond-credit", "suivre-les-impayes", "controles"],
    cases: ["client-ne-paie-pas", "accorder-un-delai"],
    signals: ["payments.credit"],
  },
  {
    id: "prendre-un-gros-contrat",
    group: "decision", topic: "sales",
    title: "On me propose un gros contrat : ai-je les moyens ?",
    asks: ["prendre un gros contrat", "grosse commande trésorerie", "financer une grosse commande", "ai-je les moyens d'accepter ce marché", "gros client paie à 90 jours", "besoin d'argent pour un contrat"],
    keywords: "marche appel offre contrat tresorerie avance financement gros commande besoin fonds roulement credit banque",
    story: "Un hôtel de Djerba veut vous confier tout l'équipement de ses chambres. C'est votre plus grosse vente. Mais il faut acheter avant, et il paiera après.",
    answer: (v) => {
      const buy = purchaseTotal(stock(part(v.ht, v.cost)));
      const first = part(saleTotal(goods(v.ht), 0), v.advance);
      const vat = Math.max(0, part(v.ht, 1900) - part(part(v.ht, v.cost), 1900));
      const hole = buy + vat - first;
      const won = v.ht - part(v.ht, v.cost);
      return `Le contrat rapporte ${about(won)} DT avant vos frais. ${hole > 0 ? `Mais au pire moment, il vous manquera **${about(hole)} DT**, jusqu'à ce que le client paie. Si vous ne les avez pas, demandez une avance plus grosse ou un accord de la banque **avant** de signer.` : "L'avance couvre vos achats et la TVA : le contrat se finance tout seul."}`;
    },
    inputs: [
      { key: "ht", label: "Montant du contrat, hors taxes", type: "amount", value: 60_000_000, fill: "amount" },
      { key: "cost", label: "Ce que la marchandise vous coûte", type: "rate", value: 7500 },
      { key: "advance", label: "Avance du client à la signature", type: "choice", value: 2000, options: [{ value: 0, label: "Aucune" }, ...[1000, 2000, 3000, 5000].map((n) => ({ value: n, label: `${n / 100} %` }))] },
      { key: "days", label: "Il paie le reste à", type: "choice", value: 90, options: [30, 60, 90, 120].map((n) => ({ value: n, label: `${n} jours` })) },
    ],
    play: (v) => {
      const cost = part(v.ht, v.cost);
      const buy = purchaseTotal(stock(cost));
      const first = part(saleTotal(goods(v.ht), 0), v.advance);
      const total = saleTotal(goods(v.ht));
      const [collected, deductible] = [part(v.ht, 1900), part(cost, 1900)];
      const due = Math.max(0, collected - deductible);
      const low = first - buy;
      const state = (n: number) => (n < 0 ? `Votre compte a baissé de ${about(-n)} DT depuis le début.` : `Il y a ${about(n)} DT de plus sur votre compte qu'au début.`);
      return [
        ...(first ? [{
          when: "Le 1er mars", title: `Il signe et verse ${dt(first)} DT`, by: "app" as const,
          steps: ["Validez son bon de commande, puis enregistrez l'acompte en encaissement, sans facture."],
          open: { to: "/payments/new/clients", label: "Nouvel encaissement", right: "payments.customer.edit" },
          entry: collect("Avance reçue, virement", { amount: first, by: "transfer" }),
        }] : [{ when: "Le 1er mars", title: "Il signe, sans avance", tone: "warn" as const, text: "Vous financez tout le contrat vous-même.", open: { to: "/sales/new/commandes", label: "Nouveau bon de commande", right: "sales.order.edit" } }]),
        {
          when: "Le 15 mars", title: "Vous achetez et vous payez la marchandise", by: "app", tone: low < 0 ? "warn" : undefined, text: state(low),
          open: { to: "/purchases/new/commandes", label: "Nouvelle commande fournisseur", right: "purchases.order.edit" },
          entry: [purchase("Facture du fournisseur", stock(cost)), pay("Règlement du fournisseur, virement", { amount: buy, by: "transfer" })],
        },
        { when: "Le 30 mars", title: "Vous livrez et vous facturez", by: "app", text: `L'échéance est à ${v.days} jours. Le bénéfice est là, l'argent non.`, open: { to: "/sales/new/factures", label: "Nouvelle facture", right: "sales.invoice.edit" }, entry: sale("Facture de l'hôtel", goods(v.ht)) },
        {
          when: "Le 20 avril", title: due ? `Vous versez ${dt(due)} DT de TVA` : "Aucune TVA à verser pour ce contrat", tone: low - due < 0 ? "warn" : undefined, by: "app",
          text: `${due ? "C'est la TVA de la vente, moins celle de vos achats. " : ""}C'est le point le plus bas. ${state(low - due)}`,
          open: { to: "/accounting/declarations", label: "Ouvrir les déclarations", right: "accounting.declaration.view" },
          entry: [filed("Déclaration de mars, part du contrat", { collected, deductible }), ...(due ? [entry("BQ", "Paiement de la TVA", [[A.vatDue, due], [A.bank, -due]])] : [])],
        },
        { when: `À ${v.days} jours de la facture`, title: "Il paie le reste", by: "app", tone: "ok", text: `${first ? "Affectez aussi l'avance à la facture. " : ""}${state(low - due + total - first)}`, entry: collect("Solde de la facture, virement", { amount: total - first, by: "transfer" }) },
      ];
    },
    whatIf: [
      { q: "Et s'il ne verse aucune avance ?", set: { advance: 0 } },
      { q: "Et s'il verse la moitié à la signature ?", set: { advance: 5000 } },
      { q: "Mon fournisseur accepte d'être payé à 60 jours", a: "Le trou se creuse plus tard, et dure moins longtemps. C'est souvent plus facile à obtenir qu'un crédit : demandez-le en montrant le bon de commande signé." },
      { q: "Je livre en plusieurs fois", a: "Encore mieux : facturez chaque livraison depuis la commande. L'argent rentre plus tôt et vous n'achetez pas tout d'un coup." },
      { q: "Le client est une administration", a: "Prévoyez des délais plus longs, et une retenue sur la TVA et sur le montant : vous recevrez moins que la facture.", case: "client-retient-a-la-source" },
    ],
    traps: ["Regarder le bénéfice et pas le calendrier : des sociétés rentables ferment faute d'argent au mauvais moment.", "Mettre toute sa trésorerie chez un seul client : s'il paie en retard, tout s'arrête.", "Oublier les frais : transport, pose, personnel, retenue de garantie."],
    confirm: "À voir avec votre banque : ce qu'elle accepte d'avancer sur un bon de commande signé, et à quel coût.",
    articles: ["devis-commande-livraison", "encaisser"],
    cases: ["acompte-client", "manque-de-tresorerie", "credit-bancaire"],
  },
];
