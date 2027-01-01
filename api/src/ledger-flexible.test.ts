// What each company may arrange its own way: journals, models, detailed bills, and what belongs to the year without its invoice.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { session, startApp, stopApp, type Client } from "./test-app";

const now = new Date().getFullYear();
const [Y, Z] = [String(now - 1), String(now)];
const L = "/ledger";
let admin: Client, customer: any, supplier: any;
const ok = (r: { status: number; data: any }, status = 200) => { expect(r.status, JSON.stringify(r.data)).toBe(status); return r.data; };
const line = (unitPrice: number, quantity = 1000) => ({ sourceLineId: null, variantId: null, sku: null, description: "Boulons", unit: null, quantity, unitPrice, discountBp: 0, taxBp: 1900, fodec: false });
const post = (module: "sales" | "purchases", type: string, date: string, lines: object[], more: object = {}) => admin.post(`/${module}/documents`, { type, date, ...(module === "sales" ? { customerId: customer.id } : { supplierId: supplier.id, supplierReference: `R${Math.random()}` }), lines, ...more });
const doc = async (...a: Parameters<typeof post>) => ok(await admin.post(`/${a[0]}/documents/${ok(await post(...a), 201).id}/validate`));
const at = async (day: string) => Object.fromEntries(ok(await admin.get(`${L}/balance?from=${day.slice(0, 4)}-01-01&to=${day}`)).items.map((r: any) => [r.account, r.closing])) as Record<string, number>;
const entriesOf = async (query: string) => ok(await admin.get(`${L}/entries?pageSize=500&${query}`)).items as any[];
const journals = async (list: object[]) => admin.put(`${L}/settings`, { ...ok(await admin.get(`${L}/settings`)), journals: list });
const operation = (id: string, x: object) => admin.post(`${L}/operations/${id}`, x);
const yearOf = async (y = Y) => ok(await admin.get(`${L}/closing/years/${y}`));
const step = (name: string, x: object = {}) => admin.put(`${L}/closing/years/${Y}/${name}`, x);
const sound = async (...days: string[]) => { for (const d of days) { expect(Object.values(await at(d)).reduce((n, x) => n + x, 0)).toBe(0); expect(ok(await admin.get(`${L}/statements?to=${d}`)).gap).toBe(0); } };

describe("the books, arranged by the company", () => {
  let bank: string;
  beforeAll(async () => {
    await startApp();
    admin = await session("admin", "admin-test-pass");
    await admin.put("/core/settings/company", { ...(await admin.get("/core/settings/company")).data, name: "Test", matriculeFiscal: "1234567/A/M/000" });
    await admin.put("/payments/settings", { ...(await admin.get("/payments/settings")).data, banks: ["STB", "BIAT"] });
    customer = ok(await admin.post("/sales/customers", { code: "K1", name: "Client", kind: "company", matriculeFiscal: "7654321/A/M/000" }), 201);
    supplier = ok(await admin.post("/products/suppliers", { code: "KF1", name: "Fournisseur", matriculeFiscal: "7654323/A/M/000" }), 201);
    ok(await admin.post(`${L}/start`, { year: Y }));
    bank = ok(await admin.get(`${L}/accounts`)).find((a: any) => /STB/.test(a.label)).code;
  });
  afterAll(stopApp);

  it("gives a bank its own journal, and everything of that bank goes there", async () => {
    ok(await admin.post("/payments/payments", { partyKind: "customer", direction: "in", partyId: customer.id, method: "transfer", bank: "STB", amount: 50_000, date: `${Y}-02-01`, withholdingBase: 0, withholdingBp: 0, allocations: [] }), 201);
    ok(await operation("expense", { date: `${Y}-02-02`, kind: "rent", amount: 100_000, treasury: bank }), 201);
    expect((await entriesOf("journal=BQ")).length).toBe(2);
    ok(await journals([{ code: "STB", label: "STB Sfax", account: bank }, { code: "PAI", label: "Paie", account: null }]));
    expect((await entriesOf("journal=BQ")).length).toBe(0);
    expect((await entriesOf("journal=STB")).length).toBe(2);
    ok(await operation("expense", { date: `${Y}-02-03`, kind: "rent", amount: 10_000, treasury: bank }), 201);
    expect((await entriesOf("journal=STB")).length).toBe(3);
    // not wanted after all: everything comes back
    ok(await journals([{ code: "PAI", label: "Paie", account: null }]));
    expect((await entriesOf("journal=BQ")).length).toBe(3);
  });

  it("refuses codes that exist, and keeps a journal that has entries", async () => {
    expect((await journals([{ code: "VT", label: "Autre", account: null }])).status).toBe(422);
    expect((await journals([{ code: "B1", label: "a", account: bank }, { code: "B2", label: "b", account: bank }])).status).toBe(422);
    const lines = [{ account: "640", debit: 5_000, credit: 0 }, { account: "425", debit: 0, credit: 5_000 }];
    const e = ok(await admin.post(`${L}/entries`, { journal: "PAI", date: `${Y}-03-01`, label: "Paie", lines }), 201);
    expect((await journals([])).status).toBe(409);
    ok(await journals([{ code: "PAI", label: "Paie du personnel", account: null }]));
    ok(await admin.del(`${L}/entries/${e.id}`));
    expect((await admin.post(`${L}/entries`, { journal: "XX", date: `${Y}-03-01`, label: "x", lines })).status).toBe(422);
  });

  it("keeps a model, asks for it every month, and forgets it without touching its entries", async () => {
    const lines = [{ account: "613", debit: 30_000, credit: 0 }, { account: "421", debit: 0, credit: 30_000 }];
    const { id } = ok(await admin.post(`${L}/models`, { name: "Loyer du dépôt", monthly: true, journal: "PAI", label: "Loyer", lines }), 201);
    const asked = async () => ok(await admin.get(`${L}/overview`)).todo.filter((t: any) => t.action?.kind === "model").length;
    const before = await asked();
    const e = ok(await admin.post(`${L}/entries`, { modelId: id, journal: "OD", date: `${Z}-01-01`, label: "Loyer", lines }), 201);
    expect(await asked()).toBeLessThanOrEqual(before);
    ok(await journals([]));
    expect(ok(await admin.get(`${L}/models`))[0].journal).toBe("OD");
    ok(await admin.del(`${L}/models/${id}`));
    expect(ok(await admin.get(`${L}/entries/${e.id}`)).lines).toHaveLength(2);
    ok(await admin.del(`${L}/entries/${e.id}`));
  });

  it("splits a bill over its expenses and rates", async () => {
    const before = await at(`${Y}-12-31`);
    const e = ok(await operation("bill", { date: `${Y}-04-01`, treasury: null, stamp: 1_000, parts: [{ kind: "rent", ht: 100_000, vatBp: 1900 }, { kind: "613", ht: 50_000, vatBp: 700 }, { kind: "rent", ht: -10_000, vatBp: 1900 }] }), 422);
    expect(JSON.stringify(e)).toContain("treasury");
    const done = ok(await operation("bill", { date: `${Y}-04-01`, treasury: bank, stamp: 1_000, parts: [{ kind: "rent", ht: 100_000, vatBp: 1900 }, { kind: "613", ht: 50_000, vatBp: 700 }] }), 201);
    expect(done.lines.reduce((n: number, l: any) => n + l.debit, 0)).toBe(100_000 + 50_000 + 19_000 + 3_500 + 1_000);
    expect((await at(`${Y}-12-31`))[bank]! - (before[bank] ?? 0)).toBe(-173_500);
  });

  it("writes the opposite of a year-end entry on 1 January, and keeps them together", async () => {
    const e = ok(await operation("accrued-charge", { date: `${Y}-12-31`, kind: "rent", amount: 40_000 }), 201);
    expect((await at(`${Y}-12-31`))["408"]).toBe(-40_000);
    expect((await at(`${Z}-01-01`))["408"] ?? 0).toBe(0);
    const opposite = async () => (await entriesOf(`from=${Z}-01-01&to=${Z}-01-01`)).filter((x) => /^Reprise/.test(x.label));
    const [back] = await opposite();
    expect((await admin.del(`${L}/entries/${back.id}`)).status).toBe(409);
    ok(await admin.put(`${L}/entries/${e.id}`, { ...e, lines: e.lines.map((l: any) => ({ ...l, debit: l.debit && 60_000, credit: l.credit && 60_000 })) }));
    expect((await at(`${Y}-12-31`))["408"]).toBe(-60_000);
    expect((await at(`${Z}-01-01`))["408"] ?? 0).toBe(0);
    expect((await yearOf()).cutoff.typed).toHaveLength(1);
    ok(await admin.del(`${L}/entries/${e.id}`));
    expect(await opposite()).toHaveLength(0);
    await sound(`${Y}-12-31`, `${Z}-01-01`);
  });

  it("counts in the year what was received or delivered without invoice", async () => {
    await doc("purchases", "receipt", `${Y}-12-20`, [line(200_000, 2000)]);
    const bl = await doc("sales", "delivery", `${Y}-12-21`, [line(100_000, 3000)]);
    const c = (await yearOf()).cutoff;
    expect([c.received, c.delivered, c.late, c.proposed, c.booked]).toEqual([400_000, 300_000, 0, -100_000, null]);
    const profit = (await yearOf()).tax.profit;
    ok(await step("cutoff"));
    expect((await yearOf()).cutoff.booked).toBe(-100_000);
    expect((await yearOf()).tax.profit).toBe(profit - 100_000);
    expect((await at(`${Y}-12-31`))).toMatchObject({ "408": -400_000, "418": 300_000 });
    // invoiced the year after: counted there once, against the opposite entry
    const invoice = ok(await admin.post("/sales/documents/convert", { type: "invoice", sourceIds: [bl.id], date: `${Z}-01-01` }), 201);
    ok(await admin.post(`/sales/documents/${invoice.id}/validate`));
    expect((await yearOf()).cutoff.proposed).toBe(-100_000);
    const next = await at(`${Z}-01-01`);
    expect([next["418"] ?? 0, next["408"] ?? 0]).toEqual([0, 0]);
    await sound(`${Y}-12-31`, `${Z}-01-01`);
    ok(await step("cutoff", { remove: true }));
    expect((await yearOf()).cutoff.booked).toBeNull();
    expect((await entriesOf(`from=${Z}-01-01&to=${Z}-01-01`)).some((e) => /Reprise/.test(e.label))).toBe(false);
  });

  it("closes the year with them, and opens it again", async () => {
    ok(await operation("prepaid", { date: `${Y}-12-31`, kind: "insurance", amount: 25_000 }), 201);
    ok(await step("cutoff"));
    ok(await admin.post(`${L}/closing/months/${Y}-12/validate`));
    ok(await admin.post(`${L}/closing/years/${Y}/close`));
    const next = await at(`${Z}-01-01`);
    expect([next["418"] ?? 0, next["408"] ?? 0, next["471"] ?? 0]).toEqual([0, 0, 0]);
    await sound(`${Y}-12-31`, `${Z}-01-01`);
    ok(await admin.post(`${L}/closing/months/${Y}-12/reopen`, { reason: "essai" }));
    ok(await step("cutoff", { remove: true }));
    await sound(`${Y}-12-31`, `${Z}-01-01`);
  });
});
