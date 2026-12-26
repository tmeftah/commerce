// Audit of daily use: each scenario plays a mistake or a change of mind on a throwaway database and
// says whether the app copes. A gap does not fail the run: it is listed in docs/audit/RESULTATS.md.
// The titles and texts are in French because they are the report itself.
import { afterAll, beforeAll, it } from "vitest";
import { session, startApp, stopApp, type Client } from "../test-app";

/** A : à corriger avant la production · B : gênant, on peut contourner · C : confort. */
export type Gravite = "A" | "B" | "C";
export interface Constat { verdict: "conforme" | "ecart"; observe: string }
export interface Fiche extends Constat { id: string; titre: string; attendu: string; gravite: Gravite }
declare module "vitest" {
  interface TaskMeta { fiche?: Fiche }
}

export const conforme = (observe: string): Constat => ({ verdict: "conforme", observe });
export const ecart = (observe: string): Constat => ({ verdict: "ecart", observe });
/** `ok` decides; each side says what was seen. */
export const constat = (ok: boolean, siOui: string, siNon: string) => (ok ? conforme(siOui) : ecart(siNon));

export let admin: Client;
/** `gravite` counts only when there is a gap. A scenario that throws is broken and fails the run. */
export function scenario(id: string, gravite: Gravite, titre: string, attendu: string, jouer: () => Promise<Constat>) {
  it(`${id} ${titre}`, async ({ task }) => {
    task.meta.fiche = { id, gravite, titre, attendu, ...(await jouer()) };
  });
}

export function preparer(plus?: () => Promise<void>) {
  beforeAll(async () => {
    await startApp();
    admin = await session("admin", "admin-test-pass");
    const societe = (await admin.get("/core/settings/company")).data;
    fait(await admin.put("/core/settings/company", { ...societe, matriculeFiscal: "1234567/A/M/000" }));
    await plus?.();
  });
  afterAll(stopApp);
}

/* ─────────────── gestes courants ─────────────── */

type Reponse = { status: number; data: any };
/** The step must work, otherwise the scenario itself is broken. */
export const fait = (r: Reponse) => {
  if (r.status >= 300) throw new Error(`Étape refusée (${r.status}) : ${JSON.stringify(r.data)}`);
  return r.data;
};
export const refuse = (r: Reponse) => r.status >= 400 && r.status < 500;
export const message = (r: Reponse): string => {
  const e = r.data?.error;
  return e ? [e.message, ...Object.values(e.fields ?? {})].join(" ") : "";
};
export const jour = (decalage = 0) => new Date(Date.now() + decalage * 86_400_000).toLocaleDateString("sv-SE");

let n = 0;
/** Amounts in millimes, quantities in thousandths: `q(3)` is 3 units, `dt(12.5)` is 12,500 DT. */
export const q = (x: number) => Math.round(x * 1000);
export const dt = q;
export const nouveauClient = async (plus = {}) => fait(await admin.post("/sales/customers", { code: `AUD${++n}`, name: `Client audit ${n}`, matriculeFiscal: "7654321/B/M/000", ...plus })).id as number;
export const nouveauFournisseur = async (plus = {}) => fait(await admin.post("/products/suppliers", { code: `AUF${++n}`, name: `Fournisseur audit ${n}`, ...plus })).id as number;
export const nouvelArticle = async (stock = 0, plus = {}) => {
  const sku = `AUD-ART-${++n}`;
  const p = fait(await admin.post("/products/items", { sku, name: `Article audit ${n}`, type: "stock", variants: [{ sku }], ...plus }));
  const a = { sku, produit: p.id as number, id: p.variants[0].id as number };
  if (stock) await operation("adjustment", [{ variantId: a.id, quantity: q(stock) }]);
  return a;
};
export const depot = async () => (await admin.get("/stock/warehouses/options")).data.find((w: any) => w.isDefault).id as number;
export const operation = async (type: string, lines: unknown[], plus = {}, valider = true) => {
  const op = fait(await admin.post("/stock/operations", { type, date: jour(), warehouseId: await depot(), reason: "Audit", lines, ...plus }));
  return valider ? fait(await admin.post(`/stock/operations/${op.id}/validate`)) : op;
};
export const niveau = async (sku: string) => (await admin.get(`/stock/levels?q=${sku}`)).data.items.find((i: any) => i.sku === sku) ?? { onHand: 0, reserved: 0, available: 0 };

export const ligne = (variantId: number | null, quantite: number, prix = 100, plus = {}) =>
  ({ variantId, quantity: q(quantite), unitPrice: dt(prix), discountBp: 0, taxBp: 1900, fodec: false, ...plus });
type Module = "sales" | "purchases";
export const creer = (module: Module, type: string, tiers: number, lines: unknown[], plus = {}) =>
  admin.post(`/${module}/documents`, { type, [module === "sales" ? "customerId" : "supplierId"]: tiers, date: jour(), lines, ...plus });
export const valider = (module: Module, id: number, par = admin) => par.post(`/${module}/documents/${id}/validate`);
export const valide = async (module: Module, type: string, tiers: number, lines: unknown[], plus = {}) =>
  fait(await valider(module, fait(await creer(module, type, tiers, lines, type === "invoice" && module === "purchases" ? { supplierReference: `FF-${++n}`, ...plus } : plus)).id));
export const transformer = (module: Module, id: number, type: string) => admin.post(`/${module}/documents/convert`, { type, sourceIds: [id], date: jour() });
export const transformeValide = async (module: Module, id: number, type: string, plus = {}) => {
  const d = fait(await transformer(module, id, type));
  if (Object.keys(plus).length) fait(await admin.put(`/${module}/documents/${d.id}`, { ...d, ...plus }));
  return fait(await valider(module, d.id));
};
export const modifier = (module: Module, d: any, plus: object) => admin.put(`/${module}/documents/${d.id}`, { ...d, ...plus });
export const annuler = (module: Module, id: number) => admin.post(`/${module}/documents/${id}/cancel`, { reason: "Audit" });
/** « Rattacher » : links a draft typed by hand to the documents its goods come from. */
export const rattacher = (module: Module, id: number) => admin.post(`/${module}/documents/${id}/link`);
export const lire = async (module: Module, id: number) => fait(await admin.get(`/${module}/documents/${id}`));
export const alertes = async (module: Module, id: number): Promise<string[]> => fait(await admin.get(`/${module}/documents/${id}/check`)).issues.map((i: any) => i.message);

export const regler = (partyKind: "customer" | "supplier", partyId: number, montant: number, plus = {}) =>
  admin.post("/payments/payments", { partyKind, direction: partyKind === "customer" ? "in" : "out", partyId, date: jour(), method: "cash", amount: montant, ...plus });
export const lettrage = (documentId: number, amount: number) => ({ allocations: [{ documentId, amount }] });
export const effet = (id: number, action: string, plus = {}) => admin.post("/payments/instruments", { ids: [id], action, date: jour(), ...plus });
export const solde = async (kind: "customer" | "supplier", id: number) => fait(await admin.get(`/payments/statement/${kind}/${id}`)).summary;
export const reste = async (module: Module, id: number) => fait(await admin.get(`/payments/documents/${module}/${id}`)).remaining as number;
