// One TVA account per rate: what moves, what stays, and that a declaration leaves nothing behind on any of them.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildOperation, DEFAULT_LEDGER_ACCOUNTS as A, proposeVatAccounts, vatRateOf, type VatSplit } from "@app/shared";
import { session, startApp, stopApp, type Client } from "./test-app";

const EMPTY = { vatCollected: {}, vatDeductible: {}, vatAssets: {} };

describe("shared rules", () => {
  const split: VatSplit = { from: "2026-02-01", accounts: proposeVatAccounts(A, [], EMPTY, () => false) };
  const expense = (more: object) => buildOperation("expense", { date: "2026-03-01", kind: "rent", treasury: "541", amount: 1_190_000, vat: 190_000, ...more }, A, split).entry!.lines.find((l) => l.account.startsWith("4366"))!;

  it("numbers the rates under their type, and never twice", () => {
    expect(split.accounts.vatCollected).toEqual({ 1900: "4367119", 1300: "4367113", 700: "4367107" });
    const more = proposeVatAccounts(A, [1900, 600], { ...EMPTY, vatCollected: { 1900: "43671900", 700: "999" } }, (c) => c === "4366606");
    expect(more.vatCollected).toEqual({ 1900: "43671900", 1300: "4367113", 700: "4367107", 600: "4367106" });
    expect(more.vatDeductible[600]).toBe("43666061");
    const all = Object.values(more).flatMap((x) => Object.values(x));
    expect(new Set(all).size).toBe(all.length);
  });

  it("tells the rate from the amounts, or says it can't", () => {
    expect([vatRateOf(1_000_000, 190_000, [1900, 1300, 700]), vatRateOf(1_000_000, 120_000, [1900, 1300, 700]), vatRateOf(10, 1, [1900, 1300, 700])]).toEqual([1900, null, null]);
    expect(expense({})).toMatchObject({ account: "4366619", label: "TVA 19 %" });
    expect(expense({ vatBp: 700 }).account).toBe("4366607");
    expect(expense({ vatBp: 0 })).toMatchObject({ account: "43666", label: null });
    expect(expense({ date: "2026-01-31" }).account).toBe("43666");
  });
});

const Y = String(new Date().getFullYear() - 1);
const L = "/ledger";
const S = `${L}/settings`;
let admin: Client, customer: any, supplier: any;
const ok = (r: { status: number; data: any }, status = 200) => { expect(r.status, JSON.stringify(r.data)).toBe(status); return r.data; };
const line = (unitPrice: number, taxBp: number, description = "Boulons") => ({ sourceLineId: null, variantId: null, sku: null, description, unit: null, quantity: 1000, unitPrice, discountBp: 0, taxBp, fodec: false });
async function doc(module: "sales" | "purchases", date: string, lines: object[], more: object = {}) {
  const d = ok(await admin.post(`/${module}/documents`, { type: "invoice", date, ...(module === "sales" ? { customerId: customer.id } : { supplierId: supplier.id }), lines, ...more }), 201);
  return ok(await admin.post(`/${module}/documents/${d.id}/validate`));
}
const expense = async (date: string, amount: number, vat: number, more: object = {}) => ok(await admin.post(`${L}/operations/expense`, { date, kind: "other", amount, vat, treasury: "541", ...more }), 201);
/** Movements of every TVA account in a month: [account, added, declared, left]. */
const vat = async (month: string, to = month) => ok(await admin.get(`${L}/vat?from=${Y}-${month}-01&to=${Y}-${to}-${new Date(Number(Y), Number(to), 0).getDate()}`)).groups.flatMap((g: any) => g.rows.map((r: any) => [r.account, r.added, r.declared, r.closing]));
const taxLines = async (id: number) => ok(await admin.get(`${L}/entries/${id}`)).lines.filter((l: any) => /^4366|^43671|^43662/.test(l.account)).map((l: any) => [l.account, l.label, l.debit - l.credit]);
const put = (more: object) => admin.get(S).then((r) => admin.put(S, { ...r.data, ...more }));
const statements = async () => { const { income, assets, liabilities, gap } = ok(await admin.get(`${L}/statements?to=${Y}-12-31`)); const n = (rows: any[]) => rows.map((r) => [r.key, r.amount]); return [n(income), n(assets), n(liabilities), gap]; };

describe("TVA accounts by rate", () => {
  let typed: any, mixed: any, january: any;
  beforeAll(async () => {
    await startApp();
    admin = await session("admin", "admin-test-pass");
    await admin.put("/core/settings/company", { ...(await admin.get("/core/settings/company")).data, name: "Test", matriculeFiscal: "1234567/A/M/000" });
    await admin.put("/payments/settings", { ...(await admin.get("/payments/settings")).data, banks: ["BIAT"] });
    customer = ok(await admin.post("/sales/customers", { code: "V1", name: "Client", kind: "company", matriculeFiscal: "7654321/A/M/000" }), 201);
    supplier = ok(await admin.post("/products/suppliers", { code: "VF1", name: "Fournisseur", matriculeFiscal: "7654323/A/M/000" }), 201);
    january = await doc("sales", `${Y}-01-10`, [line(1_000_000, 1900), line(100_000, 700)]);
    await doc("sales", `${Y}-02-10`, [line(1_000_000, 1900), line(1_000_000, 700)]);
    await doc("purchases", `${Y}-02-11`, [line(400_000, 1900), line(200_000, 1300)], { supplierReference: "A" });
    await doc("purchases", `${Y}-02-12`, [line(1_000_000, 1900, "Ordinateur portable")], { supplierReference: "B" });
    ok(await admin.post(`${L}/start`, { year: Y }));
    typed = await expense(`${Y}-02-15`, 107_000, 7_000);
    mixed = await expense(`${Y}-02-16`, 130_000, 18_500);
  });
  afterAll(stopApp);

  it("changes nothing until it is asked for", async () => {
    expect(ok(await admin.get(S))).toMatchObject({ vatByRate: false, vatFrom: null, vatAccounts: { vatCollected: { 1900: "4367119" } } });
    expect(await vat("02")).toEqual([["43671", 260_000, 0, 457_000], ["43666", 127_500, 0, 127_500], ["43662", 190_000, 0, 190_000]]);
    expect(ok(await admin.get(`${L}/accounts`)).some((a: any) => a.code === "4367119")).toBe(false);
  });

  it("splits the open months, expenses typed by hand included, and leaves the validated one and the statements alone", async () => {
    ok(await admin.post(`${L}/closing/months/${Y}-01/validate`));
    const before = await statements();
    expect(ok(await put({ vatByRate: true }))).toMatchObject({ vatByRate: true, vatFrom: `${Y}-02-01` });
    expect(await vat("01")).toEqual([["43671", 197_000, 0, 197_000]]);
    expect(await vat("02")).toEqual([
      ["4367119", 190_000, 0, 190_000], ["4367107", 70_000, 0, 70_000], ["43671", 0, 0, 197_000],
      ["4366619", 76_000, 0, 76_000], ["4366613", 26_000, 0, 26_000], ["4366607", 7_000, 0, 7_000], ["43666", 18_500, 0, 18_500],
      ["4366219", 190_000, 0, 190_000],
    ]);
    expect(await taxLines(typed.id)).toEqual([["4366607", "TVA 7 %", 7_000]]);
    expect(await taxLines(mixed.id)).toEqual([["43666", null, 18_500]]);
    expect(await statements()).toEqual(before);
    // an invoice of the validated month that changes now goes back to the account it came from
    ok(await admin.post(`/sales/documents/${january.id}/cancel`, { reason: "Erreur" }));
    expect((await vat("02")).slice(0, 3)).toEqual([["4367119", 190_000, 0, 190_000], ["4367107", 70_000, 0, 70_000], ["43671", -197_000, 0, 0]]);
  });

  it("books a bank line on the account of its rate", async () => {
    const bank = ok(await admin.get(`${L}/bank`))[0].code;
    ok(await admin.post(`${L}/bank/${bank}/import`, { rows: [{ date: `${Y}-02-20`, label: "COMMISSION", amount: -11_900 }] }));
    const [l] = ok(await admin.get(`${L}/bank/${bank}`)).todo;
    const e = ok(await admin.post(`${L}/bank/lines/${l.id}/entry`, { account: "627", vatBp: 1900, label: null, remember: false }), 201);
    expect(await taxLines(e.id)).toEqual([["4366619", "TVA 19 %", 1_900]]);
  });

  it("empties every account of a month once its declaration is filed", async () => {
    const url = `/accounting/declarations/${Y}-02`;
    const d = ok(await admin.get(url));
    expect(d.typedInBooks.expenses).toMatchObject({ vat: 27_400, base: 221_500 });
    ok(await admin.put(url, { updatedAt: d.updatedAt, inputs: { ...d.inputs, otherLocal: { base: d.typedInBooks.expenses.base, vat: d.typedInBooks.expenses.vat } } }));
    const { declaration } = ok(await admin.get(url));
    ok(await admin.post(`${url}/file`, { filedOn: `${Y}-03-20`, reference: "Q", total: declaration.total, vatCredit: declaration.vat.credit }));
    const rows = await vat("02");
    expect(rows.find((r: any) => r[0] === "4366619")).toEqual(["4366619", 77_900, 77_900, 0]);
    expect(rows.find((r: any) => r[0] === "4366219")).toEqual(["4366219", 190_000, 190_000, 0]);
    expect(rows.every((r: any) => r[3] === 0), JSON.stringify(rows)).toBe(true);
    const sum = ok(await admin.get(`${L}/balance?from=${Y}-01-01&to=${Y}-12-31`)).items.reduce((n: number, r: any) => n + r.closing, 0);
    expect(sum).toBe(0);
  });

  it("takes other numbers, and refuses those that would mix things up", async () => {
    const { vatAccounts: v } = ok(await admin.get(S));
    const collected = (code: string) => put({ vatAccounts: { ...v, vatCollected: { ...v.vatCollected, 1900: code } } });
    for (const code of ["43671", "707", v.vatCollected[700], "43678"]) expect((await collected(code)).data.error?.fields?.["vatAccounts.vatCollected.1900"], code).toBeTruthy();
    ok(await collected("43671900"));
    expect((await vat("02"))[0]).toEqual(["43671900", 190_000, 190_000, 0]);
    ok(await put({ vatAccounts: { ...v, vatDeductible: { ...v.vatDeductible, 700: "43666700" } } }));
    expect(await taxLines(typed.id)).toEqual([["43666700", "TVA 7 %", 7_000]]);
    expect((await admin.del(`${L}/accounts/43666700`)).status).toBe(409);
  });

  it("gives a rate that appears later its own account", async () => {
    await doc("purchases", `${Y}-03-05`, [line(100_000, 600)], { supplierReference: "C" });
    expect((await vat("03")).find((r: any) => r[1] === 6_000)[0]).toBe("4366606");
  });

  it("goes back to one account, for the open months only", async () => {
    ok(await admin.post(`${L}/closing/months/${Y}-02/validate`));
    const february = await vat("02");
    await expense(`${Y}-03-10`, 119_000, 19_000);
    const before = await statements();
    expect(ok(await put({ vatByRate: false }))).toMatchObject({ vatByRate: false, vatFrom: null });
    expect(await vat("02")).toEqual(february);
    expect((await vat("03")).filter((r: any) => r[1])).toEqual([["43666", 25_000, 0, 25_000]]);
    expect(await statements()).toEqual(before);
    ok(await put({ vatByRate: true }));
    expect((await vat("03")).filter((r: any) => r[1])).toEqual([["4366619", 19_000, 0, 19_000], ["4366606", 6_000, 0, 6_000]]);
  });
});
