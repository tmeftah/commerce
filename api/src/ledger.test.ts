// The general ledger: entries made from documents, months validated, bank, year end. Every total is checked against the module it comes from.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bankRuleKey, buildOperation, computeTaxResult, DEFAULT_TAX_INPUT, computeStatements, DEFAULT_LEDGER_ACCOUNTS, depreciationPlan, guessAccount, guessBankLine, LEDGER_CHART, LEDGER_ROLES, OPERATIONS, EXPENSES, ASSET_KINDS, writtenOffBefore } from "@app/shared";
import { session, startApp, stopApp, type Client } from "./test-app";

describe("shared rules", () => {
  it("only uses accounts of the chart, each listed once", () => {
    const codes = LEDGER_CHART.map(([c]) => c);
    expect(codes.filter((c, i) => codes.indexOf(c) !== i)).toEqual([]);
    const used = [...Object.values(LEDGER_ROLES), ...EXPENSES, ...ASSET_KINDS].map((x) => x.account);
    expect(used.filter((c) => !codes.includes(c))).toEqual([]);
  });

  it("builds a balanced entry for every guided operation", () => {
    for (const op of OPERATIONS) for (const kind of op.fields.find((f) => f.type === "kind")?.options ?? [{ id: "" }]) {
      const b = buildOperation(op.id, { date: "2026-03-31", kind: kind.id, label: "Essai", treasury: "541", to: "5321", amount: 1_190_000, vat: 190_000, gross: 2_000_000, cnssEmployee: 193_600, cnssEmployer: 349_400, incomeTax: 100_000, principal: 500_000, interest: 40_000, parts: [{ kind: "rent", ht: 100_000, vatBp: 1900 }, { kind: "energy", ht: 33_333, vatBp: 700 }] }, DEFAULT_LEDGER_ACCOUNTS);
      if (b.error) throw new Error(`${op.id} ${kind.id}: ${b.error.message}`);
      expect(b.entry.lines.reduce((n, l) => n + l.debit - l.credit, 0), op.id).toBe(0);
      expect(b.entry.lines.length, op.id).toBeGreaterThan(1);
    }
  });

  it("writes an asset off by the day, down to the last millime", () => {
    const p = depreciationPlan({ cost: 3_000_000, rateBp: 3333, startDate: "2024-07-01" });
    expect(p.years[0]).toEqual({ year: "2024", amount: Math.round((999_900 * 184) / 365) });
    expect(p.years.reduce((n, y) => n + y.amount, 0)).toBe(3_000_000);
    expect(depreciationPlan({ cost: 1_000_000, rateBp: 2000, startDate: "2025-01-01" }).years).toHaveLength(5);
    expect(depreciationPlan({ cost: 1_000_000, rateBp: 0, startDate: "2025-01-01" }).years).toEqual([]);
    // taken over from another program: the rest only
    const opening = writtenOffBefore(1_000_000, 2000, "2024-01-01", "2026-01-01");
    expect(opening).toBe(400_000);
    expect(depreciationPlan({ cost: 1_000_000, rateBp: 2000, startDate: "2024-01-01", keptFrom: "2026-01-01", opening }).years.map((y) => y.amount)).toEqual([200_000, 200_000, 200_000]);
  });

  it("recognises everyday words, and leaves the others alone", () => {
    expect(guessAccount("Loyer du dépôt, mars")?.account).toBe("613");
    expect(guessAccount("Facture STEG 03/2026")?.account).toBe("6061");
    expect(guessAccount("Boulons 12 mm")).toBeNull();
    expect(guessAccount("Vis pour bateau")).toBeNull();
    expect(guessBankLine("COMMISSION SUR VIREMENT", -2_380)).toMatchObject({ account: "627", vatBp: 1900 });
    expect(guessBankLine("VERSEMENT ESPECES 0312", 500_000)?.account).toBe("541");
    expect(guessBankLine("VIR RECU SOCIETE ALPHA", 500_000)).toBeNull();
    expect(bankRuleKey("PRLV TOPNET 00123 DU 05/03/26")).toBe(bankRuleKey("PRLV TOPNET 00987 DU 04/04/26"));
  });

  it("never lets one customer's credit hide another's debt", () => {
    const st = computeStatements([{ account: "411", label: "Clients", closing: 700 }, { account: "411", label: "Clients", closing: -200 }, { account: "707", label: "Ventes", closing: -500 }], null);
    const of = (rows: any[], k: string) => rows.find((r) => r.key === k).amount;
    expect([of(st.assets, "customers"), of(st.liabilities, "otherCl"), st.result, st.gap]).toEqual([700, 200, 500, 0]);
  });

  it("asks the least tax of a loss", () => expect(computeTaxResult({ year: "2026", profit: -5_000_000, turnover: 0, depreciation: 0, proposed: {}, carried: { losses: [], depreciation: 0 } }, DEFAULT_TAX_INPUT)).toMatchObject({ total: 900_000, minimum: true, loss: 5_000_000 }));
});

const today = new Date().toLocaleDateString("sv-SE");
const thisYear = Number(today.slice(0, 4));
/** Last year: over, so it can be validated and closed. */
const Y = String(thisYear - 1);
const L = "/ledger";
let admin: Client;
let customer: any, supplier: any;

const line = (unitPrice: number, taxBp: number, description = "Boulons") => ({ sourceLineId: null, variantId: null, sku: null, description, unit: null, quantity: 1000, unitPrice, discountBp: 0, taxBp, fodec: false });
const ok = (r: { status: number; data: any }, status = 200) => { expect(r.status, JSON.stringify(r.data)).toBe(status); return r.data; };
async function doc(module: "sales" | "purchases", date: string, lines: object[], more: object = {}) {
  const d = ok(await admin.post(`/${module}/documents`, { type: "invoice", date, ...(module === "sales" ? { customerId: customer.id } : { supplierId: supplier.id }), lines, ...more }), 201);
  return ok(await admin.post(`/${module}/documents/${d.id}/validate`));
}
const pay = async (b: object) => ok(await admin.post("/payments/payments", { partyKind: "customer", direction: "in", partyId: customer.id, method: "cash", withholdingBase: 0, withholdingBp: 0, allocations: [], ...b }), 201);
const entriesOf = async (query: string) => (ok(await admin.get(`${L}/entries?pageSize=500&${query}`))).items as any[];
const lines = async (id: number) => (ok(await admin.get(`${L}/entries/${id}`))).lines.map((l: any) => [l.account, l.debit, l.credit]).sort((a: any, b: any) => a[0].localeCompare(b[0]));
const balance = async (account: string, year = Y) => (ok(await admin.get(`${L}/balance?from=${year}-01-01&to=${year}-12-31`))).items.find((r: any) => r.account === account)?.closing ?? 0;
const trialSum = async (year: string) => (ok(await admin.get(`${L}/balance?from=${year}-01-01&to=${year}-12-31`))).items.reduce((n: number, r: any) => n + r.closing, 0);

describe("general ledger", () => {
  let sale: any, buy: any;
  beforeAll(async () => {
    await startApp();
    admin = await session("admin", "admin-test-pass");
    await admin.put("/core/settings/company", { ...(await admin.get("/core/settings/company")).data, name: "Test", matriculeFiscal: "1234567/A/M/000" });
    await admin.put("/payments/settings", { ...(await admin.get("/payments/settings")).data, banks: ["BIAT", "STB"] });
    customer = ok(await admin.post("/sales/customers", { code: "G1", name: "Client Grand Livre", kind: "company", matriculeFiscal: "7654321/A/M/000" }), 201);
    supplier = ok(await admin.post("/products/suppliers", { code: "GF1", name: "Fournisseur Alpha", matriculeFiscal: "7654323/A/M/000" }), 201);
  });
  afterAll(stopApp);

  it("asks to be started, then takes over what is already there", async () => {
    sale = await doc("sales", `${Y}-02-05`, [line(1_000_000, 1900)]);
    buy = await doc("purchases", `${Y}-02-06`, [line(400_000, 1900, "Loyer du dépôt")], { supplierReference: "L-1" });
    expect((await admin.get(`${L}/overview`)).data).toMatchObject({ startedOn: null, firstDocument: `${Y}-02-05` });
    expect((await admin.get(`${L}/balance`)).status).toBe(409);
    ok(await admin.post(`${L}/start`, { year: Y }));
    const [vt] = await entriesOf(`journal=VT&from=${Y}-02-05&to=${Y}-02-05`);
    expect(await lines(vt.id)).toEqual([["411", 1_191_000, 0], ["43671", 0, 190_000], ["4371", 0, 1_000], ["707", 0, 1_000_000]]);
    expect(vt.number).toBeNull();
    expect(await trialSum(Y)).toBe(0);
  });

  it("guesses the account of a hand-typed purchase, and learns the answer", async () => {
    const [ac] = await entriesOf("journal=AC&review=1");
    expect((await lines(ac.id)).map((l: any) => l[0])).toEqual(["401", "43666", "613", ...(buy.stamp ? ["6654"] : [])]);
    ok(await admin.post(`${L}/entries/${ac.id}/account`, { account: "614", always: true }));
    const next = await doc("purchases", `${Y}-03-06`, [line(400_000, 1900, "Charges communes")], { supplierReference: "L-2" });
    const [e] = await entriesOf(`journal=AC&from=${Y}-03-06&to=${Y}-03-06`);
    expect(e.review).toBeNull();
    expect((await lines(e.id)).map((l: any) => l[0])).toContain("614");
    expect(next.id).toBeGreaterThan(0);
    expect((await admin.post(`${L}/entries/${ac.id}/account`, { account: "707", always: false })).status).toBe(422);
  });

  it("follows a cheque from the drawer to the bank, and back when it bounces", async () => {
    const p = await pay({ date: `${Y}-02-10`, method: "check", instrumentNumber: "7001234", amount: 1_191_000, allocations: [{ documentId: sale.id, amount: 1_191_000 }] });
    expect(await balance("5312")).toBe(1_191_000);
    expect(await balance("411")).toBe(0);
    const account = ok(await admin.get(`${L}/account/411?from=${Y}-01-01&to=${Y}-12-31`));
    expect(new Set(account.lines.map((l: any) => l.letter)).size).toBe(1);
    expect(account.lines[0].letter).toBeTruthy();
    ok(await admin.post("/payments/instruments", { action: "deposit", ids: [p.id], date: `${Y}-02-11`, bank: "STB" }));
    ok(await admin.post("/payments/instruments", { action: "paid", ids: [p.id], date: `${Y}-02-14` }));
    const stb = (ok(await admin.get(`${L}/bank`))).find((b: any) => b.label === "Banque STB");
    expect([await balance("5312"), await balance(stb.code)]).toEqual([0, 1_191_000]);
    ok(await admin.post("/payments/instruments", { action: "rejected", ids: [p.id], date: `${Y}-02-20`, reason: "Sans provision" }));
    expect([await balance("5312"), await balance(stb.code), await balance("411")]).toEqual([0, 0, 1_191_000]);
  });

  it("splits a withholding on both sides", async () => {
    await pay({ date: `${Y}-03-01`, method: "transfer", amount: 1_173_135, withholdingBase: 1_191_000, withholdingBp: 150, allocations: [{ documentId: sale.id, amount: 1_191_000 }] });
    await pay({ partyKind: "supplier", direction: "out", partyId: supplier.id, date: `${Y}-03-02`, method: "cash", amount: 100_000 });
    expect([await balance("411"), await balance("4341"), await balance("541")]).toEqual([0, 17_865, -100_000]);
    const o = ok(await admin.get(`${L}/overview`));
    expect(o.startedOn).toBe(`${Y}-01-01`);
  });

  it("refuses an entry that does not balance, or a customer line without its customer", async () => {
    const e = (l: object[]) => admin.post(`${L}/entries`, { journal: "OD", date: `${Y}-03-31`, label: "Essai", piece: null, lines: l });
    const side = (account: string, debit: number, credit: number) => ({ account, partyKind: null, partyId: null, label: null, debit, credit });
    expect((await e([side("627", 100, 0), side("541", 0, 90)])).status).toBe(422);
    expect((await e([side("411", 100, 0), side("541", 0, 100)])).status).toBe(422);
    expect((await e([side("6999", 100, 0), side("541", 0, 100)])).status).toBe(422);
    const made = ok(await e([side("541", 5_000_000, 0), side("101", 0, 5_000_000)]), 201);
    expect(made.editable).toBe(true);
    const auto = (await entriesOf("journal=VT"))[0];
    expect((await admin.del(`${L}/entries/${auto.id}`)).status).toBe(409);
  });

  it("matches the bank statement, proposes the rest and remembers", async () => {
    const bank = (ok(await admin.get(`${L}/bank`)))[0].code;
    const rows = [
      { date: `${Y}-03-03`, label: "VIR RECU CLIENT GRAND LIVRE", amount: 1_173_135 },
      { date: `${Y}-03-05`, label: "COMMISSION TENUE DE COMPTE", amount: -11_900 },
      { date: `${Y}-03-08`, label: "PRLV ZITOUNA TAKAFUL 0099", amount: -250_000 },
    ];
    expect(ok(await admin.post(`${L}/bank/${bank}/import`, { rows }))).toEqual({ added: 3, known: 0, matched: 1 });
    expect(ok(await admin.post(`${L}/bank/${bank}/import`, { rows }))).toMatchObject({ added: 0, known: 3 });
    const v = ok(await admin.get(`${L}/bank/${bank}`));
    expect(v.todo.map((t: any) => t.proposal?.account ?? null)).toEqual(["627", null]);
    const fee = ok(await admin.post(`${L}/bank/lines/${v.todo[0].id}/entry`, { account: "627", vatBp: 1900, label: null, remember: true }), 201);
    expect(fee.lines.map((l: any) => [l.account, l.debit, l.credit])).toEqual([["627", 10_000, 0], ["43666", 1_900, 0], [bank, 0, 11_900]]);
    expect((await admin.post(`${L}/bank/lines/${v.todo[1].id}/entry`, { account: "411", vatBp: 0, label: null, remember: false })).status).toBe(409);
    ok(await admin.post(`${L}/bank/lines/${v.todo[1].id}/entry`, { account: "616", vatBp: 0, label: "Assurance", remember: true }), 201);
    ok(await admin.post(`${L}/bank/${bank}/import`, { rows: [{ date: `${Y}-04-08`, label: "PRLV ZITOUNA TAKAFUL 0100", amount: -250_000 }] }));
    const again = ok(await admin.get(`${L}/bank/${bank}`));
    expect(again.todo[0].proposal).toMatchObject({ kind: "account", account: "616", learned: true });
    ok(await admin.post(`${L}/bank/lines/${again.todo[0].id}/entry`, { account: "616", vatBp: 0, label: null, remember: false }), 201);
    const done = ok(await admin.get(`${L}/bank/${bank}`));
    expect(done.todo).toEqual([]);
    expect(done.expected).toBe(1_173_135 - 11_900 - 500_000);
  });

  it("cashes a cheque of the portfolio from the bank statement", async () => {
    const bank = (ok(await admin.get(`${L}/bank`)))[0].code;
    const p = await pay({ date: `${Y}-05-02`, method: "check", instrumentNumber: "7009999", amount: 300_000 });
    ok(await admin.post(`${L}/bank/${bank}/import`, { rows: [{ date: `${Y}-05-06`, label: "REMISE CHQ 7009999", amount: 300_000 }] }));
    const [t] = ok(await admin.get(`${L}/bank/${bank}`)).todo;
    expect(t.proposal).toMatchObject({ kind: "instruments", ids: [p.id] });
    ok(await admin.post(`${L}/bank/lines/${t.id}/instruments`, { ids: [p.id] }));
    expect((await admin.get(`/payments/payments/${p.id}`)).data).toMatchObject({ instrumentStatus: "paid", paidAt: `${Y}-05-06` });
    expect(ok(await admin.get(`${L}/bank/${bank}`)).todo).toEqual([]);
  });

  it("books a filed declaration, clears the TVA accounts and pays it", async () => {
    const p = `${Y}-02`;
    const d = ok(await admin.get(`/accounting/declarations/${p}`));
    ok(await admin.post(`/accounting/declarations/${p}/file`, { filedOn: `${Y}-03-20`, reference: "Q", total: d.declaration.total, vatCredit: d.declaration.vat.credit }));
    const [od] = await entriesOf(`journal=OD&from=${Y}-02-28&to=${Y}-02-29`);
    const l = await lines(od.id);
    expect(l.reduce((n: number, x: any) => n + x[1] - x[2], 0)).toBe(0);
    expect(l.find((x: any) => x[0] === "43651")).toEqual(["43651", 0, d.declaration.vat.due]);
    ok(await admin.post(`${L}/declarations/${p}/pay`, { date: `${Y}-03-20`, account: "541" }), 201);
    expect((await admin.post(`${L}/declarations/${p}/pay`, { date: `${Y}-03-20`, account: "541" })).status).toBe(409);
    expect(await balance("43651")).toBe(0);
    expect(await balance("4371")).toBe(0);
  });

  it("numbers and freezes the months in order; a later change is a visible reversal", async () => {
    // the commercial period is a separate lock: open here, to see what the accounts do alone
    ok(await admin.post(`/accounting/declarations/${Y}-02/reopen`, { reason: "essai" }));
    ok(await admin.post(`${L}/closing/months/${Y}-04/validate`));
    const [vt] = await entriesOf(`journal=VT&from=${Y}-02-05&to=${Y}-02-05`);
    expect(vt.number).toBe(`VT${Y.slice(2)}-00001`);
    expect((await admin.post(`${L}/entries`, { journal: "OD", date: `${Y}-04-30`, label: "Tard", piece: null, lines: [] })).status).toBe(409);
    const before = await balance("707");
    const late = await doc("sales", `${Y}-04-15`, [line(200_000, 1900)]);
    const [e] = await entriesOf(`journal=VT&from=${Y}-05-01&to=${Y}-05-01`);
    expect(e.label).toContain(`du 15/04/${Y}`);
    expect(await balance("707")).toBe(before - 200_000);
    // cancelled before that month is validated: the entry goes. After: it is reversed
    ok(await admin.post(`${L}/closing/months/${Y}-05/validate`));
    ok(await admin.post(`/sales/documents/${late.id}/cancel`, { reason: "Erreur" }));
    const june = await entriesOf(`journal=VT&from=${Y}-06-01&to=${Y}-06-01`);
    expect(june.map((x) => x.label)[0]).toMatch(/^Annulation : /);
    expect(await balance("707")).toBe(before);
    expect(await trialSum(Y)).toBe(0);
    // reading again changes nothing
    const count = (await entriesOf("")).length;
    await admin.get(`${L}/overview`);
    expect((await entriesOf("")).length).toBe(count);
  });

  it("changing the account of a supplier leaves validated months alone", async () => {
    const [ac] = await entriesOf(`journal=AC&from=${Y}-02-06&to=${Y}-02-06`);
    expect((await admin.post(`${L}/entries/${ac.id}/account`, { account: "613", always: true })).status).toBe(409);
    const count = (await entriesOf("")).length;
    await doc("purchases", `${Y}-07-06`, [line(10_000, 1900, "Charges")], { supplierReference: "L-3" });
    const [july] = await entriesOf(`journal=AC&from=${Y}-07-06&to=${Y}-07-06`);
    ok(await admin.post(`${L}/entries/${july.id}/account`, { account: "613", always: true }));
    expect((await entriesOf("")).length).toBe(count + 1);
  });

  it("closes the year: stock, depreciation, tax, then the balances of the next one", async () => {
    const a = ok(await admin.post(`${L}/operations/asset`, { date: `${Y}-07-01`, kind: "computer", label: "Serveur", amount: 2_380_000, vat: 380_000, treasury: "541" }), 201);
    const proposed = ok(await admin.get(`${L}/assets?year=${Y}`)).proposed;
    expect(proposed).toMatchObject([{ entryId: a.id, account: "22822", cost: 2_000_000 }]);
    ok(await admin.post(`${L}/assets`, { label: "Serveur", account: "22822", startDate: `${Y}-07-01`, cost: 2_000_000, rateBp: 3333, openingDepreciation: 0, entryId: a.id, notes: null }), 201);
    const y = `${L}/closing/years/${Y}`;
    ok(await admin.put(`${y}/stock`, { amount: 700_000 }));
    ok(await admin.put(`${y}/stock`, { amount: 800_000 }));
    expect(await balance("37")).toBe(800_000);
    const v = ok(await admin.put(`${y}/depreciation`, {}));
    expect(v.depreciation.booked).toBe(v.depreciation.proposed);
    expect(await balance("28282")).toBe(-v.depreciation.booked);
    ok(await admin.put(`${y}/tax`, { amount: 900_000 }));
    ok(await admin.put(`${y}/tax`, { amount: 700_000 }));
    expect([await balance("691"), await balance("4341"), await balance("4343")]).toEqual([700_000, 0, 17_865 - 700_000]);
    const st = ok(await admin.get(`${L}/statements?to=${Y}-12-31`));
    expect(st.gap).toBe(0);
    const closed = ok(await admin.post(`${y}/close`));
    expect(closed).toMatchObject({ closed: true, result: st.result, balanced: true });
    const next = ok(await admin.get(`${L}/balance?from=${thisYear}-01-01&to=${thisYear}-12-31`)).items;
    expect(next.some((r: any) => /^[67]/.test(r.account) && r.opening)).toBe(false);
    expect(next.find((r: any) => r.account === "37").opening).toBe(800_000);
    expect(next.filter((r: any) => /^13/.test(r.account)).reduce((n: number, r: any) => n + r.opening, 0)).toBe(-st.result);
    const nst = ok(await admin.get(`${L}/statements?to=${today}`));
    expect(nst.gap).toBe(0);
    expect(nst.assets.find((r: any) => r.key === "total").previous).toBe(st.assets.find((r: any) => r.key === "total").amount);
  });

  it("opens a closed year again, and gives the same numbers back", async () => {
    const numbers = async () => (await entriesOf(`from=${Y}-01-01&to=${Y}-12-31`)).map((e) => `${e.id}:${e.number}`);
    const before = await numbers();
    ok(await admin.post(`${L}/closing/months/${Y}-12/reopen`, { reason: "Oubli" }));
    expect((await entriesOf(`from=${Y}-12-01&to=${Y}-12-31`)).every((e) => !e.number)).toBe(true);
    expect(await trialSum(String(thisYear))).toBe(0);
    ok(await admin.post(`${L}/closing/years/${Y}/close`));
    expect(await numbers()).toEqual(before);
  });

  it("exports the books", async () => {
    for (const f of ["entries", "workbook"]) {
      const { app } = await import("./test-app");
      const login = await app.request("http://test/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "admin", password: "admin-test-pass" }) });
      const res = await app.request(`http://test/api${L}/export/${f}?from=${Y}-01-01&to=${Y}-12-31`, { headers: { cookie: login.headers.get("set-cookie")!.split(";")[0] } });
      expect(res.status).toBe(200);
      const data = Buffer.from(await res.arrayBuffer());
      if (f === "workbook") expect(data.subarray(0, 2).toString()).toBe("PK");
      else {
        const rows = data.toString("utf8").replace(/^\uFEFF/, "").trim().split("\r\n").slice(1).map((r) => r.split(";"));
        const sum = (i: number) => rows.reduce((n, r) => n + Math.round(Number(r[i].replace(",", ".")) * 1000), 0);
        expect(rows.every((r) => r.length === 12)).toBe(true);
        expect(sum(9)).toBe(sum(10));
      }
    }
  });

  it("asks for a right for each task", async () => {
    const role = ok(await admin.post("/core/roles", { name: "Lecteur compta", description: null, permissions: ["ledger.books.view"] }), 201);
    ok(await admin.post("/core/users", { username: "lecteur", name: "Lecteur", password: "lecteur-1234", isActive: true, isSuperadmin: false, roleIds: [role.id] }), 201);
    const r = await session("lecteur", "lecteur-1234");
    expect((await r.get(`${L}/overview`)).status).toBe(200);
    for (const [m, url] of [["post", "/start"], ["post", "/entries"], ["post", "/operations/expense"], ["post", "/bank/5321/import"], ["post", "/assets"], ["post", "/accounts"], ["put", "/settings"], ["put", "/closing/opening"], ["get", "/export/entries"], ["post", `/closing/months/${Y}-12/validate`], ["post", `/closing/months/${Y}-12/reopen`]] as const) {
      expect((await (m === "get" ? r.get(L + url) : r[m](L + url, {}))).status, url).toBe(403);
    }
  });
});
