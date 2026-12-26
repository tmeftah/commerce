// Nobody follows devis → commande → BL → facture to the letter: steps are skipped, typed late or in
// another order. The app must let it happen, and stock, reservations and balances must stay right.
import { describe } from "vitest";
import {
  admin, alertes, constat, rattacher, creer, dt, fait, jour, lettrage, ligne, message, modifier, niveau, nouveauClient, nouveauFournisseur, nouvelArticle, preparer, q, refuse, regler, reste, scenario, solde,
  transformer, transformeValide, valide, valider,
} from "./outils";

preparer();

describe("Ordre libre", () => {
  scenario("L01", "A", "Vente au comptoir : facture directe, sans devis, commande ni BL", "Accepté, le stock sort", async () => {
    const a = await nouvelArticle(10);
    await valide("sales", "invoice", await nouveauClient(), [ligne(a.id, 3)]);
    const n = (await niveau(a.sku)).onHand;
    return constat(n === q(7), "Accepté, stock 10 → 7.", `Stock ${n / 1000}.`);
  });

  scenario("L02", "A", "Commande facturée d'abord, livrée ensuite", "La marchandise sort une seule fois", async () => {
    const a = await nouvelArticle(10);
    const cde = await valide("sales", "order", await nouveauClient(), [ligne(a.id, 4)]);
    await transformeValide("sales", cde.id, "invoice");
    await transformeValide("sales", cde.id, "delivery");
    const n = await niveau(a.sku);
    return constat(n.onHand === q(6) && n.reserved === 0, "Stock 10 → 6, plus rien de réservé.", `Stock ${n.onHand / 1000}, réservé ${n.reserved / 1000}.`);
  });

  scenario("L03", "A", "Facture directe, puis le client demande un BL", "Un BL depuis la facture, sans sortir le stock deux fois", async () => {
    const [c, a] = [await nouveauClient(), await nouvelArticle(10)];
    const f = await valide("sales", "invoice", c, [ligne(a.id, 3)]);
    const r = await transformer("sales", f.id, "delivery");
    if (!refuse(r)) {
      fait(await valider("sales", r.data.id));
      const n = (await niveau(a.sku)).onHand;
      return constat(n === q(7), "BL lié à la facture, stock sorti une fois.", `Stock ${n / 1000}.`);
    }
    const bl = fait(await creer("sales", "delivery", c, [ligne(a.id, 3)]));
    const m = await alertes("sales", bl.id);
    fait(await valider("sales", bl.id));
    const n = (await niveau(a.sku)).onHand;
    return constat(n === q(7) || m.length > 0, m.join(" "), `Impossible depuis la facture. Un BL saisi à part ressort la marchandise : stock ${n / 1000} au lieu de 7, sans alerte.`);
  });

  scenario("L04", "A", "BL saisi à la main alors qu'une commande du client existe", "Rattacher le BL à la commande, ou au moins prévenir", async () => {
    const [c, a] = [await nouveauClient(), await nouvelArticle(10)];
    await valide("sales", "order", c, [ligne(a.id, 4)]);
    const bl = fait(await creer("sales", "delivery", c, [ligne(a.id, 4)]));
    const m = await alertes("sales", bl.id);
    const lien = await rattacher("sales", bl.id);
    fait(await valider("sales", bl.id));
    const n = await niveau(a.sku);
    return constat(m.length > 0 && !refuse(lien) && n.reserved === 0 && n.onHand === q(6), "Alerte et bouton « Rattacher » : 4 livrés, plus rien de réservé.", `Sans lien ni alerte : 4 livrés, mais ${n.reserved / 1000} toujours réservés. La commande risque d'être livrée une deuxième fois.`);
  });

  scenario("L05", "A", "Facture saisie à la main alors que la marchandise est déjà sortie par un BL", "Rattacher la facture au BL, ou au moins prévenir", async () => {
    const [c, a] = [await nouveauClient(), await nouvelArticle(10)];
    await valide("sales", "delivery", c, [ligne(a.id, 4)]);
    const f = fait(await creer("sales", "invoice", c, [ligne(a.id, 4)]));
    const m = await alertes("sales", f.id);
    const lien = await rattacher("sales", f.id);
    fait(await valider("sales", f.id));
    const n = (await niveau(a.sku)).onHand;
    return constat(m.length > 0 && !refuse(lien) && n === q(6), "Alerte et bouton « Rattacher » : le stock sort une seule fois.", `Sans lien ni alerte : stock ${n / 1000} au lieu de 6, et le BL reste « à facturer ».`);
  });

  scenario("L06", "A", "Réception saisie à la main alors qu'une commande fournisseur existe", "Rattacher la réception, ou au moins prévenir", async () => {
    const [f, a] = [await nouveauFournisseur(), await nouvelArticle()];
    const cf = await valide("purchases", "order", f, [ligne(a.id, 10, 20)]);
    const br = fait(await creer("purchases", "receipt", f, [ligne(a.id, 10, 20)]));
    const m = await alertes("purchases", br.id);
    const lien = await rattacher("purchases", br.id);
    fait(await valider("purchases", br.id));
    const encore = !refuse(await transformer("purchases", cf.id, "receipt"));
    return constat(m.length > 0 && !refuse(lien) && !encore, "Alerte et bouton « Rattacher » : la commande n'attend plus rien.", "Sans lien ni alerte : la commande attend toujours 10 pièces déjà reçues.");
  });

  scenario("L07", "A", "Vendu avant d'avoir saisi la réception", "Un responsable peut passer ; stock et coût justes après la réception", async () => {
    const a = await nouvelArticle();
    const bl = fait(await creer("sales", "delivery", await nouveauClient(), [ligne(a.id, 3)]));
    const m = await alertes("sales", bl.id);
    fait(await valider("sales", bl.id));
    await valide("purchases", "receipt", await nouveauFournisseur(), [ligne(a.id, 10, 20)]);
    const n = await niveau(a.sku);
    return constat(m.length > 0 && n.onHand === q(7) && n.unitCost === dt(20), "Alerte à confirmer, puis stock 7 et coût 20 DT.", `Stock ${n.onHand / 1000}, coût ${n.unitCost / 1000}.`);
  });

  scenario("L08", "A", "Facture du fournisseur saisie avant la réception de la même commande", "La marchandise entre une seule fois", async () => {
    const a = await nouvelArticle();
    const cf = await valide("purchases", "order", await nouveauFournisseur(), [ligne(a.id, 10, 20)]);
    await transformeValide("purchases", cf.id, "invoice", { supplierReference: "L08" });
    await transformeValide("purchases", cf.id, "receipt");
    const n = (await niveau(a.sku)).onHand;
    return constat(n === q(10), "Stock 10.", `Stock ${n / 1000}.`);
  });

  scenario("L09", "A", "Le client paie avant la facture", "L'argent attend, puis règle la facture", async () => {
    const c = await nouveauClient();
    const p = fait(await regler("customer", c, dt(1000)));
    const f = await valide("sales", "invoice", c, [ligne((await nouvelArticle(5)).id, 1)]);
    fait(await admin.put(`/payments/payments/${p.id}/allocations`, lettrage(f.id, f.total)));
    const s = await solde("customer", c);
    return constat((await reste("sales", f.id)) === 0 && s.balance === f.total - dt(1000), "Facture réglée, le reste demeure en avance.", `Solde ${s.balance / 1000}.`);
  });

  scenario("L10", "A", "Prix, quantité et articles changés au moment de facturer la commande", "Accepté ; le reste à facturer suit", async () => {
    const [a, b] = [await nouvelArticle(10), await nouvelArticle(10)];
    const cde = await valide("sales", "order", await nouveauClient(), [ligne(a.id, 5)]);
    const f = fait(await transformer("sales", cde.id, "invoice"));
    fait(await modifier("sales", f, { lines: [{ ...f.lines[0], quantity: q(3), unitPrice: dt(90) }, ligne(b.id, 1)] }));
    fait(await valider("sales", f.id));
    const [na, nb] = [await niveau(a.sku), await niveau(b.sku)];
    return constat(na.onHand === q(7) && na.reserved === q(2) && nb.onHand === q(9), "Accepté : 3 facturés, 2 encore à servir, article ajouté sorti.", `Stock ${na.onHand / 1000}, réservé ${na.reserved / 1000}.`);
  });

  scenario("L11", "B", "Facturer un BL à un autre client que prévu (société du même patron)", "Possible avant validation", async () => {
    const [c2, a] = [await nouveauClient(), await nouvelArticle(10)];
    const bl = await valide("sales", "delivery", await nouveauClient(), [ligne(a.id, 2)]);
    const f = fait(await transformer("sales", bl.id, "invoice"));
    const r = await modifier("sales", f, { customerId: c2 });
    return constat(!refuse(r), "Client changé.", `« ${message(r)} » Il faut annuler le BL et le refaire à l'autre client.`);
  });

  scenario("L12", "A", "BL saisi trois jours après la sortie", "Date passée acceptée", async () => {
    const a = await nouvelArticle(10);
    const bl = await valide("sales", "delivery", await nouveauClient(), [ligne(a.id, 2)], { date: jour(-3) });
    return constat(bl.date === jour(-3) && (await niveau(a.sku)).onHand === q(8), "Accepté à sa vraie date.", "Date ou stock faux.");
  });

  scenario("L13", "A", "Commande de 6 : BL de 4 facturé, puis les 2 autres facturés directement", "6 sortis, plus rien de réservé", async () => {
    const a = await nouvelArticle(10);
    const cde = await valide("sales", "order", await nouveauClient(), [ligne(a.id, 6)]);
    const bl = fait(await transformer("sales", cde.id, "delivery"));
    fait(await modifier("sales", bl, { lines: [{ ...bl.lines[0], quantity: q(4) }] }));
    fait(await valider("sales", bl.id));
    const f1 = await transformeValide("sales", bl.id, "invoice");
    const f2 = await transformeValide("sales", cde.id, "invoice");
    const n = await niveau(a.sku);
    return constat(f1.lines[0].quantity + f2.lines[0].quantity === q(6) && n.onHand === q(4) && n.reserved === 0, "4 puis 2 facturés, stock 10 → 4.", `Stock juste (${n.onHand / 1000}), mais ${n.reserved / 1000} pièces restent réservées alors que tout est servi : le calcul ne compte que la plus grande des deux parties.`);
  });
});
