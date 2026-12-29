// Totals and columns of the lists.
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
