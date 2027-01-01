// What happens when something changes after the fact: a late document, a reopened month, a replaced account, a cheque sent back.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { session, startApp, stopApp, type Client } from "./test-app";

const now = new Date().getFullYear();
const [Y, Z] = [String(now - 2), String(now - 1)];
const L = "/ledger";
let admin: Client, customer: any, supplier: any;
const ok = (r: { status: number; data: any }, status = 200) => { expect(r.status, JSON.stringify(r.data)).toBe(status); return r.data; };
const line = (unitPrice: number, taxBp = 1900, description = "Boulons", more: object = {}) => ({ sourceLineId: null, variantId: null, sku: null, description, unit: null, quantity: 1000, unitPrice, discountBp: 0, taxBp, fodec: false, ...more });
async function doc(module: "sales" | "purchases", date: string, lines: object[], more: object = {}) {
  const d = ok(await admin.post(`/${module}/documents`, { type: "invoice", date, ...(module === "sales" ? { customerId: customer.id } : { supplierId: supplier.id, supplierReference: `R${Math.random()}` }), lines, ...more }), 201);
  return ok(await admin.post(`/${module}/documents/${d.id}/validate`));
}
const pay = async (b: object) => ok(await admin.post("/payments/payments", { partyKind: "customer", direction: "in", partyId: customer.id, method: "cash", withholdingBase: 0, withholdingBp: 0, allocations: [], ...b }), 201);
const at = async (day: string) => Object.fromEntries(ok(await admin.get(`${L}/balance?from=${day.slice(0, 4)}-01-01&to=${day}`)).items.map((r: any) => [r.account, r.closing])) as Record<string, number>;
const entriesOf = async (query: string) => ok(await admin.get(`${L}/entries?pageSize=500&${query}`)).items as any[];
const validate = async (m: string) => ok(await admin.post(`${L}/closing/months/${m}/validate`));
const reopen = async (m: string) => ok(await admin.post(`${L}/closing/months/${m}/reopen`, { reason: "essai" }));
const close = async (y: string) => ok(await admin.post(`${L}/closing/years/${y}/close`));
const put = async (more: (s: any) => object) => { const s = ok(await admin.get(`${L}/settings`)); return admin.put(`${L}/settings`, { ...s, ...more(s) }); };
const role = (k: string, code: string) => put((s) => ({ accounts: { ...s.accounts, [k]: code } }));
const sound = async (...days: string[]) => { for (const d of days) { expect(Object.values(await at(d)).reduce((n, x) => n + x, 0)).toBe(0); expect(ok(await admin.get(`${L}/statements?to=${d}`)).gap).toBe(0); } };

describe("the books after the fact", () => {
  beforeAll(async () => {
    await startApp();
    admin = await session("admin", "admin-test-pass");
    await admin.put("/core/settings/company", { ...(await admin.get("/core/settings/company")).data, name: "Test", matriculeFiscal: "1234567/A/M/000" });
    await admin.put("/payments/settings", { ...(await admin.get("/payments/settings")).data, banks: ["STB", "BIAT"] });
    customer = ok(await admin.post("/sales/customers", { code: "K1", name: "Client", kind: "company", matriculeFiscal: "7654321/A/M/000" }), 201);
    supplier = ok(await admin.post("/products/suppliers", { code: "KF1", name: "Fournisseur", matriculeFiscal: "7654323/A/M/000" }), 201);
    ok(await admin.post(`${L}/start`, { year: Y }));
  });
  afterAll(stopApp);

  it("says when a document from before the first day changed", async () => {
    const old = await doc("sales", `${now - 3}-11-05`, [line(200_000)]);
    const { known } = ok(await admin.get(`${L}/closing/opening`));
    const total = known.reduce((n: number, l: any) => n + l.debit - l.credit, 0);
    ok(await admin.put(`${L}/closing/opening`, { lines: [...known, { account: "101", debit: 0, credit: total }] }));
    const asked = async () => ok(await admin.get(`${L}/overview`)).todo.some((t: any) => t.id === "opening-changed");
    expect(await asked()).toBe(false);
    ok(await admin.post(`/sales/documents/${old.id}/cancel`, { reason: "Erreur" }));
    expect(await asked()).toBe(true);
    const rest = ok(await admin.get(`${L}/closing/opening`)).known;
    ok(await admin.put(`${L}/closing/opening`, { lines: rest }));
    expect(await asked()).toBe(false);
  });

  it("puts a late document back in its month when the month is opened again", async () => {
    await doc("sales", `${Y}-01-05`, [line(1_000_000)]);
    const gone = await doc("sales", `${Y}-01-06`, [line(300_000)]);
    await validate(`${Y}-01`);
    await doc("sales", `${Y}-01-20`, [line(500_000)]);
    ok(await admin.post(`/sales/documents/${gone.id}/cancel`, { reason: "Erreur" }));
    expect((await at(`${Y}-01-31`))["707"]).toBe(-1_300_000);
    expect((await at(`${Y}-02-28`))["707"]).toBe(-1_500_000);
    await reopen(`${Y}-01`);
    expect((await at(`${Y}-01-31`))["707"]).toBe(-1_500_000);
    const january = await entriesOf(`journal=VT&from=${Y}-01-01&to=${Y}-02-28`);
    expect(january.map((e) => e.date).sort()).toEqual([`${Y}-01-05`, `${Y}-01-20`]);
    expect(january.some((e) => /après validation|Annulation/.test(e.label))).toBe(false);
  });

  it("sends the credit note of a supplier back to the accounts of its invoice", async () => {
    const buy = await doc("purchases", `${Y}-02-03`, [line(3_000_000, 1900, "Machine à bois")]);
    const [e] = await entriesOf(`journal=AC&from=${Y}-02-03&to=${Y}-02-03`);
    ok(await admin.post(`${L}/entries/${e.id}/account`, { account: "223", always: false }));
    const credit = ok(await admin.post("/purchases/documents/convert", { type: "credit_note", sourceIds: [buy.id], date: `${Y}-02-10` }), 201);
    ok(await admin.put(`/purchases/documents/${credit.id}`, { ...credit, date: `${Y}-02-10`, supplierReference: "AV1" }));
    ok(await admin.post(`/purchases/documents/${credit.id}/validate`));
    const b = await at(`${Y}-02-28`);
    expect([b["223"] ?? 0, b["43662"] ?? 0, b["607"] ?? 0, b["43666"] ?? 0]).toEqual([0, 0, 0, 0]);
  });

  it("splits the TVA of an invoice that mixes an asset and an expense", async () => {
    await doc("purchases", `${Y}-02-15`, [line(1_000_000, 1900, "Ordinateur portable"), line(900_000, 700, "Transport")]);
    const b = await at(`${Y}-02-28`);
    expect([b["43662"], b["43666"]]).toEqual([190_000, 63_000]);
  });

  it("carries over what a replaced account still holds", async () => {
    await validate(`${Y}-01`);
    await validate(`${Y}-02`);
    ok(await admin.post(`${L}/accounts`, { code: "4111", label: "Clients locaux" }), 201);
    const owed = (await at(`${Y}-02-28`))["411"];
    expect(owed).toBeGreaterThan(0);
    expect((await role("customers", "401")).status).toBe(422);
    ok(await role("customers", "4111"));
    expect((await at(`${Y}-02-28`))["411"]).toBe(owed);
    await pay({ date: `${Y}-03-05`, amount: owed });
    const march = await at(`${Y}-03-31`);
    expect([march["411"] ?? 0, march["4111"] ?? 0]).toEqual([0, 0]);
    await sound(`${Y}-02-28`, `${Y}-03-31`);
    // opened again: nothing is carried over twice
    await reopen(`${Y}-02`);
    const again = await at(`${Y}-03-31`);
    expect([again["411"] ?? 0, again["4111"] ?? 0]).toEqual([0, 0]);
    await reopen(`${Y}-01`);
    expect((await at(`${Y}-01-31`))["411"] ?? 0).toBe(0);
    expect((await at(`${Y}-03-31`))["4111"] ?? 0).toBe(0);
  });

  it("shows a cheque cashed, then sent back, on the bank account both times", async () => {
    const cheque = await pay({ date: `${Y}-04-01`, amount: 300_000, method: "check", instrumentNumber: "5551", bank: "BH", dueDate: `${Y}-04-01` });
    const act = (action: string, date: string, more: object = {}) => admin.post("/payments/instruments", { ids: [cheque.id], action, date, ...more });
    ok(await act("deposit", `${Y}-04-02`, { bank: "STB" }));
    ok(await act("paid", `${Y}-04-03`));
    const bank = ok(await admin.get(`${L}/bank`))[0].code;
    const before = (await at(`${Y}-04-01`))[bank] ?? 0;
    ok(await act("rejected", `${Y}-04-09`, { reason: "Sans provision" }));
    expect((await at(`${Y}-04-05`))[bank]).toBe(before + 300_000);
    expect((await at(`${Y}-04-30`))[bank] ?? 0).toBe(before);
    expect((await at(`${Y}-04-30`))["5312"] ?? 0).toBe(0);
    expect((await entriesOf(`journal=BQ&from=${Y}-04-01&to=${Y}-04-30`)).length).toBe(2);
  });

  it("books a line of the statement once, and after a validated month on the first open day", async () => {
    await validate(`${Y}-04`);
    const bank = ok(await admin.get(`${L}/bank`))[0].code;
    ok(await admin.post(`${L}/bank/${bank}/import`, { rows: [{ date: `${Y}-04-20`, label: "COMMISSION", amount: -11_900 }] }));
    const [l] = ok(await admin.get(`${L}/bank/${bank}`)).todo;
    const book = () => admin.post(`${L}/bank/lines/${l.id}/entry`, { account: "627", vatBp: 1900, label: null, remember: false });
    const e = ok(await book(), 201);
    expect([e.date, e.label]).toEqual([`${Y}-05-01`, `COMMISSION (du 20/04/${Y}, enregistré après validation)`]);
    expect((await book()).status).toBe(409);
    expect((await at(`${Y}-05-31`))["627"]).toBe(10_000);
  });

  it("brings the TVA of other income to the declaration", async () => {
    const bank = ok(await admin.get(`${L}/bank`))[0].code;
    ok(await admin.post(`${L}/bank/${bank}/import`, { rows: [{ date: `${Y}-06-02`, label: "LOYER RECU", amount: 1_190_000 }] }));
    const l = ok(await admin.get(`${L}/bank/${bank}`)).todo.find((x: any) => x.label === "LOYER RECU");
    ok(await admin.post(`${L}/bank/lines/${l.id}/entry`, { account: "732", vatBp: 1900, label: null, remember: false }), 201);
    const url = `/accounting/declarations/${Y}-06`;
    const d = ok(await admin.get(url));
    expect(d.typedInBooks.income).toEqual({ base: 1_000_000, vat: 190_000 });
    const file = async (vat: number) => {
      const x = ok(await admin.get(url));
      ok(await admin.put(url, { updatedAt: x.updatedAt, inputs: { ...x.inputs, openingCredit: 0, vatRepayOther: vat } }));
      const { declaration } = ok(await admin.get(url));
      ok(await admin.post(`${url}/file`, { filedOn: `${Y}-07-15`, reference: "Q", total: declaration.total, vatCredit: declaration.vat.credit }));
    };
    await file(190_000);
    const left = async () => ok(await admin.get(`${L}/vat?from=${Y}-06-01&to=${Y}-06-30`)).groups[0].rows.reduce((n: number, r: any) => n + r.added - r.declared, 0);
    expect(await left()).toBe(0);
    // paid, then filed again for more: the rest can be paid too
    const paid = async () => ok(await admin.get(url)).books;
    ok(await admin.post(`${L}/declarations/${Y}-06/pay`, { date: `${Y}-07-20`, account: "541" }), 201);
    expect(await paid()).toMatchObject({ amount: 190_000, left: 0 });
    ok(await admin.post(`${url}/reopen`, { reason: "oubli" }));
    await file(200_000);
    expect(await paid()).toMatchObject({ amount: 200_000, left: 10_000, payment: { amount: 190_000 } });
    ok(await admin.post(`${L}/declarations/${Y}-06/pay`, { date: `${Y}-07-25`, account: "541" }), 201);
    expect(await paid()).toMatchObject({ left: 0, payment: { amount: 200_000, date: `${Y}-07-25` } });
    expect((await admin.post(`${L}/declarations/${Y}-06/pay`, { date: `${Y}-07-25`, account: "541" })).status).toBe(409);
    expect((await at(`${Y}-07-31`))["43651"] ?? 0).toBe(0);
  });

  it("counts every account in the statements, even one the standard does not have", async () => {
    for (const code of ["761", "571"]) ok(await admin.post(`${L}/accounts`, { code, label: code }), 201);
    const l = (account: string, debit: number, credit: number) => ({ account, partyKind: null, partyId: null, label: null, debit, credit });
    ok(await admin.post(`${L}/entries`, { journal: "OD", date: `${Y}-08-01`, label: "Essai", piece: null, lines: [l("571", 1_000, 0), l("761", 0, 1_000)] }), 201);
    await sound(`${Y}-08-31`);
  });

  it("writes off in the next year what an asset entered late missed, and says when its purchase is cancelled", async () => {
    const buy = await doc("purchases", `${Y}-09-01`, [line(2_000_000, 1900, "Chariot elevateur")]);
    const url = `${L}/closing/years/${Y}`;
    await close(Y);
    const p = ok(await admin.get(`${L}/assets?year=${Y}`)).proposed.find((x: any) => x.date === `${Y}-09-01`);
    ok(await admin.post(`${L}/assets`, { label: "Chariot", account: p.account, startDate: `${Y}-09-01`, cost: p.cost, rateBp: 1500, openingDepreciation: 0, entryId: p.entryId, notes: null }), 201);
    const asset = async (y: string) => ok(await admin.get(`${L}/assets?year=${y}`)).items.find((a: any) => a.label === "Chariot");
    expect((await asset(Y)).amount).toBe(0);
    expect(await asset(Z)).toMatchObject({ before: 0, amount: 100_274 + 300_000 });
    expect(ok(await admin.get(url)).closed).toBe(true);
    ok(await admin.post(`/purchases/documents/${buy.id}/cancel`, { reason: "Erreur" }));
    expect(ok(await admin.get(`${L}/overview`)).todo.map((t: any) => t.title)).toContain("Chariot : son achat a été annulé");
    await sound(`${Y}-12-31`, `${Z}-12-31`);
  });

  it("brings a late document back into a year opened again", async () => {
    await doc("purchases", `${Y}-12-15`, [line(700_000)]);
    const result = async () => ok(await admin.get(`${L}/statements?to=${Y}-12-31`)).result;
    const before = await result();
    await reopen(`${Y}-12`);
    expect(before - (await result())).toBeGreaterThanOrEqual(700_000);
    await close(Y);
    await sound(`${Y}-12-31`, `${Z}-12-31`);
  });

  it("keeps the first day and the opening balances honest", async () => {
    expect((await admin.post(`${L}/start`, { year: Z })).status).toBe(409);
    await reopen(`${Y}-01`);
    expect((await admin.post(`${L}/start`, { year: Z })).data.error.message).toMatch(/avant le 01\/01/);
    expect((await admin.put(`${L}/closing/opening`, { lines: [{ account: "4111", debit: 5, credit: 0 }, { account: "101", debit: 0, credit: 5 }] })).status).toBe(422);
  });

  it("settles a customer's invoices from the bank line that names them", async () => {
    const day = `${Z}-10-05`;
    const other = ok(await admin.post("/sales/customers", { code: "K2", name: "Menuiserie Zitouna", kind: "company", matriculeFiscal: "7654329/A/M/000" }), 201);
    const first = await doc("sales", `${Z}-10-01`, [line(1_000_000)], { customerId: other.id });
    const second = await doc("sales", `${Z}-10-02`, [line(2_000_000)], { customerId: other.id });
    const bank = ok(await admin.get(`${L}/bank`))[0].code;
    const rows = [{ date: day, label: "VIR MENUISERIE ZITOUNA", amount: second.total }, { date: day, label: "VIR MENUISERIE ZITOUNA 2", amount: first.total + 50_000 }, { date: day, label: "PRLV STEG", amount: -238_000 }];
    ok(await admin.post(`${L}/bank/${bank}/import`, { rows }));
    const todo = async (label: string) => ok(await admin.get(`${L}/bank/${bank}`)).todo.find((l: any) => l.label === label);
    const a = await todo(rows[0].label);
    expect(a.proposal).toMatchObject({ kind: "party", partyKind: "customer", partyId: other.id });
    // the invoice of that very amount, not the oldest
    const choice = async (id: number) => ok(await admin.get(`${L}/bank/lines/${id}/party/${other.id}`)).filter((d: any) => d.chosen).map((d: any) => d.id);
    expect(await choice(a.id)).toEqual([second.id]);
    ok(await admin.post(`${L}/bank/lines/${a.id}/payment`, { partyId: other.id, documentIds: [second.id] }), 201);
    expect(await todo(rows[0].label)).toBeUndefined();
    const b = await todo(rows[1].label);
    expect(await choice(b.id)).toEqual([first.id]);
    ok(await admin.post(`${L}/bank/lines/${b.id}/payment`, { partyId: other.id, documentIds: [first.id] }), 201);
    expect((await admin.post(`${L}/bank/lines/${b.id}/payment`, { partyId: other.id, documentIds: [] })).status).toBe(409);
    const owed = ok(await admin.get(`${L}/balance?from=${Z}-01-01&to=${Z}-12-31&parties=1`)).items.find((r: any) => r.partyKind === "customer" && r.partyId === other.id);
    expect(owed.closing).toBe(-50_000);
    // the TVA of a bill with several rates: as written, not worked out
    const steg = await todo("PRLV STEG");
    expect(steg.proposal).toMatchObject({ kind: "account", ask: true });
    const e = ok(await admin.post(`${L}/bank/lines/${steg.id}/entry`, { account: "6061", vatBp: 0, vat: 20_000, label: null, remember: true }), 201);
    expect(e.lines.map((l: any) => l.debit)).toEqual([218_000, 20_000, 0]);
    // found by its amount, written as on the screen
    expect(ok(await admin.get(`${L}/entries?q=${encodeURIComponent("238,000")}`)).items.map((x: any) => x.id)).toContain(e.id);
    const big = ok(await admin.post(`${L}/entries`, { journal: "OD", date: day, label: "Grand", piece: null, lines: [["613", 1_542_411, 0], ["401", 0, 0], ["532", 0, 1_542_411]].filter(([c]) => c !== "401").map(([account, debit, credit]) => ({ account: account === "532" ? bank : account, partyKind: null, partyId: null, label: null, debit, credit })) }), 201);
    expect(ok(await admin.get(`${L}/entries?q=${encodeURIComponent("1 542,411")}`)).items.map((x: any) => x.id)).toEqual([big.id]);
  });

  it("opens on the exercise at work, and lists what would make its closing wrong", async () => {
    const s = ok(await admin.get(`${L}/settings`));
    expect([s.workYear, s.openingDone]).toEqual([Y, true]);
    expect(ok(await admin.get(`${L}/overview`))).toMatchObject({ year: Y, day: `${Y}-12-31`, closed: false });
    expect(ok(await admin.get(`${L}/overview?year=${Z}`))).toMatchObject({ year: Z, workYear: Y });
    const checks = ok(await admin.get(`${L}/closing/years/${Y}`)).checks.map((c: any) => c.id);
    expect(checks).toContain("declarations");
    expect(checks).not.toContain("opening");
  });
});
