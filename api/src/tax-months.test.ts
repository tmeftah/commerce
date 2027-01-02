// The declarations from one month to the next, seen in January: credit carried, months reopened, rates that change,
// what the dossier and the TEJ file say when documents change afterwards. The date is fixed: the year boundary is part of it.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { latePenalty } from "@app/shared";
import { session, startApp, stopApp, type Client } from "./test-app";

const [oct, nov, dec, jan] = ["2026-10", "2026-11", "2026-12", "2027-01"];
let admin: Client;
let customer: any, supplier: any;

const line = (unitPrice: number) => ({ sourceLineId: null, variantId: null, sku: null, description: "Prestation", unit: null, quantity: 1000, unitPrice, discountBp: 0, taxBp: 1900, fodec: false });
const ok = async (call: Promise<{ status: number; data: any }>) => {
  const r = await call;
  expect(r.status, JSON.stringify(r.data)).toBeLessThan(300);
  return r.data;
};
let n = 0;
async function post(module: "sales" | "purchases", date: string, unitPrice: number) {
  const party = module === "sales" ? { customerId: customer.id } : { supplierId: supplier.id, supplierReference: `F ${++n}` };
  const d = await ok(admin.post(`/${module}/documents`, { type: "invoice", date, ...party, lines: [line(unitPrice)] }));
  return ok(admin.post(`/${module}/documents/${d.id}/validate`));
}
const decl = (p: string) => ok(admin.get(`/accounting/declarations/${p}`));
const list = async (year: string) => (await ok(admin.get(`/accounting/declarations?year=${year}`))).items;
const file = async (p: string, filedOn = "2027-01-10") => {
  const d = await decl(p);
  return ok(admin.post(`/accounting/declarations/${p}/file`, { filedOn, reference: `Q-${p}`, total: d.declaration.total, vatCredit: d.declaration.vat.credit }));
};
const reopen = (p: string) => ok(admin.post(`/accounting/declarations/${p}/reopen`, { reason: "Oubli" }));
const closedUntil = async () => (await ok(admin.get("/core/settings/closing"))).closedUntil;
const unlocked = async (work: () => Promise<unknown>) => {
  const closing = await ok(admin.get("/core/settings/closing"));
  await ok(admin.put("/core/settings/closing", { ...closing, closedUntil: null }));
  await work();
  await ok(admin.put("/core/settings/closing", closing));
};
const titles = (d: any) => d.checks.map((c: any) => c.title).join(" | ");

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-10T10:00:00") });
  await startApp();
  admin = await session("admin", "admin-test-pass");
  await ok(admin.put("/core/settings/company", { ...(await ok(admin.get("/core/settings/company"))), matriculeFiscal: "1234567/A/M/000" }));
  customer = await ok(admin.post("/sales/customers", { code: "TM1", name: "Client", kind: "company", matriculeFiscal: "7654321/A/M/000" }));
  supplier = await ok(admin.post("/products/suppliers", {
    code: "TMF", name: "L'Œil & Fils <SARL>", matriculeFiscal: "1111111/B/A/M/000", withholdingCode: "RS7_000001", email: "a@example.com", phone: "71 000 000", address: "Rue 1", city: "Tunis",
  }));
  // October leaves a credit of 190, November uses 38 of it, December another 19
  await post("purchases", `${oct}-05`, 1_000_000);
  await post("sales", `${nov}-05`, 200_000);
  await post("sales", `${dec}-05`, 100_000);
});
afterAll(() => { stopApp(); vi.useRealTimers(); });

describe("TVA credit", () => {
  it("goes through the months that are not filed yet, and says it may still change", async () => {
    expect((await decl(dec))).toMatchObject({ previousCredit: 152_000, previousProvisional: true, declaration: { vat: { due: 0, credit: 133_000 } } });
    expect(titles(await decl(dec))).toContain("n'est pas déposée");
    const now = await decl(jan);
    expect(now.previousCredit).toBe(133_000);
    expect((await list("2027"))[0]).toMatchObject({ period: jan, vatDue: now.declaration.vat.due, vatCredit: now.declaration.vat.credit });
  });
  it("is the filed one once the month before is filed, and a typed amount that differs is pointed out", async () => {
    await file(oct, "2026-11-20");
    const d = await decl(nov);
    expect(d).toMatchObject({ previousCredit: 190_000, previousProvisional: false });
    const typed = await ok(admin.put(`/accounting/declarations/${nov}`, { inputs: { ...d.inputs, openingCredit: 90_000 }, updatedAt: d.updatedAt }));
    expect(titles(typed)).toContain("Le crédit de TVA saisi n'est pas celui du mois précédent");
    const cleared = await ok(admin.put(`/accounting/declarations/${nov}`, { inputs: { ...d.inputs, openingCredit: null }, updatedAt: typed.updatedAt }));
    expect(titles(cleared)).not.toContain("Le crédit de TVA saisi");
  });
});

describe("in January", () => {
  it("the list still shows the months of last year to file, until they are", async () => {
    expect((await list("2027")).map((m: any) => m.period)).toEqual([jan, dec, nov]);
    expect((await list("2026")).map((m: any) => m.period).slice(0, 3)).toEqual([dec, nov, oct]);
  });
});

describe("a filed month", () => {
  it("does not change because a rate changed in the settings since", async () => {
    await file(nov, "2026-12-20");
    const settings = await ok(admin.get("/accounting/settings"));
    await ok(admin.put("/accounting/settings", { ...settings, tclBp: settings.tclBp * 2 }));
    expect((await decl(nov)).drift).toEqual([]);
    await ok(admin.put("/accounting/settings", settings));
  });
  it("says in the dossier what its documents have become", async () => {
    const before = await ok(admin.get(`/accounting/dossier?from=${nov}&to=${nov}`));
    await unlocked(() => post("sales", `${nov}-20`, 10_000_000));
    expect((await decl(nov)).drift.length).toBeGreaterThan(0);
    const after = await ok(admin.get(`/accounting/dossier?from=${nov}&to=${nov}`));
    expect(JSON.stringify(before)).not.toContain("Montants changés depuis le dépôt");
    expect(JSON.stringify(after)).toContain("Montants changés depuis le dépôt");
  });
  it("once reopened, keeps what was filed: only the difference is due, and only it is late", async () => {
    const filed = await decl(nov);
    const d = await reopen(nov);
    const left = d.declaration.total - filed.declaration.total;
    expect(left).toBeGreaterThan(0);
    expect(d).toMatchObject({ status: "draft", filedOn: null, reference: null, earlier: { filedOn: "2026-12-20", reference: `Q-${nov}`, total: filed.declaration.total, left } });
    expect(d.penalty).toBe(latePenalty(filed.declaration.total, d.deadline, "2026-12-20") + latePenalty(left, d.deadline, "2027-01-10"));
    expect((await list("2026")).find((m: any) => m.period === nov)).toMatchObject({ state: "late", refile: true, filedOn: null });
    const signal = (await ok(admin.get("/core/radar"))).signals.find((s: any) => s.id === `accounting.declaration.${nov}`);
    expect(signal).toMatchObject({ amount: left, title: expect.stringContaining("rouverte") });
    // October is still filed: its month stays closed
    expect(await closedUntil()).toBe("2026-10-31");
  });
  it("stays closed when the months were filed and reopened in another order", async () => {
    await file(dec);
    await file(nov);
    await reopen(dec);
    expect(await closedUntil()).toBe("2026-11-30");
    const d = await ok(admin.post("/sales/documents", { type: "invoice", date: `${nov}-28`, customerId: customer.id, lines: [line(1_000)] }));
    expect((await admin.post(`/sales/documents/${d.id}/validate`)).status).toBe(409);
  });
});

describe("TEJ file", () => {
  const month = () => ok(admin.get(`/accounting/tej/${dec}`));
  const prepare = async () => ok(admin.post(`/accounting/tej/${dec}/prepare`, { version: (await month()).next.version }));
  let payment: any;
  beforeAll(async () => {
    const inv = await post("purchases", `${dec}-10`, 1_234_567);
    const rs = Math.round(inv.total * 0.015);
    payment = await ok(admin.post("/payments/payments", {
      partyKind: "supplier", direction: "out", partyId: supplier.id, date: `${dec}-31`, method: "transfer", amount: inv.total - rs,
      withholdingBase: inv.total, withholdingBp: 150, withholdingCode: "RS7_000001", allocations: [{ documentId: inv.id, amount: inv.total }],
    }));
  });

  it("is escaped, and its totals are those of the certificates, in millimes", async () => {
    const p = await prepare();
    const f = await ok(admin.get(`/accounting/tej/files/${p.files[0].id}`));
    expect(f.name).toBe("1234567A-2026-12-0.xml");
    expect(f.content).not.toMatch(/&(?!amp;|lt;|gt;|quot;|apos;)|<SARL>/);
    const of = (tag: string) => [...f.content.matchAll(new RegExp(`<${tag}>([^<]*)</${tag}>`, "g"))].map((m: any) => m[1]);
    expect(of("MontantRS").reduce((s: number, x: string) => s + Number(x), 0)).toBe(payment.withholding);
    expect(of("DatePayement")).toEqual(["31/12/2026"]);
  });
  it("is said to be out of date when a payment changes before it is sent", async () => {
    expect((await month()).outdated).toBe(false);
    await ok(admin.put(`/products/suppliers/${supplier.id}`, { ...supplier, matriculeFiscal: "1111112/C/A/M/000" }));
    expect((await month()).outdated).toBe(true);
    await ok(admin.put(`/products/suppliers/${supplier.id}`, supplier));
    expect((await month()).outdated).toBe(false);
  });
  it("leaves an accepted certificate alone when only the supplier's contact data goes missing", async () => {
    await ok(admin.post(`/accounting/tej/files/${(await month()).files[0].id}/accept`, { acceptedOn: "2027-01-10", reference: null }));
    await ok(admin.put(`/products/suppliers/${supplier.id}`, { ...supplier, email: null }));
    const d = await month();
    expect(d.rows[0]).toMatchObject({ state: "declared" });
    expect(d.rows[0].issues.filter((i: any) => i.level === "block")).toEqual([]);
    expect(d.next).toBeNull();
  });
});
