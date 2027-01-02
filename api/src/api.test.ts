// End-to-end API tests: demo data exercised through the real app (auth, permissions, pricing, document flow).
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { serve } from "@hono/node-server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { nextCode } from "./lib/codes";
import { app, session, startApp, stopApp, type Client } from "./test-app";

beforeAll(() => startApp());
afterAll(stopApp);

let admin: Client;

const customerId = async (code: string) => (await admin.get(`/sales/customers?q=${code}`)).data.items.find((c: any) => c.code === code).id;
const variantId = async (q: string) => (await admin.get(`/products/lookup?q=${encodeURIComponent(q)}`)).data.items[0];

describe("auth", () => {
  it("rejects anonymous requests and bad passwords", async () => {
    expect((await app.request("http://test/api/products/items")).status).toBe(401);
    const res = await app.request("http://test/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "admin", password: "nope" }),
    });
    expect(res.status).toBe(401);
  });

  it("requires a JSON body on mutations (CSRF guard)", async () => {
    const res = await app.request("http://test/api/auth/login", { method: "POST", body: "username=admin" });
    expect(res.status).toBe(415);
  });

  it("accepts deletes sent the way a browser does (over HTTP, without a Content-Type)", async () => {
    // app.request() builds the request itself and hides the body stream a real connection has
    const server = serve({ fetch: (app as any).fetch, port: 0 });
    await once(server, "listening");
    try {
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
      const login = await fetch(`${base}/auth/login`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "admin", password: "admin-test-pass" }),
      });
      const cookie = login.headers.get("set-cookie")!.split(";")[0];
      const created = await fetch(`${base}/products/brands`, { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ name: "À supprimer" }) });
      const brand = (await created.json()) as { id: number };
      const res = await fetch(`${base}/products/brands/${brand.id}`, { method: "DELETE", headers: { cookie } });
      expect(res.status, await res.text()).toBe(200);
      const form = await fetch(`${base}/products/brands`, { method: "POST", headers: { cookie, "content-type": "text/plain" }, body: "{}" });
      expect(form.status).toBe(415);
    } finally {
      server.close();
    }
  });

  it("logs the superadmin in", async () => {
    admin = await session("admin", "admin-test-pass");
    const me = await admin.get("/auth/me");
    expect(me.data.user.username).toBe("admin");
    // invoices can't be validated without the company's matricule fiscal
    const company = (await admin.get("/core/settings/company")).data;
    expect((await admin.put("/core/settings/company", { ...company, matriculeFiscal: "1234567/A/M/000" })).status).toBe(200);
  });
});

describe("products", () => {
  it("finds the right variant from words in any order, accents ignored", async () => {
    const r = await admin.get("/products/lookup?q=noir%20prise");
    expect(r.data.items[0].sku).toBe("PRISE-MOS-NOI");
    const g = await admin.get("/products/lookup?q=gilet%20bleu%20xl");
    expect(g.data.items[0].variantName).toBe("Bleu / XL");
  });

  it("puts articles whose name or reference starts with the text before those that only contain it", async () => {
    const ids: number[] = [];
    for (const [sku, name] of [["VIS-TEST-440", "Zinguée 4 × 40"], ["ZZ-TEST", "Vis à bois"], ["AA-TEST", "Tournevis"], ["AB-TEST", "Boîte de vis"]]) {
      const p = await admin.post("/products/items", { sku, name, type: "stock", variants: [{ sku }] });
      expect(p.status, JSON.stringify(p.data)).toBe(201);
      ids.push(p.data.id);
    }
    const skus = async (q: string) => (await admin.get(`/products/lookup?limit=50&q=${encodeURIComponent(q)}`)).data.items.map((i: any) => i.sku as string);
    const vis = await skus("vis");
    // starting with it, then holding a word that does, then the rest ("haute visibilité" holds such a word, "tournevis" doesn't)
    expect(vis.slice(0, 2)).toEqual(["ZZ-TEST", "VIS-TEST-440"]);
    expect(vis[2]).toBe("AB-TEST");
    expect(vis.at(-1)).toBe("AA-TEST");
    expect((await skus("vis-test"))[0]).toBe("VIS-TEST-440");
    expect((await skus("440 test"))[0]).toBe("VIS-TEST-440");
    expect((await admin.get("/products/lookup?q=%25")).status).toBe(200);
    for (const id of ids) expect((await admin.del(`/products/items/${id}`)).status).toBe(200);
  });

  it("resolves an exact SKU or barcode first (scanner input)", async () => {
    const r = await admin.get("/products/lookup?q=3165140371711");
    expect(r.data.exact).toBe(true);
    expect(r.data.items).toHaveLength(1);
    expect(r.data.items[0].sku).toBe("PERC-GSB13");
  });
});

describe("next free code", () => {
  it("suggests the code after the highest one, and only to those who can create", async () => {
    const next = async (path: string) => (await admin.get(`${path}/next-code`)).data.code as string;
    const code = await next("/sales/customers");
    expect(code).toMatch(/^C\d{4}$/);
    expect((await admin.post("/sales/customers", { code, name: "Nouveau client du devis" })).status).toBe(201);
    expect(await next("/sales/customers")).toBe(`C${String(Number(code.slice(1)) + 1).padStart(4, "0")}`);
    expect(await next("/products/suppliers")).toMatch(/^F\d{3}$/);
    expect((await app.request("http://test/api/sales/customers/next-code")).status).toBe(401);
  });

  it("ignores gaps and codes outside the series", () => {
    expect(nextCode("C", ["C0001", "c0007", "C98123456", "DIVERS", "CX9"], 4)).toBe("C0008");
    expect(nextCode("F", [], 3)).toBe("F001");
    expect(nextCode("F", ["F999"], 3)).toBe("F1000");
  });
});

describe("price lists", () => {
  const detail = async () => ((await admin.get("/products/options")).data.priceLists as { id: number; code: string }[]).find((l) => l.code === "DET")!.id;
  const price = async (variant: number, list: number) => (await admin.get(`/products/variants/${variant}/price?priceListId=${list}&qty=1000`)).data;

  it("refuses a list on the purchase cost with a negative adjustment", async () => {
    const res = await admin.post("/products/price-lists", { name: "Liquidation", code: "LIQ", basis: "cost", adjustmentBp: -1_000 });
    expect(res.status).toBe(422);
    expect(res.data.error.fields.adjustmentBp).toMatch(/perte/);
    expect((await admin.post("/products/price-lists", { name: "Au coût", code: "COUT", basis: "cost", adjustmentBp: 0 })).status).toBe(201);
  });

  it("raises calculated prices to the floor (cost price + minimum margin) unless the floor is off", async () => {
    const drill = (await variantId("PERC-GSB13")).variantId;
    const cost = (await admin.post("/products/costs", { variantIds: [drill] })).data[0].cost as number;
    const base = await detail();

    const floored = await admin.post("/products/price-lists", { name: "Promo plancher", code: "PROMO1", basis: "list", baseListId: base, adjustmentBp: -9_000, floorMarginBp: 500 });
    expect(floored.status).toBe(201);
    expect(floored.data.floorAtCost).toBe(true); // on by default for new lists
    const p = await price(drill, floored.data.id);
    expect(p).toMatchObject({ source: "list", floored: true, ht: Math.round(cost * 1.05) });

    const open = await admin.post("/products/price-lists", { name: "Promo libre", code: "PROMO2", basis: "list", baseListId: base, adjustmentBp: -9_000, floorAtCost: false });
    const q = await price(drill, open.data.id);
    expect(q.floored).toBeUndefined();
    expect(q.ht).toBeLessThan(cost);
  });

  it("applies a promotion whether it was entered before or after the usual price", async () => {
    const hammer = await variantId("MART-500");
    const product = { ...(await admin.get(`/products/items/${hammer.productId}`)).data, updatedAt: undefined }; // written several times
    const list = (await admin.post("/products/price-lists", { name: "Vitrine", code: "VITR", basis: "manual" })).data.id;
    const at = async (date: string, qty = 1000) => (await admin.post("/products/prices/resolve", { priceListId: list, date, items: [{ variantId: hammer.variantId, qty }] })).data[0].ht;
    const usual = { priceListId: list, variantSku: null, price: 100_000, minQty: 0, validFrom: null, validTo: null };
    const summer = { ...usual, price: 80_000, validFrom: "2026-06-01", validTo: "2026-08-31" };
    const july = { ...usual, price: 70_000, validFrom: "2026-07-10", validTo: "2026-07-20" };
    const byTen = { ...usual, price: 60_000, minQty: 10_000 };
    for (const prices of [[usual, summer, july, byTen], [july, byTen, summer, usual]]) {
      const res = await admin.put(`/products/items/${hammer.productId}`, { ...product, prices: [...product.prices, ...prices] });
      expect(res.status, JSON.stringify(res.data)).toBe(200);
      expect([await at("2026-05-31"), await at("2026-06-01"), await at("2026-07-15"), await at("2026-09-01"), await at("2026-07-15", 10_000)]).toEqual([100_000, 80_000, 70_000, 100_000, 60_000]);
    }
    await admin.put(`/products/items/${hammer.productId}`, product);
  });

  it("marks the lines sold at a promotional price, from the quote to the invoice", async () => {
    const hammer = await variantId("MART-500");
    const product = { ...(await admin.get(`/products/items/${hammer.productId}`)).data, updatedAt: undefined }; // written several times
    const list = (await admin.post("/products/price-lists", { name: "Vitrine promo", code: "VPROMO", basis: "manual" })).data.id;
    const row = { priceListId: list, variantSku: null, minQty: 0, validFrom: null, validTo: null };
    const saved = await admin.put(`/products/items/${hammer.productId}`, {
      ...product, prices: [...product.prices, { ...row, price: 529_000 }, { ...row, price: 479_000, validFrom: "2026-06-01", validTo: "2026-06-30" }],
    });
    expect(saved.status, JSON.stringify(saved.data)).toBe(200);
    const day = "2026-06-15";
    const lookup = async (date: string) => (await admin.get(`/products/lookup?q=MART-500&priceListId=${list}&date=${date}`)).data.items[0];
    expect(await lookup(day)).toMatchObject({ priceHt: 479_000, regularHt: 529_000 });
    const customer = (await admin.post("/sales/customers", { name: "Client promotion", code: "CPROMO", discountBp: 0 })).data.id;
    const line = (o = {}) => ({ variantId: hammer.variantId, quantity: 1000, unitPrice: 479_000, discountBp: 0, taxBp: 1900, fodec: true, ...o });
    const quote = (o = {}, lines = [line()], who = admin) => who.post("/sales/documents", { type: "quote", customerId: customer, priceListId: list, date: day, lines, ...o });

    const res = await quote({}, [line(), line({ unitPrice: 470_000 }), line({ unitPrice: 529_000 })]);
    expect(res.status, JSON.stringify(res.data)).toBe(201);
    expect(res.data.lines.map((l: any) => l.regularPrice)).toEqual([529_000, null, null]); // the others were typed by hand
    // the date of the document counts, not today
    expect((await quote({ date: "2026-01-15" })).data.lines[0].regularPrice).toBeNull();
    expect(await lookup("2026-01-15")).toMatchObject({ priceHt: 529_000, regularHt: null });
    // price set by the server for a user who can't change prices
    const roles = (await admin.get("/core/roles")).data;
    const role = (roles.items ?? roles).find((r: any) => r.name === "Commercial");
    expect((await admin.post("/core/users", { username: "vendeur", name: "Vendeur", roleIds: [role.id], password: "vendeur-pass-1" })).status).toBe(201);
    const commercial = await session("vendeur", "vendeur-pass-1");
    expect((await quote({}, [line({ unitPrice: 1 })], commercial)).data.lines[0]).toMatchObject({ unitPrice: 479_000, regularPrice: 529_000 });

    // the mark follows the document, even when the promotion is over at its date
    const convert = async (id: number, type: string) => {
      expect((await admin.post(`/sales/documents/${id}/validate`)).status).toBe(200);
      return (await admin.post("/sales/documents/convert", { type, sourceIds: [id], date: "2030-01-15" })).data;
    };
    const order = await convert(res.data.id, "order");
    expect(order.lines.map((l: any) => l.regularPrice)).toEqual([529_000, null, null]);
    const [first] = order.lines;
    const put = await admin.put(`/sales/documents/${order.id}`, { ...order, lines: [{ ...first, unitPrice: 460_000 }] });
    expect(put.status, JSON.stringify(put.data)).toBe(200);
    expect(put.data.lines[0].regularPrice).toBeNull();
    await admin.put(`/products/items/${hammer.productId}`, product);
  });

  it("does not call a new tariff, a higher price or a quantity price a promotion", async () => {
    const hammer = await variantId("MART-500");
    const product = { ...(await admin.get(`/products/items/${hammer.productId}`)).data, updatedAt: undefined }; // written several times
    const list = (await admin.post("/products/price-lists", { name: "Tarif", code: "TARIF", basis: "manual" })).data.id;
    const derived = (await admin.post("/products/price-lists", { name: "Tarif -10 %", code: "TARIF10", basis: "list", baseListId: list, adjustmentBp: -1_000, floorAtCost: false })).data.id;
    const at = async (date: string, qty = 1000, priceListId = list) => {
      const { ht, regularHt } = (await admin.post("/products/prices/resolve", { priceListId, date, items: [{ variantId: hammer.variantId, qty }] })).data[0];
      return [ht, regularHt];
    };
    const row = (o: object) => ({ priceListId: list, variantSku: null, minQty: 0, validFrom: null, validTo: null, ...o });
    const res = await admin.put(`/products/items/${hammer.productId}`, {
      ...product,
      prices: [
        ...product.prices, row({ price: 100_000 }), row({ price: 60_000, minQty: 10_000 }),
        row({ price: 80_000, validFrom: "2026-06-01", validTo: "2026-06-30" }),
        row({ price: 120_000, validFrom: "2026-08-01", validTo: "2026-08-31" }),
        row({ price: 90_000, validFrom: "2026-10-01" }),
      ],
    });
    expect(res.status, JSON.stringify(res.data)).toBe(200);
    expect(await at("2026-06-15")).toEqual([80_000, 100_000]);
    expect(await at("2026-06-15", 1000, derived)).toEqual([72_000, 90_000]); // through the base list
    expect(await at("2026-06-15", 10_000)).toEqual([60_000, null]);
    expect(await at("2026-08-15")).toEqual([120_000, null]);
    expect(await at("2026-10-15")).toEqual([90_000, null]);

    // the product list: promotions running today, in the list on screen
    const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
    const promoted = async (priceListId: number) => (await admin.get(`/products/items?promo=true&priceListId=${priceListId}`)).data;
    const save = (...prices: object[]) => admin.put(`/products/items/${hammer.productId}`, { ...product, prices: [...product.prices, row({ price: 100_000 }), ...prices] });
    expect((await save(row({ price: 80_000, validFrom: day(-3), validTo: day(3) }))).status).toBe(200);
    for (const [id, regularHt] of [[list, 100_000], [derived, 90_000]]) {
      const found = await promoted(id);
      expect(found.total).toBe(1);
      expect(found.items[0]).toMatchObject({ id: hammer.productId, promo: { regularHt, until: day(3), minQty: 0, someVariants: false } });
    }
    const all = (await admin.get(`/products/items?priceListId=${list}&pageSize=100`)).data.items;
    expect(all.filter((r: any) => r.promo).map((r: any) => r.id)).toEqual([hammer.productId]);
    await save(row({ price: 80_000, minQty: 10_000, validFrom: day(-3), validTo: day(3) }));
    expect((await promoted(list)).items[0].promo.minQty).toBe(10_000);
    await save(row({ price: 80_000, validFrom: day(-9), validTo: day(-3) }), row({ price: 70_000, validFrom: day(3), validTo: day(9) }));
    expect((await promoted(list)).total).toBe(0); // over, or not started
    await admin.put(`/products/items/${hammer.productId}`, product);
  });

  it("leaves prices typed by hand alone, even below the floor", async () => {
    const list = await admin.post("/products/price-lists", { name: "Négocié", code: "NEGO", basis: "list", baseListId: await detail(), adjustmentBp: 0 });
    const hammer = await variantId("MART-500");
    const product = { ...(await admin.get(`/products/items/${hammer.productId}`)).data, updatedAt: undefined }; // written several times
    const res = await admin.put(`/products/items/${hammer.productId}`, {
      ...product,
      prices: [...product.prices, { priceListId: list.data.id, variantSku: null, price: 1_000, minQty: 0, validFrom: null, validTo: null }],
    });
    expect(res.status, JSON.stringify(res.data)).toBe(200);
    expect(await price(hammer.variantId, list.data.id)).toMatchObject({ source: "explicit", ht: 1_000 }); // an HT list;
  });
});

describe("sales document flow", () => {
  let quote: any;

  it("creates and validates a quote with a gap-free yearly number", async () => {
    const paint = await variantId("PEINT-ACR-BLA");
    const res = await admin.post("/sales/documents", {
      type: "quote", customerId: await customerId("C0002"), date: "2026-03-10",
      lines: [{ variantId: paint.variantId, quantity: 12_000, unitPrice: 80_000, discountBp: 0, taxBp: 1900, fodec: false }],
    });
    expect(res.status).toBe(201);
    expect(res.data.status).toBe("draft");
    const v = await admin.post(`/sales/documents/${res.data.id}/validate`);
    expect(v.status).toBe(200);
    expect(v.data.number).toMatch(/^DV26-\d{5}$/);
    quote = v.data;
  });

  it("converts partially and only carries the remaining quantity afterwards", async () => {
    const bl = await admin.post("/sales/documents/convert", { type: "delivery", sourceIds: [quote.id] });
    expect(bl.status).toBe(201);
    expect(bl.data.lines[0].quantity).toBe(12_000);
    expect(bl.data.lines[0].unitPrice).toBe(80_000);

    // deliver 5 of 12
    const draft = bl.data;
    const lines = draft.lines.map((l: any) => ({ ...l, quantity: 5_000 }));
    const saved = await admin.put(`/sales/documents/${draft.id}`, { ...draft, lines });
    expect(saved.status).toBe(200);
    expect((await admin.post(`/sales/documents/${draft.id}/validate`)).status).toBe(200);

    const q = await admin.get(`/sales/documents/${quote.id}`);
    expect(q.data.lines[0].transformed.delivery).toBe(5_000);
    const list = await admin.get("/sales/documents?type=quote");
    const row = list.data.items.find((d: any) => d.id === quote.id);
    expect(row.derivedCount).toBe(1);
    expect(row.pendingLines).toBe(1);

    const rest = await admin.post("/sales/documents/convert", { type: "delivery", sourceIds: [quote.id] });
    expect(rest.data.lines[0].quantity).toBe(7_000);
  });

  it("refuses to carry more than what is left on the source line", async () => {
    const list = await admin.get("/sales/documents?type=delivery&status=draft");
    const draft = (await admin.get(`/sales/documents/${list.data.items[0].id}`)).data;
    const res = await admin.put(`/sales/documents/${draft.id}`, { ...draft, lines: draft.lines.map((l: any) => ({ ...l, quantity: 8_000 })) });
    expect(res.status).toBe(422);
    expect(Object.keys(res.data.error.fields ?? {})).toContain("lines.0.quantity");
  });

  it("does not convert a fully transformed document twice", async () => {
    const list = await admin.get("/sales/documents?type=delivery&status=draft");
    expect((await admin.post(`/sales/documents/${list.data.items[0].id}/validate`)).status).toBe(200);
    const again = await admin.post("/sales/documents/convert", { type: "delivery", sourceIds: [quote.id] });
    expect(again.status).toBe(409);
  });

  it("blocks cancelling a document that has active derived documents", async () => {
    const res = await admin.post(`/sales/documents/${quote.id}/cancel`, { reason: "test" });
    expect(res.status).toBe(409);
  });

  it("adds the 1.000 DT fiscal stamp on invoices", async () => {
    const deliveries = await admin.get("/sales/documents?type=delivery&status=validated");
    const mine = deliveries.data.items.filter((d: any) => d.customerCode === "C0002").map((d: any) => d.id);
    const inv = await admin.post("/sales/documents/convert", { type: "invoice", sourceIds: mine });
    expect(inv.status).toBe(201);
    expect(inv.data.stamp).toBe(1_000);
    expect(inv.data.total).toBe(inv.data.net + inv.data.fodec + inv.data.tax + 1_000);
  });
});

describe("permissions", () => {
  let commercial: Client;

  beforeAll(async () => {
    const roles = (await admin.get("/core/roles")).data;
    const role = (roles.items ?? roles).find((r: any) => r.name === "Commercial");
    const res = await admin.post("/core/users", { username: "sami", name: "Sami", roleIds: [role.id], password: "sami-pass-123" });
    expect(res.status).toBe(201);
    commercial = await session("sami", "sami-pass-123");
  });

  it("hides purchase costs and suppliers without products.costs.view", async () => {
    const list = (await commercial.get("/products/items?q=perceuse")).data.items;
    const p = (await commercial.get(`/products/items/${list[0].id}`)).data;
    expect(p.suppliers).toBeUndefined();
    expect(JSON.stringify(p)).not.toMatch(/purchasePrice/);
  });

  it("re-resolves prices sent by a user without price override", async () => {
    const drill = await variantId("PERC-GSB13");
    const fair = (await admin.get(`/products/variants/${drill.variantId}/price?qty=1000`)).data;
    const res = await commercial.post("/sales/documents", {
      type: "quote", customerId: await customerId("C0003"), date: "2026-03-11",
      lines: [{ variantId: drill.variantId, quantity: 1_000, unitPrice: 1, discountBp: 9_000, taxBp: 0, fodec: false }],
    });
    expect(res.status).toBe(201);
    expect(res.data.lines[0].unitPrice).toBe(fair.ht);
    expect(res.data.lines[0].discountBp).toBe(0);
    expect(res.data.lines[0].taxBp).toBe(1900);
  });

  it("resolves the prices of several lines in another price list at once", async () => {
    const drill = await variantId("PERC-GSB13");
    const hammer = await variantId("MART-500");
    const lists = (await admin.get("/products/options")).data.priceLists as { id: number; code: string }[];
    const gros = lists.find((l) => l.code === "GRO")!.id;
    const items = [{ variantId: drill.variantId, qty: 1_000 }, { variantId: hammer.variantId, qty: 5_000 }];
    const res = await commercial.post("/products/prices/resolve", { priceListId: gros, items });
    expect(res.status).toBe(200);
    const one = async (v: number, q: number) => (await admin.get(`/products/variants/${v}/price?priceListId=${gros}&qty=${q}`)).data.ht;
    expect(res.data).toEqual([
      { variantId: drill.variantId, qty: 1_000, regularHt: null, exactTtc: null, taxBp: 1900, ht: await one(drill.variantId, 1_000) },
      { variantId: hammer.variantId, qty: 5_000, regularHt: null, exactTtc: null, taxBp: 1900, ht: await one(hammer.variantId, 5_000) },
    ]);
    // the wholesale list (cost + 25 %) differs from the retail one
    expect(res.data[0].ht).not.toBe((await admin.get(`/products/variants/${drill.variantId}/price?qty=1000`)).data.ht);
  });

  it("gives the article of document lines", async () => {
    const drill = await variantId("PERC-GSB13");
    const service = await variantId("SRV-POSE");
    const r = await admin.get(`/products/variants/refs?ids=${drill.variantId},${service.variantId},abc,999999`);
    expect(r.status).toBe(200);
    expect(r.data).toHaveLength(2);
    expect(r.data).toContainEqual({ variantId: drill.variantId, productId: drill.productId, type: "stock" });
    expect(r.data).toContainEqual({ variantId: service.variantId, productId: service.productId, type: "service" });
    expect((await admin.get("/products/variants/refs")).data).toEqual([]);
  });

  it("refuses cost prices without products.costs.view", async () => {
    const drill = await variantId("PERC-GSB13");
    expect((await commercial.post("/products/costs", { variantIds: [drill.variantId] })).status).toBe(403);
  });

  it("forbids document types outside the role", async () => {
    const res = await commercial.post("/sales/documents", { type: "invoice", customerId: await customerId("C0003"), date: "2026-03-11", lines: [] });
    expect(res.status).toBe(403);
  });
});

describe("default roles", () => {
  it("lets the accountant open the invoices they may read, and nothing of the catalogue", async () => {
    const role = (await admin.get("/core/roles")).data;
    const id = (role.items ?? role).find((r: any) => r.name === "Comptable").id;
    await admin.post("/core/users", { username: "sonia", name: "Sonia", roleIds: [id], password: "sonia-pass-123" });
    const sonia = await session("sonia", "sonia-pass-123");
    const options = await sonia.get("/products/options");
    expect(options.status).toBe(200);
    expect(options.data.taxRates.length).toBeGreaterThan(0);
    expect(options.data.suppliers).toEqual([]); // needs the cost permission
    expect((await sonia.get("/products/items")).status).toBe(403);
    await admin.post("/core/roles", { name: "Sans documents", permissions: ["core.audit.view"] });
    const none = (await admin.get("/core/roles")).data;
    await admin.post("/core/users", { username: "vide", name: "Vide", roleIds: [(none.items ?? none).find((r: any) => r.name === "Sans documents").id], password: "vide-pass-1234" });
    expect((await (await session("vide", "vide-pass-1234")).get("/products/options")).status).toBe(403);
  });
});

/** Order, BL / réception and invoice in every order: each unit moves once. */
describe("stock along a chain", () => {
  let supplier: number;
  let customer: number;
  let n = 0;
  const article = async (stock: number) => {
    const sku = `CHAINE-${++n}`;
    const p = await admin.post("/products/items", { sku, name: sku, type: "stock", variants: [{ sku }], suppliers: [{ supplierId: supplier, purchasePrice: 50_000, isPreferred: true }] });
    expect(p.status, JSON.stringify(p.data)).toBe(201);
    const id = p.data.variants[0].id as number;
    if (stock) {
      const wh = (await admin.get("/stock/warehouses/options")).data.find((w: any) => w.isDefault).id;
      const op = await admin.post("/stock/operations", { type: "adjustment", date: "2026-04-01", warehouseId: wh, lines: [{ variantId: id, quantity: stock * 1000 }] });
      expect((await admin.post(`/stock/operations/${op.data.id}/validate`)).status).toBe(200);
    }
    const level = async () => {
      const r = (await admin.get(`/stock/levels?q=${sku}`)).data.items.find((i: any) => i.sku === sku);
      return { onHand: (r?.onHand ?? 0) / 1000, reserved: (r?.reserved ?? 0) / 1000, cost: r?.unitCost };
    };
    return { id, sku, level, stock: async () => (await level()).onHand };
  };
  const chain = (module: "sales" | "purchases") => {
    const url = `/${module}/documents`;
    const ok = (r: { status: number; data: any }) => {
      expect(r.status, JSON.stringify(r.data)).toBeLessThan(300);
      return r.data;
    };
    const ref = () => (module === "purchases" ? { supplierReference: `REF-${++n}` } : {});
    const validate = async (id: number) => ok(await admin.post(`${url}/${id}/validate`));
    return {
      order: async (variantId: number, qty: number) => {
        const party = module === "sales" ? { customerId: customer } : { supplierId: supplier };
        const d = ok(await admin.post(url, { type: "order", ...party, ...ref(), date: "2026-04-02", lines: [{ variantId, quantity: qty * 1000, unitPrice: 50_000, discountBp: 0, taxBp: 1900, fodec: false }] }));
        return validate(d.id);
      },
      next: async (from: { id: number }, type: string, qty?: number, unitPrice?: number) => {
        const d = ok(await admin.post(`${url}/convert`, { type, sourceIds: [from.id] }));
        const lines = d.lines.map((l: any) => ({ ...l, quantity: qty ? qty * 1000 : l.quantity, unitPrice: unitPrice ?? l.unitPrice }));
        ok(await admin.put(`${url}/${d.id}`, { ...d, ...ref(), lines }));
        return validate(d.id);
      },
      cancel: async (d: { id: number }) => ok(await admin.post(`${url}/${d.id}/cancel`, { reason: "test" })),
    };
  };
  const sales = chain("sales");
  const purchases = chain("purchases");

  beforeAll(async () => {
    supplier = (await admin.get("/products/suppliers?q=F001")).data.items[0].id;
    customer = await customerId("C0003");
  });

  it("takes a partial delivery out once when it is invoiced from the BL", async () => {
    const a = await article(20);
    const order = await sales.order(a.id, 10);
    const bl = await sales.next(order, "delivery", 4);
    expect(await a.level()).toMatchObject({ onHand: 16, reserved: 6 });
    await sales.next(bl, "invoice");
    expect(await a.level()).toMatchObject({ onHand: 16, reserved: 6 });
    const rest = await sales.next(order, "delivery");
    expect(await a.level()).toMatchObject({ onHand: 10, reserved: 0 });
    await sales.next(rest, "invoice");
    expect(await a.stock()).toBe(10);
  });

  it("takes a partial delivery out once when it is invoiced from the order", async () => {
    const a = await article(20);
    const order = await sales.order(a.id, 10);
    await sales.next(order, "delivery", 4);
    await sales.next(order, "invoice", 4);
    expect(await a.level()).toMatchObject({ onHand: 16, reserved: 6 });
    await sales.next(order, "invoice", 6); // everything invoiced, ahead of the delivery
    expect(await a.level()).toMatchObject({ onHand: 10, reserved: 0 });
    await sales.next(order, "delivery", 6);
    expect(await a.stock()).toBe(10);
  });

  it("keeps delivered goods out when the invoice made before the BL is cancelled", async () => {
    const a = await article(20);
    const order = await sales.order(a.id, 10);
    const invoice = await sales.next(order, "invoice");
    const bl = await sales.next(order, "delivery", 7);
    expect(await a.stock()).toBe(10);
    await sales.cancel(invoice);
    expect(await a.stock()).toBe(13); // the 7 delivered stay out, the 3 others come back
    const moves = (await admin.get(`/stock/movements?q=${a.sku}`)).data.items.filter((m: any) => m.reference === bl.number);
    expect(moves.map((m: any) => m.quantity)).toEqual([-7_000]);
    await sales.cancel(bl);
    expect(await a.stock()).toBe(20);
  });

  it("puts goods back when their BL is cancelled, and takes them out again with the next one", async () => {
    const a = await article(20);
    const order = await sales.order(a.id, 10);
    const bl = await sales.next(order, "delivery", 4);
    await sales.next(order, "invoice");
    expect(await a.stock()).toBe(10);
    await sales.cancel(bl);
    expect(await a.stock()).toBe(14);
    await sales.next(order, "delivery", 4);
    expect(await a.stock()).toBe(10);
  });

  it("brings a partial receipt in once, whichever way it is invoiced, and keeps the average cost", async () => {
    for (const fromReceipt of [true, false]) {
      const a = await article(0);
      const order = await purchases.order(a.id, 10);
      const receipt = await purchases.next(order, "receipt", 4);
      await purchases.next(fromReceipt ? receipt : order, "invoice", 4);
      expect(await a.level()).toMatchObject({ onHand: 4, cost: 50_000 });
      await purchases.next(order, "receipt", 6, 60_000);
      expect(await a.level()).toMatchObject({ onHand: 10, cost: 56_000 });
    }
  });

  it("keeps received goods in when the supplier invoice made before the receipt is cancelled", async () => {
    const a = await article(0);
    const order = await purchases.order(a.id, 10);
    const invoice = await purchases.next(order, "invoice", undefined, 70_000);
    await purchases.next(order, "receipt");
    expect(await a.level()).toMatchObject({ onHand: 10, cost: 70_000 });
    // sold meanwhile: cancelling the invoice must not be refused for goods that stay
    await sales.next(await sales.order(a.id, 10), "delivery");
    await purchases.cancel(invoice);
    expect(await a.level()).toMatchObject({ onHand: 0, cost: 50_000 }); // the receipt's own price
  });
});

describe("stock", () => {
  let main: number;
  let shop: number;
  let hammer: { variantId: number; productId: number };

  /** Quantity of an article in a warehouse (or all warehouses). */
  const onHand = async (sku: string, warehouseId?: number) => {
    const r = await admin.get(`/stock/levels?q=${sku}${warehouseId ? `&warehouseId=${warehouseId}` : ""}`);
    const row = r.data.items.find((i: any) => i.sku === sku);
    return { onHand: row?.onHand ?? 0, reserved: row?.reserved ?? 0, available: row?.available ?? 0 };
  };
  const doc = async (type: string, customer: string, lines: { variantId: number; quantity: number }[], ext?: unknown, reference: string | null = null) => {
    const res = await admin.post("/sales/documents", {
      type, customerId: await customerId(customer), date: "2026-04-01", ext, reference,
      lines: lines.map((l) => ({ ...l, unitPrice: 10_000, discountBp: 0, taxBp: 1900, fodec: false })),
    });
    expect(res.status).toBe(201);
    return res.data;
  };
  const validate = async (id: number) => {
    const r = await admin.post(`/sales/documents/${id}/validate`);
    expect(r.status, JSON.stringify(r.data)).toBe(200);
    return r.data;
  };
  const convert = async (id: number, type: string) => {
    const r = await admin.post("/sales/documents/convert", { type, sourceIds: [id] });
    expect(r.status, JSON.stringify(r.data)).toBe(201);
    return r.data;
  };

  beforeAll(async () => {
    const whs = (await admin.get("/stock/warehouses/options")).data;
    main = whs.find((w: any) => w.isDefault).id;
    shop = whs.find((w: any) => w.code === "SOUS").id;
    hammer = await variantId("MART-500");
  });

  it("has demo stock in the default warehouse", async () => {
    expect((await onHand("PERC-GSB13", main)).onHand).toBeGreaterThan(0);
  });

  it("shows the warehouse's stock in product lookup", async () => {
    const r = await admin.get(`/products/lookup?q=MART-500&warehouseId=${main}`);
    expect(r.data.items[0].stock.onHand).toBe((await onHand("MART-500", main)).onHand);
    const service = await admin.get("/products/lookup?q=SRV-POSE");
    expect(service.data.items[0].stock).toBeNull();
  });

  it("takes goods out on delivery once, and puts them back when it is cancelled", async () => {
    const before = (await onHand("MART-500", main)).onHand;
    const quote = await validate((await doc("quote", "C0003", [{ variantId: hammer.variantId, quantity: 3_000 }])).id);
    const bl = await validate((await convert(quote.id, "delivery")).id);
    expect((await onHand("MART-500", main)).onHand).toBe(before - 3_000);

    const inv = await validate((await convert(bl.id, "invoice")).id);
    expect((await onHand("MART-500", main)).onHand).toBe(before - 3_000); // already out with the BL

    expect((await admin.post(`/sales/documents/${inv.id}/cancel`, { reason: "test" })).status).toBe(200);
    expect((await admin.post(`/sales/documents/${bl.id}/cancel`, { reason: "test" })).status).toBe(200);
    expect((await onHand("MART-500", main)).onHand).toBe(before);
  });

  it("reserves ordered quantities and moves stock once whether invoiced or delivered first", async () => {
    const before = await onHand("MART-500", main);
    const order = await validate((await doc("order", "C0003", [{ variantId: hammer.variantId, quantity: 4_000 }])).id);
    const reserved = await onHand("MART-500", main);
    expect(reserved.reserved).toBe(before.reserved + 4_000);
    expect(reserved.available).toBe(before.onHand - before.reserved - 4_000);

    await validate((await convert(order.id, "invoice")).id); // direct invoice: goods leave now
    const afterInvoice = await onHand("MART-500", main);
    expect(afterInvoice.onHand).toBe(before.onHand - 4_000);
    expect(afterInvoice.reserved).toBe(before.reserved);

    await validate((await convert(order.id, "delivery")).id); // the BL of the same order moves nothing more
    expect((await onHand("MART-500", main)).onHand).toBe(before.onHand - 4_000);
  });

  it("returns goods on credit notes unless restocking is unticked", async () => {
    const before = (await onHand("MART-500", main)).onHand;
    await validate((await doc("credit_note", "C0003", [{ variantId: hammer.variantId, quantity: 2_000 }], {}, "FA-2019-1")).id);
    expect((await onHand("MART-500", main)).onHand).toBe(before + 2_000);
    await validate((await doc("credit_note", "C0003", [{ variantId: hammer.variantId, quantity: 2_000 }], { stock: { restock: false } }, "FA-2019-1")).id);
    expect((await onHand("MART-500", main)).onHand).toBe(before + 2_000);
  });

  it("uses the warehouse chosen on the document", async () => {
    const before = (await onHand("MART-500", shop)).onHand;
    await validate((await doc("delivery", "C0003", [{ variantId: hammer.variantId, quantity: 1_000 }], { stock: { warehouseId: shop } })).id);
    expect((await onHand("MART-500", shop)).onHand).toBe(before - 1_000);
  });

  it("transfers between warehouses", async () => {
    const a = (await onHand("MART-500", main)).onHand;
    const b = (await onHand("MART-500", shop)).onHand;
    const op = await admin.post("/stock/operations", { type: "transfer", date: "2026-04-02", warehouseId: main, targetWarehouseId: shop, lines: [{ variantId: hammer.variantId, quantity: 3_000 }] });
    expect(op.status).toBe(201);
    const v = await admin.post(`/stock/operations/${op.data.id}/validate`);
    expect(v.data.number).toMatch(/^TR26-\d{5}$/);
    expect((await onHand("MART-500", main)).onHand).toBe(a - 3_000);
    expect((await onHand("MART-500", shop)).onHand).toBe(b + 3_000);
    const same = await admin.post("/stock/operations", { type: "transfer", date: "2026-04-02", warehouseId: main, targetWarehouseId: main, lines: [] });
    expect(same.status).toBe(422);
  });

  it("sets counted quantities and zeroes uncounted items on a full inventory", async () => {
    const before = await admin.get(`/stock/levels?warehouseId=${shop}&filter=instock`);
    expect(before.data.total).toBeGreaterThan(1);
    const op = await admin.post("/stock/operations", {
      type: "count", date: "2026-04-03", warehouseId: shop, fullCount: true,
      lines: [{ variantId: hammer.variantId, quantity: 2_000 }, { variantId: hammer.variantId, quantity: 3_000 }], // scanned twice
    });
    expect(op.data.lines).toHaveLength(1);
    expect(op.data.lines[0].quantity).toBe(5_000);
    const v = await admin.post(`/stock/operations/${op.data.id}/validate`);
    expect(v.status).toBe(200);
    expect(v.data.lines.length).toBe(before.data.total + (before.data.items.some((i: any) => i.sku === "MART-500") ? 0 : 1));
    expect((await onHand("MART-500", shop)).onHand).toBe(5_000);
    const after = await admin.get(`/stock/levels?warehouseId=${shop}&filter=instock`);
    expect(after.data.items.map((i: any) => i.sku)).toEqual(["MART-500"]);
  });

  it("refuses to take out more than the stock, unless the user may override", async () => {
    const role = await admin.post("/core/roles", { name: "Livreur", permissions: ["sales.delivery.view", "sales.delivery.edit", "sales.delivery.validate"] });
    await admin.post("/core/users", { username: "livreur", name: "Livreur", roleIds: [role.data.id], password: "livreur-pass-1" });
    const driver = await session("livreur", "livreur-pass-1");
    const have = (await onHand("MART-500", main)).onHand;
    const bl = await doc("delivery", "C0003", [{ variantId: hammer.variantId, quantity: have + 1_000 }]);
    const check = await driver.get(`/sales/documents/${bl.id}/check`);
    expect(check.data.issues.map((i: any) => i.level)).toContain("block");
    const r = await driver.post(`/sales/documents/${bl.id}/validate`);
    expect(r.status).toBe(409);
    expect(r.data.error.message).toMatch(/Stock insuffisant/);
    expect((await admin.get(`/sales/documents/${bl.id}`)).data.status).toBe("draft"); // rolled back, no number used
    expect((await onHand("MART-500", main)).onHand).toBe(have);

    // the administrator is warned, and may go on
    expect((await admin.get(`/sales/documents/${bl.id}/check`)).data.issues).toContainEqual({ level: "warn", message: expect.stringMatching(/Stock insuffisant/) });
    expect((await onHand("MART-500", main)).onHand).toBe(have); // checking changes nothing
    await validate(bl.id);
    expect((await onHand("MART-500", main)).onHand).toBe(-1_000);
    expect((await admin.post(`/sales/documents/${bl.id}/cancel`, { reason: "test" })).status).toBe(200);
  });

  it("keeps the ledger: every change is a movement with a running balance", async () => {
    const r = await admin.get(`/stock/movements?variantId=${hammer.variantId}&warehouseId=${main}&pageSize=500`);
    const latest = r.data.items[0];
    expect(latest.balance).toBe((await onHand("MART-500", main)).onHand);
    const sum = r.data.items.reduce((s: number, m: any) => s + m.quantity, 0);
    expect(sum).toBe(latest.balance);
  });
});

describe("purchases", () => {
  let f1: number;
  let main: number;
  let hammer: number;

  const level = async (sku: string) => {
    const r = await admin.get(`/stock/levels?q=${sku}&warehouseId=${main}`);
    return r.data.items.find((i: any) => i.sku === sku) as { onHand: number; unitCost: number };
  };
  /** The CMP is company-wide: it weighs the quantity held in every warehouse. */
  const totalOnHand = async (sku: string) => {
    const whs = (await admin.get("/stock/warehouses")).data.items as { id: number }[];
    let sum = 0;
    for (const w of whs) sum += (await admin.get(`/stock/levels?q=${sku}&warehouseId=${w.id}`)).data.items.find((i: any) => i.sku === sku)?.onHand ?? 0;
    return sum;
  };
  const supplierId = async (code: string) => (await admin.get(`/products/suppliers?q=${code}`)).data.items.find((s: any) => s.code === code).id;
  const validate = async (id: number) => {
    const r = await admin.post(`/purchases/documents/${id}/validate`);
    expect(r.status, JSON.stringify(r.data)).toBe(200);
    return r.data;
  };
  const convert = async (id: number, type: string) => {
    const r = await admin.post("/purchases/documents/convert", { type, sourceIds: [id] });
    expect(r.status, JSON.stringify(r.data)).toBe(201);
    return r.data;
  };

  beforeAll(async () => {
    f1 = await supplierId("F001");
    main = (await admin.get("/stock/warehouses/options")).data.find((w: any) => w.isDefault).id;
    hammer = (await variantId("MART-500")).variantId;
  });

  it("lists suppliers for the purchase document picker (accent-insensitive)", async () => {
    const r = await admin.get("/purchases/suppliers?q=medit");
    expect(r.status).toBe(200);
    expect(r.data.items.map((s: any) => s.code)).toEqual(["F001"]);
    expect((await admin.get(`/purchases/suppliers/${f1}`)).data).toMatchObject({ code: "F001", paymentTermsDays: expect.any(Number) });
  });

  it("offers the supplier's price and reference during line entry", async () => {
    const r = await admin.get(`/products/lookup?q=MART-500&supplierId=${f1}`);
    expect(r.data.items[0].purchase).toMatchObject({ unitPrice: 18_500, supplierSku: "STN-51-052" });
  });

  it("orders, receives partially at a new price, and updates CMP and supplier price", async () => {
    const before = await level("MART-500");
    const totalBefore = await totalOnHand("MART-500");
    const order = await admin.post("/purchases/documents", {
      type: "order", supplierId: f1, date: "2026-05-02",
      lines: [{ variantId: hammer, quantity: 10_000, unitPrice: 20_000, discountBp: 0, taxBp: 1900, fodec: false }],
    });
    expect(order.status).toBe(201);
    expect(order.data.lines[0].supplierSku).toBe("STN-51-052");
    const v = await validate(order.data.id);
    expect(v.number).toMatch(/^CF26-\d{5}$/);
    expect((await level("MART-500")).onHand).toBe(before.onHand); // an order moves nothing

    const draft = await convert(order.data.id, "receipt");
    await admin.put(`/purchases/documents/${draft.id}`, { ...draft, lines: draft.lines.map((l: any) => ({ ...l, quantity: 4_000 })) });
    const rec = await validate(draft.id);
    expect(rec.number).toMatch(new RegExp(`^BR${String(new Date().getFullYear()).slice(2)}-`));
    expect(rec.pricesUpdated).toBe(1);
    const after = await level("MART-500");
    expect(after.onHand).toBe(before.onHand + 4_000);
    const onHand = Math.max(0, totalBefore);
    expect(after.unitCost).toBe(Math.round((onHand * before.unitCost + 4_000 * 20_000) / (onHand + 4_000)));
    expect((await admin.get(`/products/lookup?q=MART-500&supplierId=${f1}`)).data.items[0].purchase.unitPrice).toBe(20_000);

    // invoiced straight from the order: only the 6 not yet received come in
    const inv = await convert(order.data.id, "invoice");
    expect(inv.lines[0].quantity).toBe(10_000);
    expect((await admin.post(`/purchases/documents/${inv.id}/validate`)).status).toBe(422); // supplier's invoice number required
    await admin.put(`/purchases/documents/${inv.id}`, { ...inv, supplierReference: "FAC-9981" });
    const invoice = await validate(inv.id);
    expect(invoice.stamp).toBe(1_000);
    expect((await level("MART-500")).onHand).toBe(before.onHand + 10_000);

    // the second delivery of the same order brings nothing more into stock
    await validate((await convert(order.data.id, "receipt")).id);
    expect((await level("MART-500")).onHand).toBe(before.onHand + 10_000);

    // a receipt with no document derived from it can be cancelled: its 4 units go back out
    const cancel = await admin.post(`/purchases/documents/${draft.id}/cancel`, { reason: "erreur" });
    expect(cancel.status).toBe(200);
    expect((await level("MART-500")).onHand).toBe(before.onHand + 6_000);
  });

  it("gives cost prices: the CMP when stock knows it, else the supplier's net price", async () => {
    const created = await admin.post("/products/items", {
      sku: "TEST-COST", name: "Article de test coût", type: "stock",
      variants: [{ sku: "TEST-COST" }],
      suppliers: [{ supplierId: f1, purchasePrice: 50_000, discountBp: 1_000, isPreferred: true }],
    });
    expect(created.status, JSON.stringify(created.data)).toBe(201);
    const fresh = created.data.variants[0].id;
    const service = (await variantId("SRV-POSE")).variantId;

    const r = await admin.post("/products/costs", { variantIds: [hammer, fresh, service] });
    expect(r.status).toBe(200);
    const byId = new Map(r.data.map((c: any) => [c.variantId, c]));
    expect(byId.get(hammer)).toEqual({ variantId: hammer, cost: (await level("MART-500")).unitCost, source: "cmp" });
    expect(byId.get(fresh)).toEqual({ variantId: fresh, cost: 45_000, source: "supplier" }); // 50,000 − 10 %
    expect(byId.has(service)).toBe(false); // no supplier, no stock: unknown

    // the product sheet carries the CMP next to the supplier cost
    const sheet = (await admin.get(`/products/items/${(await variantId("MART-500")).productId}`)).data;
    expect(sheet.variants[0].avgCost).toBe((await level("MART-500")).unitCost);
    expect(created.data.variants[0].avgCost).toBeNull();
  });

  it("sends goods back on a supplier credit note", async () => {
    const before = (await level("MART-500")).onHand;
    const cn = await admin.post("/purchases/documents", {
      type: "credit_note", supplierId: f1, date: "2026-05-03",
      lines: [{ variantId: hammer, quantity: 2_000, unitPrice: 20_000, discountBp: 0, taxBp: 1900, fodec: false }],
    });
    await validate(cn.data.id);
    expect((await level("MART-500")).onHand).toBe(before - 2_000);
    const r = await admin.get(`/stock/movements?variantId=${hammer}&kind=purchase_return`);
    expect(r.data.items[0].reference).toMatch(/^AF26-/);
  });

  it("drafts purchase orders for articles below their threshold", async () => {
    const paint = (await variantId("PEINT-ACR-BLA")).variantId;
    const cur = (await level("PEINT-ACR-BLA")).onHand;
    await admin.put("/stock/levels/min", { variantId: paint, warehouseId: main, minQty: cur + 30_000 });
    // asked for by name: the demo data has it on a draft order
    const missing = async () => (await admin.get(`/purchases/needs?warehouseId=${main}&variantIds=${paint}`)).data.items[0];
    const { offers: [best], ...need } = await missing();
    const r = await admin.post("/purchases/orders", { date: "2026-05-04", ext: { stock: { warehouseId: main } }, lines: [{ ...need, supplierId: best.supplierId, unitPrice: best.unitPrice, discountBp: best.discountBp }] });
    expect(r.status, JSON.stringify(r.data)).toBe(201);
    const order = (await admin.get(`/purchases/documents/${r.data.created[0].id}`)).data;
    expect(order.status).toBe("draft");
    expect(order.supplier.code).toBe("F003");
    expect(order.lines[0]).toMatchObject({ variantId: paint, quantity: 30_000, supplierSku: "AST-MAT10" });

    // once that order is validated the article is no longer short
    await validate(order.id);
    expect(await missing()).toMatchObject({ quantity: best.minQty, ordered: true });
  });

  describe("a list for several suppliers", () => {
    const line = (variantId: number, supplierId: number, p = {}) => ({ variantId, supplierId, quantity: 2_000, unitPrice: 10_000, discountBp: 0, taxBp: 1900, fodec: false, ...p });
    const article = async (sku: string, suppliers: object[]) => {
      const r = await admin.post("/products/items", { sku, name: `Article ${sku}`, type: "stock", variants: [{ sku }], suppliers });
      expect(r.status, JSON.stringify(r.data)).toBe(201);
      return r.data.variants[0].id as number;
    };
    const offers = async (sku: string) => (await admin.get(`/products/lookup?q=${sku}&offers=1`)).data.items[0].offers;
    let f2: number, f3: number, cheap: number, starred: number, unknown: number;

    it("gives the offers of each article: preferred first, then the cheapest after discount", async () => {
      const all = (await admin.get("/purchases/suppliers?pageSize=50")).data.items;
      f2 = all.find((s: any) => s.code === "F002").id;
      f3 = all.find((s: any) => s.code === "F003").id;
      cheap = await article("LIST-CHEAP", [{ supplierId: f1, purchasePrice: 9_500 }, { supplierId: f2, purchasePrice: 10_000, discountBp: 1_000 }, { supplierId: f3, purchasePrice: 0 }]);
      starred = await article("LIST-STAR", [{ supplierId: f1, purchasePrice: 5_000 }, { supplierId: f3, purchasePrice: 7_000, isPreferred: true }]);
      unknown = await article("LIST-NEW", []);
      expect((await offers("LIST-CHEAP")).map((o: any) => o.supplierId)).toEqual([f2, f1, f3]);
      expect((await offers("LIST-STAR")).map((o: any) => o.supplierId)).toEqual([f3, f1]);
      expect(await offers("LIST-NEW")).toEqual([]);
      expect((await admin.get("/products/lookup?q=LIST-STAR")).data.items[0]).not.toHaveProperty("offers");
    });

    it("leaves out suppliers that are inactive", async () => {
      const code = "F-OFF";
      const s = await admin.post("/products/suppliers", { code, name: "Fermé", isActive: false });
      expect(s.status).toBe(201);
      await article("LIST-OFF", [{ supplierId: s.data.id, purchasePrice: 1_000, isPreferred: true }, { supplierId: f1, purchasePrice: 2_000 }]);
      expect((await offers("LIST-OFF")).map((o: any) => o.supplierId)).toEqual([f1]);
    });

    it("makes one draft per supplier, with the same date, notes and warehouse", async () => {
      const r = await admin.post("/purchases/orders", {
        date: "2026-05-04", dueDate: "2026-05-10", notes: "Livrer le matin", ext: { stock: { warehouseId: main } },
        lines: [line(cheap, f2), line(starred, f3, { unitPrice: 7_000 }), line(unknown, f2, { unitPrice: 0 })],
      });
      expect(r.status, JSON.stringify(r.data)).toBe(201);
      expect(r.data.created.map((c: any) => c.lines)).toEqual([2, 1]);
      const docs = await Promise.all(r.data.created.map(async (c: any) => (await admin.get(`/purchases/documents/${c.id}`)).data));
      expect(docs.map((d) => d.supplierId)).toEqual([f2, f3]);
      for (const d of docs) expect(d).toMatchObject({ type: "order", status: "draft", number: null, date: "2026-05-04", dueDate: "2026-05-10", notes: "Livrer le matin", stamp: 0, ext: { stock: { warehouseId: main } } });
      expect(docs[0].lines.map((l: any) => l.variantId)).toEqual([cheap, unknown]);
      expect(docs[1]).toMatchObject({ net: 14_000 });
    });

    it("makes all the orders or none", async () => {
      const count = async () => (await admin.get("/purchases/documents?type=order")).data.total;
      const before = await count();
      expect(before).toBeGreaterThan(0);
      expect((await admin.post("/purchases/orders", { date: "2026-05-04", lines: [line(cheap, f2), line(starred, 999_999)] })).status).toBe(422);
      expect((await admin.post("/purchases/orders", { date: "2026-05-04", lines: [] })).status).toBe(422);
      expect((await admin.post("/purchases/orders", { date: "2026-05-04", lines: [line(cheap, f2, { quantity: 0 })] })).data.error.fields).toHaveProperty(["lines.0.quantity"]);
      expect(await count()).toBe(before);
    });

    it("lists what is below its threshold, article without a supplier included", async () => {
      for (const d of (await admin.get("/purchases/documents?type=order&status=draft&pageSize=100")).data.items) await admin.del(`/purchases/documents/${d.id}`);
      for (const variantId of [cheap, unknown]) await admin.put("/stock/levels/min", { variantId, warehouseId: main, minQty: 5_000 });
      const items = (await admin.get(`/purchases/needs?warehouseId=${main}`)).data.items;
      expect(items.find((n: any) => n.variantId === cheap)).toMatchObject({ quantity: 5_000, sku: "LIST-CHEAP" });
      expect(items.find((n: any) => n.variantId === unknown)).toMatchObject({ offers: [] });
      const r = (await admin.post("/purchases/orders", { date: "2026-05-04", ext: { stock: { warehouseId: main } }, lines: [line(cheap, f2, { quantity: 5_000 })] })).data;
      // on a draft now: proposing it again would order it twice
      const left = (await admin.get(`/purchases/needs?warehouseId=${main}`)).data.items.map((n: any) => n.variantId);
      expect(left).not.toContain(cheap);
      expect(left).toContain(unknown);
      expect(r.created).toHaveLength(1);
    });

    it("gives the lines of the articles ticked in the stock, whatever their threshold, and says which are already ordered", async () => {
      const items = (await admin.get(`/purchases/needs?warehouseId=${main}&variantIds=${[cheap, starred, unknown]}`)).data.items;
      const of = (id: number) => items.find((n: any) => n.variantId === id);
      expect(items).toHaveLength(3);
      expect(of(cheap)).toMatchObject({ quantity: 5_000, ordered: true }); // on a draft order
      expect(of(starred)).toMatchObject({ quantity: 1_000, ordered: false }); // no threshold: one
      expect(of(unknown)).toMatchObject({ quantity: 5_000, ordered: false, offers: [] });
      expect((await admin.get(`/purchases/needs?warehouseId=${main}&variantIds=`)).data.items).toEqual([]);
    });
  });

  it("is closed to roles without purchase rights", async () => {
    const roles = (await admin.get("/core/roles")).data;
    const role = (roles.items ?? roles).find((r: any) => r.name === "Commercial");
    await admin.post("/core/users", { username: "nadia", name: "Nadia", roleIds: [role.id], password: "nadia-pass-123" });
    const nadia = await session("nadia", "nadia-pass-123");
    expect((await nadia.get("/purchases/documents")).status).toBe(403);
    expect((await nadia.get("/purchases/needs")).status).toBe(403);
    expect((await nadia.post("/purchases/orders", {})).status).toBe(403);
    expect((await nadia.get("/products/lookup?q=MART-500&offers=1")).data.items[0]).not.toHaveProperty("offers");
    expect((await nadia.get(`/products/lookup?q=MART-500&supplierId=${f1}`)).data.items[0].purchase).toBeUndefined();
  });
});

describe("payments", () => {
  let ali: number;
  let paint: number;
  const invoice = async (customer: number, qty: number, extra: Record<string, unknown> = {}) => {
    const d = await admin.post("/sales/documents", {
      type: "invoice", customerId: customer, date: "2026-06-01", dueDate: "2026-06-30", ...extra,
      lines: [{ variantId: paint, quantity: qty * 1000, unitPrice: 100_000, discountBp: 0, taxBp: 1900, fodec: false }],
    });
    expect(d.status, JSON.stringify(d.data)).toBe(201);
    const v = await admin.post(`/sales/documents/${d.data.id}/validate`);
    expect(v.status, JSON.stringify(v.data)).toBe(200);
    return v.data as { id: number; total: number; number: string };
  };
  const pay = (body: Record<string, unknown>) =>
    admin.post("/payments/payments", { partyKind: "customer", direction: "in", date: "2026-06-10", method: "cash", ...body });
  const settlement = async (id: number, module = "sales") => (await admin.get(`/payments/documents/${module}/${id}`)).data;

  beforeAll(async () => {
    ali = await customerId("C0003");
    paint = (await variantId("PEINT-ACR-BLA")).variantId;
  });

  it("settles an invoice partly, shows it in the list and refuses to over-allocate", async () => {
    const inv = await invoice(ali, 2); // 2 × 100 + 19 % + stamp = 239.000
    expect(inv.total).toBe(239_000);
    const p = await pay({ partyId: ali, amount: 100_000, allocations: [{ documentId: inv.id, amount: 100_000 }] });
    expect(p.status, JSON.stringify(p.data)).toBe(201);
    expect(p.data.number).toMatch(/^RC26-\d{5}$/);
    expect(p.data.unallocated).toBe(0);

    const s = await settlement(inv.id);
    expect(s).toMatchObject({ settled: 100_000, remaining: 139_000 });
    const list = await admin.get("/sales/documents?type=invoice");
    expect(list.data.items.find((d: any) => d.id === inv.id).payment).toMatchObject({ remaining: 139_000 });

    const over = await pay({ partyId: ali, amount: 200_000, allocations: [{ documentId: inv.id, amount: 200_000 }] });
    expect(over.status).toBe(422);
    const tooMuch = await pay({ partyId: ali, amount: 10_000, allocations: [{ documentId: inv.id, amount: 20_000 }] });
    expect(tooMuch.status).toBe(422);
  });

  it("keeps an unallocated advance and lets it be allocated later", async () => {
    const adv = await pay({ partyId: ali, amount: 39_000, method: "transfer", reference: "VIR-77" });
    expect(adv.data.unallocated).toBe(39_000);
    const open = (await admin.get(`/payments/open/customer/${ali}`)).data.items;
    const inv = open[0];
    const r = await admin.put(`/payments/payments/${adv.data.id}/allocations`, { allocations: [{ documentId: inv.id, amount: 39_000 }] });
    expect(r.status, JSON.stringify(r.data)).toBe(200);
    expect((await settlement(inv.id)).remaining).toBe(100_000);
  });

  it("takes a cheque into the portfolio, deposits it and reopens the invoice when it bounces", async () => {
    const [inv] = (await admin.get(`/payments/open/customer/${ali}`)).data.items;
    const noNumber = await pay({ partyId: ali, amount: 100_000, method: "check", allocations: [] });
    expect(noNumber.status).toBe(422);
    const chq = await pay({ partyId: ali, amount: 100_000, method: "check", instrumentNumber: "1234567", bank: "STB", dueDate: "2026-07-15", allocations: [{ documentId: inv.id, amount: 100_000 }] });
    expect(chq.data.instrumentStatus).toBe("pending");
    expect((await settlement(inv.id)).state).toBe("paid");

    const before = (await admin.get(`/payments/parties/customer/${ali}`)).data;
    expect(before.pending).toBe(100_000);
    expect(before.exposure).toBe(before.balance + 100_000 + before.unbilled);

    const dep = await admin.post("/payments/instruments", { ids: [chq.data.id], action: "deposit", date: "2026-07-16", bank: "BIAT agence Lac" });
    expect(dep.status, JSON.stringify(dep.data)).toBe(200);
    const slip = (await admin.get(`/payments/deposits/${dep.data.depositId}`)).data;
    expect(slip).toMatchObject({ number: expect.stringMatching(/^RB26-/), total: 100_000 });
    expect((await admin.post(`/payments/payments/${chq.data.id}/cancel`, { reason: "x" })).status).toBe(409);

    const bounced = await admin.post("/payments/instruments", { ids: [chq.data.id], action: "rejected", date: "2026-07-20", reason: "Sans provision" });
    expect(bounced.status).toBe(200);
    expect((await settlement(inv.id)).remaining).toBe(100_000);

    // presented again: back in the portfolio, the invoice is settled again
    expect((await admin.post("/payments/instruments", { ids: [chq.data.id], action: "pending", date: "2026-07-22" })).status).toBe(200);
    expect((await settlement(inv.id)).remaining).toBe(0);
    expect((await admin.post("/payments/instruments", { ids: [chq.data.id], action: "paid", date: "2026-07-25" })).status).toBe(200);
  });

  it("refuses to cancel a settled invoice, and imputes a credit note made from an invoice", async () => {
    const settled = (await admin.get("/sales/documents?type=invoice")).data.items.find((d: any) => d.customerId === ali && d.payment?.state === "paid");
    expect((await admin.post(`/sales/documents/${settled.id}/cancel`, { reason: "test" })).status).toBe(409);

    const inv = await invoice(ali, 1); // 120.000
    const cn = await admin.post("/sales/documents/convert", { type: "credit_note", sourceIds: [inv.id] });
    expect((await admin.post(`/sales/documents/${cn.data.id}/validate`)).status).toBe(200);
    const s = await settlement(inv.id);
    expect(s.remaining).toBe(inv.total - cn.data.total);
    expect(s.allocations[0].credit).toMatchObject({ id: cn.data.id, type: "credit_note" });
    // cancelling the credit note gives the invoice back its full amount
    expect((await admin.post(`/sales/documents/${cn.data.id}/cancel`, { reason: "erreur" })).status).toBe(200);
    expect((await settlement(inv.id)).remaining).toBe(inv.total);
  });

  it("keeps a statement whose running balance matches the account balance", async () => {
    const st = (await admin.get(`/payments/statement/customer/${ali}`)).data;
    expect(st.closing).toBe(st.summary.balance);
    expect(st.lines.map((l: any) => l.kind)).toEqual(expect.arrayContaining(["invoice", "payment", "credit_note"]));
    const sum = st.lines.reduce((s: number, l: any) => s + l.debit - l.credit, 0);
    expect(sum).toBe(st.closing - st.opening);
    const later = (await admin.get(`/payments/statement/customer/${ali}?from=2026-07-01`)).data;
    expect(later.opening).toBe(st.lines.filter((l: any) => l.date < "2026-07-01").reduce((s: number, l: any) => s + l.debit - l.credit, 0));
  });

  it("withholds tax at source on a supplier payment, and settles the invoice with it", async () => {
    const f1 = (await admin.get("/payments/parties/supplier?q=F001")).data.items[0].id;
    const d = await admin.post("/purchases/documents", {
      type: "invoice", supplierId: f1, date: "2026-06-05", supplierReference: "FAC-9001",
      lines: [{ variantId: paint, quantity: 10_000, unitPrice: 100_000, discountBp: 0, taxBp: 1900, fodec: false }],
    });
    const v = await admin.post(`/purchases/documents/${d.data.id}/validate`);
    expect(v.status, JSON.stringify(v.data)).toBe(200);
    const total = v.data.total; // 1 191.000
    const withholding = Math.round(total * 0.01);
    const p = await admin.post("/payments/payments", {
      partyKind: "supplier", direction: "out", partyId: f1, date: "2026-06-20", method: "transfer", amount: total - withholding,
      withholdingBase: total, withholdingBp: 100, withholdingRef: "RS-2026-001", allocations: [{ documentId: d.data.id, amount: total }],
    });
    expect(p.status, JSON.stringify(p.data)).toBe(201);
    expect(p.data).toMatchObject({ number: expect.stringMatching(/^RF26-/), withholding, unallocated: 0 });
    expect((await settlement(d.data.id, "purchases")).state).toBe("paid");
    const bal = (await admin.get("/payments/balances/supplier?filter=all")).data.items.find((b: any) => b.id === f1);
    expect(bal.paid).toBeGreaterThanOrEqual(total);
  });

  it("takes the timbre out of the withholding base once per invoice, and keeps the base of a customer's certificate", async () => {
    const s = (await admin.get("/payments/settings")).data;
    expect(s.withholdingOnStamp).toBe(true);
    expect((await admin.put("/payments/settings", { ...s, withholdingOnStamp: false })).data.withholdingOnStamp).toBe(false);
    await admin.put("/payments/settings", s);

    const inv = await invoice(ali, 20);
    const stamp = async () => (await admin.get(`/payments/open/customer/${ali}`)).data.items.find((d: any) => d.id === inv.id).stamp;
    expect(await stamp()).toBe(1_000);
    await pay({ partyId: ali, amount: 100_000, allocations: [{ documentId: inv.id, amount: 100_000 }] });
    expect(await stamp()).toBe(1_000); // no retenue on that one
    // settles 1 000.000: base without the timbre 999.000, retenue 9.990
    const body = { partyId: ali, amount: 990_010, withholdingBase: 999_000, withholdingBp: 100, allocations: [{ documentId: inv.id, amount: 1_000_000 }] };
    expect((await pay({ ...body, withholdingBase: 0 })).data.error.fields).toHaveProperty("withholdingBase");
    const p = await pay(body);
    expect(p.data, JSON.stringify(p.data)).toMatchObject({ withholdingBase: 999_000, withholding: 9_990, unallocated: 0 });
    expect(await stamp()).toBe(0);

    // the certificate comes later
    const missing = async (by = "") => (await admin.get(`/payments/withholdings/customer?missing=1&groupBy=${by}`)).data;
    expect((await missing()).items.map((i: any) => i.id)).toContain(p.data.id);
    expect((await missing("party")).items.map((g: any) => g.key)).toContain(String(ali));
    const certify = (id: number, withholdingRef: string | null) => admin.put(`/payments/payments/${id}/certificate`, { withholdingRef });
    expect((await certify(p.data.id, " CERT-9 ")).data).toMatchObject({ withholdingRef: "CERT-9", withholding: 9_990, unallocated: 0 });
    expect((await missing()).items.map((i: any) => i.id)).not.toContain(p.data.id);
    expect((await certify(p.data.id, "")).data.withholdingRef).toBeNull();
    const plain = await pay({ partyId: ali, amount: 1_000 });
    expect((await certify(plain.data.id, "X")).status).toBe(409);
    await admin.post(`/payments/payments/${plain.data.id}/cancel`, { reason: "erreur" });
    await admin.post(`/payments/payments/${p.data.id}/cancel`, { reason: "erreur" });
    expect(await stamp()).toBe(1_000);
  });

  it("lists withholdings one by one or grouped, without cancelled payments and bounced cheques", async () => {
    const f1 = (await admin.get("/payments/parties/supplier?q=F001")).data.items[0].id;
    const f2 = (await admin.get("/payments/parties/supplier?q=F002")).data.items[0].id;
    const rs = async (partyId: number, date: string, base: number, bp: number, more = {}) => {
      const r = await admin.post("/payments/payments", {
        partyKind: "supplier", direction: "out", partyId, date, method: "transfer", amount: base - (base * bp) / 10_000, withholdingBase: base, withholdingBp: bp, ...more,
      });
      expect(r.status, JSON.stringify(r.data)).toBe(201);
      return r.data.id as number;
    };
    await rs(f1, "2025-11-30", 2_000_000, 100);
    await rs(f1, "2025-12-01", 1_000_000, 1000);
    await rs(f2, "2025-12-31", 3_000_000, 100, { withholdingRef: "RS-DEC-2" });
    const cancelled = await rs(f2, "2025-12-15", 5_000_000, 100);
    expect((await admin.post(`/payments/payments/${cancelled}/cancel`, { reason: "erreur" })).status).toBe(200);
    const bounced = await rs(f2, "2025-12-16", 7_000_000, 100, { method: "check", instrumentNumber: "990011", bank: "BIAT" });
    const reject = await admin.post("/payments/instruments", { ids: [bounced], action: "rejected", date: "2025-12-20", reason: "Sans provision" });
    expect(reject.status, JSON.stringify(reject.data)).toBe(200);

    const list = async (qs: string, kind = "supplier") => (await admin.get(`/payments/withholdings/${kind}?${qs}`)).data;
    const y2025 = "from=2025-01-01&to=2025-12-31";
    const all = await list(y2025);
    expect(all.items.map((i: any) => [i.date, i.withholding])).toEqual([["2025-12-31", 30_000], ["2025-12-01", 100_000], ["2025-11-30", 20_000]]);
    expect(all.totals).toEqual({ count: 3, base: 6_000_000, withholding: 150_000, net: 5_850_000 });
    expect(all.years).toEqual(["2026", "2025"]);
    const groups = async (by: string) => (await list(`${y2025}&groupBy=${by}`)).items.map((g: any) => [g.key, g.count, g.withholding]);
    expect(await groups("month")).toEqual([["2025-12", 2, 130_000], ["2025-11", 1, 20_000]]);
    expect(await groups("year")).toEqual([["2025", 3, 150_000]]);
    expect(await groups("party")).toEqual([[String(f1), 2, 120_000], [String(f2), 1, 30_000]]);
    expect(await groups("rate")).toEqual([["100", 2, 50_000], ["1000", 1, 100_000]]);
    // totals cover every page and follow the filters
    expect(await list(`${y2025}&pageSize=1&page=2`)).toMatchObject({ total: 3, items: [{ date: "2025-12-01" }], totals: { withholding: 150_000 } });
    expect((await list(`${y2025}&partyId=${f1}&rate=1000`))).toMatchObject({ total: 1, party: { id: f1 }, totals: { withholding: 100_000 } });
    expect((await list(`${y2025}&q=rs-dec`)).total).toBe(1);
    // the invoices settled come with the payment
    expect((await list("from=2026-06-20&to=2026-06-20")).items[0].documents).toMatch(/^\S+$/);
    expect((await list(y2025, "customer")).total).toBe(0);
  });

  it("blocks sales beyond the credit limit unless allowed", async () => {
    const cust = (await admin.get(`/sales/customers/${ali}`)).data;
    expect((await admin.put(`/sales/customers/${ali}`, { ...cust, creditLimit: 50_000 })).status).toBe(200);
    const s = (await admin.get("/payments/settings")).data;
    expect((await admin.put("/payments/settings", { ...s, creditLimitMode: "block" })).status).toBe(200);

    const roles = (await admin.get("/core/roles")).data;
    const gerant = (roles.items ?? roles).find((r: any) => r.name === "Gérant");
    const role = await admin.post("/core/roles", { name: "Ventes sans dérogation", permissions: ["sales.invoice.view", "sales.invoice.edit", "sales.invoice.validate", "sales.customers.view"] });
    expect(role.status, JSON.stringify(role.data)).toBe(201);
    await admin.post("/core/users", { username: "samir", name: "Samir", roleIds: [role.data.id], password: "samir-pass-123" });
    const samir = await session("samir", "samir-pass-123");
    const d = await samir.post("/sales/documents", { type: "invoice", customerId: ali, date: "2026-08-01", lines: [{ variantId: paint, quantity: 1000, unitPrice: 0, discountBp: 0, taxBp: 1900, fodec: false }] });
    expect(d.status, JSON.stringify(d.data)).toBe(201);
    const blocked = await samir.post(`/sales/documents/${d.data.id}/validate`);
    expect(blocked.status).toBe(409);
    expect(blocked.data.error.message).toMatch(/Plafond de crédit/);
    expect((await admin.get(`/sales/documents/${d.data.id}`)).data.status).toBe("draft");
    // the superadmin may override
    expect((await admin.post(`/sales/documents/${d.data.id}/validate`)).status).toBe(200);
    expect((await samir.get("/payments/payments")).status).toBe(403);
    expect(gerant).toBeTruthy();
    await admin.put("/payments/settings", { ...s, creditLimitMode: "warn" });
  });
});

describe("product import", () => {
  let detail: number;
  /** Posts an import and follows the background job until it is done: resolves with its result. */
  const run = async (rows: { line: number; values: Record<string, unknown> }[], options: Record<string, unknown> = {}) => {
    let res = await admin.post("/products/import", { fileName: "test.csv", rows, options: { mode: "upsert", createMissing: true, dryRun: false, ...options } });
    while (res.status === 200 && res.data.status === "running") {
      await new Promise((r) => setTimeout(r, 50));
      res = await admin.get(`/products/import/${res.data.id}`);
    }
    expect(res.data.status).toBe("done");
    return { status: res.status, data: res.data.result, job: res.data };
  };

  beforeAll(async () => {
    const opts = (await admin.get("/products/options")).data;
    detail = opts.priceLists.find((p: any) => p.isDefault)?.id ?? opts.priceLists[0].id;
  });

  const rows = () => [
    { line: 2, values: { sku: "imp-001", name: "Tournevis plat 5 mm", category: "Outillage > Tournevis", brand: "Facom", unit: "pc", tax: "19", supplier: "F001", supplierSku: "STN-TV5", purchasePrice: "3,250", [`price:${detail}`]: "5,900", barcode: "6191234567001" } },
    { line: 3, values: { sku: "IMP-002", name: "Tournevis cruciforme PH2", category: "Outillage > Tournevis", unit: "pc", tax: 0.19, [`price:${detail}`]: 6.5 } },
    { line: 4, values: { sku: "IMP-003", name: "Article sans unité connue", unit: "boîte de 12" } },
    { line: 5, values: { sku: "IMP-004", name: "Prix invalide", [`price:${detail}`]: "douze" } },
    { line: 6, values: { sku: "IMP-001", name: "Doublon" } },
    { line: 7, values: { sku: "IMP-005" } },
  ];

  it("previews without writing anything, row by row", async () => {
    const r = await run(rows(), { dryRun: true });
    expect(r.status, JSON.stringify(r.data)).toBe(200);
    expect(r.data.summary).toEqual({ create: 2, update: 0, skip: 0, error: 4 });
    const msg = (line: number) => r.data.rows.find((x: any) => x.line === line).messages[0];
    expect(msg(4)).toMatch(/Unité inconnue/);
    expect(msg(5)).toMatch(/Prix de vente invalide/);
    expect(msg(6)).toMatch(/double/);
    expect(msg(7)).toMatch(/Désignation manquante/);
    expect(r.data.created.categories).toContain("Outillage › Tournevis");
    expect(r.data.created.brands).toEqual(["Facom"]);
    expect((await admin.get("/products/lookup?q=IMP-001")).data.items).toHaveLength(0);
  });

  it("imports the valid rows with category, supplier price, selling price and barcode", async () => {
    const r = await run(rows());
    expect(r.data.summary.create).toBe(2);
    const hit = (await admin.get("/products/lookup?q=6191234567001")).data.items[0];
    expect(hit).toMatchObject({ sku: "IMP-001" });
    const p = (await admin.get(`/products/items/${hit.productId}`)).data;
    expect(p.name).toBe("Tournevis plat 5 mm");
    expect(p.suppliers[0]).toMatchObject({ supplierSku: "STN-TV5", purchasePrice: 3250, isPreferred: true });
    expect(p.prices.find((x: any) => x.priceListId === detail).price).toBe(5900);
    const p2 = (await admin.get("/products/lookup?q=IMP-002")).data.items[0];
    expect(p2.taxBp).toBe(1900);
  });

  it("updates only the columns given, and skips existing references in create mode", async () => {
    const r = await run([{ line: 2, values: { sku: "IMP-001", purchasePrice: "3,400", supplier: "F001" } }]);
    expect(r.data.summary.update).toBe(1);
    const hit = (await admin.get("/products/lookup?q=IMP-001")).data.items[0];
    const p = (await admin.get(`/products/items/${hit.productId}`)).data;
    expect(p.name).toBe("Tournevis plat 5 mm");
    expect(p.suppliers).toHaveLength(1);
    expect(p.suppliers[0].purchasePrice).toBe(3400);
    const skip = await run([{ line: 2, values: { sku: "IMP-001", name: "Autre nom" } }], { mode: "create" });
    expect(skip.data.summary.skip).toBe(1);
  });

  it("groups rows of one model into a product with variants", async () => {
    const r = await run([
      { line: 2, values: { parentSku: "IMP-GANT", sku: "IMP-GANT-9", name: "Gants de manutention", unit: "pc", "attr:Taille": "9" } },
      { line: 3, values: { parentSku: "IMP-GANT", sku: "IMP-GANT-10", "attr:Taille": "10" } },
    ]);
    expect(r.status, JSON.stringify(r.data)).toBe(200);
    expect(r.data.summary.create).toBe(2);
    const items = (await admin.get("/products/lookup?q=IMP-GANT")).data.items;
    expect(items.map((i: any) => i.sku).sort()).toEqual(["IMP-GANT-10", "IMP-GANT-9"]);
    expect(new Set(items.map((i: any) => i.productId)).size).toBe(1);
  });

  it("runs large files in slices, as a job only its owner can follow", async () => {
    const rows = Array.from({ length: 1500 }, (_, i) => ({ line: i + 2, values: { sku: `LOT-${i}`, name: `Article en lot ${i}`, unit: "pc", barcode: `990${String(i).padStart(10, "0")}` } }));
    const dry = await run(rows, { dryRun: true });
    expect(dry.data.summary).toEqual({ create: 1500, update: 0, skip: 0, error: 0 });
    expect((await admin.get("/products/lookup?q=LOT-1499")).data.items).toHaveLength(0);
    const real = await run(rows);
    expect(real.data.summary.create).toBe(1500);
    expect(real.job.done).toBe(1500);
    const found = (await admin.get("/products/lookup?q=9900000001499")).data.items;
    expect(found[0]?.sku).toBe("LOT-1499");
    // the job stays readable by its owner only
    expect((await admin.get(`/products/import/${real.job.id}`)).data.result.summary.create).toBe(1500);
    const sami = await session("sami", "sami-pass-123");
    expect((await sami.get(`/products/import/${real.job.id}`)).status).not.toBe(200);
  });

  it("is refused to roles that can't create or edit products", async () => {
    const nadia = await session("nadia", "nadia-pass-123");
    expect((await nadia.post("/products/import", { rows: [{ line: 2, values: { sku: "X" } }], options: { mode: "upsert", createMissing: false, dryRun: true } })).status).toBe(403);
  });
});
