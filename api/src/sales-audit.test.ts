// Findings of the audit of 02/01/2027 on sales: each test replays one.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { session, startApp, stopApp, type Client } from "./test-app";

let admin: Client;
let n = 0;
const day = (shift = 0) => new Date(Date.now() + shift * 86_400_000).toLocaleDateString("sv-SE");
const ok = async <T = any>(call: Promise<{ status: number; data: T }>): Promise<T> => {
  const r = await call;
  if (r.status >= 300) throw new Error(`${r.status} ${JSON.stringify(r.data)}`);
  return r.data;
};
const sql = async <T = any>(query: string, ...params: unknown[]) => (await import("./db/client")).sqlite.prepare(query).all(...params) as T[];

const customer = (more = {}) => ok(admin.post("/sales/customers", { code: `INT${++n}`, name: `Client ${n}`, matriculeFiscal: "7654321/B/M/000", ...more }));
const taxRate = async (bp: number) => (await admin.get("/products/options")).data.taxRates.find((t: any) => t.rateBp === bp).id as number;
const article = async (stock = 0, more = {}) => {
  const sku = `INT-${++n}`;
  const p = await ok(admin.post("/products/items", { sku, name: `Article ${n}`, type: "stock", taxRateId: await taxRate(1900), variants: [{ sku }], ...more }));
  const id = p.variants[0].id as number;
  if (stock) {
    const warehouseId = (await admin.get("/stock/warehouses/options")).data.find((w: any) => w.isDefault).id;
    const op = await ok(admin.post("/stock/operations", { type: "adjustment", date: day(), warehouseId, reason: "Test", lines: [{ variantId: id, quantity: stock * 1000 }] }));
    await ok(admin.post(`/stock/operations/${op.id}/validate`));
  }
  return { sku, id, productId: p.id as number };
};
const line = (variantId: number | null, qty: number, price: number, more = {}) => ({ variantId, quantity: qty * 1000, unitPrice: price * 1000, taxBp: 1900, ...more });
const create = (type: string, customerId: number, lines: unknown[], more = {}) => ok(admin.post("/sales/documents", { type, customerId, date: day(), lines, ...more }));
const validate = (id: number) => ok(admin.post(`/sales/documents/${id}/validate`));
const make = async (...a: Parameters<typeof create>) => validate((await create(...a)).id);
const convert = (id: number, type: string) => admin.post("/sales/documents/convert", { type, sourceIds: [id], date: day() });
const next = async (id: number, type: string) => validate((await ok(convert(id, type))).id);
const issues = async (id: number) => (await ok(admin.get(`/sales/documents/${id}/check`))).issues as { level: string; message: string }[];
/** Credit note of a whole document, with its stock options and changes to its lines. */
const credit = async (id: number, stock: object = {}, change: (l: any) => any = (l) => l) => {
  const d = await ok(convert(id, "credit_note"));
  await ok(admin.put(`/sales/documents/${d.id}`, { ...d, lines: d.lines.map(change), ext: { ...d.ext, stock: { ...d.ext?.stock, ...stock } } }));
  return validate(d.id);
};
const stockOf = async (id: number) => (await sql("select coalesce(sum(quantity), 0) / 1000.0 as q from stock_movements where variant_id = ?", id))[0].q as number;

beforeAll(async () => {
  await startApp();
  admin = await session("admin", "admin-test-pass");
  const company = (await admin.get("/core/settings/company")).data;
  await ok(admin.put("/core/settings/company", { ...company, matriculeFiscal: "1234567/A/M/000" }));
});
afterAll(stopApp);



describe("avoirs", () => {
  it("give back what is left of the price, whatever came first: return, price correction, or a correction of a part", async () => {
    const [c, a] = [await customer(), await article(100)];
    const first = await make("invoice", c.id, [line(a.id, 10, 100)]);
    await credit(first.id, {}, (l) => ({ ...l, quantity: 4000 }));
    await credit(first.id, { restock: false }, (l) => ({ ...l, unitPrice: 20_000 })); // on the 6 left
    const rest = await ok(convert(first.id, "credit_note"));
    expect(rest.lines[0]).toMatchObject({ quantity: 6000, unitPrice: 80_000 });
    await validate(rest.id);
    expect(await stockOf(a.id)).toBe(100);

    const second = await make("invoice", c.id, [line(a.id, 10, 100)]);
    await credit(second.id, { restock: false }, (l) => ({ ...l, quantity: 3000, unitPrice: 20_000 }));
    await credit(second.id, {}, (l) => ({ ...l, quantity: 3000, unitPrice: 80_000 })); // those three
    expect((await ok(convert(second.id, "credit_note"))).lines[0]).toMatchObject({ quantity: 7000, unitPrice: 100_000 });
  });

  it("keep the corrected price when someone without the price right saves them", async () => {
    const role = await ok(admin.post("/core/roles", { name: "Retours", permissions: ["sales.credit_note.view", "sales.credit_note.edit", "sales.invoice.view"] }));
    await ok(admin.post("/core/users", { username: "retours", name: "Retours", roleIds: [role.id], password: "retours-pass" }));
    const clerk = await session("retours", "retours-pass");
    const [c, a] = [await customer(), await article(100)];
    const f = await make("invoice", c.id, [line(a.id, 10, 100)]);
    await credit(f.id, { restock: false }, (l) => ({ ...l, unitPrice: 20_000 }));
    const d = await ok(clerk.post("/sales/documents/convert", { type: "credit_note", sourceIds: [f.id], date: day() }));
    const saved = await ok(clerk.put(`/sales/documents/${d.id}`, { ...d, lines: d.lines.map((l: any) => ({ ...l, quantity: 5000, unitPrice: 999_000 })) }));
    expect(saved.lines[0]).toMatchObject({ quantity: 5000, unitPrice: 80_000 });
  });

  it("point out articles that are not on the invoice, before they come into the stock", async () => {
    const [c, a, b] = [await customer(), await article(100), await article(5)];
    const d = await ok(convert((await make("invoice", c.id, [line(a.id, 10, 100)])).id, "credit_note"));
    const put = (stock: object) => ok(admin.put(`/sales/documents/${d.id}`, { ...d, updatedAt: undefined, lines: [line(b.id, 900, 1)], ext: { stock } }));
    await put({});
    expect((await issues(d.id)).map((i) => `${i.level} ${i.message}`)).toEqual([expect.stringMatching(new RegExp(`^warn Lignes ajoutées à la main.*${b.sku} \\(900\\)`))]);
    await put({ restock: false });
    expect(await issues(d.id)).toEqual([]);
  });

  it("stay with the customer of their invoice", async () => {
    const [c, other, a] = [await customer(), await customer(), await article(100)];
    const d = await ok(convert((await make("invoice", c.id, [line(a.id, 10, 100)])).id, "credit_note"));
    const moved = await ok(admin.put(`/sales/documents/${d.id}`, { ...d, customerId: other.id, lines: [line(a.id, 10, 100)] }));
    expect(moved.sources).toEqual([]);
    expect((await admin.post(`/sales/documents/${d.id}/validate`)).status).toBe(409);
  });

  it("count in what a customer was invoiced", async () => {
    const [c, a] = [await customer(), await article(100)];
    await credit((await make("invoice", c.id, [line(a.id, 10, 100)])).id, {}, (l) => ({ ...l, quantity: 4000 }));
    const list = await ok(admin.get(`/sales/customers?q=${c.code}`));
    expect(list.items[0].invoiced).toBe(1_191_000 - 476_000);
    expect(list.sums.ca).toBe(1_191_000 - 476_000);
  });
});

describe("goods given back are not delivered any more", () => {
  const order = async () => {
    const [c, a] = [await customer(), await article(100)];
    return { a, o: await make("order", c.id, [line(a.id, 10, 100)]) };
  };

  it("cancelling the BL does not bring them back a second time", async () => {
    const { a, o } = await order();
    const bl = await next(o.id, "delivery");
    await credit((await next(o.id, "invoice")).id, {}, (l) => ({ ...l, quantity: 4000 }));
    expect(await stockOf(a.id)).toBe(94);
    await ok(admin.post(`/sales/documents/${bl.id}/cancel`, { reason: "Erreur" }));
    expect(await stockOf(a.id)).toBe(100);
  });

  it("an invoice or order whose goods came back makes no BL without a movement", async () => {
    const { a, o } = await order();
    const f = await next(o.id, "invoice");
    await credit(f.id, {}, (l) => ({ ...l, quantity: 4000 }));
    const bl = await ok(convert(f.id, "delivery"));
    expect(bl.lines[0].quantity).toBe(6000);
    await ok(admin.del(`/sales/documents/${bl.id}`));
    await credit(f.id);
    for (const id of [f.id, o.id]) expect((await convert(id, "delivery")).data.error?.message).toMatch(/ou rendu par un avoir/);
    expect((await ok(admin.get(`/sales/documents/${f.id}`))).lines[0].transformed).toEqual({ credit_note: 10_000, delivery: 0 });
    expect(await stockOf(a.id)).toBe(100);
  });
});

describe("links between documents", () => {
  it("say that a BL is invoiced when its order was invoiced directly", async () => {
    const [c, a] = [await customer(), await article(100)];
    const o = await make("order", c.id, [line(a.id, 10, 100)]);
    const bl = await next(o.id, "delivery");
    const { uninvoicedDeliveries } = await import("./modules/sales/figures");
    const waiting = () => uninvoicedDeliveries("9999").find((d) => d.id === bl.id)?.amount;
    expect(waiting()).toBe(1_190_000);
    await next(o.id, "invoice");
    expect(waiting()).toBeUndefined();
  });

  it("follow the lines: none is missing, none stays with a former customer or a finished document", async () => {
    const [c, other, a] = [await customer(), await customer(), await article(100)];
    const o = await make("order", c.id, [line(a.id, 10, 100)]);
    // a line that names its source is enough
    const f = await create("invoice", c.id, [line(a.id, 4, 100, { sourceLineId: o.lines[0].id })]);
    expect(f.sources.map((s: any) => s.id)).toEqual([o.id]);
    expect((await admin.post(`/sales/documents/${o.id}/cancel`, { reason: "Erreur" })).status).toBe(409);
    expect((await ok(admin.put(`/sales/documents/${f.id}`, { ...f, customerId: other.id, lines: [line(a.id, 4, 100)] }))).sources).toEqual([]);
    await next(o.id, "invoice");
    const o2 = await make("order", c.id, [line(a.id, 5, 100)]);
    const merged = await ok(admin.post("/sales/documents/convert", { type: "invoice", sourceIds: [o.id, o2.id], date: day() }));
    expect(merged.sources.map((s: any) => s.id)).toEqual([o2.id]);
    expect(merged.internalNotes).toBe(`Origine : ${o2.number}`);
  });
});

it("cancels once, even when asked twice at the same moment", async () => {
  const [c, a] = [await customer(), await article(100)];
  const bl = await make("delivery", c.id, [line(a.id, 10, 100)]);
  const both = await Promise.all(["Un", "Deux"].map((reason) => admin.post(`/sales/documents/${bl.id}/cancel`, { reason })));
  expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(await sql("select count(*) as n from audit_log where entity = 'sales.document' and action = 'cancel' and entity_id = ?", bl.id)).toEqual([{ n: 1 }]);
});

describe("drafts on things deleted by someone else", () => {
  it("say that the price list is gone instead of « Erreur interne »", async () => {
    const [c, a] = [await customer(), await article()];
    const list = await ok(admin.post("/products/price-lists", { name: "Essai", code: "ESSAI", pricesIncludeTax: false, basis: "manual", baseListId: null, adjustmentBp: 0, floorAtCost: false, floorMarginBp: 0, isDefault: false, isActive: true, position: 9 }));
    const d = await create("order", c.id, [line(a.id, 1, 10)], { priceListId: list.id });
    await ok(admin.del(`/products/price-lists/${list.id}`));
    const saved = await admin.put(`/sales/documents/${d.id}`, { ...d, priceListId: list.id });
    expect([saved.status, saved.data.error.message]).toEqual([422, expect.stringContaining("elle a été supprimée")]);
    await ok(admin.put(`/sales/documents/${d.id}`, { ...(await ok(admin.get(`/sales/documents/${d.id}`))) }));
    // the same for a customer: an answer, not a breakdown
    expect((await admin.post("/sales/customers", { code: `INT${++n}`, name: "Client", priceListId: list.id })).status).toBe(409);
  });
});
