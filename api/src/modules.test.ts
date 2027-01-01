// Books and taxes are two modules: each can be switched off, on the same data, without a trace on the rest.
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { restartApp, session, startApp, stopApp, type Client } from "./test-app";

const today = new Date().toLocaleDateString("sv-SE");
const Y = String(Number(today.slice(0, 4)) - 1);
const P = `${Y}-02`;
const D = `/accounting/declarations`;
let admin: Client;
let customer: any;

const ok = (r: { status: number; data: any }, status = 200) => { expect(r.status, JSON.stringify(r.data)).toBe(status); return r.data; };
const get = async (url: string) => ok(await admin.get(url));
const sell = async (date: string) => {
  const line = { sourceLineId: null, variantId: null, sku: null, description: "Boulons", unit: null, quantity: 1000, unitPrice: 1_000_000, discountBp: 0, taxBp: 1900, fodec: false };
  const d = ok(await admin.post("/sales/documents", { type: "invoice", date, customerId: customer.id, lines: [line] }), 201);
  return ok(await admin.post(`/sales/documents/${d.id}/validate`));
};
const entries = async () => ((await get("/ledger/entries?pageSize=500")).items as any[]).map((e) => `${e.id} ${e.date} ${e.label} ${e.amount}`);
const file = async (period: string, filedOn: string) => {
  const d = await get(`${D}/${period}`);
  return ok(await admin.post(`${D}/${period}/file`, { filedOn, reference: "Q1", total: d.declaration.total, vatCredit: d.declaration.vat.credit }));
};

/** What someone who has neither module on the screen uses all day. */
const everyday = ["/auth/me", "/core/radar", "/core/permissions", "/core/roles", "/sales/documents?type=invoice", "/purchases/documents?type=invoice", "/payments/payments", "/payments/withholdings/supplier", "/core/settings/closing"];

describe("books and taxes", () => {
  beforeAll(async () => {
    await startApp();
    admin = await session("admin", "admin-test-pass");
    await admin.put("/core/settings/company", { ...(await admin.get("/core/settings/company")).data, name: "Test", matriculeFiscal: "1234567/A/M/000" });
    customer = ok(await admin.post("/sales/customers", { code: "CMOD", name: "Société Modules", isCompany: true, matriculeFiscal: "1234567A/A/M/000" }), 201);
    await sell(`${P}-10`);
    ok(await admin.post("/ledger/start", { year: Y }));
  });
  afterAll(() => stopApp());

  it("shows on the declaration what was typed in the books, and its payment", async () => {
    ok(await admin.post("/ledger/operations/expense", { date: `${P}-12`, kind: "rent", amount: 1_190_000, vat: 190_000, treasury: "541" }), 201);
    ok(await admin.post("/ledger/operations/salaries", { date: `${P}-28`, gross: 2_000_000, cnssEmployee: 193_600, cnssEmployer: 349_400, incomeTax: 100_000, css: 10_000, treasury: "541" }), 201);
    const d = await get(`${D}/${P}`);
    expect(d.typedInBooks).toMatchObject({ expenses: { base: 1_000_000, vat: 190_000 }, assets: { base: 0, vat: 0 }, salaries: { gross: 2_000_000, tax: 100_000, css: 10_000 } });
    expect(d.checks.filter((c: any) => c.title.startsWith("Comptabilité :"))).toHaveLength(2);
    expect(d.books).toBeNull();
    // taken over: nothing left to say
    const saved = ok(await admin.put(`${D}/${P}`, { updatedAt: d.updatedAt, inputs: { ...d.inputs, otherLocal: d.typedInBooks.expenses, payrollGross: 2_000_000, salaryTax: 100_000, salaryCss: 10_000 } }));
    expect(saved.checks.filter((c: any) => c.title.startsWith("Comptabilité :"))).toEqual([]);

    const filed = await file(P, `${Y}-03-20`);
    expect(filed.books).toEqual({ amount: filed.declaration.total, payment: null, left: filed.declaration.total });
    const pay = (date: string) => admin.post(`/ledger/declarations/${P}/pay`, { date, account: "541" });
    ok(await pay(`${Y}-03-19`), 201);
    // the wrong day: taken out and entered again
    ok(await admin.del(`/ledger/declarations/${P}/pay`));
    expect((await admin.del(`/ledger/declarations/${P}/pay`)).status).toBe(409);
    ok(await pay(`${Y}-03-20`), 201);
    const list = (await get(`${D}?year=${Y}`)).items;
    expect(list.find((m: any) => m.period === P).books.payment).toMatchObject({ date: `${Y}-03-20`, amount: filed.declaration.total });
    const ids = await get(`/ledger/declarations/${P}`);
    expect((await get(`/ledger/entries/${ids.entry}`)).url).toBe(`${D}/${P}`);
    expect((await get(`/ledger/entries/${ids.payment}`)).date).toBe(`${Y}-03-20`);
  });

  it("shows in the books where each declaration stands, to those who may see it", async () => {
    const m = await get(`/ledger/closing/months?year=${Y}`);
    expect(m.declarations.find((x: any) => x.period === P)).toMatchObject({ state: "filed", books: { payment: { date: `${Y}-03-20` } } });
    const role = ok(await admin.post("/core/roles", { name: "Livres seulement", description: null, permissions: ["ledger.books.view"] }), 201);
    ok(await admin.post("/core/users", { username: "livres", name: "Livres", password: "livres-1234", isActive: true, isSuperadmin: false, roleIds: [role.id] }), 201);
    const r = await session("livres", "livres-1234");
    expect(ok(await r.get(`/ledger/closing/months?year=${Y}`)).declarations).toBeNull();
  });

  it("works without the books, and finds them up to date when they come back", async () => {
    const before = await entries();
    const role = async (name: string) => get(`/core/roles/${(await get("/core/roles")).items.find((r: any) => r.name === name).id}`);
    const comptable = await role("Comptable");
    expect(comptable.permissions).toContain("ledger.*");
    await restartApp("all,-ledger");
    expect((await admin.get("/ledger/overview")).status).toBe(404);
    expect((await get("/auth/me")).modules.map((m: any) => m.id)).not.toContain("ledger");
    for (const url of [...everyday, `${D}?year=${Y}`, `/accounting/journal/sales?period=${P}`, `/accounting/tej/${P}`, `/accounting/dossier?from=${P}&to=${P}`]) await get(url);
    const d = await get(`${D}/${P}`);
    expect([d.status, d.books, d.typedInBooks]).toEqual(["filed", null, null]);
    expect((await get(`${D}/${Y}-03`)).checks.filter((c: any) => c.title.startsWith("Comptabilité :"))).toEqual([]);
    await sell(`${Y}-03-10`);
    await file(`${Y}-03`, `${Y}-04-20`);
    // a role saved meanwhile keeps the rights that are not on its screen
    ok(await admin.put(`/core/roles/${comptable.id}`, { name: comptable.name, description: comptable.description, permissions: comptable.permissions.filter((p: string) => p !== "ledger.*") }));

    await restartApp("all");
    expect((await role("Comptable")).permissions).toContain("ledger.*");
    const after = await entries();
    expect(after.filter((e) => before.includes(e))).toHaveLength(before.length);
    expect(after.filter((e) => !before.includes(e)).map((e) => e.split(" ")[1]).sort()).toEqual([`${Y}-03-10`, `${Y}-03-31`]);
  });

  it("works without the taxes, and keeps the entries of what was filed", async () => {
    const before = await entries();
    await restartApp("all,-accounting");
    expect((await admin.get(D)).status).toBe(404);
    for (const url of [...everyday, "/ledger/overview", "/ledger/bank", "/ledger/assets", "/ledger/statements", "/ledger/closing/opening", `/ledger/closing/years/${Y}`]) await get(url);
    expect(await entries()).toEqual(before);
    expect((await get(`/ledger/closing/months?year=${Y}`)).declarations).toBeNull();
    const todo = (await get("/ledger/overview")).todo as any[];
    expect(todo.filter((t) => t.id.startsWith("declare-"))).toEqual([]);
    // owed all the same
    ok(await admin.post(`/ledger/declarations/${Y}-03/pay`, { date: `${Y}-04-20`, account: "541" }), 201);
    ok(await admin.post(`/ledger/closing/months/${Y}-02/validate`));
    await sell(`${Y}-05-10`);
    expect(await entries()).toHaveLength(before.length + 2);

    await restartApp("all");
    expect((await get(`${D}/${Y}-03`)).books.payment).toMatchObject({ date: `${Y}-04-20` });
  });

  it("works without both, and refuses a name it does not know", async () => {
    await restartApp("all,-ledger,-accounting");
    for (const url of everyday) await get(url);
    await sell(`${Y}-06-10`);
    await expect(restartApp("all,-compta")).rejects.toThrow("compta");
    await restartApp("all");
  });

  it("has no code of one in the other", () => {
    const root = path.resolve(import.meta.dirname, "../..");
    const imports = (dir: string) => (fs.readdirSync(path.join(root, dir), { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f))
      .flatMap((f) => [...fs.readFileSync(path.join(root, dir, f), "utf8").matchAll(/from "([^"]+)"/g)].map((m) => m[1]));
    for (const side of ["api", "web"]) {
      expect(imports(`${side}/src/modules/accounting`).filter((i) => /\bledger\b/.test(i)), side).toEqual([]);
      // the table of the declarations is read, nothing else
      expect([...new Set(imports(`${side}/src/modules/ledger`).filter((i) => /\baccounting\b/.test(i)))], side).toEqual(side === "api" ? ["../accounting/schema"] : []);
    }
  });
});
