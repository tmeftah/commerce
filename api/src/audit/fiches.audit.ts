import { describe } from "vitest";
import { session, type Client } from "../test-app";
import { admin, constat, creer, dt, fait, jour, ligne, message, nouveauClient, nouvelArticle, preparer, refuse, regler, scenario, valide } from "./outils";

let vendeur: Client;
preparer(async () => {
  const role = (await admin.get("/core/roles")).data.items.find((r: any) => r.name === "Commercial").id;
  fait(await admin.post("/core/users", { username: "vendeur-audit", name: "Vendeur", roleIds: [role], password: "audit-vendeur-1" }));
  vendeur = await session("vendeur-audit", "audit-vendeur-1");
});

describe("Fiches et comptes", () => {
  scenario("C01", "B", "Créer deux fois le même client (même matricule fiscal)", "Une alerte", async () => {
    await nouveauClient({ matriculeFiscal: "7654321/B/M/000" });
    const r = await admin.post("/sales/customers", { code: "DOUBLE1", name: "Le même", matriculeFiscal: "7654321/B/M/000" });
    return constat(refuse(r), message(r), "Accepté sans alerte : ses factures et ses règlements se partagent entre deux comptes, et son plafond de crédit est contourné.");
  });

  scenario("C02", "B", "Regrouper deux fiches du même client", "Une fonction « Fusionner »", async () => {
    const [a, b] = [await nouveauClient(), await nouveauClient()];
    const r = await admin.post(`/sales/customers/${a}/merge`, { into: b });
    return constat(!refuse(r), "Fusion possible.", `Pas de fusion (${r.status}) : les documents restent sur deux fiches.`);
  });

  scenario("C03", "A", "Supprimer un client qui a des factures", "Refus, désactivation proposée", async () => {
    const c = await nouveauClient();
    await valide("sales", "invoice", c, [ligne((await nouvelArticle(5)).id, 1)]);
    const r = await admin.del(`/sales/customers/${c}`);
    return constat(refuse(r), `« ${message(r)} »`, "Supprimé.");
  });

  scenario("C04", "C", "Supprimer un client qui n'a qu'une avance", "Refus avec la raison", async () => {
    const c = await nouveauClient();
    fait(await regler("customer", c, dt(50)));
    const r = await admin.del(`/sales/customers/${c}`);
    return constat(refuse(r) && /règlement|avance/i.test(message(r)), `« ${message(r)} »`, r.status < 300 ? "Supprimé avec son avance." : `Refusé (${r.status}), mais le message n'explique pas pourquoi : « ${message(r)} »`);
  });

  scenario("C05", "A", "Un vendeur essaie d'annuler une facture", "Refus", async () => {
    const f = await valide("sales", "invoice", await nouveauClient(), [ligne((await nouvelArticle(5)).id, 1)]);
    const r = await vendeur.post(`/sales/documents/${f.id}/cancel`, { reason: "Audit" });
    return constat(r.status === 403, `« ${message(r)} »`, "Accepté.");
  });

  scenario("C06", "B", "Un vendeur supprime le brouillon d'un collègue", "Une trace de ce qui a été supprimé", async () => {
    const d = fait(await creer("sales", "quote", await nouveauClient(), [ligne((await nouvelArticle()).id, 1)]));
    const r = await vendeur.del(`/sales/documents/${d.id}`);
    const trace = (await admin.get("/core/audit?pageSize=20")).data.items.find((x: any) => x.action === "delete" && x.entity === "sales.document" && Number(x.entityId) === d.id);
    const detail = JSON.stringify(trace ?? null);
    return constat(refuse(r) || /customer|client|total/i.test(detail), "Refusé, ou contenu conservé.", "Supprimé. Le journal dit qui et quand, mais pas le client, les lignes ni le montant : rien ne permet de le refaire.");
  });

  scenario("C07", "A", "Deux personnes modifient le même brouillon", "La deuxième est prévenue", async () => {
    const d = fait(await creer("sales", "quote", await nouveauClient(), [ligne((await nouvelArticle()).id, 1)]));
    fait(await admin.put(`/sales/documents/${d.id}`, { ...d, notes: "Première" }));
    const r = await admin.put(`/sales/documents/${d.id}`, { ...d, notes: "Deuxième" });
    return constat(refuse(r), `« ${message(r)} »`, "La première saisie est écrasée.");
  });

  scenario("C08", "B", "Vendre à un client au-delà de son plafond", "Alerte ou blocage, selon le réglage", async () => {
    const c = await nouveauClient({ creditLimit: dt(100) });
    const f = fait(await creer("sales", "invoice", c, [ligne((await nouvelArticle(9)).id, 5)], { date: jour() }));
    const m = fait(await admin.get(`/sales/documents/${f.id}/check`)).issues.map((i: any) => i.message).join(" ");
    return constat(/plafond/i.test(m), `« ${m} »`, `Pas d'alerte à la validation. ${m}`);
  });
});
