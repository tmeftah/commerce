import { formatAmount as dt } from "@app/shared";
import { ACCOUNTS as A, free, operation, part, purchase, purchaseCredit, refund, sale, saleCredit, saleTotal } from "../book";
import type { Case, Moment } from "../types";

const STAMP = 1000;
const s = (n: number) => (n > 1 ? "s" : "");
const pct = (part: number, whole: number) => (whole ? ((100 * part) / whole).toFixed(1).replace(".", ",") : "0");
const adjust = { to: "/stock/operations/new/adjustment", label: "Nouvel ajustement", right: "stock.adjustments.manage" };
const count = { to: "/stock/operations/new/count", label: "Nouvel inventaire", right: "stock.counts.manage" };
const movements = { to: "/stock/movements", label: "Voir les mouvements", right: "stock.movements.view" };
const LOST_VAT = "Code de la TVA, art. 9-IV-1 et 6-I-4 : la TVA se régularise en cas de perte non justifiée";
const ASK_VAT = "À voir avec votre expert-comptable : les preuves acceptées, le montant de TVA à rendre, le mois où le faire et le compte à utiliser. Le code parle d'une perte « non justifiée » sans dire quelles preuves suffisent.";

/** Goods gone without a proof: the TVA deducted when they were bought goes back. Nothing does it alone. */
const giveVatBack = (vat: number, when = "En janvier de l'année suivante"): Moment => ({
  when, title: "Sans preuve, vous rendez la TVA", tone: "warn", by: "accountant",
  text: `Vous aviez déduit ${dt(vat)} DT de TVA à l'achat. Pour une perte non justifiée, la loi demande de la rendre. L'application ne le fait pas seule.`,
  steps: [`Dans la déclaration, {{TVA à reverser}} : ${dt(vat)} DT.`, "L'écriture se fait en {{Écriture libre}}, avec votre comptable."],
  open: { to: "/accounting/declarations", label: "Ouvrir les déclarations", right: "accounting.declaration.view" },
  entry: free("TVA à rendre sur la marchandise perdue", [["6658", vat, "TVA non récupérable"], [A.vatAdjust, -vat]]),
});

export const GOODS: Case[] = [
  {
    id: "marchandise-cassee",
    group: "goods", topic: "stock",
    title: "De la marchandise est cassée au dépôt",
    asks: ["marchandise cassée", "casse au dépôt", "enregistrer une casse", "article abîmé dans le magasin", "sel3a tkasret"],
    keywords: "perte ajustement abime jeter rebut motif palette tombe stock",
    story: "Le 5 mars, une palette tombe au dépôt de Mégrine : 12 lavabos sont cassés. Ils sont encore en stock dans l'application.",
    answer: (v) => `Sortez-les par un {{Ajustement}}, motif « Casse », avec −${v.qty}. Vous perdez ${dt(v.qty * v.cost)} DT, mais vous n'écrivez pas de charge : l'achat y est déjà, et le stock de fin d'année sera plus petit.`,
    inputs: [
      { key: "cost", label: "Coût d'une pièce, hors taxes", type: "amount", value: 85_000, fill: "amount" },
      { key: "qty", label: "Pièces cassées", type: "count", value: 12 },
      { key: "proof", label: "Vous gardez une preuve de la casse", type: "check", value: 1 },
    ],
    play: (v) => {
      const vat = part(v.qty * v.cost, 1900);
      return [
        { when: "Le 5 mars", title: "Vous gardez une preuve", text: "Photos, date, nom de la personne présente, quantité. Pour une grosse perte, faites venir un huissier ou l'assurance **avant** de jeter." },
        { when: "Le même jour", title: "Vous sortez la casse du stock", stock: -v.qty, steps: ["Nouvel ajustement, choisissez le dépôt et le motif « Casse ».", `Ajoutez l'article et tapez la variation −${v.qty}, puis {{Valider}}.`, "Racontez ce qui s'est passé dans les notes."], open: adjust },
        { when: "Le 31 décembre", title: "La perte apparaît dans le résultat", text: `Les ${v.qty} pièce${s(v.qty)} ne ${v.qty > 1 ? "sont" : "est"} plus dans le stock compté à la clôture : le bénéfice baisse de ${dt(v.qty * v.cost)} DT. D'ici là, les comptes n'ont rien montré, et c'est normal.` },
        ...(v.proof || !vat ? [] : [giveVatBack(vat)]),
      ];
    },
    whatIf: [
      { q: "Je n'ai aucune preuve", set: { proof: 0 } },
      { q: "Je peux encore les vendre moins cher", a: "Ne les sortez pas : vendez-les avec une remise et écrivez « abîmé » sur la facture. Si le prix passe sous le coût, l'application signale une vente à perte." },
      { q: "C'était déjà cassé à la livraison", case: "recu-abime" },
      { q: "L'assurance me rembourse", a: "Enregistrez l'argent reçu avec {{Une autre recette}}, choix « Indemnité ou autre recette ». Ne l'enregistrez pas comme une vente." },
    ],
    traps: ["Faire une fausse vente à 0 DT pour sortir la casse : vos statistiques et votre TVA deviennent fausses.", "Attendre l'inventaire : on ne saura plus ce qui était cassé et ce qui a disparu."],
    confirm: ASK_VAT,
    sources: [LOST_VAT],
    articles: ["ajuster-transferer", "stock-faux"],
  },
  {
    id: "marchandise-volee",
    group: "goods", topic: "stock",
    title: "On m'a volé de la marchandise",
    asks: ["marchandise volée", "cambriolage du dépôt", "vol de stock", "vol dans le magasin que faire", "sel3a masrou9a"],
    keywords: "plainte police assurance indemnite perte disparu effraction pv",
    story: "Un lundi matin, le rideau du dépôt d'Ariana est forcé. Des perceuses ont disparu.",
    answer: (v) => `D'abord la plainte et l'assurance, ensuite l'application : un {{Ajustement}} au motif « Perte / vol ». ${v.proof ? "La plainte prouve le vol : gardez-la aussi pour les impôts." : `Sans plainte, vous risquez de devoir rendre ${dt(part(v.lost, 1900))} DT de TVA, en plus de la perte.`}`,
    inputs: [
      { key: "lost", label: "Valeur volée, au coût d'achat HT", type: "amount", value: 6_500_000, fill: "amount" },
      { key: "qty", label: "Pièces volées", type: "count", value: 25 },
      { key: "paid", label: "Remboursé par l'assurance", type: "amount", value: 4_000_000 },
      { key: "proof", label: "Vous avez porté plainte", type: "check", value: 1 },
    ],
    play: (v) => {
      const vat = part(v.lost, 1900);
      return [
        { when: "Le lundi matin", title: "Vous prévenez la police et l'assurance", tone: "warn", text: "Ne rangez rien avant le constat. Demandez une copie du procès-verbal. Le délai pour prévenir l'assurance est dans votre contrat, et il est souvent court." },
        { when: "Le même jour", title: "Vous comptez ce qui reste", steps: ["Faites un inventaire des rayons touchés seulement. Ne cochez **pas** {{Inventaire complet du dépôt}}.", "L'{{Écart}} vous donne la liste de ce qui manque, pour la police et l'assurance. Ne validez pas ce brouillon : le vol sort par un ajustement, avec son motif."], open: count },
        { when: "Le lendemain", title: "Vous sortez les pièces volées", stock: -v.qty, steps: [`Nouvel ajustement, motif « Perte / vol », variation −${v.qty}.`, "Mettez le numéro de la plainte dans les notes, puis supprimez le brouillon d'inventaire."], open: adjust },
        ...(v.paid ? [{ when: "Trois mois plus tard", title: "L'assurance paie", by: "you" as const, tone: "ok" as const, text: `Il reste ${dt(Math.max(0, v.lost - v.paid))} DT à votre charge.`, steps: ["Dans l'accueil comptable, {{Une autre recette}} → « Indemnité ou autre recette »."], open: { to: `/ledger?operation=other-income&kind=other&amount=${v.paid}`, label: "Enregistrer l'indemnité", right: "ledger.entries.edit" }, entry: operation("other-income", { kind: "other", amount: v.paid }, "Indemnité de l'assurance") }] : []),
        ...(v.proof || !vat ? [] : [giveVatBack(vat)]),
      ];
    },
    whatIf: [
      { q: "Je n'ai pas porté plainte", set: { proof: 0 } },
      { q: "Je ne suis pas assuré", set: { paid: 0 } },
      { q: "On a aussi pris l'argent de la caisse", case: "vol-de-caisse" },
      { q: "Il manque des pièces, mais je ne sais pas si c'est un vol", case: "ecart-inventaire" },
      { q: "On a volé un ordinateur de l'entreprise", a: "Ce n'est pas du stock. Dans {{Immobilisations}}, ouvrez le bien et cliquez sur {{Vendu ou mis au rebut}}." },
    ],
    traps: ["Valider l'inventaire **et** l'ajustement : les pièces sortent deux fois.", "Gonfler la liste pour l'assurance : vos propres mouvements de stock diront le contraire."],
    confirm: ASK_VAT,
    sources: [LOST_VAT],
    articles: ["ajuster-transferer", "faire-inventaire"],
  },
  {
    id: "marchandise-perimee",
    group: "goods", topic: "stock",
    title: "J'ai de la marchandise périmée",
    asks: ["marchandise périmée", "produits périmés à détruire", "date de péremption dépassée", "jeter des produits expirés", "stock périmé comptabilité"],
    keywords: "peremption date limite detruire destruction pv huissier rendre fournisseur promo",
    story: "En rangeant la réserve, à Moknine, vous trouvez 60 tubes de silicone dont la date est dépassée depuis un mois.",
    answer: (v) => v.back
      ? "Votre fournisseur les reprend : faites un avoir fournisseur. Le stock sort, vous récupérez l'argent et la TVA est réglée par l'avoir."
      : `Retirez-les de la vente, détruisez-les avec une preuve, puis sortez-les par un {{Ajustement}}, motif « Péremption ». La perte est de ${dt(v.qty * v.cost)} DT.`,
    inputs: [
      { key: "cost", label: "Coût d'une pièce, hors taxes", type: "amount", value: 9_500, fill: "amount" },
      { key: "qty", label: "Pièces périmées", type: "count", value: 60 },
      { key: "back", label: "Votre fournisseur", type: "choice", value: 0, options: [{ value: 0, label: "Ne reprend rien" }, { value: 1, label: "Les reprend" }] },
      { key: "proof", label: "Vous prouvez la destruction", type: "check", value: 1 },
    ],
    play: (v) => {
      const value = v.qty * v.cost, vat = part(value, 1900);
      return [
        { when: "Aujourd'hui", title: "Vous les mettez à part", tone: "warn", text: "Un carton fermé, avec « Ne pas vendre » dessus. Appelez le fournisseur : certains reprennent ou échangent, surtout juste avant la date." },
        ...(v.back ? [
          { when: "Dans la semaine", title: "Il les reprend", by: "app" as const, stock: -v.qty, tone: "ok" as const, steps: ["Ouvrez la facture d'achat de ces pièces, {{Transformer en…}} → {{Avoir fournisseur}}.", `Gardez ${v.qty} pièce${s(v.qty)}, au prix qu'il accepte, {{Retour de marchandise}} coché.`], open: { to: "/purchases/t/factures", label: "Choisir la facture d'achat", right: "purchases.credit_note.edit" }, entry: purchaseCredit("Avoir pour les pièces périmées", [{ ht: value, vatBp: 1900 }]) },
        ] : [
          { when: "Dans la semaine", title: "Vous les détruisez, avec un papier", text: "Datez, comptez, photographiez, et faites signer un témoin. Pour une grosse valeur, demandez à votre comptable s'il faut prévenir le bureau de contrôle ou un huissier avant." },
          { when: "Le même jour", title: "Vous les sortez du stock", stock: -v.qty, steps: [`Nouvel ajustement, motif « Péremption », variation −${v.qty}.`, "Joignez la référence du procès-verbal dans les notes."], open: adjust },
          ...(v.proof || !vat ? [] : [giveVatBack(vat)]),
        ]),
        { when: "Pour la suite", title: "Vous évitez la prochaine fois", text: "L'application ne suit ni les dates de péremption, ni les lots : elle ne vous préviendra pas.", steps: ["Mettez les anciennes pièces devant, et notez la date sur le carton à la réception.", "Dans {{État du stock}}, {{Stock pour}} dit combien de jours le stock tiendra : plus long que la date, vous en avez trop."], open: { to: "/stock", label: "Ouvrir l'état du stock", right: "stock.levels.view" } },
      ];
    },
    whatIf: [
      { q: "Mon fournisseur les reprend", set: { back: 1 } },
      { q: "Je les jette sans rien écrire", set: { proof: 0 } },
      { q: "La date arrive dans deux mois", a: "C'est le moment de baisser le prix. Dans la fiche de l'article, ajoutez un prix plus bas avec une date de fin : il s'applique et s'arrête tout seul." },
      { q: "Ils ne sont pas périmés, juste invendables", case: "stock-qui-dort" },
    ],
    traps: ["Les vendre « à petit prix » après la date : vous êtes responsable si un client a un problème.", "Les laisser dans le stock jusqu'à l'inventaire : votre bénéfice paraît plus grand qu'il n'est."],
    confirm: ASK_VAT,
    sources: [LOST_VAT],
    articles: ["ajuster-transferer", "avoir-fournisseur"],
  },
  {
    id: "ecart-inventaire",
    group: "goods", topic: "stock",
    title: "L'inventaire ne tombe pas juste",
    asks: ["écart d'inventaire", "il manque des pièces à l'inventaire", "stock réel différent de l'application", "inventaire ne correspond pas au stock", "jard naqes"],
    keywords: "comptage theorique manque difference surplus justifier disparu recompter",
    story: "Vous comptez les vannes de 20. L'application en annonce 140, vous en trouvez 126. Où sont passées les autres ?",
    answer: (v) => {
      const gap = v.found - v.book;
      return gap === 0 ? "Le compte est juste : validez, rien ne change." : `Cherchez d'abord **pourquoi**. Un bon oublié se saisit, il ne se corrige pas par l'inventaire. Ce qui reste inexpliqué (${Math.abs(gap)} pièce${s(Math.abs(gap))} ${gap < 0 ? "en moins" : "en plus"}) est mis à jour quand vous validez.`;
    },
    inputs: [
      { key: "book", label: "Dans l'application", type: "count", value: 140 },
      { key: "found", label: "Comptées sur l'étagère", type: "count", value: 126 },
      { key: "cost", label: "Coût d'une pièce, hors taxes", type: "amount", value: 18_000, fill: "amount" },
    ],
    play: (v) => {
      const gap = v.found - v.book, lost = Math.max(0, -gap) * v.cost;
      return [
        { when: "Le matin", title: "Vous comptez", steps: ["Nouvel inventaire, choisissez le dépôt, scannez les pièces.", `{{Théorique}} : ${v.book}. {{Compté}} : ${v.found}. {{Écart}} : ${gap > 0 ? "+" : gap < 0 ? "−" : ""}${Math.abs(gap)}.`, "Le magasin reste ouvert : les ventes faites après votre comptage sont comprises."], open: count },
        { when: "Avant de valider", title: "Vous recomptez et vous cherchez", tone: "warn", steps: ["Faites recompter par une autre personne. Regardez aussi la réserve, la vitrine, et l'autre dépôt.", "Ouvrez les mouvements de l'article : une vente livrée mais pas saisie ? Une réception en double ? Un carton compté comme une pièce ?", "Vous trouvez le document oublié ? Saisissez-le. Si la marchandise était partie avant votre comptage, cliquez ensuite sur {{Déjà compris}}."], open: movements },
        ...(gap ? [{ when: "Le soir", title: "Vous validez ce qui reste", stock: gap, text: gap < 0 ? `Le stock baisse de ${dt(lost)} DT. Aucune écriture tout de suite : la différence se verra dans le stock de fin d'année.` : "Le stock remonte. Un surplus cache souvent une vente saisie mais pas livrée, ou une réception oubliée." } as Moment] : []),
        ...(gap < 0 && v.cost ? [giveVatBack(part(lost, 1900))] : []),
      ];
    },
    whatIf: [
      { q: "J'en trouve plus que prévu", set: { found: 148 } },
      { q: "C'est toujours le même article qui manque", a: "Comptez-le chaque semaine, à un jour différent. Petit, cher et facile à revendre : rangez-le sous clé. Regardez aussi qui fait les ajustements : chaque opération porte le nom de son auteur." },
      { q: "Je suis sûr que c'est un vol", case: "marchandise-volee" },
      { q: "C'est l'inventaire du 31 décembre", case: "inventaire-de-fin-d-annee" },
      { q: "Le stock affiché est négatif", case: "stock-negatif" },
    ],
    traps: ["Cocher {{Inventaire complet du dépôt}} après avoir compté un seul rayon : tout le reste passe à zéro.", "Valider sans chercher : le jour où quelqu'un saisit le bon oublié, l'écart revient."],
    confirm: ASK_VAT,
    sources: [LOST_VAT],
    articles: ["faire-inventaire", "stock-faux"],
  },
  {
    id: "stock-negatif",
    group: "goods", topic: "stock",
    title: "Un article a un stock négatif",
    asks: ["stock négatif", "stock insuffisant alors que la marchandise est là", "pourquoi mon stock est en dessous de zéro", "l'application refuse de vendre stock insuffisant", "article en stock négatif"],
    keywords: "moins zero bloque insuffisant reception oubliee brouillon depot refuse livraison",
    story: "L'étagère est pleine de câble de 2,5, mais l'application refuse de valider la facture, ou affiche un stock sous zéro.",
    answer: "Une étagère ne peut pas être négative : il manque une **entrée** dans l'application. Le plus souvent, une réception est restée en brouillon. Trouvez-la, ne forcez pas le chiffre.",
    inputs: [
      { key: "had", label: "Stock dans l'application", type: "count", value: 5 },
      { key: "sold", label: "Pièces à vendre", type: "count", value: 20 },
      { key: "why", label: "La cause", type: "choice", value: 0, options: [{ value: 0, label: "Réception pas validée" }, { value: 1, label: "Mauvais dépôt" }, { value: 2, label: "Stock de départ jamais saisi" }] },
    ],
    play: (v) => {
      const gap = Math.max(0, v.sold - v.had);
      const fix: Moment = v.why === 0
        ? { when: "Dix minutes après", title: "Vous trouvez la réception en brouillon", tone: "ok", steps: ["Dans {{Réceptions}}, cherchez les brouillons de ce fournisseur et validez le bon.", "Aucun brouillon ? La réception n'a jamais été saisie : partez de la commande et du BL papier."], text: "Le stock monte de la quantité reçue.", open: { to: "/purchases/t/receptions", label: "Ouvrir les réceptions", right: "purchases.receipt.edit" } }
        : v.why === 1
          ? { when: "Dix minutes après", title: "La marchandise est dans l'autre dépôt", tone: "ok", steps: ["Regardez le champ {{Dépôt}} du document : corrigez-le si la marchandise part d'ailleurs.", "Elle a vraiment changé de place ? Faites un transfert entre les deux dépôts."], text: "Le stock total ne change pas, seule la place change.", open: { to: "/stock/operations/new/transfer", label: "Nouveau transfert", right: "stock.adjustments.manage" } }
          : { when: "Dix minutes après", title: "Vous comptez l'article", tone: "ok", steps: ["Nouvel inventaire, cet article seulement, **sans** cocher {{Inventaire complet du dépôt}}.", "Tapez la quantité de l'étagère et validez. Elle remplace le chiffre faux."], open: count };
      return [
        { when: "Au comptoir", title: gap ? "L'application refuse la vente" : "La vente passe", tone: gap ? "warn" : "ok", text: gap ? `Elle connaît ${v.had} pièce${s(v.had)}, vous en vendez ${v.sold} : il en manque ${gap}. Le refus est le réglage de départ ; il peut être changé en simple avertissement, et le stock passe alors sous zéro.` : `Elle connaît ${v.had} pièce${s(v.had)}, c'est assez.` },
        { when: "Tout de suite", title: "Vous regardez les mouvements", text: "Ils disent ce qui est entré et sorti, quand, et par quel document.", steps: ["Dans {{État du stock}}, l'onglet {{Négatif}} liste les articles à revoir. Cliquez sur la quantité {{En stock}}."], open: { to: "/stock?filter=negative", label: "Articles négatifs", right: "stock.levels.view" } },
        fix,
        { when: "Ensuite", title: "Vous validez la vente", steps: ["Revenez au document resté en brouillon et validez-le.", "Un client attend et vous ne trouvez pas ? Une personne qui a le droit « Sortir plus que le stock disponible » peut valider. Cherchez la cause le jour même."] },
      ];
    },
    whatIf: [
      { q: "La marchandise est dans l'autre dépôt", set: { why: 1 } },
      { q: "Je viens de commencer avec l'application", set: { why: 2 } },
      { q: "Je veux vendre avant de recevoir", a: "Faites une commande client, pas une facture : elle réserve sans sortir. Ou changez la règle dans les [contrôles](controles), en sachant que les vraies erreurs se verront moins." },
      { q: "J'ai compté des cartons pour des pièces", case: "carton-ou-piece" },
    ],
    traps: ["Ajouter du stock par un ajustement pour « débloquer » la vente : quand la vraie réception est validée, tout est en double.", "Autoriser le stock négatif pour de bon : les erreurs s'accumulent jusqu'à l'inventaire."],
    articles: ["stock-faux", "depots", "receptionner"],
    signals: ["stock.negative"],
  },
  {
    id: "carton-ou-piece",
    group: "goods", topic: "stock",
    title: "J'achète en carton, je vends à la pièce",
    asks: ["carton ou pièce", "acheter par carton et vendre à l'unité", "prix du carton saisi pour une pièce", "conditionnement boîte de 24", "erreur d'unité à la réception"],
    keywords: "unite lot paquet boite conversion quantite cout moyen faux pack douzaine",
    story: "Vous recevez 10 cartons de 24 ampoules. Le fournisseur facture au carton. Vous, vous vendez les ampoules une par une.",
    answer: (v) => `Saisissez tout **à la pièce** : ${v.boxes * v.per} ampoules à ${dt(unitOf(v))} DT, pas ${v.boxes} à ${dt(v.price)} DT. L'application ne convertit pas les cartons : ce petit calcul est à faire à chaque achat.`,
    inputs: [
      { key: "price", label: "Prix d'un carton, hors taxes", type: "amount", value: 72_000, fill: "amount" },
      { key: "boxes", label: "Cartons reçus", type: "count", value: 10 },
      { key: "per", label: "Pièces par carton", type: "count", value: 24 },
    ],
    play: (v) => {
      const pieces = v.boxes * v.per, gap = v.boxes * v.price - pieces * unitOf(v);
      return [
        { when: "Le 7 avril", title: "Vous convertissez avant de saisir", text: `${v.boxes} × ${v.per} = ${pieces} pièces. ${dt(v.price)} ÷ ${v.per || 1} = ${dt(unitOf(v))} DT la pièce.${gap ? ` L'arrondi laisse ${dt(Math.abs(gap))} DT d'écart avec le papier : ajustez le prix d'une ligne séparée d'une pièce, pour tomber juste.` : ""}` },
        { when: "Le même jour", title: "Vous recevez des pièces", stock: pieces, steps: [`Dans la réception, quantité ${pieces}, {{P.U. HT}} ${dt(unitOf(v))}.`, "Écrivez « carton de " + v.per + " » dans les mots-clés ou la description de l'article : le prochain collègue saura."], open: { to: "/purchases/new/receptions", label: "Nouvelle réception", right: "purchases.receipt.edit" } },
        { when: "Le 9 avril", title: "La facture tombe sur le même total", by: "app", tone: "ok", text: "Le total hors taxes est celui du papier : la conversion est bonne.", open: { to: "/purchases/t/receptions", label: "Ouvrir les réceptions", right: "purchases.invoice.edit" }, entry: purchase("Facture des ampoules", [{ ht: v.boxes * v.price, vatBp: 1900 }], STAMP) },
        { when: "Si vous vous trompez", title: "Ce que vous verrez", tone: "warn", text: `Avec ${v.boxes} pièces à ${dt(v.price)} DT, l'application signale « Prix d'achat très différent du coût habituel », puis des ventes à perte et un stock insuffisant.`, steps: ["Annulez la réception et refaites-la : le coût moyen se recalcule sans elle.", "Corrigez aussi le prix d'achat dans l'onglet {{Fournisseurs}} de l'article, s'il est resté faux."] },
      ];
    },
    whatIf: [
      { q: "Je vends aussi le carton entier", a: "Gardez un seul article, à la pièce, avec un prix plus bas à partir de 24 pièces dans {{Prix de vente}}. Deux articles, un « carton » et une « pièce », auraient deux stocks qu'il faudrait équilibrer par des ajustements." },
      { q: "C'est du câble ou du tissu au mètre", a: "Même règle : choisissez l'unité dans laquelle vous **vendez**, le mètre, et saisissez les rouleaux en mètres." },
      { q: "Il y a 22 pièces dans le carton au lieu de 24", case: "recu-moins-que-commande" },
      { q: "J'ai déjà vendu avec le mauvais stock", case: "ecart-inventaire" },
    ],
    traps: ["Scanner le code-barres du carton en croyant scanner une pièce.", "Commander « 10 » : le fournisseur comprend dix cartons, l'application attend dix pièces."],
    articles: ["receptionner", "creer-article", "listes-de-prix"],
  },
  {
    id: "article-pour-soi",
    group: "goods", topic: "stock",
    title: "Je prends un article du stock pour moi ou pour le magasin",
    asks: ["prendre un article du stock pour le magasin", "utiliser la marchandise pour l'entreprise", "le gérant prend de la marchandise", "consommation interne stock", "article du stock pour usage personnel"],
    keywords: "autoconsommation prelevement usage propre livraison a soi meme interne perso bureau",
    story: "Il faut de la peinture pour repeindre la boutique, et le gérant voudrait aussi un pot pour chez lui. Les deux sortent du même rayon, mais pas de la même façon.",
    answer: (v) => v.who
      ? "Pour **la maison**, c'est une vente : faites une facture au gérant, avec la TVA. Il la paie, ou elle est retirée de son compte courant."
      : "Pour **le magasin**, faites un {{Ajustement}} au motif « Consommation interne ». Pas de facture, pas d'écriture : l'achat est déjà dans vos dépenses.",
    inputs: [
      { key: "price", label: "Prix de vente d'une pièce, HT", type: "amount", value: 64_000, fill: "amount" },
      { key: "qty", label: "Pièces", type: "count", value: 3 },
      { key: "who", label: "C'est pour", type: "choice", value: 0, options: [{ value: 0, label: "Le magasin" }, { value: 1, label: "Le gérant, chez lui" }] },
    ],
    play: (v) => {
      const lines = [{ ht: v.qty * v.price, vatBp: 1900 }], total = saleTotal(lines);
      return v.who ? [
        { when: "Le 11 mai", title: "Vous lui faites une facture", by: "app", stock: -v.qty, text: `${dt(total)} DT, timbre compris. Comme pour n'importe quel client, au prix habituel.`, steps: ["Créez une fiche client à son nom, puis une facture."], open: { to: "/sales/new/factures", label: "Nouvelle facture", right: "sales.invoice.edit" }, entry: sale("Facture au gérant", lines) },
        { when: "Le même jour", title: "Il paie, ou son compte courant le fait", by: "accountant", tone: "ok", steps: ["Il paie ? {{Encaisser}} ([[e]]) sur la facture, rien d'autre.", "L'entreprise lui doit déjà de l'argent ? Votre comptable peut le retirer de son compte d'associé, par une {{Écriture libre}}. La facture restera affichée à encaisser dans {{Soldes clients}} : préférez un vrai paiement si vous le pouvez."], open: { to: "/ledger/entries", label: "Ouvrir les écritures", right: "ledger.entries.edit" }, entry: free("Retiré du compte courant du gérant", [[A.partner, total], [A.customers, -total]]) },
      ] : [
        { when: "Le 11 mai", title: "Vous sortez les pièces du stock", stock: -v.qty, steps: ["Nouvel ajustement, motif « Consommation interne ».", `Variation −${v.qty}, et dans les notes : pour quoi, et qui.`], open: adjust },
        { when: "Le 31 décembre", title: "Tout est déjà compté", tone: "ok", text: "L'achat était dans les achats de marchandises. Les pièces ne sont plus dans le stock de fin d'année : leur coût reste donc une dépense. Votre comptable peut la déplacer vers les fournitures si la somme est importante." },
      ];
    },
    whatIf: [
      { q: "C'est pour le gérant, à la maison", set: { who: 1 } },
      { q: "C'est un ordinateur ou un meuble que le magasin garde", a: "Faites l'ajustement de stock, puis inscrivez le bien : ouvrez la facture d'achat, carte {{Gardé pour l'entreprise}}, {{Inscrire un bien durable}}. À partir de 500 DT hors taxes, son prix se répartit sur plusieurs années." },
      { q: "C'est un échantillon ou un cadeau pour un client", case: "cadeau-a-un-client" },
      { q: "Le gérant prend de l'argent, pas de la marchandise", case: "gerant-prend-de-l-argent" },
    ],
    traps: ["Prendre la pièce sans rien écrire : elle manquera à l'inventaire, et on soupçonnera quelqu'un.", "Mettre les affaires personnelles en consommation interne : en cas de contrôle, la TVA et la dépense sont refusées."],
    confirm: "À voir avec votre expert-comptable : la TVA quand l'entreprise utilise sa propre marchandise. Le code la prévoit pour les besoins personnels, et dans certains cas pour ceux de l'entreprise.",
    sources: ["Code de la TVA, art. 1-II-10 et 6-I-3 (livraison à soi-même, au prix de vente d'un article semblable)"],
    articles: ["ajuster-transferer", "immobilisations"],
  },
  {
    id: "client-attend-rupture",
    group: "goods", topic: "stock",
    title: "Un client commande et je suis en rupture",
    asks: ["rupture de stock client attend", "client commande un article en rupture", "plus de stock pour livrer un client", "vendre un article pas encore reçu", "livrer une partie de la commande client"],
    keywords: "reserve reservation disponible reapprovisionner seuil attente reliquat delai promesse",
    story: "Un entrepreneur de Msaken veut 50 sacs d'enduit pour son chantier. Il vous en reste 18.",
    answer: (v) => {
      const now = Math.min(v.have, v.want), rest = v.want - now;
      return rest ? `Faites-lui une **commande**, pas une facture. Livrez ${now} tout de suite et commandez ${rest} au fournisseur. Ce qui lui est réservé ne sera pas promis à un autre.` : "Vous en avez assez : livrez tout maintenant.";
    },
    inputs: [
      { key: "want", label: "Pièces demandées", type: "count", value: 50 },
      { key: "have", label: "En stock", type: "count", value: 18 },
      { key: "price", label: "Prix de vente d'une pièce, HT", type: "amount", value: 24_000, fill: "amount" },
    ],
    play: (v) => {
      const now = Math.max(0, Math.min(v.have, v.want)), rest = Math.max(0, v.want - now);
      const bill = (n: number) => [{ ht: n * v.price, vatBp: 1900 }];
      return [
        { when: "Lundi", title: "Vous prenez sa commande", text: `Les ${v.want} pièces sont réservées : {{Disponible}} tombe à ${v.have - v.want}. Rien n'est encore sorti, ni dans le stock, ni dans les comptes.`, steps: ["Nouveau bon de commande client, puis {{Valider}}. Annoncez-lui une date que vous pouvez tenir."], open: { to: "/sales/new/commandes", label: "Nouvelle commande client", right: "sales.order.edit" } },
        ...(now ? [{ when: "Le même jour", title: `Vous livrez les ${now} pièces que vous avez`, by: "app" as const, stock: -now, steps: ["Sur la commande, {{Transformer en…}} → bon de livraison, avec la quantité livrée.", "Depuis ce bon, faites la facture. Le reste attend sur la commande."], open: { to: "/sales/t/commandes", label: "Ouvrir les commandes clients", right: "sales.delivery.edit" }, entry: sale("Facture de ce qui est livré", bill(now)) }] : []),
        ...(rest ? [
          { when: "Le même jour", title: "Vous commandez le reste", steps: ["Cet article a un {{Seuil}} ? Sélectionnez-le dans l'état du stock, puis {{Réapprovisionner}} : la quantité proposée compte ce qui est réservé.", "Sinon, faites la commande fournisseur à la main, avec {{Livraison prévue}}."], open: { to: "/stock?filter=low", label: "Articles sous le seuil", right: "purchases.order.edit" } },
          { when: "Jeudi", title: "La marchandise arrive", stock: rest, steps: ["Faites la réception. Mettez les sacs du client à part, avec son nom."], open: { to: "/purchases/t/commandes", label: "Ouvrir les commandes fournisseurs", right: "purchases.receipt.edit" } },
          { when: "Vendredi", title: "Vous livrez la fin", by: "app" as const, stock: -rest, tone: "ok" as const, steps: ["Repartez de la même commande client : elle ne propose que ce qui reste."], open: { to: "/sales/t/commandes", label: "Ouvrir les commandes clients", right: "sales.delivery.edit" }, entry: sale("Facture du reste", bill(rest)) },
        ] : []),
      ];
    },
    whatIf: [
      { q: "Il ne veut qu'une seule facture à la fin", a: "Faites les deux bons de livraison, puis regroupez-les dans une facture. Attention, la TVA est due à la livraison : si les deux tombent sur deux mois, l'application signale le bon pas encore facturé." },
      { q: "Il ne veut plus attendre le reste", a: "Ouvrez sa commande, menu {{Plus}} → {{Solder le reste}}. Ce qui était réservé redevient disponible." },
      { q: "Mon fournisseur ne livre pas", case: "fournisseur-en-retard" },
      { q: "Il me verse une avance pour réserver", case: "acompte-client" },
      { q: "Cela arrive tous les mois avec cet article", a: "Fixez un {{Seuil}} : ce que vous vendez pendant le délai du fournisseur, plus une petite réserve. Vendez 10 par semaine, livré en deux semaines : 25 est un bon début." },
    ],
    traps: ["Promettre à un nouveau client ce qui est déjà réservé : regardez {{Disponible}}, pas {{En stock}}.", "Facturer les 50 alors que 18 sont livrés : le client refusera de payer, et l'application refuse la sortie du stock."],
    articles: ["devis-commande-livraison", "reapprovisionner", "comprendre-stock"],
    signals: ["stock.low", "stock.soon"],
  },
  {
    id: "retour-garantie",
    group: "goods", topic: "stock",
    title: "Un client rapporte un article en panne sous garantie",
    asks: ["retour sous garantie", "article en panne sous garantie", "échanger un produit défectueux", "client rapporte une machine qui ne marche pas", "sav garantie fournisseur"],
    keywords: "garantie panne defaut echange reparation remplacement sav neuf rembourser",
    story: "Une perceuse achetée il y a trois mois ne démarre plus. Le client de La Soukra veut une solution tout de suite. Votre fournisseur, lui, répondra dans deux semaines.",
    answer: (v) => v.how
      ? `Remboursez-le avec un **avoir** sur sa facture : ${dt(saleTotal([{ ht: v.price, vatBp: 1900 }], 0))} DT. Puis demandez la même chose à votre fournisseur.`
      : "Échangez-la contre une neuve : la vente ne change pas, seul le stock bouge. Puis réclamez une machine, ou un avoir, à votre fournisseur.",
    inputs: [
      { key: "price", label: "Prix payé par le client, HT", type: "amount", value: 320_000, fill: "amount" },
      { key: "cost", label: "Votre prix d'achat, HT", type: "amount", value: 240_000 },
      { key: "how", label: "Vous choisissez", type: "choice", value: 0, options: [{ value: 0, label: "L'échange" }, { value: 1, label: "Le remboursement" }] },
    ],
    play: (v) => {
      const sold = [{ ht: v.price, vatBp: 1900 }], bought = [{ ht: v.cost, vatBp: 1900 }];
      return [
        { when: "Le 4 juin", title: "Vous vérifiez la garantie", steps: ["Cherchez sa facture : la date, l'article, le numéro de série s'il est noté.", "Notez la panne et faites signer un bon de dépôt au client."], text: "Regardez aussi la garantie que **votre** fournisseur vous donne : elle peut finir avant celle promise au client.", open: { to: "/sales/t/factures", label: "Retrouver la facture", right: "sales.invoice.edit" } },
        ...(v.how ? [
          { when: "Le même jour", title: "Vous faites l'avoir", by: "app" as const, stock: 1, steps: ["Sur la facture, {{Transformer en…}} → {{Avoir}}, {{Retour en stock}} coché : la machine doit être en stock pour repartir chez le fournisseur.", "Mettez-la à part, avec « En panne, ne pas vendre » dessus."], open: { to: "/sales/t/factures", label: "Choisir la facture", right: "sales.credit_note.edit" }, entry: saleCredit("Avoir pour la machine en panne", sold) },
          { when: "Le même jour", title: "Vous le remboursez", by: "app" as const, steps: ["Sur l'avoir, {{Rembourser}} ([[e]]). Ou gardez l'avoir pour son prochain achat, s'il est d'accord."], open: { to: "/sales/t/avoirs", label: "Ouvrir les avoirs", right: "payments.customer.edit" }, entry: refund("Remboursement du client", { amount: saleTotal(sold, 0), by: "cash" }) },
          { when: "Le 20 juin", title: "Le fournisseur vous rembourse aussi", by: "app" as const, stock: -1, tone: "ok" as const, steps: ["Sur sa facture, {{Transformer en…}} → {{Avoir fournisseur}}, une pièce, {{Retour de marchandise}} coché : la machine quitte votre stock.", "Il refuse ? Sortez-la par un ajustement, motif « Casse »."], open: { to: "/purchases/t/factures", label: "Choisir la facture d'achat", right: "purchases.credit_note.edit" }, entry: purchaseCredit("Avoir du fournisseur", bought) },
        ] : [
          { when: "Le même jour", title: "Vous lui donnez une neuve", stock: -1, steps: ["Nouvel ajustement, −1, motif « Échange sous garantie » : le motif se tape librement.", "Dans les notes : le client, sa facture, le numéro de série. Gardez la machine en panne à part, hors du stock."], text: "Pas de nouvelle facture, pas d'écriture : le client a déjà payé.", open: adjust },
          { when: "Le 20 juin", title: "Le fournisseur vous en rend une neuve", stock: 1, tone: "ok" as const, steps: ["Ajustement +1, même motif. Ne faites pas de réception : vous ne l'achetez pas une deuxième fois.", "Il vous fait plutôt un avoir ? Faites un avoir fournisseur à part, avec une ligne libre ([[shift+enter]]) : la machine en panne n'est plus dans votre stock, elle ne doit pas en sortir une deuxième fois."], open: adjust },
        ]),
      ];
    },
    whatIf: [
      { q: "Le client veut être remboursé", set: { how: 1 } },
      { q: "Je la fais réparer", a: "Rien ne bouge dans le stock. Si la réparation vous coûte, enregistrez la facture du réparateur comme une dépense. Hors garantie, facturez-la au client." },
      { q: "Le fournisseur refuse la garantie", a: "La machine est perdue pour vous, mais le client garde ses droits envers vous. Pour la suite, demandez la durée et les conditions de garantie **avant** d'acheter, par écrit." },
      { q: "L'article marche, il a juste changé d'avis", case: "client-rend-marchandise" },
    ],
    traps: ["Ranger la machine en panne avec les neuves : elle sera vendue à quelqu'un d'autre.", "Faire une nouvelle facture à 0 DT pour l'échange : l'application la signale comme un article gratuit."],
    confirm: "À voir avec votre expert-comptable ou un avocat : ce que la loi oblige à garantir au client, et la TVA d'une pièce donnée en échange.",
    articles: ["faire-avoir", "avoir-fournisseur", "ajuster-transferer"],
  },
  {
    id: "stock-qui-dort",
    group: "goods", topic: "stock",
    title: "J'ai du stock qui ne se vend plus",
    asks: ["stock qui dort", "article qui ne se vend plus", "stock mort invendus", "écouler un vieux stock", "liquider les invendus"],
    keywords: "dormant rotation destockage solde promotion provision depreciation argent bloque demode",
    story: "Il vous reste 80 robinets dorés, passés de mode. Aucun n'est parti depuis un an. Ils prennent une étagère, et votre argent.",
    answer: (v) => {
      const gap = v.offer - v.cost;
      return `${gap < 0 ? "Vendez, si la loi le permet même sous le coût" : "Vendez"} : ${v.qty} × ${dt(v.offer)} = ${dt(v.qty * v.offer)} DT d'argent qui revient. ${gap < 0 ? `Vous constatez une perte de ${dt(-gap * v.qty)} DT, mais elle existe déjà : elle est seulement cachée dans le stock. Revendre à perte est en principe interdit : vérifiez d'abord que votre lot est dans une des exceptions.` : "À ce prix, vous ne perdez même rien sur l'achat."}`;
    },
    inputs: [
      { key: "cost", label: "Coût d'une pièce, hors taxes", type: "amount", value: 35_000, fill: "amount" },
      { key: "offer", label: "Prix pour les écouler, HT", type: "amount", value: 22_000, fill: "amount2" },
      { key: "qty", label: "Pièces qui dorment", type: "count", value: 80 },
      { key: "sell", label: "Vous arrivez à les vendre", type: "check", value: 1 },
    ],
    play: (v) => {
      const loss = Math.max(0, v.cost - v.offer) * v.qty;
      return [
        { when: "Aujourd'hui", title: "Vous repérez ce qui dort", text: `Ici, ${dt(v.cost * v.qty)} DT sont posés sur l'étagère.`, steps: ["Dans {{État du stock}}, cliquez sur la case {{Sans vente}} : rien vendu depuis un an.", "Commencez par les lignes qui ont la plus grosse {{Valeur}}."], open: { to: "/stock?abc=none", label: "Articles sans vente", right: "stock.levels.view" } },
        { when: "Cette semaine", title: "Vous appelez le fournisseur", text: "Une reprise, un échange contre un article qui tourne, une remise sur la prochaine commande : demander ne coûte rien.", steps: ["Il reprend ? Avoir fournisseur depuis la facture d'achat."] },
        { when: "Pendant un mois", title: "Vous faites une promotion", steps: [`Dans la fiche de l'article, ajoutez un prix de ${dt(v.offer)} DT avec une date de fin. Il s'arrête tout seul.`, ...(loss ? ["Le prix est sous le coût : la validation est bloquée ou signalée comme vente à perte. Une personne autorisée peut valider."] : []), "Essayez un lot, avec un article qui se vend bien."], open: { to: "/products", label: "Ouvrir les articles", right: "products.items.edit" } },
        ...(v.sell
          ? [{ when: "À la fin du mois", title: "Tout est parti", by: "app" as const, stock: -v.qty, tone: "ok" as const, text: `L'argent est là. Achetez avec des articles de la case A, ceux qui font vos ventes.`, entry: sale("Ventes de la promotion", [{ ht: v.qty * v.offer, vatBp: 1900 }]) }]
          : [{ when: "Le 31 décembre", title: "Il en reste : vous comptez la perte probable", tone: "warn" as const, ...(loss ? { by: "accountant" as const, text: `Le stock vaut ce qu'il peut rapporter, pas ce qu'il a coûté. La différence, ${dt(loss)} DT, se note en provision.`, steps: ["C'est une {{Écriture libre}}, avec votre comptable. Gardez la preuve du prix de vente : promotion, offres reçues."], open: { to: "/ledger/entries", label: "Ouvrir les écritures", right: "ledger.entries.edit" }, entry: free("Provision sur le stock qui ne se vend plus", [["68173", loss], ["39", -loss]]) } : { text: "Le prix de vente couvre encore le coût : pas de provision à prévoir." }) }]),
      ];
    },
    whatIf: [
      { q: "Ils ne partent pas, même en promotion", set: { sell: 0 } },
      { q: "Je les donne", case: "cadeau-a-un-client" },
      { q: "Ils sont périmés ou abîmés", case: "marchandise-perimee" },
      { q: "Je veux savoir si vendre à perte vaut le coup", case: "vendre-a-perte" },
    ],
    traps: ["Garder « parce que ça a coûté cher » : ce prix est déjà payé, seule compte la suite.", "Recommander le même article à cause d'un vieux {{Seuil}} jamais revu."],
    confirm: "À voir avec votre expert-comptable : la provision. Le code l'admet pour un stock destiné à la vente, sans dépasser 50 % du coût de l'article, ni 50 % du bénéfice imposable avec les autres provisions.",
    sources: ["Loi 2015-36 sur la concurrence et les prix, art. 34 : revente à perte interdite, sauf exceptions dont les « rossignols »", "Code de l'IRPP et de l'IS, art. 12-4"],
    articles: ["analyse-abc", "listes-de-prix"],
  },
];

function unitOf(v: Record<string, number>) {
  return v.per ? Math.round(v.price / v.per) : v.price;
}
