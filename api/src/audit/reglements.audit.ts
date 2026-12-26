import { describe } from "vitest";
import {
  admin, annuler, constat, dt, effet, fait, jour, lettrage, ligne, message, nouveauClient, nouveauFournisseur, nouvelArticle, preparer, refuse, regler, reste, scenario, solde, transformeValide, valide,
} from "./outils";

preparer();
const annulerReglement = (id: number) => admin.post(`/payments/payments/${id}/cancel`, { reason: "Audit" });
const facture = async (c: number, prix = 100) => valide("sales", "invoice", c, [ligne((await nouvelArticle(5)).id, 1, prix)]);
let cheque = 5000;
const parCheque = (plus = {}) => ({ method: "check", instrumentNumber: String(++cheque), bank: "BIAT", dueDate: jour(), ...plus });

describe("Règlements", () => {
  scenario("R01", "A", "Montant encaissé mal tapé", "Annuler et refaire ; la facture redevient due", async () => {
    const c = await nouveauClient();
    const f = await facture(c);
    const p = fait(await regler("customer", c, 10_000, lettrage(f.id, 10_000)));
    fait(await annulerReglement(p.id));
    const r = await reste("sales", f.id);
    return constat(r === f.total, "Facture due en entier, règlement gardé « Annulé ».", `Reste ${r / 1000}.`);
  });

  scenario("R02", "A", "Le client paie trop", "Le surplus reste en avance et sert plus tard", async () => {
    const c = await nouveauClient();
    const f = await facture(c);
    const p = fait(await regler("customer", c, f.total + dt(50), lettrage(f.id, f.total)));
    const s = await solde("customer", c);
    const g = await facture(c, 20);
    fait(await admin.put(`/payments/payments/${p.id}/allocations`, { allocations: [{ documentId: f.id, amount: f.total }, { documentId: g.id, amount: g.total }] }));
    return constat(s.balance === -dt(50) && (await reste("sales", g.id)) === 0, "Avance de 50 DT, utilisée sur la facture suivante.", `Solde ${s.balance / 1000}.`);
  });

  scenario("R03", "A", "Acompte de 500 DT remboursé car le client annule", "L'acompte ne peut plus servir", async () => {
    const c = await nouveauClient();
    const p = fait(await regler("customer", c, dt(500)));
    fait(await regler("customer", c, dt(500), { direction: "out" }));
    const s = await solde("customer", c);
    const f = await facture(c, 400);
    const r = await admin.put(`/payments/payments/${p.id}/allocations`, { allocations: [{ documentId: f.id, amount: f.total }] });
    const du = (await solde("customer", c)).balance;
    return constat(refuse(r), message(r), `Solde ${s.balance / 1000} après remboursement, mais les 500 DT restent proposés : la facture suivante passe « réglée » avec cet argent déjà rendu, alors que le client doit ${du / 1000} DT.`);
  });

  scenario("R04", "B", "Rembourser un client qui n'a rien payé", "Une alerte", async () => {
    const c = await nouveauClient();
    const r = await regler("customer", c, dt(800), { direction: "out" });
    return constat(refuse(r), message(r), "800 DT sortis de la caisse sans avoir ni avance : aucune alerte.");
  });

  scenario("R05", "A", "Chèque sans provision", "La facture redevient due, on peut le représenter", async () => {
    const c = await nouveauClient();
    const f = await facture(c);
    const p = fait(await regler("customer", c, f.total, { ...parCheque(), ...lettrage(f.id, f.total) }));
    fait(await effet(p.id, "deposit", { bank: "BIAT" }));
    fait(await effet(p.id, "rejected", { reason: "Sans provision" }));
    const du = await reste("sales", f.id);
    fait(await effet(p.id, "pending"));
    return constat(du === f.total && (await reste("sales", f.id)) === 0, "Impayé : facture due. Représenté : facture réglée.", `Reste ${du / 1000}.`);
  });

  scenario("R06", "B", "« Encaissé » cliqué par erreur sur un chèque", "Revenir en arrière", async () => {
    const c = await nouveauClient();
    const p = fait(await regler("customer", c, dt(100), parCheque()));
    fait(await effet(p.id, "paid"));
    const r = await effet(p.id, "pending");
    return constat(!refuse(r), "Remis en portefeuille.", `« ${message(r)} » Il faut le déclarer « impayé » puis le représenter : l'historique dit que le client a eu un impayé.`);
  });

  scenario("R07", "C", "Numéro de chèque ou échéance mal tapés", "Corriger sans annuler", async () => {
    const c = await nouveauClient();
    const p = fait(await regler("customer", c, dt(100), parCheque()));
    const r = await admin.put(`/payments/payments/${p.id}`, { ...p, instrumentNumber: "999", dueDate: jour(30) });
    return constat(!refuse(r), "Modifiable.", `Pas de modification (${r.status}) : annuler, ressaisir, refaire le lettrage, nouveau numéro de reçu.`);
  });

  scenario("R08", "C", "Le client remplace son chèque par des espèces", "Rendre le chèque, encaisser les espèces", async () => {
    const c = await nouveauClient();
    const f = await facture(c);
    const p = fait(await regler("customer", c, f.total, { ...parCheque(), ...lettrage(f.id, f.total) }));
    fait(await annulerReglement(p.id));
    fait(await regler("customer", c, f.total, lettrage(f.id, f.total)));
    return constat((await reste("sales", f.id)) === 0 && (await solde("customer", c)).balance === 0, "Annuler avec le motif « chèque rendu », puis encaisser.", "Solde faux.");
  });

  scenario("R09", "A", "Annuler une facture payée car le client annule son achat", "L'argent reste au compte du client", async () => {
    const c = await nouveauClient();
    const f = await facture(c);
    const p = fait(await regler("customer", c, f.total, lettrage(f.id, f.total)));
    const r = await annuler("sales", f.id);
    fait(await admin.put(`/payments/payments/${p.id}/allocations`, { allocations: [] }));
    fait(await annuler("sales", f.id));
    const s = await solde("customer", c);
    return constat(refuse(r) && s.balance === -f.total, `D'abord refusé (« ${message(r)} »), puis le montant devient une avance.`, `Solde ${s.balance / 1000}.`);
  });

  scenario("R10", "B", "Il manque 50 millimes sur une facture", "Solder le petit écart", async () => {
    const c = await nouveauClient();
    const f = await facture(c);
    fait(await regler("customer", c, f.total - 50, lettrage(f.id, f.total - 50)));
    const r = await admin.post(`/payments/documents/sales/${f.id}/writeoff`, { reason: "Arrondi" });
    return constat(!refuse(r), "Écart soldé.", `Pas de fonction pour l'arrondi (${r.status}) : la facture reste « partielle » et finit « en retard » pour 0,050 DT, sauf à faire un avoir.`);
  });

  scenario("R11", "B", "Même encaissement en espèces saisi deux fois", "Une alerte", async () => {
    const c = await nouveauClient();
    fait(await regler("customer", c, dt(120)));
    const r = await regler("customer", c, dt(120));
    return constat(refuse(r), message(r), "Même client, même jour, même montant : aucune alerte (seuls les chèques sont contrôlés).");
  });

  scenario("R12", "A", "Même chèque saisi deux fois", "Une confirmation est demandée", async () => {
    const c = await nouveauClient();
    const ch = parCheque();
    fait(await regler("customer", c, dt(100), ch));
    const r = await regler("customer", c, dt(100), ch);
    return constat(refuse(r), `« ${message(r)} »`, "Accepté sans question.");
  });

  scenario("R13", "A", "Annuler l'avoir déjà utilisé sur une autre facture", "L'autre facture redevient due", async () => {
    const c = await nouveauClient();
    const f = await facture(c);
    fait(await regler("customer", c, f.total, lettrage(f.id, f.total)));
    const av = await transformeValide("sales", f.id, "credit_note");
    const g = await facture(c, 300);
    fait(await admin.post("/payments/imputations", { kind: "customer", creditNoteId: av.id, invoiceId: g.id }));
    const pendant = await reste("sales", g.id);
    fait(await annuler("sales", av.id));
    const apres = await reste("sales", g.id);
    return constat(pendant < g.total && apres === g.total, "Reste dû rétabli sur l'autre facture.", `Reste ${apres / 1000} sur ${g.total / 1000}.`);
  });

  scenario("R14", "B", "Avance d'un client désormais oubliée, il achète à nouveau", "L'avance est visible sur sa facture", async () => {
    const c = await nouveauClient();
    fait(await regler("customer", c, dt(50)));
    const f = await facture(c);
    const d = fait(await admin.get(`/payments/documents/sales/${f.id}`));
    const s = await solde("customer", c);
    return constat(s.unallocated === dt(50), `L'avance de 50 DT est dans le solde du client${JSON.stringify(d).includes("50000") ? " et sur la facture" : ""}.`, "Avance invisible.");
  });

  scenario("R15", "B", "Retenue à la source oubliée au premier règlement partiel", "Proposée aux règlements suivants", async () => {
    const f = await nouveauFournisseur();
    const ff = await valide("purchases", "invoice", f, [ligne((await nouvelArticle()).id, 1, 2000)]);
    fait(await regler("supplier", f, dt(1500), lettrage(ff.id, dt(1500))));
    const ouvert = fait(await admin.get(`/payments/open/supplier/${f}`)).items.find((d: any) => d.id === ff.id);
    const seuil = fait(await admin.get("/payments/settings")).withholdingThreshold;
    return constat(!!ouvert && ouvert.remaining >= seuil, "Proposée.", `Facture de ${ff.total / 1000} DT au-dessus du seuil, mais le reste (${(ff.total - dt(1500)) / 1000} DT) est en dessous : l'écran ne propose plus la retenue.`);
  });
});
