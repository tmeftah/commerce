// Totals, columns, sorting and filter tags of the lists.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Client, session, startApp, stopApp } from "./test-app";
import { filterOf } from "../../web/src/lib/filter-params";
import { arrange, mergeOrder, moveColumn, nextSort, toggleColumn } from "../../web/src/lib/columns";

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

describe("clicking a title", () => {
  const clicks = (numbers: boolean) => [1, 2, 3].reduce<(string | undefined)[]>((s) => [...s, nextSort(s.at(-1), "x", numbers)], [undefined]).slice(1);
  it("sorts names up first, numbers down first, then the usual order again", () => {
    expect(clicks(false)).toEqual(["x", "-x", undefined]);
    expect(clicks(true)).toEqual(["-x", "x", undefined]);
    expect(nextSort("-date", "total", true)).toBe("-total");
  });
});

describe("what a saved filter keeps", () => {
  it("compares addresses whatever their order, without the text of a search", () => {
    expect(filterOf(new URLSearchParams("tag=date:month&sort=-total&tag=customer:2&q=x"))).toBe(filterOf(new URLSearchParams("sort=-total&tag=customer:2&tag=date:month")));
    expect(filterOf(new URLSearchParams("q=ben"))).toBe("");
    expect(filterOf(new URLSearchParams("tag=date:month&status="))).toBe("tag=date%3Amonth");
  });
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
    ["/payments/payments?partyKind=customer", { amount: (r) => active("amount")(r) * (r.direction === "in" ? 1 : -1) }],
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

  it("subtracts refunds from the payments of clients and suppliers, and sorts them below zero", async () => {
    for (const [kind, usual] of [["customer", "in"], ["supplier", "out"]]) {
      const partyId = (await gerant.get(`/payments/balances/${kind}?filter=all`)).data.items[0].id;
      const path = `/payments/payments?partyKind=${kind}&pageSize=500`;
      const before = (await gerant.get(path)).data.sums.amount;
      const { status, data } = await gerant.post("/payments/payments", {
        partyKind: kind, direction: usual === "in" ? "out" : "in", partyId, date: new Date().toLocaleDateString("sv-SE"), method: "cash", amount: 7_000, withholding: 0, allocations: [],
      });
      expect(status, JSON.stringify(data)).toBe(201);
      const after = (await gerant.get(`${path}&sort=amount`)).data;
      expect(after.sums.amount, kind).toBe(before - 7_000);
      const shown = after.items.map((r: any) => (r.direction === usual ? r.amount : -r.amount));
      expect(shown[0]).toBeLessThan(0);
      expect(shown).toEqual(shown.toSorted((a: number, b: number) => a - b));
      // alone in their tab, they are what is being added up
      const refunds = (await gerant.get(`${path}&direction=${usual === "in" ? "out" : "in"}`)).data;
      expect(refunds.sums.amount).toBe(add(refunds.items, active("amount")));
      expect(refunds.sums.amount).toBeGreaterThanOrEqual(7_000);
    }
  });

  it("says who created each document", async () => {
    for (const path of ["/sales/documents?type=invoice", "/purchases/documents?type=order", "/payments/payments?partyKind=customer"]) {
      const { items } = (await gerant.get(path)).data;
      const open = (await gerant.get(`${path.split("?")[0]}/${items[0].id}`)).data;
      expect(open.createdByName, path).toBeTruthy();
      expect(items[0].createdByName, path).toBe(open.createdByName);
    }
  });

  describe("saved filters", () => {
    const mine = async (who: Client) => (await who.get("/auth/me")).data.listFilters as { id: number; listId: string; name: string; params: string; isDefault: boolean }[];
    const save = (who: Client, list: string, name: string, params: string, isDefault = false) => who.put(`/core/list-filters/${list}`, { name, params, isDefault });

    it("belong to one user, replace themselves by name, and open one list at most", async () => {
      expect((await save(gerant, "sales.invoice", "À relancer", "tag=pay:overdue", true)).status).toBe(200);
      await save(gerant, "sales.invoice", "Gros montants", "sort=-total", true);
      await save(gerant, "sales.quote", "Ce mois", "tag=date:month", true);
      expect(await mine(clerk)).toEqual([]);
      const read = async () => (await mine(gerant)).map((f) => [f.listId, f.name, f.params, f.isDefault]);
      expect(await read()).toEqual([["sales.invoice", "À relancer", "tag=pay:overdue", false], ["sales.invoice", "Gros montants", "sort=-total", true], ["sales.quote", "Ce mois", "tag=date:month", true]]);
      const { data } = await save(gerant, "sales.invoice", "À relancer", "tag=pay:open");
      expect(data).toEqual(await mine(gerant));
      expect((await read())[0]).toEqual(["sales.invoice", "À relancer", "tag=pay:open", false]);

      const [first] = await mine(gerant);
      await clerk.del(`/core/list-filters/${first.id}`);
      expect(await mine(gerant)).toHaveLength(3);
      for (const f of await mine(gerant)) await gerant.del(`/core/list-filters/${f.id}`);
      expect(await mine(gerant)).toEqual([]);
    });

    it("need a name and something to filter", async () => {
      expect((await save(gerant, "sales.invoice", " ", "sort=total")).status).toBe(422);
      expect((await save(gerant, "sales.invoice", "Tout", "")).status).toBe(422);
      expect((await save(gerant, "a%20b", "x", "sort=total")).status).toBe(404);
    });
  });

  describe("sorting", () => {
    const plain = (v: any) => (typeof v === "string" ? v.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim() || null : v ?? null);
    const METHODS: Record<string, string> = { cash: "Espèces", check: "Chèque", transfer: "Virement", card: "Carte bancaire" };
    const documents = (party: string, ref: string) => ({ number: "number", date: "date", [party]: `${party}Name`, ref, net: "net", total: "total", user: "createdByName" });
    const party = { code: "code", name: "name", city: "city", phone: "phone", mf: "matriculeFiscal" };
    const money = { base: "base", withholding: "withholding", net: "net", count: "count" };
    // the columns of each list, and the field they show; null: checked by its groups only
    it.each<[string, Record<string, string | null>]>([
      ["/sales/documents?type=invoice", documents("customer", "reference")],
      ["/sales/documents?type=quote", documents("customer", "reference")],
      ["/purchases/documents?type=invoice", { ...documents("supplier", "supplierReference"), due: "dueDate" }],
      ["/payments/payments?partyKind=customer", { number: "number", date: "date", due: "dueDate", party: "partyName", method: null, bank: "bank", amount: null, user: "createdByName" }],
      ["/payments/payments?partyKind=customer&dateField=due&instrumentStatus=pending", { number: "number", date: "date", due: "dueDate", party: "partyName", method: null, bank: "bank", amount: "amount", user: "createdByName" }],
      ["/payments/deposits", { number: "number", date: "date", bank: "bank", count: "count", total: "total", pending: "pending" }],
      ["/payments/withholdings/supplier", { date: "date", number: "number", party: "partyName", ref: "withholdingRef", rate: "withholdingBp", base: "withholdingBase", withholding: "withholding", net: "amount" }],
      ["/payments/withholdings/supplier?groupBy=month", { group: "key", ...money }],
      ["/payments/withholdings/supplier?groupBy=party", { group: "partyName", mf: "matriculeFiscal", ...money }],
      ["/payments/balances/customer?filter=all", { code: "code", name: "name", current: "aging.current", d30: "aging.d30", d60: "aging.d60", d90: "aging.d90", older: "aging.older", pending: "pending", balance: "balance" }],
      ["/sales/customers?active=all", { ...party, disc: "discountBp", ca: "invoiced" }],
      ["/products/suppliers?active=all", { ...party, products: "productCount" }],
      ["/products/items?active=all", { sku: "sku", name: "name", category: "category", brand: "brand", tva: "taxBp" }],
      ["/stock/levels", { sku: "sku", label: null, onHand: "onHand", min: "minQty", value: null, reserved: "reserved", available: "available", abc: null, cover: "cover" }],
      ["/stock/movements", { date: "date", kind: "kind", ref: "reference", article: null, wh: "warehouseName", qty: "quantity", user: "userName" }],
      ["/stock/operations", { number: "number", type: null, date: "date", wh: "warehouseName", reason: "reason", lines: "lineCount", user: "userName" }],
      ["/core/users", { name: "name", username: "username", last: "lastLoginAt" }],
      ["/core/audit", { date: "createdAt", user: "userName", entity: "entity" }],
    ])("sorts %s by each of its columns, both ways", async (path, fields) => {
      const who = path === "/core/users" ? await session("admin", "admin-test-pass") : gerant;
      const get = async (sort: string) => (await who.get(`${path}${path.includes("?") ? "&" : "?"}pageSize=500&sort=${sort}`)).data;
      const usual = await get("");
      expect(usual.sorts.toSorted()).toEqual(Object.keys(fields).toSorted());
      expect(usual.items.length).toBeGreaterThan(0);
      expect((await get("nothing")).items).toEqual(usual.items);
      for (const [key, field] of Object.entries(fields)) for (const desc of [false, true]) {
        const got = await get(`${desc ? "-" : ""}${key}`);
        expect(got.total, key).toBe(usual.total);
        if (usual.total <= 500) expect(got.items.map((r: any) => JSON.stringify(r)).sort(), key).toEqual(usual.items.map((r: any) => JSON.stringify(r)).sort());
        if (!field) continue;
        const values = got.items.map((r: any) => plain(field.split(".").reduce((o, k) => o[k], r)));
        const known = values.filter((v: any) => v !== null);
        expect(values.slice(known.length).every((v: any) => v === null), `${key}: empty ones last`).toBe(true);
        for (let i = 1; i < known.length; i++) expect(desc ? known[i - 1] >= known[i] : known[i - 1] <= known[i], `${path} ${desc ? "-" : ""}${key}: ${known[i - 1]} / ${known[i]}`).toBe(true);
      }
    });

    it("keeps its order from page to page, with the tags and the totals", async () => {
      for (const path of ["/sales/documents?type=invoice&sort=-total&tags=date:year", "/sales/documents?type=invoice&sort=user", "/stock/levels?sort=-available"]) {
        const { rows, sums } = await everything(path);
        const whole = (await gerant.get(`${path}&pageSize=500`)).data;
        expect(rows.map((r) => r.id ?? r.variantId), path).toEqual(whole.items.map((r: any) => r.id ?? r.variantId));
        expect(sums[0]).toEqual(whole.sums);
      }
    });

    it("sorts the methods by the name on screen", async () => {
      const { items } = (await gerant.get("/payments/payments?partyKind=customer&pageSize=500&sort=method")).data;
      const names = [...new Set(items.map((r: any) => METHODS[r.method]).filter(Boolean))] as string[];
      expect(names.length).toBeGreaterThan(1);
      expect(names).toEqual(names.toSorted((a, b) => a.localeCompare(b, "fr")));
    });

    it("doesn't tell the order of costs to those who may not see them", async () => {
      const { data, status } = await clerk.get("/stock/levels?sort=-value");
      expect(status).toBe(200);
      expect(data.sorts).not.toContain("value");
      expect(data.items).toEqual((await clerk.get("/stock/levels")).data.items);
    });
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

    it.each(["customer", "supplier"])("filters the balances of each %s by name and by amount", async (kind) => {
      const path = `/payments/balances/${kind}?filter=open`;
      const all = (await list(path, "")).items;
      const middle = all.map((r: any) => r.balance).toSorted((a: number, b: number) => a - b)[Math.floor(all.length / 2)];
      const more = await list(path, `min:${middle}`);
      expect(more.items.length).toBeLessThan(all.length);
      expect(ids(more.items)).toEqual(ids(all.filter((r: any) => r.balance >= middle)));
      expect(more.sums.balance).toBe(add(more.items, (r) => r.balance));
      const [a, b] = all;
      const two = await list(path, `${kind}:${a.id},${kind}:${b.id}`);
      expect(ids(two.items)).toEqual(ids([a, b]));
      expect(two.tagLabels[`${kind}:${a.id}`]).toBe(a.name);
      const hits = (await gerant.get(`/payments/balances/${kind}/tags?filter=open&q=${encodeURIComponent(a.name)}`)).data.items;
      expect(hits).toContainEqual({ tag: `${kind}:${a.id}`, label: a.name });
      expect((await gerant.get(`${path}&tags=date:month`)).status).toBe(400);
      expect((await clerk.get(`/payments/balances/${kind}/tags?q=a`)).status).toBe((await clerk.get(path)).status);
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
