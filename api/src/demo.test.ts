import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { session, startApp, stopApp, type Client } from "./test-app";

// The demo replays real API calls: a business rule that refuses one of them breaks `make seed-demo`.
describe("demo data", () => {
  let gerant: Client;
  beforeAll(async () => {
    await startApp({ demo: "full" });
    gerant = await session("gerant", "demo1234");
  }, 60_000);
  afterAll(stopApp);

  it("leaves something to look at in every module", async () => {
    const total = async (url: string) => (await gerant.get(url)).data.total;
    for (const type of ["quote", "order", "delivery", "invoice", "credit_note"]) expect(await total(`/sales/documents?type=${type}`), type).toBeGreaterThan(0);
    for (const type of ["order", "receipt", "invoice", "credit_note"]) expect(await total(`/purchases/documents?type=${type}`), type).toBeGreaterThan(0);
    for (const status of ["pending", "deposited", "paid", "rejected"]) expect(await total(`/payments/payments?instrumentStatus=${status}`), status).toBeGreaterThan(0);
    for (const type of ["adjustment", "transfer", "count"]) expect(await total(`/stock/operations?type=${type}`), type).toBeGreaterThan(0);
    expect(await total("/stock/levels?filter=low")).toBeGreaterThan(0);
  });

  it("sorts the stock into classes that hold their share of the sales, whatever the filter", async () => {
    const items = async (query: string, who = gerant) => (await who.get(`/stock/levels?pageSize=500${query}`)).data.items as any[];
    const all = await items("&sort=abc");
    const of = (c: string | null) => all.filter((r) => r.abc === c).length;
    expect(all.map((r) => r.abc ?? "z")).toEqual(all.map((r) => r.abc ?? "z").toSorted());
    for (const c of ["A", "B", "C"]) {
      expect(of(c), c).toBeGreaterThan(0);
      expect(await items(`&abc=${c}`)).toHaveLength(of(c));
    }
    const unsold = all.filter((r) => r.abc === null && r.onHand > 0).length;
    expect(await items("&abc=none")).toHaveLength(unsold);
    const groups = (await gerant.get("/stock/levels/abc")).data;
    expect(groups.map((g: any) => [g.key, g.count])).toEqual([["A", of("A")], ["B", of("B")], ["C", of("C")], ["none", unsold]]);
    for (const g of groups.slice(0, 3)) expect(await items(`&abc=${g.key}&filter=low`), g.key).toHaveLength(g.low);
    for (const g of (await gerant.get("/stock/levels/abc?warehouseId=1")).data) expect(await items(`&abc=${g.key}&filter=low&warehouseId=1`), `depot 1 ${g.key}`).toHaveLength(g.low);
    expect(all.filter((r) => r.fast).every((r) => r.sales >= 12 && r.cover !== null)).toBe(true);
    const figure = async (who: Client) => (await who.get("/core/radar")).data.figures.find((f: any) => f.id === "stock.abc");
    const f = await figure(gerant);
    expect(f.value).toBe(of("A"));
    expect(f.abc).toEqual(groups);
    expect(f.abc[0].sold).toBeGreaterThanOrEqual(8000);
    for (const k of ["sold", "tied"]) expect(Math.abs(f.abc.reduce((n: number, g: any) => n + g[k], 0) - 10_000)).toBeLessThan(5);
    // a storekeeper sees the classes, not the amounts behind them, nor their exact order
    const keeper = await session("magasin", "demo1234");
    const k = await figure(keeper);
    expect(k.abc.every((g: any) => g.tied === undefined)).toBe(true);
    expect(k.drivers).toHaveLength(1);
    const ofA = (rows: any[]) => rows.filter((r) => r.abc === "A").map((r) => r.sku);
    expect(ofA(await items("&sort=abc", keeper))).toEqual(ofA(await items("", keeper)));
  });

  it("never sells what is not there", async () => {
    expect((await gerant.get("/stock/levels?filter=negative")).data.total).toBe(0);
  });

  it("shows a customer over their limit, and drafts that the controls stop or let a manager confirm", async () => {
    const late = (await gerant.get("/payments/balances/customer?filter=overdue&q=C0011")).data.items[0];
    expect(late.balance).toBeGreaterThan(late.creditLimit);
    const check = async (who: Client, type: string) => {
      const [draft] = (await gerant.get(`/sales/documents?type=${type}&status=draft`)).data.items;
      return (await who.get(`/sales/documents/${draft.id}/check`)).data.issues as { level: string; message: string }[];
    };
    const clerk = await session("commercial", "demo1234");
    const level = (issues: { level: string; message: string }[], text: string) => issues.find((i) => i.message.includes(text))?.level;
    const loss = await check(gerant, "invoice");
    expect([level(loss, "Prix à 0"), level(loss, "Vente à perte")]).toEqual(["warn", "warn"]);
    expect(level(await check(clerk, "delivery"), "Stock insuffisant")).toBe("block");
    expect(level(await check(gerant, "delivery"), "Stock insuffisant")).toBe("warn");
  });

  it("counts per row in the lists, not over the whole table", async () => {
    const list = async (url: string) => (await gerant.get(url)).data.items as any[];
    for (const c of (await list("/sales/customers?active=all")).slice(0, 5)) {
      const total = async (type: string) => (await list(`/sales/documents?type=${type}&status=validated&pageSize=200&customerId=${c.id}`)).reduce((sum, d) => sum + d.total, 0);
      expect(c.invoiced, c.name).toBe(await total("invoice") - await total("credit_note"));
    }
    for (const s of await list("/products/suppliers?active=all")) {
      expect(s.productCount, s.name).toBe((await list(`/products/items?active=all&pageSize=200&supplierId=${s.id}`)).length);
    }
    const [slip] = await list("/payments/deposits");
    const cheques = (await gerant.get(`/payments/deposits/${slip.id}`)).data.items as { amount: number }[];
    expect([slip.count, slip.total]).toEqual([cheques.length, cheques.reduce((sum, p) => sum + p.amount, 0)]);
    const admin = await session("admin", "admin-test-pass");
    const users = (await admin.get("/core/users")).data.items as any[];
    expect(new Set(users.filter((u) => !u.isSuperadmin).map((u) => u.roles)).size).toBeGreaterThan(2);
  });

  it("searches % as it is in the lists of documents", async () => {
    for (const url of ["/sales/documents?type=invoice", "/purchases/documents?type=invoice", "/payments/payments?", "/payments/deposits?", "/stock/movements?"]) {
      const total = async (q: string) => (await gerant.get(`${url}&q=${encodeURIComponent(q)}`)).data.total as number;
      expect(await total(""), url).toBeGreaterThan(0);
      expect(await total("%"), url).toBe(0);
    }
  });

  it("gives each demo account its own role", async () => {
    const clerk = await session("commercial", "demo1234");
    expect((await clerk.get("/payments/payments")).status).toBe(403);
    expect((await clerk.get("/sales/documents?type=quote")).status).toBe(200);
  });

  it("gives accounts that say the same as the payments, the declarations and the stock", async () => {
    const L = "/ledger";
    const get = async (url: string) => { const r = await gerant.get(url); expect(r.status, `${url} ${JSON.stringify(r.data).slice(0, 300)}`).toBe(200); return r.data as any; };
    const { raw } = await import("./db/raw");
    const first = raw().get<{ y: string }>("select min(substr(date, 1, 4)) as y from (select date from sales_documents union all select date from payments union all select date from purchase_documents)")!.y;
    const today = new Date().toLocaleDateString("sv-SE");
    const started = performance.now();
    expect((await gerant.post(`${L}/start`, { year: first })).status).toBe(200);
    expect(performance.now() - started).toBeLessThan(4_000);
    const rows = (await get(`${L}/balance`)).items as any[];
    const of = (test: RegExp) => rows.filter((r) => test.test(r.account)).reduce((n, r) => n + r.closing, 0);
    expect(rows.reduce((n, r) => n + r.closing, 0)).toBe(0);
    // customers and suppliers: invoices − credit notes − payments that stand, as the statements of account
    const owed = (kind: "customer" | "supplier", table: string, normal: string) => raw().get<{ n: number }>(
      `select (select sum(case when type = 'invoice' then total else -total end) from ${table} where type in ('invoice', 'credit_note') and status = 'validated')
        - (select coalesce(sum(case when direction = ? then amount + withholding else -amount - withholding end), 0) from payments where party_kind = ? and status = 'validated' and instrument_status <> 'rejected') as n`, normal, kind)!.n;
    expect(of(/^411/)).toBe(owed("customer", "sales_documents", "in"));
    expect(-of(/^401/)).toBe(owed("supplier", "purchase_documents", "out"));
    const paper = (method: string) => raw().get<{ n: number }>("select coalesce(sum(amount), 0) as n from payments where direction = 'in' and method = ? and status = 'validated' and instrument_status in ('pending', 'deposited')", method)!.n;
    expect([of(/^5312/), of(/^413/)]).toEqual([paper("check"), paper("draft")]);
    // what a customer has settled is lettered, what is owed is not
    const open = raw().get<{ n: number }>("select sum(debit - credit) as n from ledger_lines where account = '411' and letter is not null")!.n;
    expect(open).toBe(0);
    // the TVA of a month: the accounts and the declaration
    const month = today.slice(0, 7);
    // on the first days of a month there may be nothing yet: zero on both sides
    const d = (await get(`/accounting/declarations/${month}`)).figures;
    const vat = (list: any[]) => list.reduce((n, x) => n + x.vat, 0);
    const moved = raw().get<{ out: number; back: number }>("select coalesce(sum(case when l.account = '43671' then l.credit - l.debit else 0 end), 0) as out, coalesce(sum(case when l.account in ('43666', '43662') then l.debit - l.credit else 0 end), 0) as back from ledger_lines l join ledger_entries e on e.id = l.entry_id where e.journal in ('VT', 'AC') and e.date like ?", `${month}%`)!;
    expect([moved.out, moved.back]).toEqual([vat(d.sales.invoiced) - vat(d.sales.credited), vat(d.purchases.invoiced) - vat(d.purchases.credited)]);
    const st = await get(`${L}/statements`);
    expect(st.gap).toBe(0);
    expect(st.result + of(/^[67]/)).toBe(0);
    // every screen opens
    for (const url of ["/overview", "/bank", "/assets", "/closing/months", "/closing/opening", `/closing/years/${today.slice(0, 4)}`]) await get(L + url);
    // reading twice writes nothing
    const count = () => raw().get<{ n: number; id: number }>("select count(*) as n, max(id) as id from ledger_lines")!;
    const before = count();
    await get(`${L}/overview`);
    expect(count()).toEqual(before);
  });
});
