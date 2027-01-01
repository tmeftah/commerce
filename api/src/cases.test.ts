// The situations of the handbook: each one plays without a mistake, is found by the ways people ask for it, and its entries
// are those the application writes. What to do when one fails: README, "Handbook".
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ASSET_KINDS, chartLabel, LEDGER_CHART, parseQuestion } from "@app/shared";
import { bounced, cashed, collect, debited, entriesOf, filed, impact, METERS, pay, purchase, purchaseCredit, refund, sale, saleCredit, saleTotal, type CaseEntry } from "../../web/src/modules/help/cases/book";
import { CASES, caseOf, valuesOf } from "../../web/src/modules/help/cases/content";
import { CASE_GROUPS, type Case, type CaseValues } from "../../web/src/modules/help/cases/types";
import { article } from "../../web/src/modules/help/content";
import { searchHelp, valuesFrom } from "../../web/src/modules/help/search";
import { session, startApp, stopApp, type Client } from "./test-app";

const ids = CASES.map((c) => c.id);
const id = (h: ReturnType<typeof searchHelp>[number]) => (h.type === "case" ? h.case.id : h.type);
/** The figures as they come, then every choice and box the user can change, and every « Et si ». */
function plays(c: Case): CaseValues[] {
  const v = valuesOf(c);
  return [v, ...(c.inputs ?? []).flatMap((i) => (i.type === "choice" ? i.options!.map((o) => o.value) : i.type === "check" ? [0, 1] : i.type === "amount" ? [i.value * 3] : []).map((n) => ({ ...v, [i.key]: n }))), ...(c.whatIf ?? []).flatMap((w) => (w.set ? [{ ...v, ...w.set }] : []))];
}

describe("situations", () => {
  it("have their own id and a group", () => {
    expect(ids.filter((x, i) => ids.indexOf(x) !== i)).toEqual([]);
    for (const c of CASES) expect(CASE_GROUPS.some((g) => g.id === c.group), c.id).toBe(true);
  });

  it.each(CASES.map((c) => [c.id, c] as const))("%s plays, whatever is changed", (_, c) => {
    for (const v of plays(c)) {
      const moments = c.play(v);
      const at = `${c.id} ${JSON.stringify(v)}`;
      expect(moments.length, at).toBeGreaterThan(0);
      if (typeof c.answer === "function") expect(c.answer(v), at).not.toMatch(/NaN|undefined/);
      for (const m of moments) {
        expect(JSON.stringify(m), at).not.toMatch(/NaN|undefined|null,/);
        for (const e of entriesOf(m)) {
          expect(e.lines.length, `${at} ${e.title}`).toBeGreaterThan(1);
          expect(e.lines.reduce((n, l) => n + l.debit - l.credit, 0), `${at} ${e.title}: not balanced`).toBe(0);
          for (const l of e.lines) {
            expect(Number.isInteger(l.debit) && Number.isInteger(l.credit) && l.debit >= 0 && l.credit >= 0, `${at} ${e.title} ${l.account}`).toBe(true);
            expect(LEDGER_CHART.some(([a]) => a === l.account), `${at}: account ${l.account} (${chartLabel(l.account)}) is not in the chart`).toBe(true);
          }
        }
        if (m.entry) expect(m.by, `${at} « ${m.title} »: say who writes the entry`).toBeDefined();
      }
    }
  });

  it("lead to articles and situations that exist", () => {
    const lost = CASES.flatMap((c) => [
      ...(c.articles ?? []).filter((a) => !article(a)).map((a) => `${c.id}: article ${a}`),
      ...[...(c.cases ?? []), ...(c.whatIf ?? []).flatMap((w) => (w.case ? [w.case] : []))].filter((x) => !caseOf(x)).map((x) => `${c.id}: situation ${x}`),
      ...(c.whatIf ?? []).filter((w) => !w.a && !w.set && !w.case).map((w) => `${c.id}: « ${w.q} » has no answer`),
      ...(c.whatIf ?? []).flatMap((w) => Object.keys(w.set ?? {}).filter((k) => !c.inputs?.some((i) => i.key === k)).map((k) => `${c.id}: no figure ${k}`)),
    ]);
    expect(lost).toEqual([]);
  });

  it("are found by each way to ask", () => {
    const missed = CASES.flatMap((c) => c.asks.filter((q) => !searchHelp(q).slice(0, 3).some((h) => id(h) === c.id)).map((q) => `${c.id}: « ${q} » → ${searchHelp(q).slice(0, 3).map(id).join(", ")}`));
    expect(missed).toEqual([]);
  });

  it("take the figures of the question", () => {
    const c = caseOf("facture-steg")!;
    expect(valuesFrom(c, parseQuestion("facture steg 480 dt", "2027-01-15"))).toMatchObject({ total: 480_000, untaxed: 20_000 });
    expect(valuesFrom(caseOf("cheque-impaye")!, parseQuestion("chèque impayé de 3 700 DT", "2027-01-15"))).toMatchObject({ amount: 3_700_000, fees: 23_800 });
  });
});

/* ───────────── the entries are those of the application ───────────── */

describe("entries of the situations", () => {
  let admin: Client, customer: number, supplier: number;
  const today = new Date().toLocaleDateString("sv-SE");
  const year = Number(today.slice(0, 4)) - 1;
  const day = `${year}-06-15`;
  const ok = (r: { status: number; data: any }, status = 200) => { expect(r.status, JSON.stringify(r.data)).toBe(status); return r.data; };
  const line = (ht: number, taxBp: number, description = "Boulons", fodec = false) => ({ sourceLineId: null, variantId: null, sku: null, description, unit: null, quantity: 1000, unitPrice: ht, discountBp: 0, taxBp, fodec });
  const doc = async (module: "sales" | "purchases", type: string, lines: object[], more: object = {}) => {
    const d = ok(await admin.post(`/${module}/documents`, { type, date: day, ...(module === "sales" ? { customerId: customer } : { supplierId: supplier, supplierReference: `F-${Math.random()}` }), lines, ...more }), 201);
    return ok(await admin.post(`/${module}/documents/${d.id}/validate`, { confirm: true }));
  };
  const payment = async (x: object) => ok(await admin.post("/payments/payments", { partyKind: "customer", direction: "in", partyId: customer, method: "cash", date: day, withholdingBase: 0, withholdingBp: 0, allocations: [], ...x }), 201);
  /** What the books say of it, without the names. */
  const written = async (key: string) => {
    ok(await admin.get("/ledger/entries?pageSize=1")); // reading the books writes what is new
    const one = (await import("./db/raw")).raw().get<{ id: number }>("select id from ledger_entries where source_key = ?", key);
    expect(one, `no entry ${key}`).toBeDefined();
    return shape(ok(await admin.get(`/ledger/entries/${one!.id}`)));
  };
  const shape = (e: { journal: string; lines: { account: string; debit: number; credit: number }[] }) => ({ journal: e.journal, lines: e.lines.map((l) => `${l.account} ${l.debit} ${l.credit}`).sort() });
  const same = async (key: string, mine: CaseEntry) => expect(shape(mine)).toEqual(await written(key));

  beforeAll(async () => {
    await startApp();
    admin = await session("admin", "admin-test-pass");
    await admin.put("/core/settings/company", { ...(await admin.get("/core/settings/company")).data, matriculeFiscal: "1234567/A/M/000" });
    ok(await admin.post("/ledger/start", { year: String(year) }));
    customer = ok(await admin.get("/sales/customers?page=1&pageSize=1")).items[0].id;
    supplier = ok(await admin.get("/products/suppliers?page=1&pageSize=1")).items[0].id;
  });
  afterAll(() => stopApp());

  it("sales and credit notes", async () => {
    const mixed = [{ ht: 100_000, vatBp: 1900, fodec: true }, { ht: 33_333, vatBp: 700 }];
    const d = await doc("sales", "invoice", mixed.map((l) => line(l.ht, l.vatBp, "Boulons", !!l.fodec)));
    expect(saleTotal(mixed)).toBe(d.total);
    await same(`sales:${d.id}`, sale("", mixed));
    const c = await doc("sales", "credit_note", [line(40_000, 1900)], { reference: "FA-1" });
    expect(c.stamp).toBe(0);
    await same(`sales:${c.id}`, saleCredit("", [{ ht: 40_000, vatBp: 1900 }], c.stamp));
  });

  it("purchases, an expense and something that lasts", async () => {
    const d = await doc("purchases", "invoice", [line(500_000, 1900, "Facture STEG"), line(20_000, 0, "Facture STEG, redevance")], { stamp: true });
    await same(`purchases:${d.id}`, purchase("", [{ ht: 500_000, vatBp: 1900, account: "6061" }, { ht: 20_000, vatBp: 0, account: "6061" }], d.stamp));
    const computer = ASSET_KINDS.find((k) => k.id === "computer")!.account;
    const a = await doc("purchases", "invoice", [line(2_000_000, 1900, "Ordinateur portable"), line(100_000, 1900, "Boulons")], { stamp: false });
    await same(`purchases:${a.id}`, purchase("", [{ ht: 2_000_000, vatBp: 1900, account: computer }, { ht: 100_000, vatBp: 1900 }], a.stamp));
    const c = await doc("purchases", "credit_note", [line(50_000, 700)], { stamp: false });
    await same(`purchases:${c.id}`, purchaseCredit("", [{ ht: 50_000, vatBp: 700 }], c.stamp));
  });

  it("payments, cheques cashed and bounced", async () => {
    const t = await payment({ method: "transfer", amount: 985_000, withholdingBase: 1_000_000, withholdingBp: 150 });
    await same(`payment:${t.id}`, collect("", { amount: 985_000, by: "transfer", withheld: 15_000 }));
    const act = (p: any, action: string, more: object = {}) => admin.post("/payments/instruments", { ids: [p.id], action, date: day, ...more }).then(ok);
    for (const by of ["check", "draft"] as const) {
      const p = await payment({ method: by, amount: 300_000, instrumentNumber: `N${by}`, dueDate: day });
      await same(`payment:${p.id}`, collect("", { amount: 300_000, by }));
      await act(p, "deposit", { bank: "BIAT" });
      await act(p, "paid");
      await same(`paid:${p.id}`, { ...cashed("", { amount: 300_000, by }) });
      await act(p, "rejected", { reason: "sans provision" });
      await same(`rejected:${p.id}`, bounced("", { amount: 300_000, by, cashed: true }));
    }
    const early = await payment({ method: "check", amount: 120_000, instrumentNumber: "N3" });
    await act(early, "deposit", { bank: "BIAT" });
    await act(early, "rejected", { reason: "sans provision" });
    await same(`rejected:${early.id}`, bounced("", { amount: 120_000, by: "check" }));
    const back = await payment({ direction: "out", method: "cash", amount: 50_000 });
    await same(`payment:${back.id}`, refund("", { amount: 50_000, by: "cash" }));
  });

  it("payments to a supplier, at once or later", async () => {
    const out = (x: object) => payment({ partyKind: "supplier", direction: "out", partyId: supplier, ...x });
    const now = await out({ method: "check", amount: 990_000, instrumentNumber: "S1", withholdingBase: 1_000_000, withholdingBp: 100, withholdingCode: "RS7_000002" });
    await same(`payment:${now.id}`, pay("", { amount: 990_000, by: "check", withheld: 10_000 }));
    const later = await out({ method: "draft", amount: 400_000, instrumentNumber: "S2", dueDate: `${year}-08-15` });
    await same(`payment:${later.id}`, pay("", { amount: 400_000, by: "draft" }));
    ok(await admin.post("/payments/instruments", { ids: [later.id], action: "paid", date: `${year}-08-15` }));
    await same(`paid:${later.id}`, debited("", 400_000));
  });

  it("the declaration, when it is filed", () => {
    // its parts are tested in ledger.test.ts; here, that TVA meets TVA
    expect(impact([filed("", { collected: 190_000, deductible: 76_000 })])).toEqual({ vat: 0 });
    expect(filed("", { collected: 100, deductible: 250, credit: 30 }).lines.map((l) => [l.account, l.debit, l.credit])).toEqual([["43671", 100, 0], ["43667", 150, 0], ["43666", 0, 250]]);
  });

  it("tells every account in everyday words", () => {
    const silent = [...new Set(CASES.flatMap((c) => c.play(valuesOf(c)).flatMap(entriesOf).flatMap((e) => e.lines.map((l) => l.account))))].filter((a) => !METERS.some((m) => m.match.test(a)));
    // what waits between two years, and accounts that only pass through
    expect(silent.filter((a) => !/^(46|47|45|48|49|43658)/.test(a))).toEqual([]);
  });
});
