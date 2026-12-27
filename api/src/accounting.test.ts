// The monthly tax declaration: figures against documents, manual entries, filing, closing, reopening.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { computeDeclaration, DEFAULT_TAX_SETTINGS, emptyInputs, latePenalty, monthlyDeadline, nextWorkingDay, shiftPeriod, type MonthFigures } from "@app/shared";
import { session, startApp, stopApp, type Client } from "./test-app";

let admin: Client;
let customer: any, exempt: any, supplier: any;
const today = new Date().toLocaleDateString("sv-SE");
const thisMonth = today.slice(0, 7);
/** Last month and the one before: over, so they can be filed. */
const [m1, m2] = [shiftPeriod(thisMonth, -1), shiftPeriod(thisMonth, -2)];

const line = (unitPrice: number, taxBp: number, more: object = {}) => ({ sourceLineId: null, variantId: null, sku: null, description: "Prestation", unit: null, quantity: 1000, unitPrice, discountBp: 0, taxBp, fodec: false, ...more });
async function post(module: "sales" | "purchases", type: string, date: string, partyId: number, lines: object[], more: object = {}) {
  const party = module === "sales" ? { customerId: partyId } : { supplierId: partyId };
  const d = await admin.post(`/${module}/documents`, { type, date, ...party, lines, ...more });
  expect(d.status, JSON.stringify(d.data)).toBe(201);
  const v = await admin.post(`/${module}/documents/${d.data.id}/validate`);
  expect(v.status, JSON.stringify(v.data)).toBe(200);
  return v.data;
}
const decl = async (p: string) => (await admin.get(`/accounting/declarations/${p}`)).data;
const section = (d: any, key: string) => d.declaration.sections.find((s: any) => s.key === key);
const file = async (p: string, more: object = {}) => {
  const d = await decl(p);
  return admin.post(`/accounting/declarations/${p}/file`, { filedOn: today, reference: "Q-1", total: d.declaration.total, vatCredit: d.declaration.vat.credit, ...more });
};

beforeAll(async () => {
  await startApp();
  admin = await session("admin", "admin-test-pass");
  await admin.put("/core/settings/company", { ...(await admin.get("/core/settings/company")).data, name: "Test", matriculeFiscal: "1234567/A/M/000" });
  const make = async (url: string, b: object) => { const r = await admin.post(url, b); expect(r.status, JSON.stringify(r.data)).toBe(201); return r.data; };
  customer = await make("/sales/customers", { code: "T1", name: "Client taxé", kind: "company", matriculeFiscal: "7654321/A/M/000" });
  exempt = await make("/sales/customers", { code: "T2", name: "Client exonéré", kind: "company", matriculeFiscal: "7654322/A/M/000", vatExempt: true, exemptionRef: "ATT-9" });
  supplier = await make("/products/suppliers", { code: "TF1", name: "Fournisseur", matriculeFiscal: "7654323/A/M/000" });
});
afterAll(stopApp);

describe("calculation", () => {
  const figures = (over: Partial<MonthFigures["sales"]> = {}): MonthFigures => ({
    sales: { invoiceCount: 0, creditCount: 0, invoiced: [], credited: [], suspended: 0, exempt: 0, fodecBase: 0, fodec: 0, stampCount: 0, stamp: 0, turnover: 0, ...over },
    purchases: { invoiceCount: 0, creditCount: 0, invoiced: [], credited: [], untaxed: 0 },
    withheld: [], suffered: { count: 0, base: 0, amount: 0, missing: 0 },
  });

  it("still owes the minimum with nothing to declare", () => {
    const d = computeDeclaration(figures(), emptyInputs(), DEFAULT_TAX_SETTINGS, 0);
    expect(d).toMatchObject({ taxes: 0, minimumTopUp: 30_000, total: 30_000 });
  });
  it("carries a TVA credit forward and does not take it off the other taxes", () => {
    const d = computeDeclaration(figures({ invoiced: [{ rateBp: 1900, base: 1_000_000, vat: 190_000 }], stamp: 40_000, stampCount: 40 }), emptyInputs(), DEFAULT_TAX_SETTINGS, 250_000);
    expect(d.vat).toMatchObject({ due: 0, credit: 60_000 });
    expect(d.taxes).toBe(40_000);
  });
  it("computes payroll taxes, and TCL at the export rate on exports", () => {
    const d = computeDeclaration(figures({ turnover: 10_000_000 }), { ...emptyInputs(), payrollGross: 5_000_000, exports: 4_000_000 }, DEFAULT_TAX_SETTINGS, 0);
    const due = Object.fromEntries(d.sections.map((s) => [s.key, s.due]));
    expect(due).toMatchObject({ tfp: 100_000, foprolos: 50_000, tcl: 12_000 + 4_000 });
  });
  it("moves deadlines off week-ends and holidays, as the DGI calendar of 2026 did", () => {
    expect(monthlyDeadline("2026-05", "company_online")).toBe("2026-06-22");
    expect(monthlyDeadline("2026-01", "company")).toBe("2026-03-02");
    expect(monthlyDeadline("2026-07", "individual")).toBe("2026-08-17");
    expect(monthlyDeadline("2026-09", "individual")).toBe("2026-10-16");
    expect(monthlyDeadline("2026-12", "company_online")).toBe("2027-01-20");
    expect(nextWorkingDay("2026-12-28")).toBe("2026-12-28");
  });
  it("estimates late penalties", () => {
    expect(latePenalty(1_000_000, "2026-06-22", "2026-06-22")).toBe(0);
    expect(latePenalty(1_000_000, "2026-06-22", "2026-06-23")).toBe(12_500);
    expect(latePenalty(1_000_000, "2026-06-22", "2026-07-23")).toBe(25_000);
    expect(latePenalty(1_000_000, "2026-06-22", "2026-09-22")).toBe(67_500);
  });
});

describe("declaration of a month", () => {
  let invoice: any;

  it("adds up the validated invoices, credit notes and withholdings", async () => {
    invoice = await post("sales", "invoice", `${m1}-05`, customer.id, [line(1_000_000, 1900), line(500_000, 700)]);
    await post("sales", "invoice", `${m1}-06`, exempt.id, [line(300_000, 0)]);
    const bought = await post("purchases", "invoice", `${m1}-07`, supplier.id, [line(2_000_000, 1900)], { supplierReference: "F-77" });
    // a draft and another month don't count
    await admin.post("/sales/documents", { type: "invoice", date: `${m1}-08`, customerId: customer.id, lines: [line(9_000_000, 1900)] });
    await post("sales", "invoice", `${m2}-10`, customer.id, [line(100_000, 1900)]);
    const pay = await admin.post("/payments/payments", {
      partyKind: "supplier", direction: "out", partyId: supplier.id, date: `${m1}-20`, method: "transfer", amount: bought.total - 23_800, withholdingBase: 2_380_000, withholdingBp: 100,
      allocations: [{ documentId: bought.id, amount: bought.total }],
    });
    expect(pay.status, JSON.stringify(pay.data)).toBe(201);

    const d = await decl(m1);
    expect(d.figures.sales).toMatchObject({
      invoiceCount: 2, suspended: 300_000, exempt: 0, stampCount: 2, stamp: 2_000, turnover: 1_190_000 + 535_000 + 300_000,
      invoiced: [{ rateBp: 700, base: 500_000, vat: 35_000 }, { rateBp: 1900, base: 1_000_000, vat: 190_000 }],
    });
    expect(d.declaration.vat).toMatchObject({ collected: 225_000, deductible: 380_000, due: 0, credit: 155_000 });
    expect(section(d, "withholding").due).toBe(23_800);
    expect(section(d, "tcl").due).toBe(4_050);
    expect(d.checks.some((c: any) => c.title.includes("brouillon"))).toBe(true);
    expect(d.checks.some((c: any) => c.level === "block")).toBe(false);
  });

  it("puts a credit note in its own line, in its own month", async () => {
    const before = await decl(m1);
    const cn = await admin.post("/sales/documents/convert", { sourceIds: [invoice.id], targetType: "credit_note", type: "credit_note", date: `${m1}-25` });
    expect(cn.status, JSON.stringify(cn.data)).toBe(201);
    const v = await admin.post(`/sales/documents/${cn.data.id}/validate`);
    expect(v.status, JSON.stringify(v.data)).toBe(200);
    const d = await decl(m1);
    expect(d.figures.sales.invoiced).toEqual(before.figures.sales.invoiced);
    expect(d.figures.sales.credited.map((g: any) => g.vat)).toEqual([35_000, 190_000]);
    expect(d.declaration.vat.credit).toBe(155_000 + 225_000);
  });

  it("the journals add up to the declaration", async () => {
    const [d, j] = [await decl(m1), (await admin.get(`/accounting/journal/sales?period=${m1}`)).data];
    const vat = (type: string) => j.items.filter((r: any) => r.type === type).reduce((s: number, r: any) => s + r.tax, 0);
    expect(vat("invoice")).toBe(d.declaration.vat.collected);
    expect(vat("credit_note")).toBe(d.figures.sales.credited.reduce((s: number, g: any) => s + g.vat, 0));
    const w = (await admin.get(`/accounting/journal/withheld?period=${m1}`)).data.items;
    expect(w).toHaveLength(1);
    expect(w[0]).toMatchObject({ amount: 23_800, documents: "F-77" });
  });

  it("keeps what is typed, and refuses to overwrite someone else's changes", async () => {
    const d = await decl(m1);
    const saved = await admin.put(`/accounting/declarations/${m1}`, { inputs: { ...d.inputs, payrollGross: 3_000_000 }, updatedAt: d.updatedAt });
    expect(saved.status).toBe(200);
    expect(section(saved.data, "tfp").due).toBe(60_000);
    expect((await admin.put(`/accounting/declarations/${m1}`, { inputs: d.inputs, updatedAt: null })).data.error.code).toBe("stale");
    expect((await admin.put(`/accounting/declarations/${m1}`, { inputs: d.inputs, updatedAt: new Date(0).toISOString() })).data.error.code).toBe("stale");
  });
});

describe("filing", () => {
  it("refuses a month that is not over, and figures that have changed", async () => {
    expect((await decl(thisMonth)).checks[0].level).toBe("block");
    expect((await file(thisMonth)).status).toBe(422);
    expect((await admin.get(`/accounting/declarations/${shiftPeriod(thisMonth, 1)}`)).status).toBe(404);
    expect((await file(m2, { total: 1 })).data.error.code).toBe("stale");
  });

  it("freezes the figures, closes the month and passes the credit on", async () => {
    // more bought than sold: a credit to carry
    await post("purchases", "invoice", `${m2}-12`, supplier.id, [line(200_000, 1900)], { supplierReference: "F-78" });
    expect((await decl(m1)).previousCredit).toBe(0);
    const f = await file(m2);
    expect(f.status, JSON.stringify(f.data)).toBe(200);
    expect(f.data).toMatchObject({ status: "filed", reference: "Q-1", drift: [] });
    expect((await admin.get("/core/settings/closing")).data.closedUntil.slice(0, 7)).toBe(m2);
    expect((await decl(m1)).previousCredit).toBe(38_000 - 19_000);
    // no document can enter the month any more, nor the declaration change
    const late = await admin.post("/sales/documents", { type: "invoice", date: `${m2}-15`, customerId: customer.id, lines: [line(1_000, 1900)] });
    expect((await admin.post(`/sales/documents/${late.data.id}/validate`)).status).toBe(409);
    expect((await admin.put(`/accounting/declarations/${m2}`, { inputs: emptyInputs(), updatedAt: f.data.updatedAt })).status).toBe(409);
    expect((await file(m2)).status).toBe(409);
  });

  it("shows what changed since, when the closing was lifted by hand", async () => {
    const { closedUntil } = (await admin.get("/core/settings/closing")).data;
    await admin.put("/core/settings/closing", { closedUntil: null });
    await post("sales", "invoice", `${m2}-20`, customer.id, [line(100_000, 1900)]);
    await admin.put("/core/settings/closing", { closedUntil });
    const d = await decl(m2);
    expect(d.drift.find((x: any) => x.key === "vat-out-1900")).toMatchObject({ filed: 19_000, now: 38_000 });
    expect(d.declaration.vat.collected).toBe(19_000);
  });

  it("reopens the latest month first, and gives the closing date back", async () => {
    expect((await file(m1)).status).toBe(200);
    expect((await admin.post(`/accounting/declarations/${m2}/reopen`, { reason: "x" })).status).toBe(409);
    expect((await admin.post(`/accounting/declarations/${m1}/reopen`, { reason: "Oubli" })).data).toMatchObject({ status: "draft", reopened: 1 });
    expect((await admin.get("/core/settings/closing")).data.closedUntil.slice(0, 7)).toBe(m2);
    const back = await admin.post(`/accounting/declarations/${m2}/reopen`, { reason: "Rectificative" });
    expect(back.data.declaration.vat.collected).toBe(38_000);
    expect((await admin.get("/core/settings/closing")).data.closedUntil).toBeNull();
  });

  it("lets the accountant file, but only an administrator reopen; a salesman sees nothing", async () => {
    const roles = (await admin.get("/core/roles")).data.items;
    const user = async (username: string, role: string) => {
      const r = await admin.post("/core/users", { username, name: username, password: "Secret-pass-77", roleIds: [roles.find((x: any) => x.name === role).id] });
      expect(r.status).toBe(201);
      return session(username, "Secret-pass-77");
    };
    const [compta, seller] = [await user("compta1", "Comptable"), await user("vendeur1", "Commercial")];
    expect((await seller.get(`/accounting/declarations/${m2}`)).status).toBe(403);
    expect((await seller.get(`/accounting/journal/purchases?period=${m2}`)).status).toBe(403);
    const d = (await compta.get(`/accounting/declarations/${m2}`)).data;
    expect((await compta.post(`/accounting/declarations/${m2}/file`, { filedOn: today, reference: null, total: d.declaration.total, vatCredit: d.declaration.vat.credit })).status).toBe(200);
    expect((await compta.post(`/accounting/declarations/${m2}/reopen`, { reason: "x" })).status).toBe(403);
  });
});
