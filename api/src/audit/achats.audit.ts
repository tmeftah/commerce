import { describe } from "vitest";
import { session } from "../test-app";
import {
  admin, alertes, annuler, constat, creer, dt, fait, jour, lettrage, ligne, message, modifier, niveau, nouveauClient, nouveauFournisseur, nouvelArticle, preparer, q, refuse, regler, scenario, solde,
  transformer, transformeValide, valide, valider,
} from "./outils";

preparer();
const cout = async (sku: string) => (await niveau(sku)).unitCost as number;

describe("Achats", () => {
  scenario("A01", "A", "Commandé 10, reçu 8 : le reste ne viendra jamais", "On peut solder la commande fournisseur", async () => {
    const a = await nouvelArticle();
    const cf = await valide("purchases", "order", await nouveauFournisseur(), [ligne(a.id, 10, 20)]);
    const br = fait(await transformer("purchases", cf.id, "receipt"));
    fait(await modifier("purchases", br, { lines: [{ ...br.lines[0], quantity: q(8) }] }));
    fait(await valider("purchases", br.id));
    const r = await annuler("purchases", cf.id);
    const solder = await admin.post(`/purchases/documents/${cf.id}/close`, { reason: "Audit" });
    return constat(!refuse(r) || !refuse(solder), "Commande soldée.", `Annulation refusée, pas de fonction « Solder » (${solder.status}). Les 2 manquants comptent toujours « en commande » : le réapprovisionnement ne les redemande pas.`);
  });

  scenario("A02", "B", "Le fournisseur livre 12 au lieu de 10", "On peut recevoir les 12", async () => {
    const a = await nouvelArticle();
    const cf = await valide("purchases", "order", await nouveauFournisseur(), [ligne(a.id, 10, 20)]);
    const br = fait(await transformer("purchases", cf.id, "receipt"));
    const direct = await modifier("purchases", br, { lines: [{ ...br.lines[0], quantity: q(12) }] });
    fait(await modifier("purchases", br, { lines: [br.lines[0], ligne(a.id, 2, 20)] }));
    fait(await valider("purchases", br.id));
    return constat((await niveau(a.sku)).onHand === q(12), `Taper 12 est refusé (« ${message(direct)} »), mais une 2e ligne de 2 passe.`, "Les 2 pièces en plus ne peuvent pas entrer.");
  });

  scenario("A03", "A", "Prix de réception tapé dix fois trop haut, puis bon annulé", "Le prix fournisseur revient à l'ancien", async () => {
    const [f, a] = [await nouveauFournisseur(), await nouvelArticle()];
    await valide("purchases", "receipt", f, [ligne(a.id, 10, 20)]);
    const br = await valide("purchases", "receipt", f, [ligne(a.id, 10, 200)]);
    fait(await annuler("purchases", br.id));
    const p = (await admin.get(`/products/items/${a.produit}`)).data.suppliers.find((s: any) => s.supplierId === f);
    const c = await cout(a.sku);
    return constat(p.purchasePrice === dt(20) && c === dt(20), "Prix fournisseur et coût moyen rétablis à 20 DT.", `Coût moyen rétabli (${c / 1000} DT), mais le prix fournisseur reste à ${p.purchasePrice / 1000} DT : prochaines commandes et prix de vente calculés faux.`);
  });

  scenario("A04", "B", "Prix de réception dix fois trop haut, avant de valider", "Une alerte si le prix s'écarte du dernier achat", async () => {
    const [f, a] = [await nouveauFournisseur(), await nouvelArticle()];
    await valide("purchases", "receipt", f, [ligne(a.id, 10, 20)]);
    const br = fait(await creer("purchases", "receipt", f, [ligne(a.id, 10, 200)]));
    const m = await alertes("purchases", br.id);
    return constat(m.length > 0, m.join(" "), "De 20 à 200 DT : aucune alerte. Le coût moyen et le prix fournisseur suivent l'erreur.");
  });

  scenario("A05", "A", "La facture du fournisseur est plus chère que la réception", "Une alerte et un coût moyen corrigé", async () => {
    const a = await nouvelArticle();
    const br = await valide("purchases", "receipt", await nouveauFournisseur(), [ligne(a.id, 10, 20)]);
    const ff = fait(await transformer("purchases", br.id, "invoice"));
    fait(await modifier("purchases", ff, { supplierReference: "ECART-1", lines: [{ ...ff.lines[0], unitPrice: dt(25) }] }));
    const m = await alertes("purchases", ff.id);
    fait(await valider("purchases", ff.id));
    const c = await cout(a.sku);
    return constat(m.length > 0 || c === dt(25), `Coût ${c / 1000} DT. ${m.join(" ")}`, `Reçu à 20, facturé à 25 : aucune alerte, le coût moyen reste à ${c / 1000} DT. La marge affichée est trop belle.`);
  });

  scenario("A06", "A", "Corriger une réception déjà facturée", "Un ordre clair : facture, puis réception", async () => {
    const a = await nouvelArticle();
    const br = await valide("purchases", "receipt", await nouveauFournisseur(), [ligne(a.id, 10, 20)]);
    const ff = await transformeValide("purchases", br.id, "invoice", { supplierReference: "COR-1" });
    const r = await annuler("purchases", br.id);
    fait(await annuler("purchases", ff.id));
    fait(await annuler("purchases", br.id));
    return constat(refuse(r) && (await niveau(a.sku)).onHand === 0, `D'abord refusé (« ${message(r)} »), puis tout s'annule.`, "Stock faux après les annulations.");
  });

  scenario("A07", "B", "Annuler une réception dont la marchandise est déjà vendue", "Refus, ou confirmation pour un responsable", async () => {
    const a = await nouvelArticle();
    const br = await valide("purchases", "receipt", await nouveauFournisseur(), [ligne(a.id, 10, 20)]);
    await valide("sales", "delivery", await nouveauClient(), [ligne(a.id, 7)]);
    const role = fait(await admin.post("/core/roles", { name: "Acheteur audit", permissions: ["purchases.receipt.view", "purchases.documents.cancel"] })).id;
    fait(await admin.post("/core/users", { username: "acheteur-audit", name: "Acheteur", roleIds: [role], password: "audit-acheteur-1" }));
    const m = await (await session("acheteur-audit", "audit-acheteur-1")).post(`/purchases/documents/${br.id}/cancel`, { reason: "Audit" });
    if (!refuse(m)) return constat(false, "", "Acceptée même sans le droit « stock négatif ».");
    const r = await annuler("purchases", br.id);
    const n = (await niveau(a.sku)).onHand;
    return constat(refuse(r), `« ${message(r)} »`, `Sans le droit « stock négatif » : refusé, « ${message(m)} ». Mais administrateur et gérant annulent sans être prévenus : stock ${n / 1000}.`);
  });

  scenario("A08", "B", "Rendre au fournisseur des pièces défectueuses avant sa facture", "Un retour partiel depuis la réception", async () => {
    const a = await nouvelArticle();
    const br = await valide("purchases", "receipt", await nouveauFournisseur(), [ligne(a.id, 10, 20)]);
    const r = await transformer("purchases", br.id, "credit_note");
    return constat(!refuse(r), "Retour depuis la réception.", `« ${message(r)} » Il faut annuler la réception et la refaire, ou passer par un ajustement de stock.`);
  });

  scenario("A09", "C", "Numéro de facture fournisseur mal tapé, vu après validation", "Corriger le numéro sans tout refaire", async () => {
    const ff = await valide("purchases", "invoice", await nouveauFournisseur(), [ligne((await nouvelArticle()).id, 1, 20)]);
    const r = await modifier("purchases", ff, { supplierReference: "BON-NUMERO" });
    return constat(!refuse(r), "Numéro modifiable.", `« ${message(r)} » Si elle est payée, il faut aussi défaire le règlement.`);
  });

  scenario("A10", "A", "La même facture fournisseur arrive deux fois", "Refus", async () => {
    const [f, a] = [await nouveauFournisseur(), await nouvelArticle()];
    await valide("purchases", "invoice", f, [ligne(a.id, 1, 20)], { supplierReference: "F-2026-77" });
    const r = await creer("purchases", "invoice", f, [ligne(a.id, 1, 20)], { supplierReference: "f-2026-77 " });
    return constat(refuse(r), `« ${message(r)} »`, "Deuxième saisie acceptée.");
  });

  scenario("A11", "B", "Même numéro, écrit autrement (F2026/77 et F-2026-77)", "Une alerte", async () => {
    const [f, a] = [await nouveauFournisseur(), await nouvelArticle()];
    await valide("purchases", "invoice", f, [ligne(a.id, 1, 20)], { supplierReference: "F-2026-77" });
    const r = await creer("purchases", "invoice", f, [ligne(a.id, 1, 20)], { supplierReference: "F2026/77" });
    const m = refuse(r) ? message(r) : (await alertes("purchases", r.data.id)).join(" ");
    return constat(m !== "", m, "Acceptée sans alerte : même fournisseur, même jour, même montant. Risque de payer deux fois.");
  });

  scenario("A12", "A", "Retour au fournisseur d'une marchandise facturée et payée", "Avoir, stock sorti, remboursement, solde à zéro", async () => {
    const [f, a] = [await nouveauFournisseur(), await nouvelArticle()];
    const ff = await valide("purchases", "invoice", f, [ligne(a.id, 5, 20)]);
    fait(await regler("supplier", f, ff.total, lettrage(ff.id, ff.total)));
    const av = await transformeValide("purchases", ff.id, "credit_note", { supplierReference: "AV-1" });
    fait(await regler("supplier", f, av.total, { direction: "in", ...lettrage(av.id, av.total) }));
    const [s, n] = [await solde("supplier", f), await niveau(a.sku)];
    return constat(n.onHand === 0 && Math.abs(s.balance) <= 1000, `Stock 0, solde ${s.balance / 1000} DT.`, `Stock ${n.onHand / 1000}, solde ${s.balance / 1000} DT.`);
  });

  scenario("A13", "B", "Relancer deux fois le réapprovisionnement", "Pas de commandes en double", async () => {
    const [f, a] = [await nouveauFournisseur(), await nouvelArticle()];
    await valide("purchases", "receipt", f, [ligne(a.id, 1, 20)]);
    const w = (await admin.get("/stock/warehouses/options")).data.find((x: any) => x.isDefault).id;
    fait(await admin.put("/stock/levels/min", { variantId: a.id, warehouseId: w, minQty: q(10) }));
    const lancer = async () => {
      const manque = (await admin.get(`/purchases/needs?warehouseId=${w}`)).data.items.filter((n: any) => n.variantId === a.id);
      if (!manque.length) return { status: 200, data: null };
      return admin.post("/purchases/orders", { date: jour(0), ext: { stock: { warehouseId: w } }, lines: manque.map((n: any) => ({ ...n, supplierId: n.offers[0].supplierId, unitPrice: n.offers[0].unitPrice })) });
    };
    fait(await lancer());
    await lancer();
    const cdes = (await admin.get(`/purchases/documents?type=order&supplierId=${f}`)).data.items.length;
    return constat(cdes === 1, "Une seule commande brouillon.", `${cdes} commandes brouillon pour le même besoin : les brouillons ne sont pas comptés.`);
  });

  scenario("A14", "A", "Date de réception dans le futur", "Refus", async () => {
    const d = fait(await creer("purchases", "receipt", await nouveauFournisseur(), [ligne((await nouvelArticle()).id, 1, 20)], { date: jour(3) }));
    const r = await valider("purchases", d.id);
    return constat(refuse(r), `« ${message(r)} »`, "Acceptée.");
  });
});
