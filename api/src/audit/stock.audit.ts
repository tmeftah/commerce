import { describe } from "vitest";
import { session, type Client } from "../test-app";
import { admin, annuler, conforme, constat, depot, fait, jour, ligne, message, niveau, nouveauClient, nouvelArticle, operation, preparer, q, refuse, scenario, valide } from "./outils";

let depot2: number;
let magasinier: Client; // validates, but may not go below zero
preparer(async () => {
  depot2 = fait(await admin.post("/stock/warehouses", { code: "AUD2", name: "Dépôt audit" })).id;
  const role = fait(await admin.post("/core/roles", { name: "Chef de dépôt audit", permissions: ["stock.levels.view", "stock.movements.view", "stock.adjustments.manage", "stock.operations.validate"] })).id;
  fait(await admin.post("/core/users", { username: "magasin-audit", name: "Chef de dépôt", roleIds: [role], password: "audit-magasin-1" }));
  magasinier = await session("magasin-audit", "audit-magasin-1");
});

describe("Stock", () => {
  scenario("S01", "B", "Transfert validé par erreur", "Un bouton « Annuler »", async () => {
    const a = await nouvelArticle(10);
    const t = await operation("transfer", [{ variantId: a.id, quantity: q(4) }], { targetWarehouseId: depot2 });
    const r = await admin.post(`/stock/operations/${t.id}/cancel`, { reason: "Audit" });
    return constat(!refuse(r), "Annulable.", `Pas d'annulation (${r.status}) pour les ajustements, transferts et inventaires : il faut saisir soi-même l'opération inverse, sans lien avec la première.`);
  });

  scenario("S02", "B", "Transférer plus que le stock", "Refus pour un employé, confirmation pour un responsable", async () => {
    const a = await nouvelArticle(3);
    const t = await operation("transfer", [{ variantId: a.id, quantity: q(5) }], { targetWarehouseId: depot2 }, false);
    const m = await magasinier.post(`/stock/operations/${t.id}/validate`);
    if (!refuse(m)) return constat(false, "", "Accepté même pour un employé.");
    const check = await admin.get(`/stock/operations/${t.id}/check`);
    const r = await admin.post(`/stock/operations/${t.id}/validate`);
    const n = (await admin.get(`/stock/levels?q=${a.sku}&warehouseId=${await depot()}`)).data.items[0]?.onHand;
    return constat(refuse(r) || check.status === 200, message(r) || "Alerte affichée avant.", `Employé : refusé, « ${message(m)} ». Mais administrateur et gérant valident sans être prévenus : le dépôt passe à ${n / 1000}.`);
  });

  scenario("S03", "B", "Ajustement de −100 au lieu de −10", "Refus pour un employé, confirmation pour un responsable", async () => {
    const a = await nouvelArticle(20);
    const o = await operation("adjustment", [{ variantId: a.id, quantity: q(-100) }], {}, false);
    const m = await magasinier.post(`/stock/operations/${o.id}/validate`);
    if (!refuse(m)) return constat(false, "", "Accepté même pour un employé.");
    const check = await admin.get(`/stock/operations/${o.id}/check`);
    const r = await admin.post(`/stock/operations/${o.id}/validate`);
    return constat(refuse(r) || check.status === 200, "Confirmation demandée.", `Employé : refusé. Mais administrateur et gérant valident sans être prévenus : stock ${(await niveau(a.sku)).onHand / 1000}.`);
  });

  scenario("S04", "A", "Ventes faites entre le comptage et sa validation", "Elles restent comptées", async () => {
    const a = await nouvelArticle(20);
    const o = await operation("count", [{ variantId: a.id, quantity: q(19) }], {}, false);
    await valide("sales", "delivery", await nouveauClient(), [ligne(a.id, 5)]);
    fait(await admin.post(`/stock/operations/${o.id}/validate`));
    const n = (await niveau(a.sku)).onHand;
    return constat(n === q(14), "Compté 19, vendu 5 : stock 14.", `Stock ${n / 1000}.`);
  });

  scenario("S05", "A", "Erreur dans un inventaire validé", "Refaire un comptage corrige", async () => {
    const a = await nouvelArticle(20);
    await operation("count", [{ variantId: a.id, quantity: q(200) }]);
    await operation("count", [{ variantId: a.id, quantity: q(20) }]);
    const n = (await niveau(a.sku)).onHand;
    return constat(n === q(20), "Le deuxième comptage remet 20 ; les deux restent dans l'historique.", `Stock ${n / 1000}.`);
  });

  scenario("S06", "B", "Changer un article stocké en service alors qu'il a du stock", "Refus, avec la marche à suivre", async () => {
    const a = await nouvelArticle(10);
    const p = (await admin.get(`/products/items/${a.produit}`)).data;
    const r = await admin.put(`/products/items/${a.produit}`, { ...p, type: "service" });
    return constat(refuse(r), message(r), "Accepté sans alerte : les 10 pièces ne sont plus suivies, les ventes ne sortent plus rien.");
  });

  scenario("S07", "B", "Désactiver un dépôt qui contient du stock", "Refus, avec la marche à suivre", async () => {
    const a = await nouvelArticle(10);
    const w = fait(await admin.post("/stock/warehouses", { code: "AUD3", name: "Dépôt à fermer" }));
    await operation("transfer", [{ variantId: a.id, quantity: q(4) }], { targetWarehouseId: w.id });
    const r = await admin.put(`/stock/warehouses/${w.id}`, { code: "AUD3", name: "Dépôt à fermer", isActive: false });
    return constat(refuse(r), message(r), "Accepté sans alerte : la marchandise reste dans un dépôt qu'on ne peut plus choisir.");
  });

  scenario("S08", "A", "Vendre plus que le stock", "Refus pour un vendeur, confirmation pour un responsable", async () => {
    const a = await nouvelArticle(2);
    const { data } = await admin.post("/sales/documents", { type: "delivery", customerId: await nouveauClient(), date: jour(), lines: [ligne(a.id, 5)] });
    const issues = fait(await admin.get(`/sales/documents/${data.id}/check`)).issues;
    return constat(issues.length > 0, `« ${issues[0]?.message} »`, "Aucune alerte.");
  });

  scenario("S09", "A", "Annuler un BL : la marchandise revient", "Retour dans le même dépôt", async () => {
    const a = await nouvelArticle(10);
    await operation("transfer", [{ variantId: a.id, quantity: q(6) }], { targetWarehouseId: depot2 });
    const bl = await valide("sales", "delivery", await nouveauClient(), [ligne(a.id, 4)], { ext: { stock: { warehouseId: depot2 } } });
    fait(await annuler("sales", bl.id));
    const n = (await admin.get(`/stock/levels?q=${a.sku}&warehouseId=${depot2}`)).data.items[0].onHand;
    return n === q(6) ? conforme("Les 4 pièces reviennent dans leur dépôt.") : constat(false, "", `Dépôt d'origine : ${n / 1000}.`);
  });

  scenario("S10", "A", "Supprimer un article déjà vendu", "Refus, archivage proposé", async () => {
    const a = await nouvelArticle(5);
    await valide("sales", "delivery", await nouveauClient(), [ligne(a.id, 1)]);
    const r = await admin.del(`/products/items/${a.produit}`);
    return constat(refuse(r), `« ${message(r)} »`, "Supprimé.");
  });
});
