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
    expect(new Set(stock.ids)).toEqual(new Set(["stock.low", "stock.negative"]));
    expect(stock.cash).toBeNull();
    const seller = await areas("sales.invoice.view");
    expect(seller.figures).toEqual(["sales.turnover"]); // no margin without the purchase costs
    expect(seller.ids).not.toContain("sales.margin");
    const cashier = await areas("payments.customer.view");
    expect(cashier.figures).toEqual(["payments.owed.customer"]);
    expect(cashier.cash!.weeks.every((w) => !w.out)).toBe(true);
    const tax = await areas("accounting.declaration.view");
    expect(tax.figures).toEqual(["accounting.vat"]);
    expect(tax.ids.every((i) => i.startsWith("accounting."))).toBe(true);
  });

  it("needs its own rights to see it and to change the thresholds", async () => {
    const none = await userWith("sales.invoice.view");
    expect((await none.get("/core/radar")).status).toBe(403);
    const viewer = await userWith("core.radar.view");
    expect((await viewer.put("/core/radar/settings", (await radar()).settings)).status).toBe(403);
    const roles = (await admin.get("/core/roles")).data.items;
    const perms = async (name: string) => (await admin.get(`/core/roles/${roles.find((r: any) => r.name === name).id}`)).data.permissions;
    expect(await perms("Gérant")).toEqual(expect.arrayContaining(["core.radar.view", "core.radar.manage"]));
    expect(await perms("Comptable")).toContain("core.radar.view");
    expect(await perms("Commercial")).not.toContain("core.radar.view");
  });
});
