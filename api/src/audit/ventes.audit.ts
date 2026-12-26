import { describe } from "vitest";
import {
  admin, alertes, annuler, constat, conforme, creer, dt, ecart, fait, jour, lettrage, ligne, lire, message, modifier, niveau, nouveauClient, nouvelArticle, preparer, q, refuse, regler, reste,
  scenario, solde, transformer, transformeValide, valide, valider,
} from "./outils";

preparer();

describe("Ventes", () => {
  scenario("V01", "B", "Le client renonce à un devis déjà validé", "Le devis s'annule avec un motif", async () => {
    const d = await valide("sales", "quote", await nouveauClient(), [ligne((await nouvelArticle()).id, 1)]);
    const r = await annuler("sales", d.id);
    return constat(r.status === 200 && r.data.status === "cancelled", "Annulé, motif et numéro conservés.", message(r));
  });

  scenario("V02", "A", "Le client annule sa commande avant la livraison", "La marchandise réservée est libérée", async () => {
    const a = await nouvelArticle(10);
    const d = await valide("sales", "order", await nouveauClient(), [ligne(a.id, 8)]);
    const avant = (await niveau(a.sku)).reserved;
    fait(await annuler("sales", d.id));
    const apres = await niveau(a.sku);
    return constat(avant === q(8) && apres.reserved === 0 && apres.onHand === q(10), "Réservation 8 → 0, stock inchangé.", `Réservé encore : ${apres.reserved / 1000}.`);
  });

  scenario("V03", "A", "Commande de 10, 4 livrés, le client ne veut plus le reste", "On peut solder le reste : la réservation des 6 tombe", async () => {
    const a = await nouvelArticle(10);
    const d = await valide("sales", "order", await nouveauClient(), [ligne(a.id, 10)]);
    const bl = fait(await transformer("sales", d.id, "delivery"));
    fait(await modifier("sales", bl, { lines: [{ ...bl.lines[0], quantity: q(4) }] }));
    fait(await valider("sales", bl.id));
    const r = await annuler("sales", d.id);
    const solder = await admin.post(`/sales/documents/${d.id}/close`, { reason: "Audit" });
    const reserve = (await niveau(a.sku)).reserved;
    return constat(reserve === 0, "Reste soldé, réservation libérée.", `Annulation refusée (« ${message(r)} »), pas de fonction « Solder » (${solder.status}) : ${reserve / 1000} pièces restent réservées sans fin.`);
  });

  scenario("V04", "B", "Le client veut changer sa commande validée, rien n'est livré", "Annuler, dupliquer, corriger", async () => {
    const a = await nouvelArticle(20);
    const d = await valide("sales", "order", await nouveauClient(), [ligne(a.id, 5, 80)]);
    fait(await annuler("sales", d.id));
    const copie = fait(await admin.post(`/sales/documents/${d.id}/duplicate`));
    fait(await modifier("sales", copie, { lines: [{ ...copie.lines[0], quantity: q(7) }] }));
    const v = fait(await valider("sales", copie.id));
    return constat(v.lines[0].unitPrice === dt(80) && (await niveau(a.sku)).reserved === q(7), "Trois gestes, prix convenu gardé, réservation juste.", "Prix ou réservation faux après la copie.");
  });

  scenario("V05", "C", "Annuler une commande alors qu'un BL brouillon existe", "Le message dit de supprimer le brouillon", async () => {
    const d = await valide("sales", "order", await nouveauClient(), [ligne((await nouvelArticle(5)).id, 5)]);
    fait(await transformer("sales", d.id, "delivery"));
    const m = message(await annuler("sales", d.id));
    return constat(/brouillon|supprim/i.test(m), "Message clair.", `« ${m} » : or un brouillon ne s'annule pas, il se supprime. Le document en cause n'est pas nommé.`);
  });

  scenario("V06", "A", "BL validé avec une quantité fausse, pas encore facturé", "Annuler le BL, le refaire : stock et reste à livrer justes", async () => {
    const a = await nouvelArticle(10);
    const cde = await valide("sales", "order", await nouveauClient(), [ligne(a.id, 6)]);
    const bl = await transformeValide("sales", cde.id, "delivery");
    fait(await annuler("sales", bl.id));
    const retour = (await niveau(a.sku)).onHand;
    const bis = fait(await transformer("sales", cde.id, "delivery"));
    fait(await modifier("sales", bis, { lines: [{ ...bis.lines[0], quantity: q(5) }] }));
    fait(await valider("sales", bis.id));
    const n = await niveau(a.sku);
    return constat(retour === q(10) && n.onHand === q(5) && n.reserved === q(1), "Stock 10 → 5, il reste 1 à livrer.", `Stock ${n.onHand / 1000}, réservé ${n.reserved / 1000}.`);
  });

  scenario("V07", "B", "Le client rend 2 pièces sur 6 livrées, avant la facture", "Un retour partiel sans refaire le BL", async () => {
    const a = await nouvelArticle(10);
    const bl = await valide("sales", "delivery", await nouveauClient(), [ligne(a.id, 6)]);
    const r = await transformer("sales", bl.id, "credit_note");
    return constat(!refuse(r), "Retour enregistré depuis le BL.", `« ${message(r)} » Il faut annuler le BL entier et le refaire avec 4, ou facturer 6 puis faire un avoir de 2.`);
  });

  scenario("V08", "A", "Le client rend un article déjà facturé et payé", "Avoir, retour en stock, remboursement, solde à zéro", async () => {
    const a = await nouvelArticle(10);
    const c = await nouveauClient();
    const f = await valide("sales", "invoice", c, [ligne(a.id, 3)]);
    fait(await regler("customer", c, f.total, lettrage(f.id, f.total)));
    const av = fait(await transformer("sales", f.id, "credit_note"));
    fait(await modifier("sales", av, { lines: [{ ...av.lines[0], quantity: q(1) }] }));
    const v = fait(await valider("sales", av.id));
    fait(await regler("customer", c, v.total, { direction: "out", ...lettrage(v.id, v.total) }));
    const [s, n] = [await solde("customer", c), await niveau(a.sku)];
    return constat(s.balance === 0 && n.onHand === q(8), "Stock 7 → 8, solde client 0.", `Solde ${s.balance / 1000}, stock ${n.onHand / 1000}.`);
  });

  scenario("V09", "A", "Le client rend un article cassé", "Avoir sans retour en stock", async () => {
    const a = await nouvelArticle(10);
    const f = await valide("sales", "invoice", await nouveauClient(), [ligne(a.id, 3)]);
    const av = fait(await transformer("sales", f.id, "credit_note"));
    fait(await modifier("sales", av, { ext: { stock: { restock: false } } }));
    fait(await valider("sales", av.id));
    const n = (await niveau(a.sku)).onHand;
    return constat(n === q(7), "Le stock ne bouge pas (case « Retour en stock » décochée).", `Stock ${n / 1000}.`);
  });

  scenario("V10", "A", "Facture faite au mauvais client, déjà réglée", "Libérer le règlement, annuler, refaire au bon client", async () => {
    const [c1, c2, a] = [await nouveauClient(), await nouveauClient(), await nouvelArticle(10)];
    const f = await valide("sales", "invoice", c1, [ligne(a.id, 2)]);
    const p = fait(await regler("customer", c1, f.total, lettrage(f.id, f.total)));
    const bloque = await annuler("sales", f.id);
    fait(await admin.post(`/payments/payments/${p.id}/cancel`, { reason: "Mauvais client" }));
    fait(await annuler("sales", f.id));
    const copie = fait(await admin.post(`/sales/documents/${f.id}/duplicate`));
    fait(await modifier("sales", copie, { customerId: c2 }));
    fait(await valider("sales", copie.id));
    const [s1, n] = [await solde("customer", c1), await niveau(a.sku)];
    return constat(refuse(bloque) && s1.balance === 0 && n.onHand === q(8), "Annulation bloquée tant que le règlement est là, puis tout se corrige. Stock sorti une seule fois.", `Solde ${s1.balance / 1000}, stock ${n.onHand / 1000}.`);
  });

  scenario("V11", "A", "Prix facturé trop cher, corrigé par un avoir, puis le client rend des pièces", "Les deux corrections sont possibles", async () => {
    const a = await nouvelArticle(20);
    const f = await valide("sales", "invoice", await nouveauClient(), [ligne(a.id, 10, 110)]);
    const prix = fait(await transformer("sales", f.id, "credit_note"));
    fait(await modifier("sales", prix, { ext: { stock: { restock: false } }, lines: [{ ...prix.lines[0], unitPrice: dt(10) }] }));
    fait(await valider("sales", prix.id));
    const retour = await transformer("sales", f.id, "credit_note");
    return constat(!refuse(retour), "Le retour reste possible après la correction de prix.", `L'avoir de 10 × 10 DT (sur 1 100 DT facturés) consomme les 10 pièces : le retour est refusé, « ${message(retour)} »`);
  });

  scenario("V12", "B", "Même cas, correction de prix saisie en ligne libre", "Contournement de V11", async () => {
    const a = await nouvelArticle(20);
    const f = await valide("sales", "invoice", await nouveauClient(), [ligne(a.id, 10, 110)]);
    const prix = fait(await transformer("sales", f.id, "credit_note"));
    fait(await modifier("sales", prix, { ext: { stock: { restock: false } }, lines: [ligne(null, 1, 100, { description: "Erreur de prix" })] }));
    fait(await valider("sales", prix.id));
    const retour = await transformer("sales", f.id, "credit_note");
    return constat(!refuse(retour), "Une ligne libre « Erreur de prix » laisse le retour possible.", message(retour));
  });

  scenario("V13", "B", "Avoir sans facture d'origine", "Au moins une alerte : rien ne limite le montant", async () => {
    const a = await nouvelArticle(1);
    const av = fait(await creer("sales", "credit_note", await nouveauClient(), [ligne(a.id, 50, 1000)]));
    const m = await alertes("sales", av.id);
    const v = await valider("sales", av.id);
    return constat(m.length > 0 || refuse(v), m.join(" ") || message(v), `Avoir de ${v.data.total / 1000} DT validé sans alerte pour un client qui n'a jamais acheté ; ${(await niveau(a.sku)).onHand / 1000 - 1} pièces entrent en stock.`);
  });

  scenario("V14", "B", "Le client demande un délai de paiement après la facture", "Changer l'échéance sans refaire la facture", async () => {
    const f = await valide("sales", "invoice", await nouveauClient(), [ligne((await nouvelArticle(5)).id, 1)]);
    const r = await modifier("sales", f, { dueDate: jour(60) });
    return constat(!refuse(r), "Échéance modifiable.", `« ${message(r)} » La facture reste « en retard ».`);
  });

  scenario("V15", "C", "N° de bon de commande du client oublié sur une facture validée", "Ajouter la référence sans refaire la facture", async () => {
    const f = await valide("sales", "invoice", await nouveauClient(), [ligne((await nouvelArticle(5)).id, 1)]);
    const r = await modifier("sales", f, { reference: "BC-CLIENT-77" });
    return constat(!refuse(r), "Référence modifiable.", `« ${message(r)} » Il faut annuler et refaire la facture (nouveau numéro).`);
  });

  scenario("V16", "B", "Même facture saisie deux fois (sans devis ni commande)", "Une alerte avant de valider", async () => {
    const [c, a] = [await nouveauClient(), await nouvelArticle(20)];
    await valide("sales", "invoice", c, [ligne(a.id, 3)]);
    const bis = fait(await creer("sales", "invoice", c, [ligne(a.id, 3)]));
    const m = await alertes("sales", bis.id);
    return constat(m.length > 0, m.join(" "), "Même client, même jour, mêmes lignes, même total : aucune alerte.");
  });

  scenario("V17", "C", "Le même article scanné sur deux lignes", "Une alerte, ou les lignes regroupées", async () => {
    const a = await nouvelArticle(20);
    const d = fait(await creer("sales", "delivery", await nouveauClient(), [ligne(a.id, 3), ligne(a.id, 3)]));
    const m = await alertes("sales", d.id);
    return constat(m.length > 0, m.join(" "), "Aucune alerte à la validation.");
  });

  scenario("V18", "B", "Prix tapé dix fois trop cher", "Une alerte si le prix est loin du tarif", async () => {
    const a = await nouvelArticle(20);
    const liste = (await admin.get("/products/options")).data.priceLists.find((l: any) => l.isDefault);
    const p = (await admin.get(`/products/items/${a.produit}`)).data;
    fait(await admin.put(`/products/items/${a.produit}`, { ...p, prices: [{ priceListId: liste.id, variantId: null, price: dt(100), minQty: 0, validFrom: null, validTo: null }] }));
    const d = fait(await creer("sales", "invoice", await nouveauClient(), [ligne(a.id, 1, 1000)]));
    const m = await alertes("sales", d.id);
    return constat(m.length > 0, m.join(" "), "Tarif 100 DT, facturé 1 000 DT : aucune alerte (seule la vente à perte est contrôlée).");
  });

  scenario("V19", "B", "Commande de 1 000 au lieu de 10 : bien plus que le stock", "Une alerte à la validation de la commande", async () => {
    const a = await nouvelArticle(10);
    const d = fait(await creer("sales", "order", await nouveauClient(), [ligne(a.id, 1000)]));
    const m = await alertes("sales", d.id);
    return constat(m.length > 0, m.join(" "), "10 en stock, 1 000 commandés : aucune alerte. Le manque n'apparaît qu'au BL.");
  });

  scenario("V20", "B", "Livrer à un client la marchandise réservée pour un autre", "Une alerte", async () => {
    const a = await nouvelArticle(10);
    await valide("sales", "order", await nouveauClient(), [ligne(a.id, 10)]);
    const bl = fait(await creer("sales", "delivery", await nouveauClient(), [ligne(a.id, 10)]));
    const m = await alertes("sales", bl.id);
    fait(await valider("sales", bl.id));
    return constat(m.length > 0, m.join(" "), `BL validé sans alerte. Disponible : ${(await niveau(a.sku)).available / 1000}. Le premier client ne sera pas servi.`);
  });

  scenario("V21", "C", "Transformer un devis expiré", "Une alerte : les prix ont pu changer", async () => {
    const d = await valide("sales", "quote", await nouveauClient(), [ligne((await nouvelArticle()).id, 1)], { date: jour(-90), dueDate: jour(-60) });
    const cde = fait(await transformer("sales", d.id, "order"));
    const m = await alertes("sales", cde.id);
    return constat(m.length > 0, m.join(" "), "Devis expiré depuis 60 jours, transformé et prêt à valider sans alerte.");
  });

  scenario("V22", "B", "Vendre à un client désactivé", "Refus ou alerte", async () => {
    const c = await nouveauClient();
    fait(await admin.put(`/sales/customers/${c}`, { ...(await admin.get(`/sales/customers/${c}`)).data, isActive: false }));
    const r = await creer("sales", "invoice", c, [ligne((await nouvelArticle(5)).id, 1)]);
    const m = refuse(r) ? message(r) : (await alertes("sales", r.data.id)).join(" ");
    return constat(m !== "", m, "Facture créée et validable sans alerte (par exemple en dupliquant un ancien document).");
  });

  scenario("V23", "B", "Vendre un article archivé", "Refus ou alerte", async () => {
    const a = await nouvelArticle(5);
    fait(await admin.post(`/products/items/${a.produit}/archive`, { active: false }));
    const r = await creer("sales", "invoice", await nouveauClient(), [ligne(a.id, 1)]);
    const m = refuse(r) ? message(r) : (await alertes("sales", r.data.id)).join(" ");
    return constat(m !== "", m, "Facture créée et validable sans alerte.");
  });

  scenario("V24", "B", "Facturer une société sans matricule fiscal", "Une alerte avant de valider", async () => {
    const f = fait(await creer("sales", "invoice", await nouveauClient({ kind: "company", matriculeFiscal: null }), [ligne((await nouvelArticle(5)).id, 1)]));
    const m = await alertes("sales", f.id);
    return constat(m.length > 0, m.join(" "), "Aucune alerte. Le client réclamera une facture corrigée.");
  });

  scenario("V25", "A", "Annuler par erreur le bon document", "Le refaire depuis l'origine, sans rien perdre", async () => {
    const a = await nouvelArticle(10);
    const cde = await valide("sales", "order", await nouveauClient(), [ligne(a.id, 4)]);
    const f = await transformeValide("sales", cde.id, "invoice");
    fait(await annuler("sales", f.id));
    const g = await transformeValide("sales", cde.id, "invoice");
    return constat(g.total === f.total && (await niveau(a.sku)).onHand === q(6), "La commande se retransforme, même total. Le numéro annulé reste dans la liste.", "Total ou stock faux.");
  });

  scenario("V26", "B", "Annuler une facture d'il y a deux mois, déjà remise au client", "Une alerte : un avoir est préférable", async () => {
    const f = await valide("sales", "invoice", await nouveauClient(), [ligne((await nouvelArticle()).id, 1)], { date: jour(-60), ext: { stock: { move: false } } }).catch(() => null);
    if (!f) return ecart("Scénario impossible.");
    const r = await admin.post(`/sales/documents/${f.id}/cancel`, { reason: "Audit", received: true });
    return constat(refuse(r), `L'écran demande si le client l'a reçue. « ${message(r)} »`, "Annulée sans mise en garde : le chiffre d'affaires et la TVA d'un mois déjà déclaré changent. Seule la clôture de période l'empêche.");
  });

  scenario("V27", "A", "Le client change d'adresse ou de nom après la facture", "L'ancienne facture ne change pas", async () => {
    const c = await nouveauClient({ address: "Rue A" });
    const f = await valide("sales", "invoice", c, [ligne((await nouvelArticle(5)).id, 1)]);
    fait(await admin.put(`/sales/customers/${c}`, { ...(await admin.get(`/sales/customers/${c}`)).data, address: "Rue B" }));
    const d = await lire("sales", f.id);
    return constat(d.customer.address === "Rue A", "La facture garde l'adresse d'origine.", "L'adresse de la facture a changé.");
  });

  scenario("V28", "B", "Un BL reste en brouillon", "La marchandise reste réservée tant qu'elle n'est pas sortie", async () => {
    const a = await nouvelArticle(10);
    const cde = await valide("sales", "order", await nouveauClient(), [ligne(a.id, 10)]);
    fait(await transformer("sales", cde.id, "delivery"));
    const n = await niveau(a.sku);
    return constat(n.available === 0, "Toujours réservée.", `Le brouillon suffit à libérer la réservation : ${n.available / 1000} affichés disponibles alors qu'ils sont promis.`);
  });

  scenario("V29", "A", "Deux employés transforment la même commande", "Le deuxième est refusé", async () => {
    const cde = await valide("sales", "order", await nouveauClient(), [ligne((await nouvelArticle(10)).id, 4)]);
    const r = await Promise.all([transformer("sales", cde.id, "invoice"), transformer("sales", cde.id, "invoice")]);
    return constat(r.filter(refuse).length === 1, `Un seul document créé. « ${message(r.find(refuse) ?? r[0])} »`, "Deux factures pour la même commande.");
  });

  scenario("V30", "A", "Le client ajoute 3 pièces à une commande déjà livrée en partie", "Le BL accepte une ligne en plus", async () => {
    const a = await nouvelArticle(20);
    const cde = await valide("sales", "order", await nouveauClient(), [ligne(a.id, 5)]);
    const bl = fait(await transformer("sales", cde.id, "delivery"));
    fait(await modifier("sales", bl, { lines: [bl.lines[0], ligne(a.id, 3)] }));
    fait(await valider("sales", bl.id));
    const n = await niveau(a.sku);
    return constat(n.onHand === q(12) && n.reserved === 0, "Ligne ajoutée au BL : 8 sortis, commande soldée.", `Stock ${n.onHand / 1000}, réservé ${n.reserved / 1000}.`);
  });

  scenario("V31", "A", "Annuler l'avoir d'une facture", "La facture redevient due du même montant", async () => {
    const f = await valide("sales", "invoice", await nouveauClient(), [ligne((await nouvelArticle(5)).id, 2)]);
    const av = await transformeValide("sales", f.id, "credit_note");
    const pendant = await reste("sales", f.id);
    fait(await annuler("sales", av.id));
    const apres = await reste("sales", f.id);
    return constat(pendant < f.total && apres === f.total, "Reste dû rétabli en entier.", `Reste ${apres / 1000} sur ${f.total / 1000}.`);
  });

  scenario("V32", "A", "Facture validée au mauvais client, pas encore remise", "La corriger sans perdre le numéro", async () => {
    const a = await nouvelArticle(10);
    const f = await valide("sales", "invoice", await nouveauClient(), [ligne(a.id, 4)]);
    const bon = await nouveauClient();
    const r = await admin.post(`/sales/documents/${f.id}/correct`, { ...f, customerId: bon, lines: [ligne(a.id, 3)], received: false, reason: "Audit" });
    return constat(!refuse(r) && r.data.number === f.number && (await niveau(a.sku)).onHand === q(7) && (await solde("customer", f.customerId)).balance === 0 && (await solde("customer", bon)).balance === r.data.total,
      "Même numéro, bon client, stock et soldes justes.", message(r) || "Numéro, stock ou solde faux.");
  });
});
void conforme;
