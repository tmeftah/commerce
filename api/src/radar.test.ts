// The radar: each module reports, everyone sees only what their other rights allow.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { shiftDate, type RadarView } from "@app/shared";
import { session, startApp, stopApp, type Client } from "./test-app";

let admin: Client;
const today = new Date().toLocaleDateString("sv-SE");
const ago = (n: number) => shiftDate(today, -n);
const radar = async (who: Client = admin) => (await who.get<RadarView>("/core/radar")).data;
const signal = (r: RadarView, id: string) => r.signals.find((s) => s.id === id);
const line = (unitPrice: number) => ({ sourceLineId: null, variantId: null, sku: null, description: "Prestation", unit: null, quantity: 1000, unitPrice, discountBp: 0, taxBp: 1900, fodec: false });
let made = 0;
async function userWith(...permissions: string[]) {
  const n = ++made;
  const role = await admin.post("/core/roles", { name: `Rôle ${n}`, description: null, permissions });
  expect(role.status, JSON.stringify(role.data)).toBe(201);
  expect((await admin.post("/core/users", { username: `limite${n}`, name: "Limité", password: "Secret-pass-77", roleIds: [role.data.id] })).status).toBe(201);
  return session(`limite${n}`, "Secret-pass-77");
}
async function document(module: "sales" | "purchases", type: string, date: string, partyId: number, unitPrice: number, more: object = {}) {
  const d = await admin.post(`/${module}/documents`, { type, date, ...(module === "sales" ? { customerId: partyId } : { supplierId: partyId }), lines: [line(unitPrice)], ...more });
  expect(d.status, JSON.stringify(d.data)).toBe(201);
  const v = await admin.post(`/${module}/documents/${d.data.id}/validate`);
  expect(v.status, JSON.stringify(v.data)).toBe(200);
  return v.data;
}

beforeAll(async () => {
  await startApp();
  admin = await session("admin", "admin-test-pass");
  await admin.put("/core/settings/company", { ...(await admin.get("/core/settings/company")).data, matriculeFiscal: "1234567/A/M/000" });
});
afterAll(stopApp);

describe("radar", () => {
  let customer: any, supplier: any;
  beforeAll(async () => {
    customer = (await admin.post("/sales/customers", { code: "RD1", name: "Client radar", kind: "company", matriculeFiscal: "7654321/A/M/000", creditLimit: 1_000_000 })).data;
    supplier = (await admin.post("/products/suppliers", { code: "RDF", name: "Fournisseur radar" })).data;
  });

  it("goes from watched to urgent as an invoice gets late, and moves with the settings", async () => {
    const before = await radar();
    const late0 = signal(before, "payments.overdue.customer")?.amount ?? 0;
    const inv = await document("sales", "invoice", ago(50), customer.id, 2_000_000, { dueDate: ago(20) });
    const r = await radar();
    const s = signal(r, "payments.overdue.customer")!;
    expect(s.amount).toBe(late0 + inv.total);
    expect(s.items).toContainEqual({ label: "Client radar", amount: inv.total, url: `/payments/statement/clients/${customer.id}` });
    expect(r.cash!.late.in - before.cash!.late.in).toBe(inv.total);
    expect(signal(r, "payments.credit")).toMatchObject({ level: "watch" });
    if (s.level === "act") throw new Error("the short demo has old unpaid invoices: this test no longer shows the change of level");
    expect((await admin.put("/core/radar/settings", { ...r.settings, lateDays: 10 })).status).toBe(200);
    expect(signal(await radar(), "payments.overdue.customer")!.level).toBe("act");
    expect((await admin.put("/core/radar/settings", { ...r.settings, aheadDays: 0 })).data.error.fields).toHaveProperty("aheadDays");
    expect((await admin.put("/core/radar/settings", r.settings)).status).toBe(200);
  });

  it("does not call late, nor expect again, what an advance already covers", async () => {
    const c = (await admin.post("/sales/customers", { code: "RD2", name: "Client en avance", kind: "company", matriculeFiscal: "7654323/A/M/000" })).data;
    const before = await radar();
    const inv = await document("sales", "invoice", ago(50), c.id, 1_000_000, { dueDate: ago(20) });
    const advance = (amount: number) => admin.post("/payments/payments", { partyKind: "customer", direction: "in", partyId: c.id, date: ago(5), method: "transfer", amount, allocations: [] });
    const late = async () => ((await radar()).signals.find((s) => s.id === "payments.overdue.customer")?.amount ?? 0) - (signal(before, "payments.overdue.customer")?.amount ?? 0);
    expect((await advance(inv.total - 200_000)).status).toBe(201);
    expect(await late()).toBe(200_000);
    expect((await radar()).cash!.late.in - before.cash!.late.in).toBe(200_000);
    expect((await advance(300_000)).status).toBe(201);
    expect(await late()).toBe(0);
    expect((await radar()).cash!.late.in).toBe(before.cash!.late.in);
    const row = (await admin.get("/payments/balances/customer")).data.items.find((b: any) => b.id === c.id);
    expect(row).toMatchObject({ balance: -100_000, overdue: 0 });
  });

  it("asks for the invoice of old deliveries and receipts, until it is made", async () => {
    const d = await document("sales", "delivery", ago(40), customer.id, 300_000);
    await document("purchases", "receipt", ago(40), supplier.id, 400_000);
    let r = await radar();
    expect(signal(r, "sales.uninvoiced")).toMatchObject({ level: "act", amount: d.total });
    expect(signal(r, "purchases.uninvoiced")).toMatchObject({ level: "watch", amount: 476_000 });
    const inv = await admin.post("/sales/documents/convert", { sourceIds: [d.id], type: "invoice" });
    expect(inv.status, JSON.stringify(inv.data)).toBe(201);
    expect((await admin.post(`/sales/documents/${inv.data.id}/validate`)).status).toBe(200);
    r = await radar();
    expect(signal(r, "sales.uninvoiced")!.level).toBe("ok");
  });

  it("counts a cheque given to a supplier in the week of its date", async () => {
    const before = await radar();
    const p = await admin.post("/payments/payments", { partyKind: "supplier", direction: "out", partyId: supplier.id, date: today, method: "check", amount: 500_000, instrumentNumber: "CH-1", dueDate: shiftDate(today, 8) });
    expect(p.status, JSON.stringify(p.data)).toBe(201);
    const r = await radar();
    expect(r.cash!.weeks[1].out - before.cash!.weeks[1].out).toBe(500_000);
    expect(signal(r, "payments.instruments.supplier")).toMatchObject({ level: "watch", due: shiftDate(today, 8) });
  });

  it("opens nothing that the other rights keep closed", async () => {
    const areas = async (...p: string[]) => {
      const v = await radar(await userWith("core.radar.view", ...p));
      return { ids: v.signals.map((s) => s.id.split(".").slice(0, 2).join(".")), figures: v.figures.map((f) => f.id), cash: v.cash };
    };
    expect(await areas()).toEqual({ ids: [], figures: [], cash: null });
    const stock = await areas("stock.levels.view");
    expect(new Set(stock.ids)).toEqual(new Set(["stock.low", "stock.negative", "stock.soon"]));
    expect(stock.cash).toBeNull();
    expect(stock.figures.filter((f) => f !== "stock.abc")).toEqual(["stock.low"]); // no value without the purchase costs
    const seller = await areas("sales.invoice.view");
    expect(seller.figures).toEqual(["sales.turnover", "sales.goal"]); // no margin without the purchase costs
    expect(seller.ids).not.toContain("sales.margin");
    const cashier = await areas("payments.customer.view");
    expect(cashier.figures).toEqual(["payments.collected", "payments.owed.customer"]); // nor the net of the money expected, with one side only
    expect(cashier.cash!.weeks.every((w) => !w.out)).toBe(true);
    const tax = await areas("accounting.declaration.view");
    expect(tax.figures).toEqual(["accounting.vat"]);
    expect(tax.ids.every((i) => i.startsWith("accounting."))).toBe(true);
  });

  it("shows the figures and the daily work without the right to the alerts, and nothing else", async () => {
    const seller = await radar(await userWith("sales.invoice.view", "sales.quote.view", "sales.delivery.view", "payments.customer.view"));
    expect(seller.figures.map((f) => f.id)).toEqual(["sales.turnover", "sales.goal", "sales.quotes", "payments.collected", "payments.owed.customer"]);
    expect(seller.signals.every((s) => s.followUp)).toBe(true);
    expect(seller.signals.map((s) => s.id).sort()).toEqual(["sales.quotes", "sales.silent"]);
    expect(seller).toMatchObject({ cash: null, settings: null });
  });

  it("follows quotes until something is made from them, and orders until they are delivered", async () => {
    const figure = async (id: string) => (await radar()).figures.find((f) => f.id === id)!;
    const [quotes, orders] = [(await figure("sales.quotes")).value, (await figure("sales.orders")).value];
    const q = await document("sales", "quote", ago(10), customer.id, 700_000, { dueDate: shiftDate(today, 5) });
    await document("sales", "quote", ago(10), customer.id, 900_000, { dueDate: ago(1) }); // expired: nobody waits for it
    expect((await figure("sales.quotes")).value - quotes).toBe(700_000);
    expect(signal(await radar(), "sales.quotes")!.items).toContainEqual({ label: `Client radar · ${q.number}`, amount: 700_000, url: `/sales/${q.id}` });
    const order = (await admin.post("/sales/documents/convert", { sourceIds: [q.id], type: "order" })).data;
    expect((await admin.post(`/sales/documents/${order.id}/validate`)).status).toBe(200);
    expect((await figure("sales.quotes")).value).toBe(quotes);
    expect((await figure("sales.orders")).value - orders).toBe(700_000);
    expect((await figure("sales.mine")).value).toBeGreaterThanOrEqual(700_000);
  });

  it("measures the month against the goal, and compares over the period asked", async () => {
    const r = await radar();
    expect(r.settings!.monthlyGoal).toBe(0);
    await admin.put("/core/radar/settings", { ...r.settings, monthlyGoal: 100_000_000 });
    const goal = (await radar()).figures.find((f) => f.id === "sales.goal")!;
    expect(goal).toMatchObject({ unit: "rate", progress: { done: goal.value } });
    expect(goal.progress!.expected).toBeGreaterThanOrEqual(goal.progress!.done);
    await admin.put("/core/radar/settings", r.settings);
    const year = (await admin.get<RadarView>("/core/radar?period=year")).data;
    expect(year.range.from).toBe(`${today.slice(0, 4)}-01-01`);
    expect((await admin.get<RadarView>("/core/radar?period=nonsense")).data.range).toEqual(r.range);
  });

  it("needs its own right to change the thresholds", async () => {
    const viewer = await userWith("core.radar.view");
    expect((await viewer.put("/core/radar/settings", (await radar()).settings)).status).toBe(403);
    const roles = (await admin.get("/core/roles")).data.items;
    const perms = async (name: string) => (await admin.get(`/core/roles/${roles.find((r: any) => r.name === name).id}`)).data.permissions;
    expect(await perms("Gérant")).toEqual(expect.arrayContaining(["core.radar.view", "core.radar.manage"]));
    expect(await perms("Comptable")).toContain("core.radar.view");
    expect(await perms("Commercial")).not.toContain("core.radar.view");
  });
});
