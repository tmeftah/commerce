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
      const mine = await list(`/sales/documents?type=invoice&status=validated&pageSize=200&customerId=${c.id}`);
      expect(c.invoiced, c.name).toBe(mine.reduce((sum, d) => sum + d.total, 0));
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

  it("gives each demo account its own role", async () => {
    const clerk = await session("commercial", "demo1234");
    expect((await clerk.get("/payments/payments")).status).toBe(403);
    expect((await clerk.get("/sales/documents?type=quote")).status).toBe(200);
  });
});
