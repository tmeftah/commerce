// The cash flow statement against the real movements of cash, and the way from the accounting result to the tax.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { computeTaxResult, DEFAULT_TAX_INPUT, type TaxFacts, type TaxInput } from "@app/shared";
import { session, startApp, stopApp, type Client } from "./test-app";

const facts = (more: Partial<TaxFacts> = {}): TaxFacts => ({ year: "2026", profit: 100_000_000, turnover: 0, depreciation: 0, proposed: {}, carried: { losses: [], depreciation: 0 }, ...more });
const input = (more: Partial<TaxInput> = {}): TaxInput => ({ ...DEFAULT_TAX_INPUT, ...more });

describe("the taxable result", () => {
  it("adds, takes off, then counts the tax", () => {
    const r = computeTaxResult(facts(), input({ amounts: { fines: 2_000_000, otherDeduct: 1_000_000 } }));
    expect(r).toMatchObject({ taxable: 101_000_000, tax: 20_200_000, solidarity: 1_010_000, total: 21_210_000, minimum: false });
  });
  it("keeps what the books propose until another amount is typed, zero included", () => {
    const f = facts({ proposed: { provisions: 5_000_000 } });
    expect(computeTaxResult(f, input()).added).toBe(5_000_000);
    expect(computeTaxResult(f, input({ amounts: { provisions: 0 } })).added).toBe(0);
  });
  it("lets provisions take half of the profit at most", () => expect(computeTaxResult(facts(), input({ amounts: { allowed: 80_000_000 } })).taxable).toBe(50_000_000));
  it("uses the oldest losses first and drops them after five years", () => {
    const r = computeTaxResult(facts({ profit: 30_000_000, carried: { losses: [{ year: "2020", amount: 9_000_000 }, { year: "2021", amount: 10_000_000 }, { year: "2024", amount: 25_000_000 }], depreciation: 4_000_000 } }), input());
    expect(r).toMatchObject({ lossesUsed: 30_000_000, taxable: 0, next: { losses: [{ year: "2024", amount: 5_000_000 }], depreciation: 4_000_000 } });
  });
  it("puts the depreciation of a year of loss off, apart from the loss", () => {
    const r = computeTaxResult(facts({ profit: -10_000_000, depreciation: 6_000_000 }), input());
    expect(r).toMatchObject({ loss: 4_000_000, taxable: 0, minimum: true, total: 900_000, next: { losses: [{ year: "2026", amount: 4_000_000 }], depreciation: 6_000_000 } });
    const after = computeTaxResult(facts({ year: "2027", profit: 20_000_000, carried: r.next }), input());
    expect(after).toMatchObject({ lossesUsed: 4_000_000, depreciationUsed: 6_000_000, taxable: 10_000_000, next: { losses: [], depreciation: 0 } });
  });
  it("knows the other regimes", () => {
    expect(computeTaxResult(facts(), input({ regime: "is10" }))).toMatchObject({ tax: 10_000_000, solidarity: 1_000_000 });
    expect(computeTaxResult(facts({ profit: 0 }), input({ exempt: true })).total).toBe(400_000);
    // barème at 70 000 DT: 29.64 %
    expect(computeTaxResult(facts({ profit: 70_000_000 }), input({ regime: "individual" })).tax).toBe(20_750_000);
  });
});

const now = new Date().getFullYear();
const [Y, Z] = [String(now - 1), String(now)];
const L = "/ledger";
const ok = (r: { status: number; data: any }, status = 200) => { expect(r.status, JSON.stringify(r.data)).toBe(status); return r.data; };
describe("the year, from result to cash and tax", () => {
  let admin: Client, bank: string;
  const operation = async (id: string, x: object) => ok(await admin.post(`${L}/operations/${id}`, { date: `${Y}-06-01`, treasury: bank, ...x }), 201);
  const flow = async (day = `${Y}-12-31`) => { const s = ok(await admin.get(`${L}/statements?to=${day}`)); expect(s.gap).toBe(0); return Object.fromEntries(s.cash.map((r: any) => [r.key, r.amount])) as Record<string, number>; };
  beforeAll(async () => {
    await startApp();
    admin = await session("admin", "admin-test-pass");
    await admin.put("/payments/settings", { ...(await admin.get("/payments/settings")).data, banks: ["STB"] });
    ok(await admin.post(`${L}/start`, { year: Y }));
    bank = ok(await admin.get(`${L}/accounts`)).find((a: any) => /STB/.test(a.label)).code;
  });
  afterAll(stopApp);

  it("puts each movement of cash on its line", async () => {
    const before = await flow();
    await operation("loan-in", { amount: 50_000_000 });
    await operation("loan-pay", { principal: 5_000_000, interest: 1_000_000 });
    await operation("expense", { kind: "rent", amount: 2_000_000 });
    await operation("owner-out", { kind: "current", amount: 3_000_000, date: `${Y}-07-01` });
    const e = await operation("asset", { kind: "computer", label: "PC", amount: 1_190_000, vat: 190_000 });
    const account = e.lines.find((l: any) => l.account.startsWith("2")).account;
    const asset = ok(await admin.post(`${L}/assets`, { label: "PC", account, startDate: `${Y}-06-01`, cost: 1_000_000, rateBp: 3333, openingDepreciation: 0, entryId: e.id, notes: null }), 201);
    let f = await flow();
    const moved = (k: string) => (f[k] ?? 0) - (before[k] ?? 0);
    expect([moved("loansIn"), moved("loansOut"), moved("partners"), moved("bought"), moved("result"), moved("otherAssets")]).toEqual([50_000_000, -5_000_000, -3_000_000, -1_000_000, -3_000_000, -190_000]);
    ok(await admin.put(`${L}/closing/years/${Y}/depreciation`, {}));
    const change = f.change;
    f = await flow();
    expect(moved("writtenOff")).toBeGreaterThan(0);
    expect(f.change).toBe(change);
    // sold: its price comes in, its gain leaves the operations
    ok(await admin.put(`${L}/closing/years/${Y}/depreciation`, { remove: true }));
    const gone = await admin.post(`${L}/assets/${asset.id}/dispose`, { date: `${Y}-10-01`, price: 900_000, treasury: bank });
    ok(gone, gone.status < 300 ? gone.status : 200);
    f = await flow();
    expect(moved("sold")).toBe(900_000);
    expect(moved("bought")).toBe(-1_000_000);
    expect(f.change).toBe(change! + 900_000);
  });

  it("proposes the interest of a partner who owes money, and carries a loss to the next year", async () => {
    const t = ok(await admin.get(`${L}/closing/years/${Y}/tax-result`));
    expect(t.facts.proposed.partnerLoans).toBe(Math.round((3_000_000 * 184 * 8) / 36_500));
    const saved = ok(await admin.put(`${L}/closing/years/${Y}/tax-result`, { regime: "is10", exempt: false, note: null, amounts: { otherDeduct: 500_000_000 }, before: { losses: [], depreciation: 0 } }));
    expect(saved.result.loss).toBeGreaterThan(0);
    const y = ok(await admin.get(`${L}/closing/years/${Y}`));
    expect(y.tax.estimate).toBe(saved.result.total);
    const next = ok(await admin.get(`${L}/closing/years/${Z}/tax-result`));
    expect(next.input.regime).toBe("is10");
    expect(next.facts.carried).toEqual(saved.result.next);
    expect((await admin.put(`${L}/closing/years/${Y}/tax-result`, { regime: "is20", exempt: false, note: null, amounts: { nothing: 1 } })).status).toBe(422);
    // the tax itself is not part of the result it is counted on
    ok(await admin.put(`${L}/closing/years/${Y}/tax`, { amount: 700_000 }));
    expect(ok(await admin.get(`${L}/closing/years/${Y}/tax-result`)).facts.profit).toBe(t.facts.profit);
  });
});
