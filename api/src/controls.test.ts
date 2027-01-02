// Controls that protect daily work: no double invoicing, no silent loss, no duplicate, no lost save.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { app, session, startApp, stopApp, type Client } from "./test-app";

let admin: Client;
let clerk: Client; // sells and invoices, may set prices, but has no override
let customer: number;
let supplier: number;
let paint: number;
let service: number;

const today = () => new Date().toLocaleDateString("sv-SE");
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toLocaleDateString("sv-SE");
const line = (variantId: number, quantity = 1_000, unitPrice = 100_000, extra = {}) => ({ variantId, quantity, unitPrice, discountBp: 0, taxBp: 1900, fodec: false, ...extra });

const sale = async (type: string, lines: unknown[], extra = {}, as = admin) =>
  (await as.post("/sales/documents", { type, customerId: customer, date: today(), lines, ...extra }));
const purchase = async (type: string, lines: unknown[], extra = {}) =>
  (await admin.post("/purchases/documents", { type, supplierId: supplier, date: today(), lines, ...extra }));
const ok = <T extends { status: number; data: any }>(r: T) => {
  expect(r.status, JSON.stringify(r.data)).toBeLessThan(300);
  return r.data;
};
const validated = async (type: string, lines: unknown[], extra = {}) => ok(await admin.post(`/sales/documents/${ok(await sale(type, lines, extra)).id}/validate`));
const received = async (type: string, lines: unknown[], extra = {}) => ok(await admin.post(`/purchases/documents/${ok(await purchase(type, lines, extra)).id}/validate`));
const convert = (id: number | number[], type: string, module = "sales") => admin.post(`/${module}/documents/convert`, { type, sourceIds: [id].flat() });
const convertValid = async (id: number, type: string, module = "sales") => ok(await admin.post(`/${module}/documents/${ok(await convert(id, type, module)).id}/validate`));
const newCustomer = async (code: string, extra = {}) => ok(await admin.post("/sales/customers", { code, name: `Client ${code}`, matriculeFiscal: "7654321/B/M/000", ...extra })).id as number;
const newProduct = async (sku: string, extra = {}) => ok(await admin.post("/products/items", { sku, name: `Article ${sku}`, type: "stock", variants: [{ sku }], ...extra }));
const cmp = async (sku: string) => (await admin.get(`/stock/levels?q=${sku}`)).data.items.find((i: any) => i.sku === sku)?.unitCost;
const settlement = async (id: number) => (await admin.get(`/payments/documents/sales/${id}`)).data;

beforeAll(async () => {
  await startApp();
  admin = await session("admin", "admin-test-pass");
  const role = ok(await admin.post("/core/roles", {
    name: "Vendeur", permissions: [
      ...["order", "delivery", "invoice"].flatMap((t) => ["view", "edit", "validate"].map((a) => `sales.${t}.${a}`)), "sales.prices.override", "products.items.view",
    ],
  }));
  ok(await admin.post("/core/users", { username: "vendeur", name: "Vendeur", roleIds: [role.id], password: "vendeur-pass" }));
  clerk = await session("vendeur", "vendeur-pass");
  customer = (await admin.get("/sales/customers?q=C0003")).data.items[0].id;
  supplier = (await admin.get("/products/suppliers?q=F001")).data.items[0].id;
  paint = (await admin.get("/products/lookup?q=PEINT-ACR-BLA")).data.items[0].variantId;
  service = (await admin.get("/products/lookup?q=SRV-POSE")).data.items[0].variantId;
});
afterAll(stopApp);

describe("sales controls", () => {
  it("needs the company's matricule fiscal before invoicing", async () => {
    const inv = ok(await sale("invoice", [line(service)]));
    const r = await admin.post(`/sales/documents/${inv.id}/validate`);
    expect(r.status).toBe(409);
    expect(r.data.error.message).toMatch(/matricule fiscal/);
    const company = (await admin.get("/core/settings/company")).data;
    ok(await admin.put("/core/settings/company", { ...company, matriculeFiscal: "1234567/A/M/000" }));
    ok(await admin.post(`/sales/documents/${inv.id}/validate`));
  });

  it("invoices goods once, whichever path is taken", async () => {
    const order = await validated("order", [line(service, 10_000)]);
    const bl = ok(await convert(order.id, "delivery"));
    ok(await admin.put(`/sales/documents/${bl.id}`, { ...bl, lines: [{ ...bl.lines[0], quantity: 4_000 }] }));
    ok(await admin.post(`/sales/documents/${bl.id}/validate`));
    await convertValid(bl.id, "invoice");

    // the order itself only has the 6 undelivered left to invoice
    const rest = ok(await convert(order.id, "invoice"));
    expect(rest.lines[0].quantity).toBe(6_000);
    expect((await admin.put(`/sales/documents/${rest.id}`, { ...rest, lines: [{ ...rest.lines[0], quantity: 7_000 }] })).status).toBe(422);
    ok(await admin.post(`/sales/documents/${rest.id}/validate`));
    expect((await admin.get(`/sales/documents/${order.id}`)).data.lines[0].transformed).toEqual({ delivery: 4_000, invoice: 10_000 });

    // a delivery note made afterwards has nothing left to invoice
    const bl2 = await convertValid(order.id, "delivery");
    expect(bl2.lines[0].quantity).toBe(6_000);
    expect((await convert(bl2.id, "invoice")).status).toBe(409);
  });

  it("does not count goods twice when an order and its delivery note are invoiced together", async () => {
    const order = await validated("order", [line(service, 5_000)]);
    const bl = await convertValid(order.id, "delivery");
    const inv = ok(await convert([order.id, bl.id], "invoice"));
    expect(inv.lines.reduce((s: number, l: any) => s + l.quantity, 0)).toBe(5_000);
  });

  it("invoices a purchase once", async () => {
    const order = await received("order", [line(service, 3_000)]);
    const receipt = await convertValid(order.id, "receipt", "purchases");
    const inv = ok(await convert(receipt.id, "invoice", "purchases"));
    ok(await admin.put(`/purchases/documents/${inv.id}`, { ...inv, supplierReference: "ONCE-1" }));
    ok(await admin.post(`/purchases/documents/${inv.id}/validate`));
    expect((await convert(order.id, "invoice", "purchases")).status).toBe(409);
  });

  it("blocks sales at a loss or for free, and lets a manager confirm them", async () => {
    const loss = ok(await sale("order", [line(paint, 1_000, 1_000)], {}, clerk));
    const r = await clerk.post(`/sales/documents/${loss.id}/validate`);
    expect(r.status).toBe(409);
    expect(r.data.error.message).toMatch(/Vente à perte : PEINT-ACR-BLA\.$/); // the cost itself is not shown
    for (const free of [line(service, 1_000, 0), line(service, 1_000, 50_000, { discountBp: 10_000 })]) {
      const d = ok(await sale("order", [free], {}, clerk));
      expect((await clerk.post(`/sales/documents/${d.id}/validate`)).data.error.message).toMatch(/Prix à 0/);
    }
    const seen = (await admin.get(`/sales/documents/${loss.id}/check`)).data.issues;
    expect(seen).toEqual([{ level: "warn", message: expect.stringMatching(/pour un coût de/) }]);
    ok(await admin.post(`/sales/documents/${loss.id}/validate`));

    // accepted on the order: the delivery note doesn't ask again
    const bl = ok(await convert(loss.id, "delivery"));
    expect((await clerk.get(`/sales/documents/${bl.id}/check`)).data.issues.filter((i: any) => /perte/.test(i.message))).toEqual([]);

    // the control can be reduced to a warning
    const s = (await admin.get("/sales/settings")).data;
    ok(await admin.put("/sales/settings", { ...s, belowCostMode: "warn" }));
    const again = ok(await sale("order", [line(paint, 1_000, 1_000)], {}, clerk));
    ok(await clerk.post(`/sales/documents/${again.id}/validate`));
    ok(await admin.put("/sales/settings", s));
  });

  it("refuses negative quantities", async () => {
    expect((await sale("invoice", [line(service, -1_000)])).status).toBe(422);
    expect((await purchase("receipt", [line(paint, -1_000)])).status).toBe(422);
  });

  it("limits credit notes to their invoice", async () => {
    const inv = await validated("invoice", [line(service, 2_000)]);
    const cn = ok(await convert(inv.id, "credit_note"));
    const over = await admin.put(`/sales/documents/${cn.id}`, { ...cn, lines: [{ ...cn.lines[0], unitPrice: 900_000 }] });
    expect(over.status).toBe(409);
    expect(over.data.error.message).toMatch(/dépasse/);
    // half now, then no more than the other half
    ok(await admin.put(`/sales/documents/${cn.id}`, { ...cn, lines: [{ ...cn.lines[0], quantity: 1_000 }] }));
    ok(await admin.post(`/sales/documents/${cn.id}/validate`));
    const second = ok(await convert(inv.id, "credit_note"));
    expect((await admin.put(`/sales/documents/${second.id}`, { ...second, lines: [{ ...second.lines[0], unitPrice: 150_000 }] })).status).toBe(409);
    ok(await admin.post(`/sales/documents/${second.id}/validate`));
  });

  it("checks dates: real, not in the future, in invoice order", async () => {
    expect((await sale("invoice", [line(service)], { date: "2026-02-31" })).status).toBe(422);
    expect((await sale("invoice", [line(service)], { dueDate: day(-1) })).status).toBe(422);
    const future = ok(await sale("invoice", [line(service)], { date: day(3) }));
    expect((await admin.post(`/sales/documents/${future.id}/validate`)).data.error.message).toMatch(/futur/);

    await validated("invoice", [line(service)]);
    const late = ok(await sale("invoice", [line(service)], { date: day(-5) }, clerk));
    expect((await clerk.post(`/sales/documents/${late.id}/validate`)).data.error.message).toMatch(/Date antérieure à FA/);
    ok(await admin.post(`/sales/documents/${late.id}/validate`)); // override
  });

  it("closes a period for documents, payments and stock", async () => {
    const old = await validated("order", [line(service)], { date: day(-40) });
    expect((await admin.put("/core/settings/closing", { closedUntil: day(2) })).status).toBe(422);
    ok(await admin.put("/core/settings/closing", { closedUntil: day(-30) }));
    const draft = ok(await sale("order", [line(service)], { date: day(-35) }));
    expect((await admin.post(`/sales/documents/${draft.id}/validate`)).data.error.message).toMatch(/clôturée/);
    expect((await admin.post(`/sales/documents/${old.id}/cancel`, { reason: "x" })).status).toBe(409);
    expect((await admin.post("/payments/payments", { partyKind: "customer", direction: "in", partyId: customer, date: day(-31), method: "cash", amount: 1_000 })).status).toBe(409);
    ok(await admin.put("/core/settings/closing", { closedUntil: null }));
    ok(await admin.post(`/sales/documents/${draft.id}/validate`));
  });

  it("refuses to overwrite a draft saved by someone else", async () => {
    const mine = ok(await sale("order", [line(service)]));
    ok(await admin.put(`/sales/documents/${mine.id}`, { ...mine, reference: "A" }));
    const stale = await admin.put(`/sales/documents/${mine.id}`, { ...mine, reference: "B" });
    expect(stale.status).toBe(409);
    expect(stale.data.error).toMatchObject({ code: "stale", message: expect.stringMatching(/modifié entre-temps par/) });
    expect((await admin.post(`/sales/documents/${mine.id}/validate`, { updatedAt: mine.updatedAt })).data.error.code).toBe("stale");
    expect((await admin.get(`/sales/documents/${mine.id}`)).data.reference).toBe("A");
  });
});

describe("money controls", () => {
  const pay = (partyId: number, body: Record<string, unknown>) => admin.post("/payments/payments", { partyKind: "customer", direction: "in", partyId, date: today(), method: "cash", ...body });

  it("uses a credit note on another invoice", async () => {
    const who = await newCustomer("AVOIR");
    const inv = await validated("invoice", [line(service)], { customerId: who });
    ok(await pay(who, { amount: inv.total, allocations: [{ documentId: inv.id, amount: inv.total }] }));
    const cn = await convertValid(inv.id, "credit_note");
    const next = await validated("invoice", [line(service, 3_000)], { customerId: who });
    expect(ok(await admin.post("/payments/imputations", { kind: "customer", creditNoteId: cn.id, invoiceId: next.id })).amount).toBe(cn.total);
    const s = await settlement(next.id);
    expect(s.remaining).toBe(next.total - cn.total);
    expect((await settlement(cn.id)).remaining).toBe(0);
    expect((await admin.post("/payments/imputations", { kind: "customer", creditNoteId: cn.id, invoiceId: next.id })).status).toBe(409);

    // undone, or freed by cancelling the invoice
    ok(await admin.del(`/payments/imputations/${s.allocations[0].id}`));
    expect((await settlement(cn.id)).remaining).toBe(cn.total);
    ok(await admin.post("/payments/imputations", { kind: "customer", creditNoteId: cn.id, invoiceId: next.id, amount: 1_000 }));
    ok(await admin.post(`/sales/documents/${next.id}/cancel`, { reason: "test" }));
    expect((await settlement(cn.id)).remaining).toBe(cn.total);
  });

  it("counts goods delivered but not invoiced in the credit limit", async () => {
    const who = await newCustomer("PLAFOND", { creditLimit: 150_000 });
    const s = (await admin.get("/payments/settings")).data;
    ok(await admin.put("/payments/settings", { ...s, creditLimitMode: "block" }));
    const bl = async () => ok(await sale("delivery", [line(service)], { customerId: who }, clerk)).id; // 119,000 TTC
    const first = await bl();
    ok(await clerk.post(`/sales/documents/${first}/validate`));
    expect((await admin.get(`/payments/parties/customer/${who}`)).data).toMatchObject({ balance: 0, unbilled: 119_000, exposure: 119_000 });
    const r = await clerk.post(`/sales/documents/${await bl()}/validate`);
    expect(r.data.error.message).toMatch(/Plafond de crédit/);
    // invoicing what was delivered lends nothing more
    await convertValid(first, "invoice");
    expect((await admin.get(`/payments/parties/customer/${who}`)).data).toMatchObject({ unbilled: 0, exposure: 120_000 });
    ok(await admin.put("/payments/settings", s));
  });

  it("asks before recording the same cheque twice", async () => {
    const cheque = { amount: 10_000, method: "check", instrumentNumber: "0099 887", bank: "STB" };
    ok(await pay(customer, cheque));
    const twin = await pay(customer, { ...cheque, instrumentNumber: "0099887" });
    expect(twin.status).toBe(409);
    expect(twin.data.error.code).toBe("duplicate");
    ok(await pay(customer, { ...cheque, allowDuplicate: true }));
    expect((await pay(customer, { amount: 1_000, date: day(4) })).status).toBe(409); // future
  });

  it("does not settle an invoice twice when bounced cheques are presented again together", async () => {
    const who = await newCustomer("IMPAYE");
    const inv = await validated("invoice", [line(service)], { customerId: who }); // 120,000
    const half = inv.total / 2;
    const ids: number[] = [];
    for (const n of ["C-1", "C-2"]) ids.push(ok(await pay(who, { amount: half, method: "check", instrumentNumber: n, allocations: [{ documentId: inv.id, amount: half }] })).id);
    ok(await admin.post("/payments/instruments", { ids, action: "rejected", date: today(), reason: "Sans provision" }));
    ok(await pay(who, { amount: half, allocations: [{ documentId: inv.id, amount: half }] }));
    // the second finds nothing left to settle: its money is an advance, and the user is told
    const again = ok(await admin.post("/payments/instruments", { ids, action: "pending", date: today() }));
    expect(again.freed).toEqual([{ number: expect.any(String), amount: half }]);
    expect((await settlement(inv.id)).remaining).toBe(0);
    expect((await admin.get(`/payments/statement/customer/${who}`)).data.summary).toMatchObject({ balance: -half, unallocated: half });
  });
});

describe("purchase and stock controls", () => {
  it("refuses the same supplier invoice number twice", async () => {
    const inv = await received("invoice", [line(service)], { supplierReference: "FAC 77" });
    const twin = await purchase("invoice", [line(service)], { supplierReference: "fac77" });
    expect(twin.status).toBe(422);
    expect(twin.data.error.fields.supplierReference).toContain(inv.number);
    ok(await admin.post(`/purchases/documents/${inv.id}/cancel`, { reason: "test" }));
    ok(await purchase("invoice", [line(service)], { supplierReference: "FAC77" }));
  });

  it("restores the average cost when a receipt is cancelled, and ignores receipts without price", async () => {
    const v = (await newProduct("CMP-1")).variants[0].id;
    await received("receipt", [line(v, 10_000, 10_000)]);
    expect(await cmp("CMP-1")).toBe(10_000);
    const wrong = await received("receipt", [line(v, 10_000, 90_000)]);
    expect(await cmp("CMP-1")).toBe(50_000);
    await received("receipt", [line(v, 20_000, 20_000)]);
    ok(await admin.post(`/purchases/documents/${wrong.id}/cancel`, { reason: "erreur de prix" }));
    expect(await cmp("CMP-1")).toBe(Math.round((10 * 10_000 + 20 * 20_000) / 30)); // as if it never came in

    const before = await cmp("CMP-1");
    const free = ok(await purchase("receipt", [line(v, 100_000, 0)]));
    expect((await admin.get(`/purchases/documents/${free.id}/check`)).data.issues).toEqual([{ level: "warn", message: expect.stringMatching(/sans prix d'achat/) }]);
    ok(await admin.post(`/purchases/documents/${free.id}/validate`));
    expect(await cmp("CMP-1")).toBe(before);
  });

  it("weighs stock entered before the first receipt at its own cost", async () => {
    const v = (await newProduct("CMP-2", { suppliers: [{ supplierId: supplier, purchasePrice: 10_000, isPreferred: true }] })).variants[0].id;
    const wh = (await admin.get("/stock/warehouses/options")).data[0].id;
    const op = ok(await admin.post("/stock/operations", { type: "adjustment", date: today(), warehouseId: wh, lines: [{ variantId: v, quantity: 10_000 }] }));
    ok(await admin.post(`/stock/operations/${op.id}/validate`));
    const r = await received("receipt", [line(v, 10_000, 30_000)]);
    expect(await cmp("CMP-2")).toBe(20_000);
    ok(await admin.post(`/purchases/documents/${r.id}/cancel`, { reason: "test" }));
    expect(await cmp("CMP-2")).toBe(10_000);
  });
});

describe("data safety", () => {
  it("keeps products and variants that documents use", async () => {
    const p = await newProduct("USED-1", { type: "service" });
    const unused = await newProduct("FREE-1");
    await validated("order", [line(p.variants[0].id)]);
    expect((await admin.del(`/products/items/${p.id}`)).status).toBe(409);
    const swap = await admin.put(`/products/items/${p.id}`, { ...p, sku: "USED-2", variants: [{ sku: "USED-2" }] });
    expect(swap.status).toBe(409);
    expect(swap.data.error.message).toMatch(/USED-1/);
    ok(await admin.del(`/products/items/${unused.id}`));
  });

  it("makes an administrator on a default password choose another one first", async () => {
    const { flagDefaultPasswords } = await import("./db/seed");
    ok(await admin.post("/core/users", { username: "patron", name: "Patron", isSuperadmin: true, password: "change-me-now" }));
    await flagDefaultPasswords();
    const boss = await session("patron", "change-me-now");
    expect((await boss.get("/auth/me")).data.user.mustChangePassword).toBe(true);
    expect((await boss.get("/products/items")).data.error.code).toBe("password_change_required");
    expect((await boss.put("/auth/password", { current: "change-me-now", next: "admin1234" })).status).toBe(422);
    ok(await boss.put("/auth/password", { current: "change-me-now", next: "un-vrai-secret" }));
    expect((await boss.get("/products/items")).status).toBe(200);
    expect((await admin.get("/auth/me")).data.user.mustChangePassword).toBe(false);
    expect((await app.request("http://test/api/health")).status).toBe(200);
  });

  it("copies backups to a second place", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const { backupDatabase, copyBackup, latestBackupAge } = await import("./lib/backup");
    expect(latestBackupAge()).toBeNull();
    const file = await backupDatabase();
    expect(latestBackupAge()).toBeLessThan(60_000);
    const { copy, sameDisk } = copyBackup(file, path.join(path.dirname(file), "copie"));
    expect(fs.statSync(copy).size).toBe(fs.statSync(file).size);
    expect(sameDisk).toBe(true);
  });
});

describe("security", () => {
  let manager: Client;
  let plain: number; // a role the manager may give
  let strong: number; // one they may not
  const user = (username: string, extra = {}) => ({ username, name: username, roleIds: [] as number[], password: "un-bon-secret", ...extra });
  const login = async (username: string, password: string, forwarded: string) =>
    (await app.request("http://test/api/auth/login", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": forwarded }, body: JSON.stringify({ username, password }) })).status;

  beforeAll(async () => {
    const role = async (name: string, permissions: string[]) => ok(await admin.post("/core/roles", { name, permissions })).id as number;
    const keys: string[] = (await admin.get("/core/permissions")).data.flatMap((m: any) => m.permissions.map((p: any) => p.key));
    const own = await role("Gestion des comptes", [...keys.filter((k) => /^core\.(users|roles)\./.test(k)), "products.items.view"]);
    plain = await role("Lecture articles", ["products.items.view"]);
    strong = await role("Tout le stock", ["stock.*"]);
    ok(await admin.post("/core/users", user("gestion", { roleIds: [own] })));
    manager = await session("gestion", "un-bon-secret");
  });

  it("lets nobody give rights they don't have", async () => {
    const me = (await manager.get("/auth/me")).data.user;
    const myRoles = (await admin.get(`/core/users/${me.id}`)).data.roleIds;
    const mine = user("gestion", { roleIds: myRoles, password: "" });
    expect((await manager.put(`/core/users/${me.id}`, { ...mine, isSuperadmin: true })).status).toBe(403);
    expect((await manager.put(`/core/users/${me.id}`, { ...mine, roleIds: [...myRoles, strong] })).status).toBe(403);
    expect((await manager.post("/core/users", user("complice", { isSuperadmin: true }))).status).toBe(403);
    expect((await manager.post("/core/users", user("complice", { roleIds: [strong] }))).status).toBe(403);
    expect((await manager.post("/core/roles", { name: "Trop", permissions: ["sales.*"] })).status).toBe(403);
    const ownRole = (await manager.get(`/core/roles/${myRoles[0]}`)).data;
    expect((await manager.put(`/core/roles/${myRoles[0]}`, { ...ownRole, permissions: [...ownRole.permissions, "products.costs.view"] })).status).toBe(403);
    const list = (await manager.get("/core/roles")).data.items;
    expect(list.find((r: any) => r.id === plain).grantable).toBe(true);
    expect(list.find((r: any) => r.id === strong).grantable).toBe(false);
    // what they hold can be given, and a role can be narrowed
    ok(await manager.post("/core/users", user("lecteur", { roleIds: [plain] })));
    ok(await manager.put(`/core/roles/${strong}`, { name: "Tout le stock", permissions: ["stock.operations.view"] }));
    ok(await admin.put(`/core/roles/${strong}`, { name: "Tout le stock", permissions: ["stock.*"] }));
  });

  it("protects administrators and stronger accounts from other managers", async () => {
    const root = (await admin.get("/auth/me")).data.user;
    expect((await manager.put(`/core/users/${root.id}`, user("admin", { isSuperadmin: true }))).status).toBe(403);
    expect((await manager.put(`/core/users/${root.id}`, user("admin", { isActive: false, password: "" }))).status).toBe(403);
    expect((await manager.del(`/core/users/${root.id}`)).status).toBe(403);
    const { id } = ok(await admin.post("/core/users", user("magasin2", { roleIds: [strong] })));
    expect((await manager.put(`/core/users/${id}`, user("magasin2", { roleIds: [strong] }))).status).toBe(403);
    ok(await manager.put(`/core/users/${id}`, user("magasin2", { name: "Autre nom", roleIds: [strong], password: "" })));
    expect((await admin.post("/core/users", user("magasin2"))).status).toBe(409);
    // in two steps: without its roles, or under another name, the account would be a weak one
    const same = { name: "Autre nom", password: "" };
    for (const change of [{ roleIds: [] }, { roleIds: [plain] }, { roleIds: [strong], isActive: false }]) expect((await manager.put(`/core/users/${id}`, user("magasin2", { ...same, ...change }))).status).toBe(403);
    expect((await manager.put(`/core/users/${id}`, user("magasin3", { ...same, roleIds: [strong] }))).status).toBe(403);
    expect((await manager.del(`/core/users/${id}`)).status).toBe(403);
    ok(await admin.post("/core/users", user("faible", { roleIds: [plain] })).then(({ data }) => manager.del(`/core/users/${data.id}`)));
  });

  it("does not give a right reserved to administrators through a role that has the whole module", async () => {
    const sales = ok(await admin.post("/core/roles", { name: "Toutes les ventes", permissions: ["sales.*"] }));
    const keep = { name: sales.name, description: null };
    expect((await manager.put(`/core/roles/${sales.id}`, { ...keep, permissions: ["sales.*", "sales.invoice.correct"] })).status).toBe(403);
    ok(await manager.put(`/core/roles/${sales.id}`, { ...keep, permissions: ["sales.*", "sales.quote.view"] }));
  });

  it("archives an article only with the right to", async () => {
    const editor = ok(await admin.post("/core/roles", { name: "Fiches", permissions: ["products.items.view", "products.items.edit"] }));
    ok(await admin.post("/core/users", user("fiches", { roleIds: [editor.id] })));
    const clerk = await session("fiches", "un-bon-secret");
    const item = await newProduct("SEC-ARCHIVE");
    const card = (isActive: boolean) => ({ sku: "SEC-ARCHIVE", name: "Article", variants: [{ sku: "SEC-ARCHIVE" }], isActive });
    expect((await clerk.post(`/products/items/${item.id}/archive`, { active: false })).status).toBe(403);
    expect(ok(await clerk.put(`/products/items/${item.id}`, card(false))).isActive).toBe(true);
    expect(ok(await admin.put(`/products/items/${item.id}`, card(false))).isActive).toBe(false);
    expect(ok(await clerk.put(`/products/items/${item.id}`, card(true))).isActive).toBe(false);
  });

  it("limits wrong passwords whatever address is claimed", async () => {
    const { config } = await import("./config");
    config.trustProxy = true;
    ok(await admin.post("/core/users", user("cible")));
    // the visitor changes the first address, the proxy adds the real one at the end; all sent at once
    const first = await Promise.all(Array.from({ length: 12 }, (_, i) => login("cible", "faux", `10.0.0.${i}, 41.1.1.1`)));
    expect(first.filter((s) => s === 401)).toHaveLength(8);
    expect(first.filter((s) => s === 429)).toHaveLength(4);
    expect(await login("cible", "un-bon-secret", "41.1.1.2")).toBe(200);
    // many addresses: the account's own limit stops them
    const many = await Promise.all(Array.from({ length: 35 }, (_, i) => login("cible", "faux", `41.2.2.${i}`)));
    expect(many.filter((s) => s === 401)).toHaveLength(30);
    expect(await login("cible", "un-bon-secret", "41.3.3.3")).toBe(429);
    // the owner is connected from there: a stranger can't keep them out
    expect(await login("cible", "un-bon-secret", "41.1.1.2")).toBe(200);
    const said = (await admin.get("/core/audit?q=cible")).data.items.map((a: any) => a.action);
    expect(said.filter((a: string) => a === "login_blocked").length).toBeGreaterThanOrEqual(2);
    expect(said.filter((a: string) => a === "login_failed").length).toBeLessThanOrEqual(2); // not one line for each
    // without a proxy, the header is only what the visitor wrote
    config.trustProxy = false;
    ok(await admin.post("/core/users", user("directe")));
    const direct = await Promise.all(Array.from({ length: 12 }, (_, i) => login("directe", "faux", `41.4.4.${i}`)));
    expect(direct.filter((s) => s === 429)).toHaveLength(4);
  });

  it("refuses changes sent by another site, and keeps answers out of the cache", async () => {
    const send = (headers: Record<string, string>) => app.request("http://test/api/auth/logout", { method: "POST", headers, body: "{}" });
    const json = { "content-type": "application/json; charset=utf-8" };
    expect((await send(json)).status).toBe(200);
    expect((await send({ ...json, "sec-fetch-site": "same-origin" })).status).toBe(200);
    for (const site of ["same-site", "cross-site"]) expect((await send({ ...json, "sec-fetch-site": site })).status).toBe(403);
    for (const type of ["text/plain; x=application/json", "text/plain", ""]) expect((await send({ "content-type": type })).status, type).toBe(415);
    const r = await app.request("http://test/api/health");
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(r.headers.get("content-security-policy")).toMatch(/default-src 'self'; script-src 'self';.*worker-src 'self' blob:;.*object-src 'none'/); // blob: large Excel files are unpacked in a worker
    expect((await app.request("http://test/api/theme/style.css")).headers.get("cache-control")).toBe("no-cache");
  });

  it("disconnects the other devices when the password changes", async () => {
    ok(await admin.post("/core/users", user("deux")));
    const [here, there] = [await session("deux", "un-bon-secret"), await session("deux", "un-bon-secret")];
    expect((await here.put("/auth/password", { current: "un-bon-secret", next: "deux2026" })).status).toBe(422);
    expect((await here.put("/auth/password", { current: "un-bon-secret", next: "motdepasse" })).status).toBe(422);
    ok(await here.put("/auth/password", { current: "un-bon-secret", next: "encore-meilleur" }));
    expect((await here.get("/auth/me")).status).toBe(200);
    expect((await there.get("/auth/me")).status).toBe(401);
    for (let i = 0; i < 8; i++) await here.put("/auth/password", { current: "faux", next: "encore-un-autre" });
    expect((await here.put("/auth/password", { current: "encore-meilleur", next: "encore-un-autre" })).status).toBe(429);
  });

  it("sends no purchase cost to those who may not see it", async () => {
    const list = (await clerk.get("/products/options")).data.priceLists[0];
    expect(list).toMatchObject({ basis: null, baseListId: null, adjustmentBp: null, floorAtCost: null, floorMarginBp: null });
    expect((await clerk.get("/products/price-lists")).status).toBe(403);
    const { productId } = (await admin.get("/products/lookup?q=PEINT-ACR-BLA")).data.items[0];
    const sheet = ok(await clerk.get(`/products/items/${productId}`));
    expect(sheet).not.toHaveProperty("search");
    expect(sheet.variants[0].cost).toBeUndefined();
    expect(sheet.resolvedPrices.length).toBeGreaterThan(0);
    for (const p of sheet.resolvedPrices) for (const k of ["source", "floored"]) expect(p).not.toHaveProperty(k);
    expect((await admin.get(`/products/items/${productId}`)).data.resolvedPrices[0]).toHaveProperty("source");
  });

  it("converts only documents the user may see", async () => {
    const quote = ok(await sale("quote", [line(service)]));
    expect((await clerk.post("/sales/documents/convert", { type: "order", sourceIds: [quote.id] })).status).toBe(403);
  });

  it("refuses oversized requests", async () => {
    expect((await admin.post("/core/roles", { name: "x".repeat(3 * 1024 * 1024) })).status).toBe(413);
  });
});

describe("steps in any order", () => {
  let n = 0;
  const stocked = async (quantity: number) => {
    const sku = `FREE-ORDER-${++n}`;
    const id = (await newProduct(sku)).variants[0].id as number;
    const wh = (await admin.get("/stock/warehouses/options")).data[0].id;
    if (quantity) ok(await admin.post(`/stock/operations/${ok(await admin.post("/stock/operations", { type: "adjustment", date: today(), warehouseId: wh, lines: [{ variantId: id, quantity }] })).id}/validate`));
    return { sku, id };
  };
  const level = async (sku: string) => (await admin.get(`/stock/levels?q=${sku}`)).data.items.find((i: any) => i.sku === sku);
  const cancel = (id: number, module = "sales") => admin.post(`/${module}/documents/${id}/cancel`, { reason: "test" });
  const link = (id: number, module = "sales", as = admin) => as.post(`/${module}/documents/${id}/link`);
  const lowerTo = async (doc: any, quantity: number, module = "sales") => ok(await admin.put(`/${module}/documents/${doc.id}`, { ...doc, lines: [{ ...doc.lines[0], quantity }] }));

  it("links a delivery note typed by hand to the orders waiting for it, splitting its line", async () => {
    const a = await stocked(20_000);
    const o1 = await validated("order", [line(a.id, 4_000)]);
    const o2 = await validated("order", [line(a.id, 3_000)]);
    const bl = ok(await sale("delivery", [line(a.id, 9_000, 77_000)]));
    expect((await admin.get(`/sales/documents/${bl.id}/links`)).data.items.map((d: any) => d.id)).toEqual([o1.id, o2.id]);
    expect((await admin.get(`/sales/documents/${bl.id}/check`)).data.issues[0].message).toMatch(/Rattacher/);
    const linked = ok(await link(bl.id));
    expect(linked.lines.map((l: any) => [l.quantity, l.sourceLineId, l.unitPrice])).toEqual([[4_000, o1.lines[0].id, 77_000], [3_000, o2.lines[0].id, 77_000], [2_000, null, 77_000]]);
    expect(linked.sources.map((d: any) => d.id).sort()).toEqual([o1.id, o2.id].sort());
    expect(linked.total).toBe(bl.total);
    expect((await admin.get(`/sales/documents/${bl.id}/links`)).data.items).toEqual([]);
    expect((await link(bl.id)).status).toBe(409);
    ok(await admin.post(`/sales/documents/${bl.id}/validate`));
    expect(await level(a.sku)).toMatchObject({ onHand: 11_000, reserved: 0 });
  });

  it("suggests nothing from another customer, a served order or an old direct invoice", async () => {
    const a = await stocked(20_000);
    const done = await validated("order", [line(a.id, 2_000)]);
    await convertValid(done.id, "delivery");
    ok(await sale("order", [line(a.id, 2_000)])); // still a draft
    await validated("order", [line(a.id, 2_000)], { customerId: await newCustomer("LINK-OTHER") });
    await validated("invoice", [line(a.id, 1_000)], { date: day(-10) });
    const bl = ok(await sale("delivery", [line(a.id, 1_000)]));
    expect((await admin.get(`/sales/documents/${bl.id}/links`)).data.items).toEqual([]);
  });

  it("needs the right to see the other document", async () => {
    const a = await stocked(5_000);
    const o = await validated("order", [line(a.id, 1_000)]);
    const role = ok(await admin.post("/core/roles", { name: "Livreur", permissions: ["sales.delivery.view", "sales.delivery.edit"] }));
    ok(await admin.post("/core/users", { username: "livreur", name: "Livreur", roleIds: [role.id], password: "livreur-pass" }));
    const driver = await session("livreur", "livreur-pass");
    const bl = ok(await sale("delivery", [line(a.id, 1_000)]));
    expect((await driver.get(`/sales/documents/${bl.id}/links`)).data.items).toEqual([]);
    expect((await link(bl.id, "sales", driver)).status).toBe(403);
    expect(o.status).toBe("validated");
  });

  it("makes a delivery note from a direct invoice without moving the goods again, nor invoicing it again", async () => {
    const a = await stocked(10_000);
    const inv = await validated("invoice", [line(a.id, 3_000)]);
    const bl = await convertValid(inv.id, "delivery");
    expect((await level(a.sku)).onHand).toBe(7_000);
    expect((await convert(bl.id, "invoice")).status).toBe(409);
    expect((await convert(inv.id, "delivery")).status).toBe(409);
    expect((await cancel(inv.id)).status).toBe(409);
    ok(await cancel(bl.id));
    ok(await cancel(inv.id));
    expect((await level(a.sku)).onHand).toBe(10_000);
    // an invoice made from a BL has nothing left to deliver
    const delivered = await validated("delivery", [line(a.id, 1_000)]);
    const billed = await convertValid(delivered.id, "invoice");
    expect((await convert(billed.id, "delivery")).status).toBe(409);
  });

  it("counts what an order has left across BL and direct invoices; a draft serves nothing", async () => {
    const a = await stocked(10_000);
    const o = await validated("order", [line(a.id, 6_000)]);
    const draft = ok(await convert(o.id, "delivery"));
    expect((await level(a.sku)).reserved).toBe(6_000);
    await lowerTo(draft, 4_000);
    const bl = ok(await admin.post(`/sales/documents/${draft.id}/validate`));
    expect((await level(a.sku)).reserved).toBe(2_000);
    await convertValid(bl.id, "invoice");
    expect((await level(a.sku)).reserved).toBe(2_000);
    await convertValid(o.id, "invoice");
    expect(await level(a.sku)).toMatchObject({ onHand: 4_000, reserved: 0 });
    const row = (await admin.get("/sales/documents?type=order&pageSize=100")).data.items.find((r: any) => r.id === o.id);
    expect(row.pendingLines).toBe(0);
  });

  it("closes the rest of an order, and opens it again", async () => {
    const a = await stocked(10_000);
    const o = await validated("order", [line(a.id, 10_000)]);
    const bl = ok(await convert(o.id, "delivery"));
    const close = (id: number, module = "sales") => admin.post(`/${module}/documents/${id}/close`, { reason: "Le client n'en veut plus" });
    expect((await close(o.id)).data.error.message).toMatch(/brouillon/);
    await lowerTo(bl, 4_000);
    ok(await admin.post(`/sales/documents/${bl.id}/validate`));
    expect((await clerk.post(`/sales/documents/${bl.id}/close`, { reason: "x" })).status).toBe(409); // not an order
    const closed = ok(await close(o.id));
    expect(closed).toMatchObject({ status: "validated", closeReason: "Le client n'en veut plus", targets: [] });
    expect((await level(a.sku)).reserved).toBe(0);
    expect((await convert(o.id, "delivery")).data.error.message).toMatch(/soldée/);
    // what was delivered can still be invoiced
    await convertValid(bl.id, "invoice");
    ok(await admin.post(`/sales/documents/${o.id}/reopen`));
    expect((await level(a.sku)).reserved).toBe(6_000);
    ok(await convert(o.id, "delivery"));
  });

  it("stops waiting for the rest of a closed purchase order", async () => {
    const a = await stocked(0);
    const wh = (await admin.get("/stock/warehouses/options")).data[0].id;
    const o = await received("order", [line(a.id, 10_000, 20_000)]);
    const br = ok(await convert(o.id, "receipt", "purchases"));
    await lowerTo(br, 8_000, "purchases");
    ok(await admin.post(`/purchases/documents/${br.id}/validate`));
    ok(await admin.put("/stock/levels/min", { variantId: a.id, warehouseId: wh, minQty: 10_000 }));
    const missing = async () => ok(await admin.get(`/purchases/needs?warehouseId=${wh}`)).items.filter((n: any) => n.variantId === a.id).map((n: any) => n.quantity);
    expect(await missing()).toEqual([]); // 8 here + 2 awaited
    ok(await admin.post(`/purchases/documents/${o.id}/close`, { reason: "Rupture chez le fournisseur" }));
    expect(await missing()).toEqual([2_000]);
  });

  it("keeps goods returnable after a price correction, at the corrected price", async () => {
    const a = await stocked(20_000);
    const inv = await validated("invoice", [line(a.id, 10_000, 110_000)]);
    const fix = ok(await convert(inv.id, "credit_note"));
    ok(await admin.put(`/sales/documents/${fix.id}`, { ...fix, ext: { stock: { restock: false } }, lines: [{ ...fix.lines[0], unitPrice: 10_000 }] }));
    ok(await admin.post(`/sales/documents/${fix.id}/validate`));
    const back = ok(await convert(inv.id, "credit_note"));
    expect(back.lines[0]).toMatchObject({ quantity: 10_000, unitPrice: 100_000 });
    await lowerTo({ ...back, ext: {} }, 2_000);
    ok(await admin.post(`/sales/documents/${back.id}/validate`));
    expect((await level(a.sku)).onHand).toBe(12_000);
    // the goods themselves are still returned only once
    const rest = ok(await convert(inv.id, "credit_note"));
    expect(rest.lines[0].quantity).toBe(8_000);
    expect((await admin.put(`/sales/documents/${rest.id}`, { ...rest, lines: [{ ...rest.lines[0], quantity: 9_000 }] })).status).toBe(422);
    // and a correction can't exceed the amount left
    expect((await admin.put(`/sales/documents/${rest.id}`, { ...rest, ext: { stock: { restock: false } }, lines: [{ ...rest.lines[0], quantity: 10_000, unitPrice: 109_000 }] })).status).toBe(409);
  });

  it("does not let an advance that was given back settle anything", async () => {
    const c = await newCustomer("REFUND-1");
    const pay = (amount: number, extra = {}) => admin.post("/payments/payments", { partyKind: "customer", direction: "in", partyId: c, date: today(), method: "cash", amount, ...extra });
    const unallocated = async () => (await admin.get(`/payments/statement/customer/${c}`)).data.summary.unallocated;
    const advance = ok(await pay(500_000));
    const refund = ok(await pay(300_000, { direction: "out" }));
    expect(refund).toMatchObject({ refunded: 300_000, unallocated: 0, refunds: [{ id: advance.id, amount: 300_000 }] });
    expect(await unallocated()).toBe(200_000);
    const inv = await validated("invoice", [line(service, 1_000, 400_000)], { customerId: c });
    const settle = (amount: number) => admin.put(`/payments/payments/${advance.id}/allocations`, { allocations: [{ documentId: inv.id, amount }] });
    expect((await settle(300_000)).data.error.fields.allocations).toMatch(/remboursés/);
    ok(await settle(200_000));
    expect(await unallocated()).toBe(0);
    // the advance can't be cancelled under its refund; cancelling the refund frees the money
    expect((await admin.post(`/payments/payments/${advance.id}/cancel`, { reason: "x" })).data.error.message).toMatch(/remboursé par/);
    ok(await admin.post(`/payments/payments/${refund.id}/cancel`, { reason: "x" }));
    ok(await settle(400_000));
    // a refund of a credit note leaves the advances alone
    const cn = await convertValid(inv.id, "credit_note");
    const cnLeft = (await admin.get(`/payments/documents/sales/${cn.id}`)).data.remaining;
    if (cnLeft) expect(ok(await pay(cnLeft, { direction: "out", allocations: [{ documentId: cn.id, amount: cnLeft }] })).refunded).toBe(0);
    const s = (await admin.get(`/payments/statement/customer/${c}`)).data.summary;
    expect(s.unallocated).toBe(100_000);
  });

  it("puts supplier prices back when the document that wrote them is cancelled", async () => {
    const a = await stocked(0);
    const productId = (await admin.get(`/products/lookup?q=${a.sku}`)).data.items[0].productId;
    const price = async () => (await admin.get(`/products/items/${productId}`)).data.suppliers.find((s: any) => s.supplierId === supplier)?.purchasePrice;
    const first = await received("receipt", [line(a.id, 1_000, 20_000)]);
    const wrong = await received("receipt", [line(a.id, 1_000, 200_000)]);
    const third = await received("receipt", [line(a.id, 1_000, 21_000)]);
    ok(await cancel(wrong.id, "purchases"));
    expect(await price()).toBe(21_000); // a later price stands
    ok(await cancel(third.id, "purchases"));
    expect(await price()).toBe(20_000); // not the one of the cancelled receipt
    ok(await cancel(first.id, "purchases"));
    expect(await price()).toBeUndefined(); // nothing bought from them any more
  });

  it("values goods at the supplier's invoice, whichever way it was made", async () => {
    const a = await stocked(0);
    const cost = async (sku: string) => (await level(sku)).unitCost;
    const invoice = async (from: number, quantity: number, unitPrice: number) => {
      const d = ok(await convert(from, "invoice", "purchases"));
      ok(await admin.put(`/purchases/documents/${d.id}`, { ...d, supplierReference: `REPRICE-${++n}`, lines: [{ ...d.lines[0], quantity, unitPrice }] }));
      const issues = (await admin.get(`/purchases/documents/${d.id}/check`)).data.issues;
      expect(issues.some((i: any) => /Prix facturé différent/.test(i.message))).toBe(unitPrice !== 20_000);
      return ok(await admin.post(`/purchases/documents/${d.id}/validate`));
    };
    const br = await received("receipt", [line(a.id, 10_000, 20_000)]);
    const half = await invoice(br.id, 5_000, 30_000);
    expect(await cost(a.sku)).toBe(25_000);
    await invoice(br.id, 5_000, 20_000);
    expect(await cost(a.sku)).toBe(25_000);
    ok(await cancel(half.id, "purchases"));
    expect(await cost(a.sku)).toBe(20_000);
    // receipt and invoice both made from the order
    const b = await stocked(0);
    const o = await received("order", [line(b.id, 10_000, 20_000)]);
    await convertValid(o.id, "receipt", "purchases");
    await invoice(o.id, 10_000, 26_000);
    expect(await level(b.sku)).toMatchObject({ onHand: 10_000, unitCost: 26_000 });
  });

  it("numbers with the year, and goes on after an old format without it", async () => {
    const settings = (await admin.get("/sales/settings")).data;
    expect((await admin.put("/sales/settings", { ...settings, numberFormat: "{PREFIX}-{SEQ5}" })).status).toBe(422);
    const { setSetting } = await import("./core/services");
    setSetting("sales", { ...settings, numberFormat: "{PREFIX}-{SEQ5}" });
    const first = await validated("quote", [line(service)]);
    const { nextFreeNumber } = await import("./lib/numbering");
    let seq = 0;
    expect(nextFreeNumber("{PREFIX}-{SEQ5}", "D", "2027-01-02", () => ++seq, (x) => x === "D-00001" || x === "D-00002")).toBe("D-00003");
    expect(first.number).toMatch(/-\d{5}$/);
    setSetting("sales", settings);
  });
});

describe("correcting a validated invoice", () => {
  let n = 0;
  let c1: number;
  let c2: number;
  const stocked = async (quantity = 20_000) => {
    const sku = `CORRECT-${++n}`;
    const id = (await newProduct(sku)).variants[0].id as number;
    const wh = (await admin.get("/stock/warehouses/options")).data[0].id;
    ok(await admin.post(`/stock/operations/${ok(await admin.post("/stock/operations", { type: "adjustment", date: today(), warehouseId: wh, lines: [{ variantId: id, quantity }] })).id}/validate`));
    return { sku, id };
  };
  const onHand = async (sku: string) => (await admin.get(`/stock/levels?q=${sku}`)).data.items.find((i: any) => i.sku === sku).onHand;
  const correct = (d: any, change = {}, extra = {}, as = admin) => as.post(`/sales/documents/${d.id}/correct`, { ...d, ...change, received: false, reason: "Erreur de client", ...extra });
  const balance = async (c: number) => (await admin.get(`/payments/statement/customer/${c}`)).data.summary.balance;
  beforeAll(async () => {
    c1 = await newCustomer("CORRECT-A");
    c2 = await newCustomer("CORRECT-B", { paymentTermsDays: 30 });
  });

  it("changes customer and lines under the same number and date, with stock and balances right", async () => {
    const [a, b] = [await stocked(), await stocked()];
    const inv = await validated("invoice", [line(a.id, 5_000)], { customerId: c1, date: day(-1) });
    const next = await validated("invoice", [line(service)]); // a later one: the date order must not block
    const d = ok(await correct(inv, { customerId: c2, date: today(), lines: [line(a.id, 2_000), line(b.id, 3_000, 50_000)] }));
    expect(d).toMatchObject({ id: inv.id, number: inv.number, date: day(-1), status: "validated", customerId: c2, correctReason: "Erreur de client", correctedByName: expect.any(String), dueDate: day(29) });
    expect(d.customer.code).toBe("CORRECT-B");
    expect(d.validatedAt).toBe(inv.validatedAt);
    expect(d.stamp).toBe(inv.stamp);
    expect([await onHand(a.sku), await onHand(b.sku)]).toEqual([18_000, 17_000]);
    expect([await balance(c1), await balance(c2)]).toEqual([0, d.total]);
    // the number after stays the next one
    expect(Number((await validated("invoice", [line(service)])).number.slice(-5))).toBe(Number(next.number.slice(-5)) + 1);
    // again, then cancelled: the goods come back once
    const again = ok(await correct(d, { lines: [line(a.id, 4_000)] }));
    expect([await onHand(a.sku), await onHand(b.sku)]).toEqual([16_000, 20_000]);
    ok(await admin.post(`/sales/documents/${again.id}/cancel`, { reason: "x", received: false }));
    expect([await onHand(a.sku), await onHand(b.sku), await balance(c2)]).toEqual([20_000, 20_000, 0]);
    const log = (await admin.get("/core/audit?pageSize=100")).data.items.filter((x: any) => x.action === "correct" && x.entityId === inv.id);
    expect(log).toHaveLength(2);
    expect(log[1].summary).toMatch(/Client CORRECT-A → Client CORRECT-B.*Erreur de client/);
  });

  it("is a right of its own: neither « sales.* » nor a seller has it", async () => {
    const inv = await validated("invoice", [line(service)], { customerId: c1 });
    const user = async (name: string, permissions: string[]) => {
      const role = ok(await admin.post("/core/roles", { name, permissions }));
      ok(await admin.post("/core/users", { username: name, name, roleIds: [role.id], password: `${name}-pass` }));
      return session(name, `${name}-pass`);
    };
    const boss = await user("patronne", ["sales.*", "payments.*"]);
    expect((await correct(inv, {}, {}, boss)).status).toBe(403);
    expect((await correct(inv, {}, {}, clerk)).status).toBe(403);
    expect((await boss.post(`/sales/documents/${inv.id}/correct/check`, { ...inv, received: false })).status).toBe(403);
    const trusted = await user("confiance", ["sales.*", "sales.invoice.correct"]);
    expect(ok(await correct(inv, { reference: "BC-9" }, {}, trusted)).reference).toBe("BC-9");
  });

  it("refuses an invoice the customer has, one that is settled, credited, closed or changed meanwhile", async () => {
    const make = () => validated("invoice", [line(service)], { customerId: c1 });
    const inv = await make();
    expect((await correct(inv, {}, { received: true })).status).toBe(422);
    expect((await correct(inv, {}, { received: undefined })).status).toBe(422);
    expect((await correct(inv, {}, { reason: "" })).status).toBe(422);
    expect((await admin.post(`/sales/documents/${inv.id}/cancel`, { reason: "x", received: true })).data.error.message).toMatch(/avoir/);
    const pay = ok(await admin.post("/payments/payments", { partyKind: "customer", direction: "in", partyId: c1, date: today(), method: "cash", amount: 10_000, allocations: [{ documentId: inv.id, amount: 10_000 }] }));
    expect((await correct(inv)).data.error.message).toMatch(/règlement/);
    ok(await admin.post(`/payments/payments/${pay.id}/cancel`, { reason: "x" }));
    const fixed = ok(await correct(inv, { notes: "ok" }));
    expect((await correct(inv, { notes: "old screen" })).data.error.code).toBe("stale");

    const cn = ok(await convert(fixed.id, "credit_note"));
    expect((await correct(fixed)).data.error.message).toMatch(/avoir brouillon/);
    ok(await admin.post(`/sales/documents/${cn.id}/validate`));
    expect((await correct(fixed)).status).toBe(409);

    const old = await validated("invoice", [line(service)], { customerId: c1, date: day(-3) });
    ok(await admin.put("/core/settings/closing", { closedUntil: day(-2) }));
    expect((await correct(old)).data.error.message).toMatch(/clôturée/);
    ok(await admin.put("/core/settings/closing", { closedUntil: null }));
    for (const d of [await validated("order", [line(service)]), ok(await sale("invoice", [line(service)]))]) expect((await correct(d)).status).toBe(409);
  });

  it("changes nothing when it is refused or only checked", async () => {
    const a = await stocked(5_000);
    const inv = await validated("invoice", [line(a.id, 2_000)], { customerId: c1 });
    const bare = await newCustomer("CORRECT-BARE", { matriculeFiscal: null });
    const seen = (await admin.post(`/sales/documents/${inv.id}/correct/check`, { ...inv, customerId: bare, received: false })).data.issues;
    expect(seen).toEqual([{ level: "block", message: expect.stringMatching(/Matricule fiscal manquant/) }]);
    expect((await correct(inv, { customerId: bare })).status).toBe(409);
    expect((await admin.post(`/sales/documents/${inv.id}/correct/check`, { ...inv, lines: [line(a.id, 3_000)], received: false })).data.issues).toEqual([]);
    expect(await onHand(a.sku)).toBe(3_000);
    expect((await admin.get(`/sales/documents/${inv.id}`)).data).toMatchObject({ customerId: c1, status: "validated", correctedAt: null, total: inv.total });
  });

  it("changes only prices when a delivery note took the goods out", async () => {
    const a = await stocked();
    const bl = await validated("delivery", [line(a.id, 4_000)], { customerId: c1 });
    const inv = await convertValid(bl.id, "invoice");
    for (const change of [{ customerId: c2 }, { lines: [{ ...inv.lines[0], quantity: 3_000 }] }, { lines: [...inv.lines, line(service)] }]) {
      expect((await correct(inv, change)).data.error.message).toMatch(/seuls les prix/);
    }
    const d = ok(await correct(inv, { lines: [{ ...inv.lines[0], unitPrice: 90_000 }] }));
    expect(d.net).toBe(360_000);
    expect(d.sources.map((s: any) => s.id)).toEqual([bl.id]);
    expect(await onHand(a.sku)).toBe(16_000);
    expect((await convert(bl.id, "invoice")).status).toBe(409); // still invoiced
  });

  it("gives an order back when its invoice goes to another customer", async () => {
    const a = await stocked();
    const order = await validated("order", [line(a.id, 4_000)], { customerId: c1 });
    const inv = await convertValid(order.id, "invoice");
    const same = ok(await correct(inv, { lines: [{ ...inv.lines[0], quantity: 3_000 }] }));
    const level = async () => (await admin.get(`/stock/levels?q=${a.sku}`)).data.items[0];
    expect(await level()).toMatchObject({ onHand: 17_000, reserved: 1_000 });
    const d = ok(await correct(same, { customerId: c2 }));
    expect(d.sources).toEqual([]);
    expect(await level()).toMatchObject({ onHand: 17_000, reserved: 4_000 });
  });
});

describe("invoice rules", () => {
  it("needs the matricule fiscal of a company, not of a person", async () => {
    const company = await newCustomer("NO-MF", { matriculeFiscal: null });
    const inv = ok(await sale("invoice", [line(service)], { customerId: company }));
    expect((await admin.post(`/sales/documents/${inv.id}/validate`)).data.error.message).toMatch(/Matricule fiscal manquant/);
    await validated("order", [line(service)], { customerId: company }); // other documents don't need it
    ok(await admin.put(`/sales/customers/${company}`, { ...(await admin.get(`/sales/customers/${company}`)).data, matriculeFiscal: "1111111/B/M/000" }));
    expect(ok(await admin.post(`/sales/documents/${inv.id}/validate`)).customer.matriculeFiscal).toBe("1111111/B/M/000");
    await validated("invoice", [line(service)], { customerId: await newCustomer("PERSON", { matriculeFiscal: null, kind: "individual" }) });
  });

  it("takes an old matricule as it is typed", async () => {
    const old = await newCustomer("OLD-MF", { matriculeFiscal: "12345 X/ANCIEN" });
    expect((await validated("invoice", [line(service)], { customerId: old })).customer.matriculeFiscal).toBe("12345 X/ANCIEN");
    const own = (await admin.get("/core/settings/company")).data;
    expect(ok(await admin.put("/core/settings/company", { ...own, matriculeFiscal: "998/T" })).matriculeFiscal).toBe("998/T");
    await validated("invoice", [line(service)], { customerId: old });
    ok(await admin.put("/core/settings/company", own));
  });

  it("makes an avoir from its invoice only, except an old one with the right to", async () => {
    const free = async (reference: string | null) => ok(await sale("credit_note", [line(service)], { reference }));
    const role = ok(await admin.post("/core/roles", { name: "avoirs", permissions: ["sales.*"] }));
    ok(await admin.post("/core/users", { username: "avoirs", name: "Avoirs", roleIds: [role.id], password: "avoirs-pass" }));
    const boss = await session("avoirs", "avoirs-pass");
    const cn = await free("FA-2019-12");
    expect((await boss.post(`/sales/documents/${cn.id}/validate`)).data.error.message).toMatch(/depuis sa facture/);
    expect((await admin.post(`/sales/documents/${(await free(null)).id}/validate`)).data.error.message).toMatch(/numéro de l'ancienne facture/);
    ok(await admin.post(`/sales/documents/${cn.id}/validate`));
    const inv = await validated("invoice", [line(service)]);
    ok(await boss.post(`/sales/documents/${ok(await convert(inv.id, "credit_note")).id}/validate`));
  });
});

describe("late stock counts", () => {
  let wh: number;
  const at = async (sku: string) => (await admin.get(`/stock/levels?q=${sku}&warehouseId=${wh}`)).data.items.find((i: any) => i.sku === sku)?.onHand ?? 0;
  const operation = async (type: string, lines: unknown[], extra = {}) => ok(await admin.post("/stock/operations", { type, date: today(), warehouseId: wh, lines, ...extra }));
  const validate = async (id: number) => ok(await admin.post(`/stock/operations/${id}/validate`));
  const stocked = async (sku: string, quantity: number) => {
    const variantId = (await newProduct(sku)).variants[0].id as number;
    if (quantity) await validate((await operation("adjustment", [{ variantId, quantity }])).id);
    return variantId;
  };
  const ship = (variantId: number, quantity: number) => validated("delivery", [line(variantId, quantity)], { ext: { stock: { warehouseId: wh } } });
  const receive = (variantId: number, quantity: number) => received("receipt", [line(variantId, quantity)], { ext: { stock: { warehouseId: wh } } });

  beforeAll(async () => {
    wh = ok(await admin.post("/stock/warehouses", { code: "INVT", name: "Dépôt inventaire" })).id;
  });

  it("keeps the sales and receipts made between counting and validating", async () => {
    const v = await stocked("COUNT-1", 20_000);
    const count = await operation("count", [{ variantId: v, quantity: 19_000 }]); // one is missing
    await ship(v, 5_000);
    await receive(v, 2_000);
    expect(ok(await admin.get(`/stock/operations/${count.id}`)).lines[0]).toMatchObject({ expectedQty: 20_000, currentQty: 17_000 });
    // saving something else does not move the moment of the count
    ok(await admin.put(`/stock/operations/${count.id}`, { ...count, notes: "relu" }));
    const done = await validate(count.id);
    expect(done.lines[0]).toMatchObject({ quantity: 19_000, expectedQty: 20_000 });
    expect(await at("COUNT-1")).toBe(16_000);
  });

  it("starts again from the current stock when the quantity is counted again", async () => {
    const v = await stocked("COUNT-2", 20_000);
    const count = await operation("count", [{ variantId: v, quantity: 20_000 }]);
    await ship(v, 5_000);
    ok(await admin.put(`/stock/operations/${count.id}`, { ...count, lines: [{ variantId: v, quantity: 14_000 }] }));
    await validate(count.id);
    expect(await at("COUNT-2")).toBe(14_000);
    // same quantity, but said to include the movements made since
    const again = await operation("count", [{ variantId: v, quantity: 10_000 }]);
    await ship(v, 4_000);
    ok(await admin.put(`/stock/operations/${again.id}`, { ...again, lines: [{ variantId: v, quantity: 10_000, countedAgo: 0 }] }));
    await validate(again.id);
    expect(await at("COUNT-2")).toBe(10_000);
  });

  it("uses the moment the quantity was typed, not the moment it was saved", async () => {
    const v = await stocked("COUNT-3", 20_000);
    await new Promise((r) => setTimeout(r, 40));
    const typed = Date.now();
    await new Promise((r) => setTimeout(r, 40));
    await ship(v, 5_000);
    const count = await operation("count", [{ variantId: v, quantity: 20_000, countedAgo: Date.now() - typed }]);
    await validate(count.id);
    expect(await at("COUNT-3")).toBe(15_000);
  });

  it("zeroes what a full count did not find, but not what came in afterwards", async () => {
    const [counted, missing, late, both] = [await stocked("COUNT-4", 3_000), await stocked("COUNT-5", 6_000), await stocked("COUNT-6", 0), await stocked("COUNT-7", 5_000)];
    const count = await operation("count", [{ variantId: counted, quantity: 3_000 }], { fullCount: true });
    await receive(late, 8_000);
    await receive(both, 4_000);
    await ship(counted, 1_000);
    await validate(count.id);
    expect([await at("COUNT-4"), await at("COUNT-5"), await at("COUNT-6"), await at("COUNT-7")]).toEqual([2_000, 0, 8_000, 4_000]);
    expect(missing).toBeGreaterThan(0);
  });
});

describe("credit notes", () => {
  const stockOf = async (sku: string) => (await admin.get(`/stock/levels?q=${sku}`)).data.items.find((i: any) => i.sku === sku)?.onHand ?? 0;

  it("brings back only the goods that had left", async () => {
    const v = (await newProduct("AVOIR-1")).variants[0].id as number;
    await received("receipt", [line(v, 20_000, 10_000)]);
    const settings = (await admin.get("/stock/settings")).data;
    ok(await admin.put("/stock/settings", { ...settings, invoiceMovesStock: false }));
    // invoiced, never delivered
    const inv = await validated("invoice", [line(v, 5_000)]);
    expect(await stockOf("AVOIR-1")).toBe(20_000);
    await convertValid(inv.id, "credit_note");
    expect(await stockOf("AVOIR-1")).toBe(20_000);
    // order of 10, 4 delivered, all invoiced: only 4 can come back
    const order = await validated("order", [line(v, 10_000)]);
    const bl = ok(await convert(order.id, "delivery"));
    ok(await admin.put(`/sales/documents/${bl.id}`, { ...bl, lines: [{ ...bl.lines[0], quantity: 4_000 }] }));
    ok(await admin.post(`/sales/documents/${bl.id}/validate`));
    const all = await convertValid(order.id, "invoice");
    expect(await stockOf("AVOIR-1")).toBe(16_000);
    const cn = await convertValid(all.id, "credit_note");
    expect(await stockOf("AVOIR-1")).toBe(20_000);
    ok(await admin.post(`/sales/documents/${cn.id}/cancel`, { reason: "test" }));
    expect(await stockOf("AVOIR-1")).toBe(16_000);
    ok(await admin.put("/stock/settings", settings));
    // invoiced and taken out directly: comes back
    const direct = await validated("invoice", [line(v, 3_000)]);
    await convertValid(direct.id, "credit_note");
    expect(await stockOf("AVOIR-1")).toBe(16_000);
  });

  it("sends back to the supplier only what was received", async () => {
    const v = (await newProduct("AVOIR-2")).variants[0].id as number;
    await received("receipt", [line(v, 10_000, 10_000)]);
    const settings = (await admin.get("/stock/settings")).data;
    ok(await admin.put("/stock/settings", { ...settings, supplierInvoiceMovesStock: false }));
    const inv = await received("invoice", [line(v, 4_000, 10_000)], { supplierReference: "AVOIR-2" });
    await convertValid(inv.id, "credit_note", "purchases");
    expect(await stockOf("AVOIR-2")).toBe(10_000);
    ok(await admin.put("/stock/settings", settings));
  });

  it("cannot be dated before the invoice", async () => {
    const inv = await validated("invoice", [line(service, 1_000)]);
    const early = await admin.post("/sales/documents/convert", { type: "credit_note", sourceIds: [inv.id], date: day(-1) });
    expect(early.data.error).toMatchObject({ fields: { date: expect.stringMatching(/^Antérieure à la facture FA/) } });
    const cn = ok(await convert(inv.id, "credit_note"));
    expect((await admin.put(`/sales/documents/${cn.id}`, { ...cn, date: day(-1) })).status).toBe(422);
    ok(await admin.post(`/sales/documents/${cn.id}/validate`));
  });

  it("accepts partial credit notes whose rounding exceeds the invoice, and takes the excess off", async () => {
    for (const [unitPrice, extra] of [[10_003, {}], [10_001, { taxBp: 0, discountBp: 3_333 }]] as [number, object][]) {
      const inv = await validated("invoice", [line(service, 3_000, unitPrice, extra)]);
      const parts: any[] = [];
      for (let i = 0; i < 3; i++) {
        const cn = ok(await convert(inv.id, "credit_note"));
        ok(await admin.put(`/sales/documents/${cn.id}`, { ...cn, lines: [{ ...cn.lines[0], quantity: 1_000 }] }));
        parts.push(ok(await admin.post(`/sales/documents/${cn.id}/validate`)));
      }
      const rounded = parts[0].total * 3;
      expect(rounded).toBeGreaterThan(inv.total - inv.stamp);
      expect(parts.reduce((s, c) => s + c.total, 0)).toBe(inv.total - inv.stamp);
      const last = parts[2];
      expect(last.net + last.fodec + last.tax).toBe(last.total);
      expect(last.taxGroups.reduce((s: number, g: any) => s + g.amount, 0)).toBe(last.tax);
      expect(last.lines[0].net).toBe(last.net);
    }
  });

  it("gives back the TVA invoiced to a customer who is exempt since then", async () => {
    const id = await newCustomer("EXO1");
    const inv = await validated("invoice", [line(service, 1_000)], { customerId: id });
    expect(inv.tax).toBe(19_000);
    const c = ok(await admin.get(`/sales/customers/${id}`));
    ok(await admin.put(`/sales/customers/${id}`, { ...c, vatExempt: true, exemptionRef: "X-1" }));
    const cn = await convertValid(inv.id, "credit_note");
    expect(cn).toMatchObject({ tax: 19_000, total: 119_000 });
    expect((await validated("invoice", [line(service, 1_000)], { customerId: id })).tax).toBe(0);
  });

  it("deducts credit notes from the turnover", async () => {
    const stats = async () => (await admin.get("/core/radar")).data.figures.find((f: any) => f.id === "sales.turnover");
    const top = (s: any) => s.drivers.at(-1).items.find((p: any) => /AVOIR-3/.test(p.label));
    const v = (await newProduct("AVOIR-3")).variants[0].id as number;
    await received("receipt", [line(v, 20_000, 10_000)]);
    const before = await stats();
    const inv = await validated("invoice", [line(v, 10_000, 9_000_000)]);
    const cn = ok(await convert(inv.id, "credit_note"));
    ok(await admin.put(`/sales/documents/${cn.id}`, { ...cn, lines: [{ ...cn.lines[0], quantity: 4_000 }] }));
    ok(await admin.post(`/sales/documents/${cn.id}/validate`));
    let after = await stats();
    expect(after.value - before.value).toBe(54_000_000);
    expect(after.trend).toHaveLength(12);
    expect(after.trend.at(-1).value - before.trend.at(-1).value).toBe(54_000_000);
    expect(top(after)).toMatchObject({ amount: 54_000_000 });
    // a price correction lowers the amount only: 6 left at a cost of 10 DT, for 48 000 DT of sales
    const price = ok(await convert(inv.id, "credit_note"));
    ok(await admin.put(`/sales/documents/${price.id}`, { ...price, ext: { stock: { restock: false } }, lines: [{ ...price.lines[0], unitPrice: 1_000_000 }] }));
    ok(await admin.post(`/sales/documents/${price.id}/validate`));
    after = await stats();
    expect(top(after)).toMatchObject({ amount: 48_000_000 });
    const margin = (await admin.get("/core/radar")).data.figures.find((f: any) => f.id === "sales.margin");
    expect(margin.drivers[0].items.find((p: any) => /AVOIR-3/.test(p.label)).amount).toBe(48_000_000 - 6 * 10_000);
  });
});
