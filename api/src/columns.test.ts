// Totals, columns and filter tags of the lists.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Client, session, startApp, stopApp } from "./test-app";
import { arrange, mergeOrder, moveColumn, toggleColumn } from "../../web/src/lib/columns";

const cols = (...keys: string[]) => keys.map((key) => ({ key }));
const keys = (list: { key: string }[]) => list.map((c) => c.key).join("");

describe("arranging columns", () => {
  it("keeps the usual order without a layout", () => expect(keys(arrange(cols("a", "b", "c")).shown)).toBe("abc"));
  it("moves before and after", () => {
    expect(moveColumn(["a", "b", "c"], undefined, "c", "a", false).order.join("")).toBe("cab");
    expect(moveColumn(["a", "b", "c"], undefined, "a", "c", true).order.join("")).toBe("bca");
    expect(moveColumn(["a", "b", "c"], undefined, "b", "b", true).order.join("")).toBe("abc");
  });
  it("hides and shows again", () => {
    const hidden = toggleColumn(["a", "b", "c"], undefined, "b");
    expect(keys(arrange(cols("a", "b", "c"), hidden).shown)).toBe("ac");
    expect(keys(arrange(cols("a", "b", "c"), toggleColumn(["a", "b", "c"], hidden, "b")).shown)).toBe("abc");
  });
  it("puts a column new in the app at its usual place, and forgets one that is gone", () => {
    expect(mergeOrder(["c", "a"], ["a", "b", "c"])).toEqual(["c", "a", "b"]);
    expect(keys(arrange(cols("a", "b", "c"), { order: ["c", "gone", "a"], hidden: ["gone"] }).shown)).toBe("cab");
  });
  it("remembers columns that are not on screen now", () => {
    const layout = { order: ["d", "a", "b", "c"], hidden: ["d"] };
    const moved = moveColumn(["a", "b", "c"], layout, "c", "a", false);
    expect(moved.order).toContain("d");
    expect(moved.hidden).toEqual(["d"]);
    expect(moved.order.filter((k) => k !== "d").join("")).toBe("cab");
  });
  it("never leaves a list without columns", () => expect(keys(arrange(cols("a", "b"), { order: ["a", "b", "c"], hidden: ["a", "b"] }).shown)).toBe("ab"));
});

describe("on the server", () => {
  let gerant: Client;
  let clerk: Client;
  beforeAll(async () => {
    await startApp({ demo: "full" });
    [gerant, clerk] = [await session("gerant", "demo1234"), await session("commercial", "demo1234")];
  }, 120_000);
  afterAll(() => stopApp());

  /** Every row of a list, page after page, with the totals each page gave. */
  const everything = async (path: string) => {
    const rows: any[] = [];
    const sums: any[] = [];
    for (let page = 1; ; page++) {
      const { data } = await gerant.get(`${path}${path.includes("?") ? "&" : "?"}pageSize=7&page=${page}`);
      rows.push(...data.items);
      sums.push(data.sums);
      if (!data.items.length || rows.length >= data.total) return { rows, sums };
    }
  };
  const add = (rows: any[], of: (r: any) => number) => rows.reduce((s, r) => s + of(r), 0);
  const active = (k: string) => (r: any) => (r.status === "cancelled" ? 0 : r[k]);

  it.each<[string, Record<string, (r: any) => number>]>([
    ["/sales/documents?type=invoice", { net: active("net"), total: active("total") }],
    ["/sales/documents?type=quote&q=salah", { net: active("net"), total: active("total") }],
    ["/purchases/documents?type=invoice", { net: active("net"), total: active("total") }],
    ["/payments/payments?partyKind=customer", { amount: active("amount") }],
    ["/payments/deposits", { count: (r) => r.count, pending: (r) => r.pending, total: (r) => r.total }],
    ["/payments/deposits?q=BIAT", { count: (r) => r.count, pending: (r) => r.pending, total: (r) => r.total }],
    ["/payments/withholdings/supplier", { base: (r) => r.withholdingBase, withholding: (r) => r.withholding, net: (r) => r.amount }],
    ["/payments/withholdings/supplier?groupBy=month", { count: (r) => r.count, base: (r) => r.base, withholding: (r) => r.withholding, net: (r) => r.net }],
    ["/sales/customers?active=all", { ca: (r) => r.invoiced }],
    ["/sales/customers?active=all&q=salah", { ca: (r) => r.invoiced }],
  ])("adds up every page of %s", async (path, columns) => {
    const { rows, sums } = await everything(path);
    const expected = Object.fromEntries(Object.entries(columns).map(([k, of]) => [k, add(rows, of)]));
    for (const s of sums) expect(s).toEqual(expected);
    if (!path.includes("q=")) expect(Object.values(expected).some((n) => n > 0)).toBe(true);
  });

  it("adds up balances by age", async () => {
    const { items, sums } = (await gerant.get("/payments/balances/customer?filter=all")).data;
    expect(sums.balance).toBe(add(items, (r) => r.balance));
    expect(sums.pending).toBe(add(items, (r) => r.pending));
    for (const k of Object.keys(items[0].aging)) expect(sums[k]).toBe(add(items, (r) => r.aging[k]));
  });

  it("says who created each document", async () => {
    for (const path of ["/sales/documents?type=invoice", "/purchases/documents?type=order", "/payments/payments?partyKind=customer"]) {
      const { items } = (await gerant.get(path)).data;
      const open = (await gerant.get(`${path.split("?")[0]}/${items[0].id}`)).data;
      expect(open.createdByName, path).toBeTruthy();
      expect(items[0].createdByName, path).toBe(open.createdByName);
    }
  });

  describe("filter tags", () => {
    const list = async (path: string, tags: string) => (await gerant.get(`${path}${path.includes("?") ? "&" : "?"}pageSize=500&tags=${tags}`)).data;
    const ids = (rows: any[]) => rows.map((r) => r.id).sort((a, b) => a - b);

    it.each(["/sales/documents?type=invoice", "/purchases/documents?type=invoice", "/sales/documents?type=credit_note"])("filters %s by the payment state the rows show", async (path) => {
      const all = (await list(path, "")).items;
      let found = 0;
      for (const state of ["paid", "partial", "unpaid", "overdue"]) {
        const got = await list(path, `pay:${state}`);
        expect(ids(got.items), state).toEqual(ids(all.filter((r: any) => r.payment?.state === state)));
        expect(got.total).toBe(got.items.length);
        found += got.total;
      }
      expect(found).toBe(all.filter((r: any) => r.payment).length);
      expect(ids((await list(path, "pay:open")).items)).toEqual(ids(all.filter((r: any) => r.payment && r.payment.state !== "paid")));
    });

    it("adds tags of one kind, narrows with another, and totals what is left", async () => {
      const path = "/sales/documents?type=invoice";
      const all = (await list(path, "")).items;
      const [a, b] = [...new Set(all.map((r: any) => r.customerId))] as number[];
      const got = await list(path, `customer:${a},customer:${b},min:100000,max:900000`);
      const expected = all.filter((r: any) => [a, b].includes(r.customerId) && r.total >= 100_000 && r.total <= 900_000);
      expect(ids(got.items)).toEqual(ids(expected));
      expect(got.sums.total).toBe(add(expected, active("total")));
      expect(got.tagLabels[`customer:${a}`]).toBe(all.find((r: any) => r.customerId === a).customerName);
    });

    it("filters by month, by creator and by payment method", async () => {
      const month = (await list("/sales/documents?type=invoice", "date:month")).items;
      const all = (await list("/sales/documents?type=invoice", "")).items;
      const now = new Date().toLocaleDateString("sv-SE").slice(0, 7);
      expect(ids(month)).toEqual(ids(all.filter((r: any) => r.date.startsWith(now))));
      const mine = (await list("/sales/documents", "user:me")).items;
      expect(mine.length).toBeGreaterThan(0);
      expect(new Set(mine.map((r: any) => r.createdByName))).toEqual(new Set(["Gérant Démo"]));
      const cheques = (await list("/payments/payments?partyKind=customer", "method:check")).items;
      expect(new Set(cheques.map((r: any) => r.method))).toEqual(new Set(["check"]));
    });

    it("filters after, since, before, until and between dates", async () => {
      const path = "/sales/documents?type=invoice";
      const all = (await list(path, "")).items;
      const days = [...new Set(all.map((r: any) => r.date))].sort() as string[];
      const [a, b] = [days[Math.floor(days.length / 3)], days[Math.floor((days.length * 2) / 3)]];
      const same = async (tags: string, keep: (d: string) => boolean) => {
        const expected = all.filter((r: any) => keep(r.date));
        expect(expected.length, tags).toBeGreaterThan(0);
        const got = await list(path, tags);
        expect(ids(got.items), tags).toEqual(ids(expected));
        expect(got.sums.total, tags).toBe(add(expected, active("total")));
      };
      await same(`after:${a}`, (d) => d > a);
      await same(`from:${a}`, (d) => d >= a);
      await same(`before:${b}`, (d) => d < b);
      await same(`to:${b}`, (d) => d <= b);
      await same(`after:${a},before:${b}`, (d) => d > a && d < b);
      await same(`date:${a}..${b}`, (d) => d >= a && d <= b);
      await same(`from:${a.slice(0, 7)}`, (d) => d.slice(0, 7) >= a.slice(0, 7));
      await same(`to:${b.slice(0, 7)}`, (d) => d.slice(0, 7) <= b.slice(0, 7));
    });

    it("refuses a tag it doesn't know rather than show everything", async () => {
      for (const t of ["color:red", "customer:x", "supplier:1"]) expect((await gerant.get(`/sales/documents?type=invoice&tags=${t}`)).status, t).toBe(400);
    });

    it("suggests who is in the list, and only to those who see it", async () => {
      const { items } = (await gerant.get("/sales/documents/tags?type=invoice&q=salah")).data;
      expect(items[0].label).toContain("Ben Salah");
      expect(items[0].count).toBe((await list("/sales/documents?type=invoice", items[0].tag)).total);
      expect((await gerant.get("/payments/payments/tags?partyKind=customer&q=compta")).data.items[0].tag).toMatch(/^user:/);
      expect((await gerant.get("/sales/documents/tags?type=invoice&q=")).data.items).toEqual([]);
      expect((await clerk.get("/purchases/documents/tags?type=invoice&q=a")).status).toBe(403);
      expect((await clerk.get("/payments/payments/tags?q=a")).status).toBe(403);
    });
  });

  it("gives the value of the stock only to those who see costs", async () => {
    expect((await gerant.get("/stock/levels")).data.sums.value).toBeGreaterThan(0);
    const other = await clerk.get("/stock/levels");
    expect(other.status).toBe(200);
    expect(other.data.sums).toBeUndefined();
  });

  it("keeps the columns of each user apart", async () => {
    const mine = async (c: Client) => (await c.get("/auth/me")).data.tableLayouts;
    const layout = { order: ["total", "number"], hidden: ["net"] };
    expect(await mine(gerant)).toEqual({});
    expect((await gerant.put("/core/table-layouts/sales.invoice", { order: [], hidden: [] })).status).toBe(200);
    expect((await gerant.put("/core/table-layouts/sales.invoice", layout)).status).toBe(200);
    expect(await mine(gerant)).toEqual({ "sales.invoice": layout });
    expect(await mine(clerk)).toEqual({});
    await clerk.del("/core/table-layouts/sales.invoice");
    expect(await mine(gerant)).toEqual({ "sales.invoice": layout });
    await gerant.del("/core/table-layouts/sales.invoice");
    expect(await mine(gerant)).toEqual({});
  });

  it("refuses what is not a layout", async () => {
    expect((await gerant.put("/core/table-layouts/sales.invoice", { order: "x", hidden: [] })).status).toBe(422);
    expect((await gerant.put("/core/table-layouts/a%20b", { order: [], hidden: [] })).status).toBe(404);
  });
});
