// Fixed assets picked line by line in supplier invoices: one invoice holds a computer for the office and goods to sell.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { session, startApp, stopApp, type Client } from "./test-app";

const Y = String(new Date().getFullYear() - 1);
const L = "/ledger";
const PC = "22822";
let admin: Client, supplier: any, bank: string, old: any;
const ok = (r: { status: number; data: any }, status = 200) => { expect(r.status, JSON.stringify(r.data)).toBe(status); return r.data; };
const line = (description: string, unitPrice: number, quantity = 1000, more: object = {}) => ({ sourceLineId: null, variantId: null, sku: null, description, unit: null, quantity, unitPrice, discountBp: 0, taxBp: 1900, fodec: false, ...more });
const made2 = (cost: number) => Math.round((cost * 2) / 3);
let n = 0;
const bill = async (date: string, lines: object[], type = "invoice", more: object = {}) => {
  const d = ok(await admin.post("/purchases/documents", { type, date, supplierId: supplier.id, supplierReference: `F-${++n}`, lines, ...more }), 201);
  return ok(await admin.post(`/purchases/documents/${d.id}/validate`));
};
const at = async (day = `${Y}-12-31`) => Object.fromEntries(ok(await admin.get(`${L}/balance?from=${day.slice(0, 4)}-01-01&to=${day}`)).items.map((r: any) => [r.account, r.closing])) as Record<string, number>;
/** What moved between two balances, whatever moved. */
const moved = (a: Record<string, number>, b: Record<string, number>) => Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map((k) => [k, (b[k] ?? 0) - (a[k] ?? 0)]).filter(([, v]) => v));
const sound = async () => { const b = await at(); expect(Object.values(b).reduce((x, y) => x + y, 0)).toBe(0); expect(ok(await admin.get(`${L}/statements?to=${Y}-12-31`)).gap).toBe(0); };
const find = async (q: string) => ok(await admin.get(`${L}/assets/purchases?q=${encodeURIComponent(q)}`)).items as any[];
const inDoc = async (id: number) => ok(await admin.get(`${L}/assets/purchases?document=${id}`)).items[0];
const pick = (lineId: number, label: string, more: object = {}) => ({ lineId, label, account: PC, rateBp: 3333, startDate: `${Y}-03-10`, quantity: 1000, each: false, ...more });
const register = (...lines: object[]) => admin.post(`${L}/assets/from-purchase`, { lines });
const assets = async () => ok(await admin.get(`${L}/assets?year=${Y}`));
const A = async () => ok(await admin.get(`${L}/settings`)).accounts;

describe("fixed assets from supplier invoices", () => {
  beforeAll(async () => {
    await startApp();
    admin = await session("admin", "admin-test-pass");
    await admin.put("/core/settings/company", { ...(await admin.get("/core/settings/company")).data, name: "Test", matriculeFiscal: "1234567/A/M/000" });
    await admin.put("/payments/settings", { ...(await admin.get("/payments/settings")).data, banks: ["STB"] });
    supplier = ok(await admin.post("/products/suppliers", { code: "KF1", name: "Mega", matriculeFiscal: "7654323/A/M/000" }), 201);
    old = await bill(`${Number(Y) - 1}-01-01`, [line("Article ancien", 3_000_000)]);
  });
  afterAll(stopApp);

  it("has nothing to say before the books are started", async () => {
    expect(ok(await admin.get(`${L}/assets/purchases`)).items).toEqual([]);
    ok(await admin.post(`${L}/start`, { year: Y }));
    bank = ok(await admin.get(`${L}/accounts`)).find((a: any) => /STB/.test(a.label)).code;
  });

  it("moves the computer and its TVA only: total, supplier and payment stay", async () => {
    const a = await A();
    // « Article » says nothing: everything goes to the goods
    const d = await bill(`${Y}-03-05`, [line("Article bureau", 3_000_000), line("Boulons", 1_000_000)]);
    const before = await at();
    const [pc] = (await inDoc(d.id)).lines;
    expect([pc.cost, pc.vat, pc.account, pc.assets]).toEqual([3_000_000, 570_000, a.purchasesGoods, []]);
    ok(await register(pick(pc.id, "PC du bureau")), 201);
    expect(moved(before, await at())).toEqual({ [a.purchasesGoods]: -3_000_000, [PC]: 3_000_000, [a.vatDeductible]: -570_000, [a.vatAssets]: 570_000 });
    expect(ok(await admin.get(`/purchases/documents/${d.id}`)).total).toBe(d.total);
    // paying the invoice settles it whole, as before
    ok(await admin.post("/payments/payments", { partyKind: "supplier", direction: "out", partyId: supplier.id, method: "transfer", bank: "STB", amount: d.total, date: `${Y}-03-20`, withholdingBase: 0, withholdingBp: 0, allocations: [{ documentId: d.id, amount: d.total }] }), 201);
    const paid = await at();
    expect(paid[a.suppliers] ?? 0).toBe(0);
    expect(paid[bank]).toBe(-d.total);
    const { items, proposed } = await assets();
    expect(items.map((x: any) => [x.label, x.cost, x.startDate])).toEqual([["PC du bureau", 3_000_000, `${Y}-03-10`]]);
    expect(proposed).toEqual([]);
    expect((await inDoc(d.id)).lines[0].open).toBe(0);
    expect((await register(pick(pc.id, "Encore"))).status).toBe(409);
    await sound();
  });

  it("recognises durable things by their words, not what goes with them nor what is cheap", async () => {
    const a = await A();
    const d = await bill(`${Y}-03-06`, [line("PC portable HP", 2_000_000), line("Cartouche imprimante", 900_000), line("Boulons 12 pc", 700_000), line("Imprimante", 300_000)]);
    expect((await inDoc(d.id)).lines.map((l: any) => l.account.slice(0, 1))).toEqual(["2", "6", "6", "6"]);
    const [p] = (await assets()).proposed;
    expect([p.label, p.cost, p.quantity, p.documentId]).toEqual(["PC portable HP", 2_000_000, 1000, d.id]);
    // it was bought to be sold: back to the goods, and no longer proposed
    ok(await admin.post(`${L}/assets/purchase-lines/${p.lineId}/not-asset`, { as: "goods" }));
    expect((await assets()).proposed).toEqual([]);
    expect((await inDoc(d.id)).lines[0].account).toBe(a.purchasesGoods);
    expect((await at())[a.vatAssets]).toBe(570_000);
    await sound();
  });

  it("finds an invoice by its supplier, its number or what it holds", async () => {
    expect((await find("boulons")).length).toBe(2);
    expect((await find("F-3")).length).toBe(1);
    expect((await find("mega")).length).toBe(3);
    expect(await find("100%")).toEqual([]);
  });

  let three: any;
  it("registers three computers one by one, to the last millime, or a part of them", async () => {
    three = await bill(`${Y}-04-02`, [line("Lot bureau", 1_000_001, 3000, { discountBp: 1000 })]);
    const [l] = (await inDoc(three.id)).lines;
    expect((await register(pick(l.id, "x", { quantity: 4000 }))).status).toBe(409);
    expect((await register(pick(l.id, "x", { quantity: 1500, each: true }))).status).toBe(422);
    const { ids } = ok(await register(pick(l.id, "Poste", { quantity: 2000, each: true })), 201);
    expect(ids).toHaveLength(2);
    // the third one stays with the goods until someone says otherwise
    expect((await assets()).proposed).toEqual([]);
    expect((await inDoc(three.id)).lines[0].open).toBe(1000);
    expect((await at())[PC]).toBe(3_000_000 + made2(l.cost));
    ok(await register(pick(l.id, "Poste 3")), 201);
    const made = (await assets()).items.filter((x: any) => x.label.startsWith("Poste"));
    expect(made.map((x: any) => x.label)).toEqual(["Poste (1/2)", "Poste (2/2)", "Poste 3"]);
    expect(Math.abs(made.reduce((s: number, x: any) => s + x.cost, 0) - l.cost)).toBeLessThanOrEqual(1);
    expect(made[0].invoice).toEqual({ id: three.id, number: three.supplierReference });
    // one deleted by mistake goes back to the goods, and can be picked again
    ok(await admin.del(`${L}/assets/${made[2].id}`));
    expect((await inDoc(three.id)).lines[0].open).toBe(1000);
    ok(await register(pick(l.id, "Poste 3")), 201);
    await sound();
  });

  it("follows a credit note: the returned one is out of the books, and is pointed out", async () => {
    const [l] = (await inDoc(three.id)).lines;
    const before = await at();
    await bill(`${Y}-04-10`, [line("Lot bureau", 1_000_001, 1000, { discountBp: 1000, sourceLineId: l.id })], "credit_note");
    const diff = moved(before, await at());
    expect(diff[PC]).toBe(-900_001);
    const todo = ok(await admin.get(`${L}/overview`)).todo.filter((t: any) => /rendu au fournisseur/.test(t.title));
    expect(todo).toHaveLength(1);
    const gone = (await assets()).items.find((x: any) => x.label === "Poste 3");
    ok(await admin.del(`${L}/assets/${gone.id}`));
    expect(ok(await admin.get(`${L}/overview`)).todo.filter((t: any) => /rendu au fournisseur/.test(t.title))).toEqual([]);
    expect((await assets()).proposed).toEqual([]);
    await sound();
  });

  it("keeps one of ten for the office and the others to sell; what goes back comes from those first", async () => {
    const a = await A();
    const d = await bill(`${Y}-04-20`, [line("Lot revente", 1_000_000, 10_000)]);
    const [l] = (await inDoc(d.id)).lines;
    const before = await at();
    const { ids } = ok(await register(pick(l.id, "Poste accueil")), 201);
    expect(moved(before, await at())).toEqual({ [a.purchasesGoods]: -1_000_000, [PC]: 1_000_000, [a.vatDeductible]: -190_000, [a.vatAssets]: 190_000 });
    const back = async (quantity: number, price = 1_000_000) => { const was = await at(); await bill(`${Y}-04-21`, [line("Lot revente", price, quantity, { sourceLineId: l.id })], "credit_note"); return moved(was, await at()); };
    expect((await back(6000))[PC]).toBeUndefined();
    // a discount is shared by all of them
    const less = await back(1000, 100_000);
    expect([less[PC], less[a.purchasesGoods]]).toEqual([-10_000, -90_000]);
    expect(ok(await admin.get(`${L}/overview`)).todo.filter((t: any) => /rendu/.test(t.title))).toEqual([]);
    await sound();
    ok(await admin.del(`${L}/assets/${ids[0]}`));
    expect((await at())[PC]).toBe(before[PC]);
    await sound();
  });

  it("corrects a validated month by a reversal, and leaves no TVA behind in a filed declaration", async () => {
    const a = await A();
    const d = await bill(`${Y}-05-04`, [line("Article divers", 2_000_000), line("Boulons", 500_000)]);
    for (const m of ["03", "04", "05"]) {
      const x = ok(await admin.get(`/accounting/declarations/${Y}-${m}`));
      ok(await admin.post(`/accounting/declarations/${Y}-${m}/file`, { filedOn: `${Y}-06-15`, reference: "Q", total: x.declaration.total, vatCredit: x.declaration.vat.credit }));
    }
    for (const m of ["01", "02", "03", "04", "05"]) ok(await admin.post(`${L}/closing/months/${Y}-${m}/validate`));
    const before = await at();
    expect([before[a.vatDeductible] ?? 0, before[a.vatAssets] ?? 0]).toEqual([0, 0]);
    const may = await at(`${Y}-05-31`);
    const doc = await inDoc(d.id);
    expect(doc.correctedOn).toBe(`${Y}-06-01`);
    ok(await register(pick(doc.lines[0].id, "Écran mural", { startDate: `${Y}-05-04` })), 201);
    expect(await at(`${Y}-05-31`)).toEqual(may);
    expect(moved(before, await at())).toEqual({ [a.purchasesGoods]: -2_000_000, [PC]: 2_000_000 });
    // deleted, then entered again: back and forth, without a trace in the balances
    const x = (await assets()).items.find((i: any) => i.label === "Écran mural");
    ok(await admin.del(`${L}/assets/${x.id}`));
    expect(moved(before, await at())).toEqual({});
    ok(await register(pick(doc.lines[0].id, "Écran mural", { startDate: `${Y}-05-04` })), 201);
    expect(moved(before, await at())).toEqual({ [a.purchasesGoods]: -2_000_000, [PC]: 2_000_000 });
    // nothing more the next time
    const count = async () => ok(await admin.get(`${L}/entries?pageSize=500`)).total;
    const total = await count();
    ok(await admin.put(`${L}/settings`, ok(await admin.get(`${L}/settings`))));
    await assets();
    expect(await count()).toBe(total);
    expect((await assets()).proposed).toEqual([]);
    expect(ok(await admin.get(`${L}/overview`)).todo.filter((t: any) => /son achat a été/.test(t.title))).toEqual([]);
    await sound();
  });

  it("keeps the purchase on the account of its asset", async () => {
    const d = await bill(`${Y}-07-01`, [line("Article salon", 4_000_000)]);
    const [l] = (await inDoc(d.id)).lines;
    const { ids } = ok(await register(pick(l.id, "Salon d'accueil", { startDate: `${Y}-07-01` })), 201);
    const x = (await assets()).items.find((i: any) => i.id === ids[0]);
    const before = await at();
    ok(await admin.put(`${L}/assets/${x.id}`, { label: x.label, account: "22821", startDate: x.startDate, cost: x.cost, rateBp: 2000, openingDepreciation: 0, entryId: x.entryId, notes: null }));
    expect(moved(before, await at())).toEqual({ [PC]: -4_000_000, 22821: 4_000_000 });
    expect((await assets()).proposed).toEqual([]);
    // cancelled: the asset is pointed out
    ok(await admin.post(`/purchases/documents/${d.id}/cancel`, { reason: "Erreur" }));
    expect(ok(await admin.get(`${L}/overview`)).todo.some((t: any) => t.title === "Salon d'accueil : son achat a été annulé")).toBe(true);
    expect((await register(pick(l.id, "x"))).status).toBe(404);
    await sound();
  });

  it("takes an invoice of before the books with what is already written off", async () => {
    const [l] = (await inDoc(old.id)).lines;
    const before = await at();
    const { ids } = ok(await register(pick(l.id, "Vieux serveur", { startDate: `${Number(Y) - 1}-01-01` })), 201);
    const x = (await assets()).items.find((i: any) => i.id === ids[0]);
    expect(Math.abs(x.openingDepreciation - 999_900)).toBeLessThan(3_000);
    expect(moved(before, await at())).toEqual({});
    expect(ok(await admin.get(`${L}/overview`)).todo.some((t: any) => t.title.startsWith("Vieux serveur"))).toBe(false);
  });

  it("is for those who manage the assets", async () => {
    const role = ok(await admin.post("/core/roles", { name: "Lecteur", description: null, permissions: ["ledger.books.view", "purchases.invoice.view"] }), 201);
    ok(await admin.post("/core/users", { username: "lecteur", name: "Lecteur", password: "lecteur-1234", isActive: true, isSuperadmin: false, roleIds: [role.id] }), 201);
    const reader = await session("lecteur", "lecteur-1234");
    expect((await reader.get(`${L}/assets/purchases`)).status).toBe(403);
    expect((await reader.post(`${L}/assets/from-purchase`, { lines: [] })).status).toBe(403);
    expect((await reader.post(`${L}/assets/purchase-lines/1/not-asset`, { as: "goods" })).status).toBe(403);
  });
});
