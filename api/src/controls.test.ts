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
const newCustomer = async (code: string, extra = {}) => ok(await admin.post("/sales/customers", { code, name: `Client ${code}`, ...extra })).id as number;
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
    expect((await admin.post("/payments/instruments", { ids, action: "pending", date: today() })).status).toBe(409);
    expect((await settlement(inv.id)).settled).toBe(half);
    ok(await admin.post("/payments/instruments", { ids: [ids[0]], action: "pending", date: today() }));
    expect((await settlement(inv.id)).remaining).toBe(0);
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
