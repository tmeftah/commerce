// The monthly tax declaration: figures against documents, manual entries, filing, closing, reopening.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { computeDeclaration, DEFAULT_TAX_SETTINGS, emptyInputs, latePenalty, monthlyDeadline, nextWorkingDay, periodEnd, shiftPeriod, type MonthFigures } from "@app/shared";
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
    expect(await decl(m1)).toMatchObject({ previousCredit: 38_000 - 19_000, previousProvisional: true });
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

describe("supplier invoice that arrives late", () => {
  let closing: any;
  const vat = async (p: string) => (await decl(p)).figures.purchases.invoiced.reduce((s: number, g: any) => s + g.vat, 0);
  const refs = async (p: string) => (await admin.get(`/accounting/journal/purchases?period=${p}`)).data.items.map((r: any) => r.supplierReference);
  const draft = async (more: object) => (await admin.post("/purchases/documents", { type: "invoice", supplierId: supplier.id, lines: [line(1_000_000, 1900)], ...more }));
  beforeAll(async () => { closing = (await admin.get("/core/settings/closing")).data; });
  afterAll(async () => { await admin.put("/core/settings/closing", closing); });

  it("has its TVA deducted in the month it arrives, not in that of its date", async () => {
    await admin.put("/core/settings/closing", { ...closing, closedUntil: null });
    const before = [await vat(m2), await vat(m1)];
    await post("purchases", "invoice", `${m2}-28`, supplier.id, [line(1_000_000, 1900)], { supplierReference: "LATE-1", receivedOn: `${m1}-20` });
    expect([await vat(m2), await vat(m1)]).toEqual([before[0], before[1] + 190_000]);
    expect(await refs(m2)).not.toContain("LATE-1");
    expect(await refs(m1)).toContain("LATE-1");
  });

  it("is accepted when only the month of its date is closed, and its goods enter the open month", async () => {
    await admin.put("/core/settings/closing", { ...closing, closedUntil: periodEnd(m2) });
    const p = await admin.post("/products/items", { sku: "LATE-SKU", name: "Article en retard", type: "stock", variants: [{ sku: "LATE-SKU" }] });
    const variantId = p.data?.variants?.[0]?.id ?? null;
    const d = await draft({ date: `${m2}-28`, supplierReference: "LATE-2", lines: [line(1_000_000, 1900, { variantId })] });
    const refused = await admin.post(`/purchases/documents/${d.data.id}/validate`);
    expect(refused.data.error.fields.receivedOn).toBeTruthy();
    expect((await admin.put(`/purchases/documents/${d.data.id}`, { ...d.data, receivedOn: `${m1}-20` })).status).toBe(200);
    const ok = await admin.post(`/purchases/documents/${d.data.id}/validate`);
    expect(ok.status, JSON.stringify(ok.data)).toBe(200);
    expect(ok.data).toMatchObject({ date: `${m2}-28`, receivedOn: `${m1}-20` });
    expect(variantId, JSON.stringify(p.data)).toBeTruthy();
    const { raw } = await import("./db/raw"); // after startApp: it opens the database
    const moves = raw().all<{ date: string }>("select date from stock_movements where source_type = 'purchases' and source_id = ?", d.data.id);
    expect(moves).toEqual([{ date: `${m1}-20` }]);
    const cancelled = await admin.post(`/purchases/documents/${d.data.id}/cancel`, { reason: "Erreur" });
    expect(cancelled.status, JSON.stringify(cancelled.data)).toBe(200);
    expect(await refs(m1)).not.toContain("LATE-2");
  });

  it("is refused before its date, in the future, or in a closed month", async () => {
    expect((await draft({ date: `${m1}-10`, receivedOn: `${m1}-09` })).data.error.fields.receivedOn).toBeTruthy();
    const validate = async (n: string, receivedOn: string) => admin.post(`/purchases/documents/${(await draft({ date: `${m2}-10`, supplierReference: n, receivedOn })).data.id}/validate`);
    expect((await validate("LATE-3", `${shiftPeriod(thisMonth, 1)}-01`)).data.error.fields.receivedOn).toBeTruthy();
    expect((await validate("LATE-4", `${m2}-12`)).status).toBe(409);
  });
});

describe("TEJ file of the withholdings", () => {
  const month = async (p = m2) => (await admin.get(`/accounting/tej/${p}`)).data;
  const prepare = async (version?: string) => admin.post(`/accounting/tej/${m2}/prepare`, { version: version ?? (await month()).next?.version ?? "" });
  const states = (d: any) => d.rows.map((r: any) => r.state);
  const complete = { email: "a@example.com", phone: "71 000 000", address: "Rue 1", city: "Tunis" };
  let full: any, bare: any, closing: any;
  const pay = async (partyId: number, base: number, bp: number, more: object = {}) => {
    const r = await admin.post("/payments/payments", { partyKind: "supplier", direction: "out", partyId, date: `${m2}-15`, method: "transfer", amount: base - (base * bp) / 10_000, withholdingBase: base, withholdingBp: bp, ...more });
    expect(r.status, JSON.stringify(r.data)).toBe(201);
    return r.data;
  };

  beforeAll(async () => {
    closing = (await admin.get("/core/settings/closing")).data;
    expect((await admin.put("/core/settings/closing", { ...closing, closedUntil: null })).status).toBe(200);
    full = (await admin.post("/products/suppliers", { code: "TJ1", name: "Électro & Cie", matriculeFiscal: "1111111/B/A/M/000", withholdingCode: "RS7_000001", ...complete })).data;
    bare = (await admin.post("/products/suppliers", { code: "TJ2", name: "Propriétaire" })).data;
  });
  afterAll(async () => { await admin.put("/core/settings/closing", closing); });

  it("checks the supplier's fiscal identity", async () => {
    const s = (more: object) => admin.post("/products/suppliers", { code: "TJ9", name: "X", ...more });
    expect((await s({ cin: "123" })).data.error.fields).toHaveProperty("cin");
    expect((await s({ birthDate: "1975-02-31" })).data.error.fields).toHaveProperty("birthDate");
    expect((await s({ withholdingCode: "RS0" })).data.error.fields).toHaveProperty("withholdingCode");
    expect((await admin.get(`/payments/parties/supplier/${full.id}`)).data.withholdingCode).toBe("RS7_000001");
  });

  it("leaves incomplete certificates out, and says what is missing", async () => {
    const inv = await post("purchases", "invoice", `${m2}-10`, full.id, [line(1_000_000, 1900), line(500_000, 700)], { supplierReference: "F-90" });
    await pay(full.id, inv.total, 150, { withholdingCode: "RS7_000001", allocations: [{ documentId: inv.id, amount: inv.total }] });
    expect((await admin.post("/payments/payments", { partyKind: "supplier", direction: "out", partyId: full.id, date: `${m2}-15`, method: "transfer", amount: 990_000, withholdingBase: 1_000_000, withholdingBp: 100, withholdingCode: "RS1_000002" })).data.error.fields).toHaveProperty("withholdingCode");
    await pay(bare.id, 2_000_000, 1000);
    const d = await month();
    expect(states(d)).toEqual(["new", "incomplete"]);
    expect(d.rows[1].issues.map((i: any) => [i.level, i.fix])).toEqual(expect.arrayContaining([["block", "payment"], ["block", "supplier"], ["warn", "payment"]]));
    const journal = (await admin.get(`/accounting/journal/withheld?period=${m2}`)).data.items;
    expect(d.total).toBe(journal.reduce((s: number, w: any) => s + w.amount, 0));
    expect(d.filedTotal).toBe(0); // the month was declared before these payments
    expect(d.next).toMatchObject({ act: 0, changes: { add: [{ beneficiary: { id: "1111111B", category: "PM" } }], modify: [], cancel: [] } });
  });

  it("prepares a file once, only from what was seen", async () => {
    expect((await prepare("old")).data.error.code).toBe("stale");
    const p = await prepare();
    expect(p.status, JSON.stringify(p.data)).toBe(201);
    expect(states(p.data)).toEqual(["prepared", "incomplete"]);
    expect((await prepare()).status).toBe(409);
    const f = (await admin.get(`/accounting/tej/files/${p.data.files[0].id}`)).data;
    expect(f.name).toBe(`1234567A-${m2}-0.xml`);
    expect(f.content).toContain("Electro Cie");
    expect(f.content.match(/<Operation /g)!.length).toBeGreaterThanOrEqual(2);
  });

  it("then sends only the differences: added, corrected, cancelled", async () => {
    const first = (await month()).files[0].id;
    const accept = (id: number) => admin.post(`/accounting/tej/files/${id}/accept`, { acceptedOn: today, reference: "D-1" });
    expect(states((await accept(first)).data)).toEqual(["declared", "incomplete"]);
    // the landlord has no matricule: CIN and birth date; the nature is said on the payment
    const rent = (await month()).rows[1];
    expect((await admin.put(`/products/suppliers/${bare.id}`, { ...bare, ...complete, cin: "01234567", birthDate: "1975-03-02" })).status).toBe(200);
    expect((await admin.put(`/payments/payments/${rent.paymentId}/certificate`, { withholdingRef: null, withholdingCode: "RS1_000002" })).data.withholdingCode).toBe("RS1_000002");
    // a telephone is no reason to correct; a wrong matricule is
    await admin.put(`/products/suppliers/${full.id}`, { ...full, phone: "72 111 111" });
    expect(states(await month())).toEqual(["declared", "new"]);
    await admin.put(`/products/suppliers/${full.id}`, { ...full, matriculeFiscal: "1111112/C/A/M/000" });
    const d = await month();
    expect(states(d)).toEqual(["changed", "new"]);
    expect(d.next.act).toBe(1);
    const second = (await prepare()).data.files[0];
    expect(second).toMatchObject({ act: 1, counts: { add: 1, modify: 1, cancel: 0 } });
    expect((await admin.get(`/accounting/tej/files/${second.id}`)).data.content).toContain("<DateNaissance>02/03/1975</DateNaissance>");
    expect((await admin.post(`/accounting/tej/files/${first}/discard`, {})).status).toBe(409);
    await accept(second.id);
    expect((await month()).next).toBeNull();

    expect((await admin.post(`/payments/payments/${rent.paymentId}/cancel`, { reason: "Erreur" })).status).toBe(200);
    const after = await month();
    expect(after.cancelled.map((c: any) => c.ref)).toEqual([rent.number]);
    expect(after.next.changes).toMatchObject({ add: [], modify: [], cancel: [rent.number] });
    // taking back the last file returns to what TEJ knew before it
    const back = (await admin.post(`/accounting/tej/files/${second.id}/discard`, {})).data;
    expect(back.next.changes).toMatchObject({ add: [], cancel: [] });
    expect(states(back)).toEqual(["changed"]);
  });

  it("needs its own right to prepare a file", async () => {
    const role = await admin.post("/core/roles", { name: "Lecteur fiscal", description: null, permissions: ["accounting.declaration.view"] });
    expect(role.status, JSON.stringify(role.data)).toBe(201);
    const u = await admin.post("/core/users", { username: "lecteur1", name: "Lecteur", password: "Secret-pass-77", roleIds: [role.data.id] });
    expect(u.status).toBe(201);
    const reader = await session("lecteur1", "Secret-pass-77");
    expect((await reader.get(`/accounting/tej/${m2}`)).status).toBe(200);
    expect((await reader.post(`/accounting/tej/${m2}/prepare`, { version: "x" })).status).toBe(403);
  });
});

/** A user with a role made of these rights only. */
let made = 0;
async function userWith(...permissions: string[]) {
  const n = ++made;
  const role = await admin.post("/core/roles", { name: `Rôle ${n}`, description: null, permissions });
  expect(role.status, JSON.stringify(role.data)).toBe(201);
  const u = await admin.post("/core/users", { username: `limite${n}`, name: "Limité", password: "Secret-pass-77", roleIds: [role.data.id] });
  expect(u.status, JSON.stringify(u.data)).toBe(201);
  return session(`limite${n}`, "Secret-pass-77");
}

describe("tax dossier (Excel)", () => {
  const RANGE = `from=${m2}&to=${m1}`;

  it("adds up to the declarations and the journals", async () => {
    const { buildDossier } = await import("./modules/accounting/dossier");
    const { sheets, months } = buildDossier(m2, m1);
    expect(sheets.map((s) => s.name)).toEqual(["Synthèse", "Points à vérifier", "Ventes", "Achats", "Retenues opérées", "Retenues subies", "Règlements"]);
    const total = sheets[0].rows.find((r) => r[0] === "Total à payer")!;
    expect(total.slice(1)).toEqual(months.map((m) => m.declaration.total));
    for (const kind of ["sales", "purchases"] as const) {
      const s = sheets[kind === "sales" ? 2 : 3];
      const rows = (await Promise.all([m2, m1].map((p) => admin.get(`/accounting/journal/${kind}?period=${p}`)))).flatMap((r) => r.data.items);
      expect(s.rows).toHaveLength(rows.length);
      const at = (h: string) => s.columns.findIndex((c) => c.header === h);
      const sum = (i: number) => s.rows.reduce((n, r) => n + Number(r[i] ?? 0), 0);
      expect(sum(at("TTC"))).toBe(rows.reduce((n: number, r: any) => n + (r.type === "credit_note" ? -r.total : r.total), 0));
      for (const r of s.rows) {
        expect(r).toHaveLength(s.columns.length);
        // every base + TVA + timbre = TTC
        const parts = s.columns.reduce((n, c, i) => n + (/^(Base |TVA |Timbre)/.test(c.header) ? Number(r[i] ?? 0) : 0), 0);
        expect(parts).toBe(r[at("TTC")]);
      }
    }
  });

  it("downloads as a real workbook, and says so in the log", async () => {
    const res = await fetchFile(`/accounting/dossier/file?${RANGE}`);
    expect(res.status).toBe(200);
    expect(res.name).toBe(`dossier-fiscal_${m2}_${m1}.xlsx`);
    const { readZip } = await import("./test-zip");
    const files = readZip(res.data);
    expect([...files.keys()].filter((k) => k.includes("worksheets"))).toHaveLength(7);
    expect(files.get("xl/worksheets/sheet3.xml")).toContain("SUBTOTAL(9,");
    expect((await admin.get("/core/audit?entity=accounting.dossier")).data.items[0].summary).toContain("Dossier fiscal");
  });

  it("writes text as text, amounts exactly and dates as dates", async () => {
    const { buildXlsx } = await import("./lib/xlsx");
    const { readZip } = await import("./test-zip");
    const xml = readZip(buildXlsx([{ name: "A/B", columns: [{ header: "T" }, { header: "M", type: "amount", sum: true }, { header: "D", type: "date" }], rows: [["=1+1 <&>\u0001", -5, "2026-12-27"], ["x", 1_234_567, null]] }])).get("xl/worksheets/sheet1.xml")!;
    expect(xml).toContain('t="inlineStr"><is><t xml:space="preserve">=1+1 &lt;&amp;&gt;</t>');
    expect(xml).toContain("<v>-0.005</v>");
    expect(xml).toContain("<v>1234.567</v>");
    expect(xml).toContain("<v>1234.562</v>");
    expect(xml).toContain("<v>46383</v>"); // 27/12/2026
  });

  it("refuses odd periods, and people without the right", async () => {
    expect((await admin.get(`/accounting/dossier?from=${m1}&to=${m2}`)).status).toBe(422);
    expect((await admin.get(`/accounting/dossier?from=2020-01&to=${m1}`)).status).toBe(422);
    expect((await admin.get("/accounting/dossier?from=x")).status).toBe(404);
    const reader = await userWith("accounting.declaration.view");
    expect((await reader.get(`/accounting/dossier?${RANGE}`)).status).toBe(403);
    expect((await reader.get(`/accounting/dossier/file?${RANGE}`)).status).toBe(403);
    const expert = await userWith("accounting.dossier.export");
    expect((await expert.get(`/accounting/dossier?${RANGE}`)).data.sheets).toHaveLength(5);
    expect((await expert.get(`/accounting/declarations/${m1}`)).status).toBe(403);
  });
});

describe("tax identity of a supplier", () => {
  it("is completed with its own right, and touches nothing else", async () => {
    const s = (await admin.post("/products/suppliers", { code: "FX1", name: "À compléter", contactName: "Contact", paymentTermsDays: 45, notes: "Garder" })).data;
    const clerk = await userWith("accounting.declaration.view", "accounting.suppliers.fiscal");
    const url = `/accounting/suppliers/${s.id}/fiscal`;
    const input = { matriculeFiscal: "2222222/B/A/M/000", phone: "71 222 222", email: "x@example.com", address: "Rue 2", city: "Sfax", withholdingCode: "RS7_000001", name: "Autre nom", paymentTermsDays: 0 };
    expect((await clerk.put(url, { ...input, cin: "12" })).data.error.fields).toHaveProperty("cin");
    expect((await clerk.put(url, input)).data).toMatchObject({ matriculeFiscal: "2222222/B/A/M/000", name: "À compléter" });
    expect((await admin.get(`/products/suppliers/${s.id}`)).data).toMatchObject({ name: "À compléter", contactName: "Contact", paymentTermsDays: 45, notes: "Garder", city: "Sfax" });
    expect((await admin.get("/products/suppliers?q=2222222")).data.items.map((x: any) => x.id)).toEqual([s.id]);
    expect((await clerk.put(`/products/suppliers/${s.id}`, s)).status).toBe(403);
    const reader = await userWith("accounting.declaration.view");
    expect((await reader.get(url)).status).toBe(403);
    expect((await reader.put(url, input)).status).toBe(403);
  });
});

describe("radar", () => {
  it("follows the declarations and the TEJ certificates still to send", async () => {
    const r = (await admin.get("/core/radar")).data;
    const tej = r.signals.find((s: any) => s.id === "accounting.tej");
    expect(tej).toMatchObject({ area: "tax", url: `/accounting/tej?period=${m2}` });
    expect(tej.level).not.toBe("ok");
    const last = await decl(m1);
    const signal = r.signals.find((s: any) => s.id === `accounting.declaration.${m1}`);
    if (last.status === "filed") expect(signal).toBeUndefined();
    else expect(signal).toMatchObject({ amount: last.earlier?.left ?? last.declaration.total, due: last.deadline });
  });
});

/** The harness reads JSON: a file is asked from the app itself. */
async function fetchFile(url: string) {
  const { app } = await import("./test-app");
  const login = await app.request("http://test/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "admin", password: "admin-test-pass" }) });
  const res = await app.request(`http://test/api${url}`, { headers: { cookie: login.headers.get("set-cookie")!.split(";")[0] } });
  return { status: res.status, name: /filename="(.+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1], data: Buffer.from(await res.arrayBuffer()) };
}
