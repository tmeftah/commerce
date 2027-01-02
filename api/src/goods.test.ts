// Stock and purchases: what the audit of January 2027 found.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { session, startApp, stopApp, type Client } from "./test-app";

let admin: Client;
let keeper: Client; // receives and counts, sees no cost
let customer: number;
let supplier: number;
let other: number;
let main: number;
let service: number;
let n = 0;
let run: (sql: string, ...args: unknown[]) => unknown[];

const day = (offset = 0) => new Date(Date.now() + offset * 86_400_000).toLocaleDateString("sv-SE");
const ok = <T extends { status: number; data: any }>(r: T) => {
  expect(r.status, JSON.stringify(r.data)).toBeLessThan(300);
  return r.data;
};
const line = (variantId: number, quantity: number, unitPrice = 100_000, extra = {}) => ({ variantId, quantity: quantity * 1000, unitPrice, discountBp: 0, taxBp: 1900, fodec: false, ...extra });
const article = async (sku: string, extra = {}) => ok(await admin.post("/products/items", { sku, name: `Article ${sku}`, type: "stock", variants: [{ sku }], ...extra })).variants[0].id as number;
const depot = async (code: string, extra = {}) => ok(await admin.post("/stock/warehouses", { code, name: `Dépôt ${code}`, ...extra })).id as number;
const draft = async (module: "sales" | "purchases", type: string, lines: unknown[], extra = {}) =>
  ok(await admin.post(`/${module}/documents`, { type, date: day(), lines, ...(module === "sales" ? { customerId: customer } : { supplierId: supplier, supplierReference: `G-${++n}` }), ...extra }));
const validate = async (module: string, id: number) => ok(await admin.post(`/${module}/documents/${id}/validate`));
const sale = async (type: string, lines: unknown[], extra = {}) => validate("sales", (await draft("sales", type, lines, extra)).id);
const buy = async (type: string, lines: unknown[], extra = {}) => validate("purchases", (await draft("purchases", type, lines, extra)).id);
const next = async (module: "sales" | "purchases", ids: number | number[], type: string, edit: (d: any) => any = (d) => d) => {
  const d = ok(await admin.post(`/${module}/documents/convert`, { type, sourceIds: [ids].flat() }));
  ok(await admin.put(`/${module}/documents/${d.id}`, edit({ ...d, supplierReference: `G-${++n}` })));
  return validate(module, d.id);
};
const cancel = async (module: string, id: number) => ok(await admin.post(`/${module}/documents/${id}/cancel`, { reason: "essai" }));
const operation = async (type: string, warehouseId: number, lines: [number, number][], extra = {}) =>
  ok(await admin.post("/stock/operations", { type, date: day(), warehouseId, lines: lines.map(([variantId, q]) => ({ variantId, quantity: q * 1000 })), ...extra })).id as number;
const post = async (id: number) => ok(await admin.post(`/stock/operations/${id}/validate`));
const level = async (sku: string, warehouseId?: number) => {
  const r = (await admin.get(`/stock/levels?q=${sku}${warehouseId ? `&warehouseId=${warehouseId}` : ""}`)).data.items.find((i: any) => i.sku === sku);
  return { onHand: (r?.onHand ?? 0) / 1000, reserved: (r?.reserved ?? 0) / 1000, cost: r?.unitCost ?? null, abc: r?.abc ?? null };
};
const setStock = async (extra: object) => ok(await admin.put("/stock/settings", { negativeStock: "block", invoiceMovesStock: true, supplierInvoiceMovesStock: true, ...extra }));

beforeAll(async () => {
  await startApp();
  const { sqlite } = await import("./db/client");
  run = (sql, ...args) => sqlite.prepare(sql).all(...args);
  admin = await session("admin", "admin-test-pass");
  ok(await admin.put("/core/settings/company", { ...(await admin.get("/core/settings/company")).data, matriculeFiscal: "1234567/A/M/000" }));
  customer = ok(await admin.post("/sales/customers", { code: "GDS", name: "Client GDS", matriculeFiscal: "7654321/B/M/000" })).id;
  supplier = (await admin.get("/products/suppliers?q=F001")).data.items[0].id;
  other = (await admin.get("/products/suppliers?q=F002")).data.items[0].id;
  main = (await admin.get("/stock/warehouses/options")).data.find((w: any) => w.isDefault).id;
  service = (await admin.get("/products/lookup?q=SRV-POSE")).data.items[0].variantId;
  const role = (await admin.get("/core/roles")).data.items?.find((r: any) => /magasinier/i.test(r.name)) ?? (await admin.get("/core/roles")).data.find?.((r: any) => /magasinier/i.test(r.name));
  ok(await admin.post("/core/users", { username: "depot", name: "Magasinier", roleIds: [role.id], password: "depot-pass" }));
  keeper = await session("depot", "depot-pass");
});
afterAll(stopApp);

describe("two requests at once", () => {
  it("cancel a receipt once", async () => {
    const v = await article("DEUX-1");
    await buy("receipt", [line(v, 10)]);
    const r = await buy("receipt", [line(v, 4)]);
    const twice = await Promise.all([1, 2].map(() => admin.post(`/purchases/documents/${r.id}/cancel`, { reason: "double clic" })));
    expect(twice.map((x) => x.status).sort()).toEqual([200, 409]);
    expect((await level("DEUX-1")).onHand).toBe(10);
  });

  it("validate a document or an operation once, and never empty the same stock twice", async () => {
    const v = await article("DEUX-2");
    await post(await operation("adjustment", main, [[v, 5]]));
    const op = await operation("adjustment", main, [[v, 2]]);
    expect((await Promise.all([1, 2].map(() => admin.post(`/stock/operations/${op}/validate`)))).map((x) => x.status).sort()).toEqual([200, 409]);
    expect((await level("DEUX-2")).onHand).toBe(7);
    const [a, b] = [await operation("adjustment", main, [[v, -5]]), await operation("adjustment", main, [[v, -5]])];
    const weak = ok(await admin.post("/core/roles", { name: "Inventoriste", permissions: ["stock.levels.view", "stock.movements.view", "stock.adjustments.manage", "stock.counts.manage", "stock.operations.validate"] }));
    ok(await admin.post("/core/users", { username: "invent", name: "Inventoriste", roleIds: [weak.id], password: "invent-pass" }));
    const who = await session("invent", "invent-pass");
    const both = await Promise.all([a, b].map((id) => who.post(`/stock/operations/${id}/validate`)));
    expect(both.map((x) => x.status).sort()).toEqual([200, 409]);
    expect((await level("DEUX-2")).onHand).toBe(2);
  });
});

describe("counts", () => {
  it("correct an article once when two sheets have it", async () => {
    const v = await article("FICHE-1");
    await post(await operation("adjustment", main, [[v, 20]]));
    const [a, b] = [await operation("count", main, [[v, 18]]), await operation("count", main, [[v, 18]])];
    await post(a);
    expect(ok(await admin.get(`/stock/operations/${b}`)).lines[0]).toMatchObject({ expectedQty: 18_000, currentQty: 18_000 });
    await post(b);
    expect((await level("FICHE-1")).onHand).toBe(18);
  });

  it("find the goods again that another complete sheet had set to zero", async () => {
    const wh = await depot("FICHE");
    const [v, w] = [await article("FICHE-2"), await article("FICHE-3")];
    await post(await operation("adjustment", wh, [[v, 20], [w, 6]]));
    const whole = await operation("count", wh, [[w, 6]], { fullCount: true });
    const rest = await operation("count", wh, [[v, 19]]);
    await post(whole);
    expect((await level("FICHE-2", wh)).onHand).toBe(0);
    await post(rest);
    expect((await level("FICHE-2", wh)).onHand).toBe(19);
  });
});

describe("depots", () => {
  it("keep the promise of an order in the depot the goods will leave from, when its own was closed", async () => {
    const v = await article("DEPOT-1");
    const wh = await depot("FERME");
    await post(await operation("adjustment", main, [[v, 10]]));
    await sale("order", [line(v, 4)], { ext: { stock: { warehouseId: wh } } });
    expect((await level("DEPOT-1", main)).reserved).toBe(0);
    ok(await admin.put(`/stock/warehouses/${wh}`, { code: "FERME", name: "Fermé", isActive: false }));
    expect((await level("DEPOT-1", main)).reserved).toBe(4);
  });

  it("are pointed out when a merge or a closed depot sends the goods elsewhere", async () => {
    const v = await article("DEPOT-2");
    const wh = await depot("DEUX");
    const [a, b] = [await buy("order", [line(v, 5)]), await buy("order", [line(v, 5)], { ext: { stock: { warehouseId: wh } } })];
    const merged = ok(await admin.post("/purchases/documents/convert", { type: "receipt", sourceIds: [a.id, b.id] }));
    const issues = async (id: number) => (await admin.get(`/purchases/documents/${id}/check`)).data.issues.map((i: any) => i.message).join(" ");
    expect(await issues(merged.id)).toMatch(/plusieurs dépôts/);
    ok(await admin.del(`/purchases/documents/${merged.id}`));
    const one = ok(await admin.post("/purchases/documents/convert", { type: "receipt", sourceIds: [b.id] }));
    expect(await issues(one.id)).not.toMatch(/dépôt/);
    ok(await admin.put(`/stock/warehouses/${wh}`, { code: "DEUX", name: "Dépôt DEUX", isActive: false }));
    expect(await issues(one.id)).toMatch(/Dépôt DEUX.*désactivé/);
  });
});

describe("costs", () => {
  const zero = (v: number, q = 10) => buy("receipt", [line(v, q, 0)]);

  it("of a receipt without price are not those of a mistake cancelled since", async () => {
    const v = await article("CMP-A");
    await buy("receipt", [line(v, 10, 10_000)]);
    const wrong = await buy("receipt", [line(v, 10, 90_000)]);
    await zero(v);
    expect((await level("CMP-A")).cost).toBe(50_000);
    await cancel("purchases", wrong.id);
    expect((await level("CMP-A")).cost).toBe(10_000);
  });

  it("do not move when goods received without price are invoiced without price", async () => {
    const v = await article("CMP-B");
    await buy("receipt", [line(v, 10, 10_000)]);
    const free = await zero(v);
    await buy("receipt", [line(v, 10, 70_000)]);
    expect((await level("CMP-B")).cost).toBe(30_000);
    await next("purchases", free.id, "invoice");
    expect((await level("CMP-B")).cost).toBe(30_000);
  });

  it("forget a wrong first receipt when nothing else is known", async () => {
    const v = await article("CMP-C");
    await post(await operation("adjustment", main, [[v, 10]]));
    const wrong = await buy("receipt", [line(v, 10, 130_000)]);
    await sale("delivery", [line(v, 1)]);
    await cancel("purchases", wrong.id);
    expect((await level("CMP-C")).cost).toBeNull();
    await buy("receipt", [line(v, 10, 13_000)]);
    expect((await level("CMP-C")).cost).toBe(13_000);
  });

  it("stay the same after an unrelated receipt is entered and cancelled", async () => {
    const offer = (purchasePrice: number) => ({ suppliers: [{ supplierId: supplier, purchasePrice, isPreferred: true }] });
    const sku = "CMP-D";
    const p = ok(await admin.post("/products/items", { sku, name: sku, type: "stock", variants: [{ sku }], ...offer(10_000) }));
    const v = p.variants[0].id;
    await post(await operation("adjustment", main, [[v, 10]]));
    ok(await admin.put(`/products/items/${p.id}`, { ...p, ...offer(20_000) }));
    await sale("delivery", [line(v, 2)]);
    await buy("receipt", [line(v, 8, 30_000)]);
    expect((await level(sku)).cost).toBe(25_000);
    await cancel("purchases", (await buy("receipt", [line(v, 8, 99_000)])).id);
    expect((await level(sku)).cost).toBe(25_000);
  });
});

describe("services", () => {
  it("never enter the stock when the invoice of a BL or a receipt is cancelled", async () => {
    const v = await article("SERV-1");
    const r = await buy("receipt", [line(v, 3), line(service, 1, 50_000)]);
    await cancel("purchases", (await next("purchases", r.id, "invoice")).id);
    const bl = await sale("delivery", [line(v, 3), line(service, 1)]);
    await cancel("sales", (await next("sales", bl.id, "invoice")).id);
    expect(run("select * from stock_movements where variant_id = ?", service)).toEqual([]);
    expect(run("select * from stock_costs where variant_id = ?", service)).toEqual([]);
  });
});

describe("replenishment", () => {
  const min = (variantId: number, minQty: number, warehouseId = main) => admin.put("/stock/levels/min", { variantId, warehouseId, minQty: minQty * 1000 });
  const needs = async (query = "") => ok(await admin.get(`/purchases/needs${query}`)).items as any[];

  it("leaves an archived variant alone", async () => {
    const p = ok(await admin.get(`/products/items/${(run("select product_id as id from product_variants v join products p on p.id = v.product_id where p.has_variants = 1 and p.type = 'stock' and p.is_active = 1 limit 1")[0] as any).id}`));
    const [a, b] = p.variants;
    for (const v of [a, b]) ok(await min(v.id, 9_000));
    expect((await needs()).filter((x) => [a.id, b.id].includes(x.variantId))).toHaveLength(2);
    ok(await admin.put(`/products/items/${p.id}`, { ...p, variants: p.variants.map((v: any) => (v.id === b.id ? { ...v, isActive: false } : v)) }));
    expect((await needs()).map((x) => x.variantId)).not.toContain(b.id);
    expect((await needs()).map((x) => x.variantId)).toContain(a.id);
  });

  it("answers that the article or the depot of a threshold doesn't exist", async () => {
    expect((await min(999_999, 1)).status).toBe(404);
    expect((await min(await article("SEUIL-1"), 1, 999_999)).status).toBe(404);
  });

  it("still waits for goods invoiced by the supplier when invoices don't bring them in", async () => {
    const v = await article("ATTENTE-1");
    await setStock({ invoiceMovesStock: false, supplierInvoiceMovesStock: false });
    try {
      ok(await min(v, 10));
      const o = await buy("order", [line(v, 10)]);
      await next("purchases", o.id, "invoice");
      expect((await level("ATTENTE-1")).onHand).toBe(0);
      expect((await needs()).map((x) => x.variantId)).not.toContain(v);
      await post(await operation("adjustment", main, [[v, 10]]));
      const so = await sale("order", [line(v, 6)]);
      await next("sales", so.id, "invoice");
      expect(await level("ATTENTE-1")).toMatchObject({ onHand: 10, reserved: 6 });
      await next("sales", so.id, "delivery");
      expect(await level("ATTENTE-1")).toMatchObject({ onHand: 4, reserved: 0 });
    } finally {
      await setStock({});
    }
  });
});

describe("credit notes", () => {
  it("don't send goods back twice when their receipt is cancelled afterwards", async () => {
    const v = await article("RETOUR-1");
    await buy("receipt", [line(v, 10, 20_000)]);
    const o = await buy("order", [line(v, 10, 60_000)]);
    const r = await next("purchases", o.id, "receipt");
    const inv = await next("purchases", o.id, "invoice");
    await next("purchases", inv.id, "credit_note", (d) => ({ ...d, lines: d.lines.map((l: any) => ({ ...l, quantity: 6_000 })) }));
    expect(await level("RETOUR-1")).toMatchObject({ onHand: 14 });
    await cancel("purchases", r.id);
    expect(await level("RETOUR-1")).toMatchObject({ onHand: 10, cost: 20_000 });
  });
});

describe("links between purchases", () => {
  it("leave the supplier a draft no longer belongs to, so that his order can be cancelled", async () => {
    const v = await article("LIEN-1");
    const o = await buy("order", [line(v, 5)]);
    const d = ok(await admin.post("/purchases/documents/convert", { type: "receipt", sourceIds: [o.id] }));
    const moved = ok(await admin.put(`/purchases/documents/${d.id}`, { ...d, supplierId: other, lines: d.lines.map((l: any) => ({ ...l, sourceLineId: null })) }));
    expect(moved.sources).toEqual([]);
    await cancel("purchases", o.id);
  });

  it("leave out an order with nothing left when several are merged", async () => {
    const v = await article("LIEN-2");
    const [a, b] = [await buy("order", [line(v, 5)]), await buy("order", [line(v, 5)])];
    await next("purchases", a.id, "receipt");
    const d = ok(await admin.post("/purchases/documents/convert", { type: "receipt", sourceIds: [a.id, b.id] }));
    expect(d.sources.map((s: any) => s.id)).toEqual([b.id]);
    expect(d.internalNotes).toBe(`Origine : ${b.number}`);
  });
});

describe("radar", () => {
  it("does not claim the invoice of a receipt when its order was invoiced", async () => {
    const v = await article("RADAR-1");
    const o = await buy("order", [line(v, 10)], { date: day(-100) });
    const r = await next("purchases", o.id, "receipt", (d) => ({ ...d, date: day(-90) }));
    const claimed = async () => { const { uninvoicedReceipts } = await import("./modules/purchases/radar"); return uninvoicedReceipts("9999").find((x) => x.id === r.id)?.amount ?? 0; };
    expect(await claimed()).toBe(1_190_000);
    await next("purchases", o.id, "invoice", (d) => ({ ...d, lines: d.lines.map((l: any) => ({ ...l, quantity: 4_000 })) }));
    expect(await claimed()).toBe(714_000);
    await next("purchases", o.id, "invoice");
    expect(await claimed()).toBe(0);
  });

  it("does not claim the invoice of a part that came, when that part was invoiced from the order", async () => {
    const v = await article("RADAR-2");
    const o = await buy("order", [line(v, 10)], { date: day(-100) });
    const part = (q: number, date = day(-90)) => (d: any) => ({ ...d, date, lines: d.lines.map((l: any) => ({ ...l, quantity: q * 1000 })) });
    const first = await next("purchases", o.id, "receipt", part(4));
    await next("purchases", o.id, "invoice", part(4, day()));
    const second = await next("purchases", o.id, "receipt", part(3, day(-80)));
    const { uninvoicedReceipts } = await import("./modules/purchases/radar");
    const claimed = uninvoicedReceipts("9999").filter((x) => [first.id, second.id].includes(x.id));
    expect(claimed.map((x) => [x.id, x.amount])).toEqual([[second.id, 357_000]]);
  });
});

describe("ABC", () => {
  it("values what was really sold, whatever the cost became when a sale was cancelled or returned", async () => {
    const v = await article("ABC-1");
    await buy("receipt", [line(v, 2_000, 400_000)]);
    const wrong = await sale("delivery", [line(v, 900, 900_000)]);
    const inv = await sale("invoice", [line(v, 1_000, 900_000)]);
    expect((await level("ABC-1")).abc).toBe("A");
    await buy("receipt", [line(v, 2_000, 4_000_000)]);
    await cancel("sales", wrong.id);
    await next("sales", inv.id, "credit_note", (d) => ({ ...d, lines: d.lines.map((l: any) => ({ ...l, quantity: 200_000 })) }));
    const { abcClasses } = await import("./modules/stock/abc");
    expect(abcClasses(day()).get(v)).toMatchObject({ abc: "A", value: 800 * 400_000 });
  });
});

describe("stock operations", () => {
  it("say beforehand what goes below zero", async () => {
    const v = await article("SOUS-0");
    const id = await operation("adjustment", main, [[v, -3]]);
    expect(ok(await admin.get(`/stock/operations/${id}/check`)).issues).toEqual([{ level: "warn", message: expect.stringMatching(/Stock insuffisant — SOUS-0 .*il manque 3/) }]);
    expect(run("select 1 from stock_movements where variant_id = ?", v)).toEqual([]);
    expect((await admin.get(`/stock/operations/${id}`)).data.status).toBe("draft");
  });
});
