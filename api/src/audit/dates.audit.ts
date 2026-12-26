import { afterEach, describe, vi } from "vitest";
import { admin, constat, creer, fait, jour, ligne, message, nouveauClient, nouvelArticle, preparer, refuse, scenario, transformer, valide, valider } from "./outils";

preparer();
// only the clock moves: the timers stay real
const le = (date: string) => vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${date}T10:00:00`) });
afterEach(() => void vi.useRealTimers());
const an = new Date().getFullYear();

describe("Dates et fin d'année", () => {
  scenario("D01", "A", "Facture datée de demain", "Refus", async () => {
    const f = fait(await creer("sales", "invoice", await nouveauClient(), [ligne((await nouvelArticle(5)).id, 1)], { date: jour(1) }));
    const r = await valider("sales", f.id);
    return constat(refuse(r), `« ${message(r)} »`, "Acceptée.");
  });

  scenario("D02", "B", "BL daté d'il y a deux ans par erreur", "Une alerte", async () => {
    const d = fait(await creer("sales", "delivery", await nouveauClient(), [ligne((await nouvelArticle(5)).id, 1)], { date: `${an - 2}-03-10` }));
    const m = fait(await admin.get(`/sales/documents/${d.id}/check`)).issues;
    const r = await valider("sales", d.id);
    return constat(refuse(r) || m.length > 0, message(r) || m[0]?.message, `Validé sans alerte sous le n° ${r.data.number}. Seule une période clôturée l'empêche.`);
  });

  scenario("D03", "A", "Facture de décembre validée en janvier, après la première facture de janvier", "Message clair, confirmation possible pour un responsable", async () => {
    const c = await nouveauClient();
    const a = await nouvelArticle(9);
    le(`${an + 1}-01-02`);
    const decembre = fait(await creer("sales", "invoice", c, [ligne(a.id, 1)], { date: `${an}-12-31` }));
    await valide("sales", "invoice", c, [ligne(a.id, 1)]);
    const m = fait(await admin.get(`/sales/documents/${decembre.id}/check`)).issues.map((i: any) => i.message).join(" ");
    const v = await valider("sales", decembre.id);
    return constat(m !== "" && !refuse(v), `« ${m} » Un responsable peut confirmer ; le numéro suit l'année ${an}.`, message(v) || "Aucune alerte.");
  });

  scenario("D04", "A", "Format de numéro sans l'année : première facture de janvier", "Refuser ce réglage, ou continuer la suite", async () => {
    const reglage = (await admin.get("/sales/settings")).data;
    const r = await admin.put("/sales/settings", { ...reglage, numberFormat: "{PREFIX}-{SEQ5}" });
    if (refuse(r)) return constat(true, `Réglage refusé : « ${message(r)} »`, "");
    const c = await nouveauClient();
    const a = await nouvelArticle(9);
    await valide("sales", "order", c, [ligne(a.id, 1)]);
    le(`${an + 1}-01-02`);
    const f = fait(await creer("sales", "order", c, [ligne(a.id, 1)]));
    const v = await valider("sales", f.id);
    vi.useRealTimers();
    fait(await admin.put("/sales/settings", reglage));
    return constat(!refuse(v) && v.status < 500, `Numéro ${v.data?.number}.`, `Réglage accepté, puis le 2 janvier plus rien ne se valide (${v.status} : « ${message(v)} ») : le compteur repart à 1 et le numéro existe déjà.`);
  });

  scenario("D05", "A", "Commande de décembre livrée en janvier", "La suite se fait normalement", async () => {
    const cde = await valide("sales", "order", await nouveauClient(), [ligne((await nouvelArticle(9)).id, 4)]);
    le(`${an + 1}-01-05`);
    const bl = fait(await transformer("sales", cde.id, "delivery"));
    const v = await valider("sales", bl.id);
    return constat(v.status === 200 && v.data.number.includes(String(an + 1).slice(2)), `BL ${v.data.number}, nouvelle suite de janvier.`, message(v));
  });
});
