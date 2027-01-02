// The serious findings of the audit of 28/12/2026 (docs/audit/2026-12-28): each test replays one.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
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

type Mod = "sales" | "purchases";
const customer = (more = {}) => ok(admin.post("/sales/customers", { code: `INT${++n}`, name: `Client ${n}`, matriculeFiscal: "7654321/B/M/000", ...more }));
const supplier = () => ok(admin.post("/products/suppliers", { code: `INF${++n}`, name: `Fournisseur ${n}` }));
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
const create = (mod: Mod, type: string, party: number, lines: unknown[], more = {}) =>
  ok(admin.post(`/${mod}/documents`, { type, [mod === "sales" ? "customerId" : "supplierId"]: party, date: day(), lines, ...(mod === "purchases" ? { supplierReference: `R${++n}` } : {}), ...more }));
const validate = (mod: Mod, id: number) => ok(admin.post(`/${mod}/documents/${id}/validate`));
const make = async (...a: Parameters<typeof create>) => validate(a[0], (await create(...a)).id);
const convert = (mod: Mod, id: number, type: string) => admin.post(`/${mod}/documents/convert`, { type, sourceIds: [id], date: day() });
const issues = async (id: number, mod: Mod = "sales") => (await ok(admin.get(`/${mod}/documents/${id}/check`))).issues as { level: string; message: string }[];
/** Credit note of a whole document, with its stock options and changes to its lines. */
const credit = async (mod: Mod, id: number, stock: object = {}, change: (l: any) => any = (l) => l) => {
  const d = await ok(convert(mod, id, "credit_note"));
  await ok(admin.put(`/${mod}/documents/${d.id}`, { ...d, supplierReference: `R${++n}`, lines: d.lines.map(change), ext: { ...d.ext, stock: { ...d.ext?.stock, ...stock } } }));
  return validate(mod, d.id);
};
const stockOf = async (id: number) => (await sql("select coalesce(sum(quantity), 0) / 1000.0 as q from stock_movements where variant_id = ?", id))[0].q as number;
const costOf = async (id: number) => ((await sql("select avg_cost as c from stock_costs where variant_id = ?", id))[0]?.c ?? null) as number | null;

beforeAll(async () => {
  await startApp();
  admin = await session("admin", "admin-test-pass");
  const company = (await admin.get("/core/settings/company")).data;
  await ok(admin.put("/core/settings/company", { ...company, matriculeFiscal: "1234567/A/M/000" }));
});
afterAll(stopApp);

describe("TVA of a customer who is no longer exempt", () => {
  it("comes back when an order or a copy of the exempt time is used", async () => {
    const c = await customer({ vatExempt: true });
    const a = await article(100);
    const order = await make("sales", "order", c.id, [line(a.id, 10, 100)]);
    expect(order.tax).toBe(0);
    await ok(admin.put(`/sales/customers/${c.id}`, { ...c, vatExempt: false }));
    const invoice = await ok(convert("sales", order.id, "invoice"));
    expect(invoice.tax).toBe(190_000);
    expect(await issues(invoice.id)).toEqual([]);
    expect((await validate("sales", invoice.id)).tax).toBe(190_000);
    expect((await ok(admin.post(`/sales/documents/${order.id}/duplicate`))).tax).toBe(190_000);
  });

  it("is asked for on a draft left at 0 %, and accepted at the article's own 0 %", async () => {
    const c = await customer({ vatExempt: true });
    const a = await article(100);
    const free = await article(100, { taxRateId: await taxRate(0) });
    const draft = await create("sales", "invoice", c.id, [line(a.id, 1, 100), line(free.id, 1, 100)]);
    await ok(admin.put(`/sales/customers/${c.id}`, { ...c, vatExempt: false }));
    const found = (await issues(draft.id)).filter((i) => i.message.includes("TVA à 0 %"));
    expect(found).toHaveLength(1);
    expect(found[0].message).toContain(a.sku);
    expect(found[0].message).not.toContain(free.sku);
  });

  it("warns when an exempt customer is charged TVA", async () => {
    const c = await customer();
    const a = await article(10);
    const draft = await create("sales", "invoice", c.id, [line(a.id, 1, 100)]);
    await ok(admin.put(`/sales/customers/${c.id}`, { ...c, vatExempt: true }));
    expect((await issues(draft.id)).some((i) => i.message.includes("est exonéré de TVA"))).toBe(true);
  });
});

describe("credit note while the goods stay, then a new invoice", () => {
  const kept = { restock: false, kept: true };

  it("invoices the same BL again, once, without moving the goods", async () => {
    const c = await customer();
    const a = await article(100);
    const bl = await make("sales", "delivery", c.id, [line(a.id, 10, 100)]);
    const first = await validate("sales", (await ok(convert("sales", bl.id, "invoice"))).id);
    expect((await convert("sales", bl.id, "invoice")).status).toBe(409);
    const cn = await credit("sales", first.id, kept);
    const again = await ok(convert("sales", bl.id, "invoice"));
    expect(again.lines[0].quantity).toBe(10_000);
    // the credit note can't go while its goods are invoiced again
    expect((await admin.post(`/sales/documents/${cn.id}/cancel`, { reason: "x" })).status).toBe(409);
    await validate("sales", again.id);
    expect(await stockOf(a.id)).toBe(90);
    expect((await convert("sales", bl.id, "invoice")).status).toBe(409);
    // the new invoice can be credited in turn, with its goods
    await credit("sales", again.id);
    expect(await stockOf(a.id)).toBe(100);
    expect((await convert("sales", again.id, "credit_note")).status).toBe(409);
  });

  it("links a new invoice typed by hand to a direct one", async () => {
    const c = await customer();
    const a = await article(100);
    const first = await make("sales", "invoice", c.id, [line(a.id, 10, 100)]);
    await credit("sales", first.id, kept);
    const again = await create("sales", "invoice", c.id, [line(a.id, 10, 80)]);
    expect((await issues(again.id)).some((i) => i.message.includes("Rattacher"))).toBe(true);
    await ok(admin.post(`/sales/documents/${again.id}/link`));
    await validate("sales", again.id);
    expect(await stockOf(a.id)).toBe(90);
  });

  it("keeps the rest of an order right when a part is invoiced again", async () => {
    const c = await customer();
    const a = await article(100);
    const order = await make("sales", "order", c.id, [line(a.id, 10, 100)]);
    const reserved = async () => (await admin.get(`/stock/levels?q=${a.sku}`)).data.items[0].reserved;
    const part = await ok(convert("sales", order.id, "invoice"));
    await ok(admin.put(`/sales/documents/${part.id}`, { ...part, lines: [{ ...part.lines[0], quantity: 4000 }] }));
    await validate("sales", part.id);
    expect(await reserved()).toBe(6000);
    await credit("sales", part.id, kept);
    const again = await ok(convert("sales", order.id, "invoice"));
    expect(again.lines[0].quantity).toBe(10_000);
    await ok(admin.put(`/sales/documents/${again.id}`, { ...again, lines: [{ ...again.lines[0], quantity: 4000 }] }));
    await validate("sales", again.id);
    expect(await stockOf(a.id)).toBe(96);
    expect(await reserved()).toBe(6000);
  });

  it("still refuses to invoice again goods that were returned or discarded", async () => {
    const c = await customer();
    const a = await article(100);
    for (const stock of [{}, { restock: false }]) {
      const bl = await make("sales", "delivery", c.id, [line(a.id, 10, 100)]);
      const f = await validate("sales", (await ok(convert("sales", bl.id, "invoice"))).id);
      await credit("sales", f.id, stock);
      expect((await convert("sales", bl.id, "invoice")).status).toBe(409);
    }
  });
});

describe("average cost after a supplier credit note", () => {
  const buy = async (s: number, a: number, qty: number, price: number) => make("purchases", "invoice", s, [line(a, qty, price)]);

  it("forgets goods sent back, and counts them again when the credit note is cancelled", async () => {
    const [s, a] = [(await supplier()).id, (await article()).id];
    await buy(s, a, 10, 10);
    const wrong = await buy(s, a, 10, 100);
    expect(await costOf(a)).toBe(55_000);
    const cn = await credit("purchases", wrong.id);
    expect(await stockOf(a)).toBe(10);
    expect(await costOf(a)).toBe(10_000);
    await ok(admin.post(`/purchases/documents/${cn.id}/cancel`, { reason: "x" }));
    expect(await costOf(a)).toBe(55_000);
  });

  it("takes off only what was sent back, through a receipt too", async () => {
    const [s, a] = [(await supplier()).id, (await article()).id];
    await buy(s, a, 10, 10);
    const receipt = await make("purchases", "receipt", s, [line(a, 10, 40)]);
    const f = await ok(convert("purchases", receipt.id, "invoice"));
    await ok(admin.put(`/purchases/documents/${f.id}`, { ...f, supplierReference: `R${++n}` }));
    await validate("purchases", f.id);
    expect(await costOf(a)).toBe(25_000);
    await credit("purchases", f.id, {}, (l) => ({ ...l, quantity: 5000 }));
    expect(await costOf(a)).toBe(20_000); // 10 at 10 and 5 at 40
    expect(await stockOf(a)).toBe(15);
  });

  it("follows a price correction", async () => {
    const [s, a] = [(await supplier()).id, (await article()).id];
    const f = await buy(s, a, 10, 100);
    const cn = await credit("purchases", f.id, { restock: false }, (l) => ({ ...l, unitPrice: 20_000 }));
    expect(await costOf(a)).toBe(80_000);
    await ok(admin.post(`/purchases/documents/${cn.id}/cancel`, { reason: "x" }));
    expect(await costOf(a)).toBe(100_000);
  });

  it("takes the price of the invoice that replaces a credited one", async () => {
    const [s, a] = [(await supplier()).id, (await article()).id];
    const wrong = await buy(s, a, 10, 100);
    await credit("purchases", wrong.id, { restock: false, kept: true });
    const right = await create("purchases", "invoice", s, [line(a, 10, 10)]);
    await ok(admin.post(`/purchases/documents/${right.id}/link`));
    await validate("purchases", right.id);
    expect(await stockOf(a)).toBe(10);
    expect(await costOf(a)).toBe(10_000);
  });
});

describe("catalogue", () => {
  const importRow = async (values: object) => {
    let job = await ok(admin.post("/products/import", { fileName: "t.csv", options: { mode: "upsert", createMissing: false, dryRun: false }, rows: [{ line: 2, values }] }));
    while (!job.result) {
      await new Promise((r) => setTimeout(r, 20));
      job = await ok(admin.get(`/products/import/${job.id}`));
    }
    return job.result.rows[0];
  };

  it("imports the reference of a product with variants without making a new one", async () => {
    const lists = (await admin.get("/products/options")).data.priceLists;
    const list = lists.find((l: any) => l.isDefault).id;
    const sku = `MOD-${++n}`;
    const p = await ok(admin.post("/products/items", {
      sku, name: "Modèle", type: "stock", taxRateId: await taxRate(1900), hasVariants: true, variants: [{ sku: `${sku}-A`, name: "A" }, { sku: `${sku}-B`, name: "B" }],
      prices: [{ priceListId: list, variantSku: null, price: 5000, minQty: 0 }, { priceListId: list, variantSku: `${sku}-B`, price: 7000, minQty: 0 }],
    }));
    const row = await importRow({ sku, [`price:${list}`]: "13,5" });
    expect(row).toMatchObject({ action: "update" });
    expect(row.messages.join()).toContain("1 variante(s) gardent leur propre prix");
    const after = await ok(admin.get(`/products/items/${p.id}`));
    expect(after.variants.map((v: any) => v.sku)).toEqual([`${sku}-A`, `${sku}-B`]);
    expect(after.prices.map((x: any) => [x.variantSku, x.price]).sort()).toEqual([[null, 13_500], [`${sku}-B`, 7000]].sort());
    expect((await importRow({ sku, barcode: "6191234567890" })).action).toBe("error");
  });

  it("refuses to delete a price list, a unit or a brand in use", async () => {
    const [before] = await sql("select count(*) as n from product_prices");
    for (const l of (await admin.get("/products/price-lists?pageSize=100")).data.items) {
      const used = l.isDefault || (await sql("select (select count(*) from product_prices where price_list_id = @id) + (select count(*) from customers where price_list_id = @id) + (select count(*) from price_lists where base_list_id = @id) as n", { id: l.id }))[0].n;
      if (used) expect((await admin.del(`/products/price-lists/${l.id}`)).status).toBe(409);
    }
    expect((await sql("select count(*) as n from product_prices"))[0]).toEqual(before);
    const [unit] = await sql("select unit_id as id from products where unit_id is not null limit 1");
    expect((await admin.del(`/products/units/${unit.id}`)).status).toBe(409);
    const list = await ok(admin.post("/products/price-lists", { name: `Vide ${++n}`, code: `V${n}`, pricesIncludeTax: false, basis: "manual", baseListId: null, adjustmentBp: 0 }));
    expect((await admin.del(`/products/price-lists/${list.id}`)).status).toBe(200);
  });
});

it("refuses a barcode as a quantity", async () => {
  const [c, a] = [await customer(), await article(1)];
  const doc = { type: "quote", customerId: c.id, date: day() };
  expect((await admin.post("/sales/documents", { ...doc, lines: [line(a.id, 6_191_234_567_890, 1)] })).status).toBe(422);
  expect((await admin.post("/sales/documents", { ...doc, lines: [line(a.id, 9_000_000, 90_000_000)] })).status).toBe(422);
  expect((await admin.post("/sales/documents", { ...doc, lines: [line(a.id, 1000, 1)] })).status).toBe(201);
});

describe("TVA of a delivery invoiced the month after", () => {
  it("is not asked for when the order was invoiced directly, and is recalled when it may be counted twice", async () => {
    // two whole months ago and the one after
    const today = new Date();
    const month = (k: number) => new Date(today.getFullYear(), today.getMonth() - k, 15).toLocaleDateString("sv-SE");
    const [m1, m2] = [month(2), month(1)];
    const c = await customer();
    const a = await article(100);
    const order = await make("sales", "order", c.id, [line(a.id, 10, 100)], { date: m1 });
    const at = async (id: number, type: string, date: string) => validate("sales", (await ok(admin.post("/sales/documents/convert", { type, sourceIds: [id], date }))).id);
    const billed = await at(order.id, "delivery", m1);
    await at(order.id, "invoice", m1);
    const late = await make("sales", "delivery", c.id, [line(a.id, 10, 100)], { date: m1 });
    const checks = async (d: string) => (await ok(admin.get(`/accounting/declarations/${d.slice(0, 7)}`))).checks as { level: string; title: string; detail: string; items: { label: string }[] }[];
    const first = (await checks(m1)).find((x) => x.title.includes("non facturée"))!;
    expect(first.title).toContain("190,000");
    expect(first.items.some((i) => i.label.includes(late.number))).toBe(true);
    expect(first.items.some((i) => i.label.includes(billed.number))).toBe(false);

    const invoice = await at(late.id, "invoice", m2);
    // invoiced since: no longer "non facturée", but its TVA is still due in the month of the delivery
    const later = async () => (await checks(m1)).find((x) => x.title.includes("un autre mois"))!;
    const has = (x: { items: { label: string }[] } | undefined, number: string) => !!x?.items.some((i) => i.label.includes(number));
    expect(has((await checks(m1)).find((x) => x.title.includes("non facturée")), late.number)).toBe(false);
    expect((await later()).level).toBe("warn");
    expect((await later()).title).toContain("190,000");
    expect(has(await later(), late.number) && has(await later(), invoice.number)).toBe(true);
    const twice = async () => (await checks(m2)).find((x) => x.title.includes("déjà déclarée"));
    expect(await twice()).toBeUndefined();
    const { inputs, updatedAt } = await ok(admin.get(`/accounting/declarations/${m1.slice(0, 7)}`));
    await ok(admin.put(`/accounting/declarations/${m1.slice(0, 7)}`, { inputs: { ...inputs, vatRepayOther: 190_000 }, updatedAt }));
    expect((await twice())!.title).toContain("190,000");
    expect((await later()).level).toBe("info");
  });
});

describe("operations", () => {
  /** A copy of the migrations with one more. */
  const withMigration = (tag: string, statements: string[]) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "commerce-migration-"));
    fs.cpSync(process.env.MIGRATIONS_DIR!, dir, { recursive: true });
    const journal = JSON.parse(fs.readFileSync(path.join(dir, "meta/_journal.json"), "utf8"));
    const last = journal.entries.at(-1);
    journal.entries.push({ ...last, idx: last.idx + 1, when: Date.now(), tag });
    fs.writeFileSync(path.join(dir, "meta/_journal.json"), JSON.stringify(journal));
    fs.writeFileSync(path.join(dir, `${tag}.sql`), statements.join("\n--> statement-breakpoint\n"));
    return dir;
  };

  it("never prunes every backup because of a wrong setting", async () => {
    const { backupHours, backupsToKeep, pruneBackups } = await import("./lib/backup");
    for (const v of ["", "30 jours", "0", "-1", "2.5"]) expect(backupsToKeep(v)).toBe(30);
    expect(backupsToKeep(undefined)).toBe(30);
    expect(backupsToKeep("7")).toBe(7);
    for (const v of ["", "12h", "0", "-1", "9999"]) expect(backupHours(v)).toBe(24);
    expect([backupHours(undefined), backupHours("6"), backupHours("1,5")]).toEqual([24, 6, 1.5]);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "commerce-keep-"));
    for (const d of [1, 2, 3]) fs.writeFileSync(path.join(dir, `commerce-2026-01-0${d}.db`), "");
    expect(() => pruneBackups(0, dir)).toThrow();
    expect(pruneBackups(2, dir)).toEqual(["commerce-2026-01-01.db"]);
    fs.rmSync(dir, { recursive: true });
  });

  it("keeps the lines when a migration rebuilds a table, and keeps foreign keys on", async () => {
    const { runMigrations } = await import("./db/migrate");
    const { sqlite } = await import("./db/client");
    const count = async () => (await sql("select count(*) as n from sales_document_lines"))[0].n;
    const before = await count();
    expect(before).toBeGreaterThan(0);
    const updates = () => fs.existsSync(process.env.BACKUP_DIR!) ? fs.readdirSync(process.env.BACKUP_DIR!).filter((f) => f.startsWith("avant-mise-a-jour-")) : [];
    await runMigrations();
    expect(updates()).toEqual([]); // nothing to migrate: no backup
    const dir = withMigration("9999_rebuild", []);
    const ddl = (await sql("select sql from sqlite_master where name = 'sales_documents'"))[0].sql as string;
    // what drizzle-kit generates for a new CHECK
    fs.writeFileSync(path.join(dir, "9999_rebuild.sql"), [
      "PRAGMA foreign_keys=OFF;", ddl.replace("sales_documents", "__new_sales_documents") + ";",
      "INSERT INTO __new_sales_documents SELECT * FROM sales_documents;", "DROP TABLE sales_documents;", "ALTER TABLE __new_sales_documents RENAME TO sales_documents;", "PRAGMA foreign_keys=ON;",
    ].join("\n--> statement-breakpoint\n"));
    await runMigrations(dir);
    fs.rmSync(dir, { recursive: true });
    expect(await count()).toBe(before);
    expect(sqlite.pragma("foreign_keys", { simple: true })).toBe(1);
    // the backup dates from before the migration, and is not one of the periodic ones
    expect(updates()).toHaveLength(1);
    const saved = new Database(path.join(process.env.BACKUP_DIR!, updates()[0]), { readonly: true });
    expect(saved.prepare("select count(*) from sales_document_lines").pluck().get()).toBe(before);
    expect(saved.prepare("select count(*) from __drizzle_migrations").pluck().get()).toBe((await sql("select count(*) as n from __drizzle_migrations"))[0].n - 1);
    saved.close();
    const { latestBackupAge } = await import("./lib/backup");
    expect(latestBackupAge()).toBeNull();
    // the app does not have this migration: a database that does is refused as one of a newer version
    sqlite.exec("delete from __drizzle_migrations where created_at = (select max(created_at) from __drizzle_migrations)");
  });

  it("undoes a migration that breaks links, at every start, with one backup", async () => {
    const { runMigrations } = await import("./db/migrate");
    const { sqlite } = await import("./db/client");
    const count = () => fs.readdirSync(process.env.BACKUP_DIR!).length;
    const lines = (await sql("select count(*) as n from sales_document_lines"))[0].n;
    const files = count();
    const dir = withMigration("9999_break", ["DELETE FROM sales_documents;"]);
    for (let i = 0; i < 3; i++) await expect(runMigrations(dir)).rejects.toThrow("undone");
    expect(count()).toBe(files + 1);
    expect((await sql("select count(*) as n from sales_documents"))[0].n).toBeGreaterThan(0);
    expect((await sql("select count(*) as n from sales_document_lines"))[0].n).toBe(lines);
    expect(sqlite.pragma("foreign_keys", { simple: true })).toBe(1);
    fs.rmSync(dir, { recursive: true });
  });

  it("does not migrate without a backup", async () => {
    const { runMigrations } = await import("./db/migrate");
    const { config } = await import("./config");
    const dir = withMigration("9999_never", ["CREATE TABLE never (id integer);"]);
    const good = config.backupDir;
    config.backupDir = path.join(dir, "9999_never.sql"); // a file, not a folder
    await expect(runMigrations(dir)).rejects.toThrow("not updated").finally(() => (config.backupDir = good));
    expect(await sql("select 1 from sqlite_master where name = 'never'")).toEqual([]);
    fs.rmSync(dir, { recursive: true });
  });
});

describe("restoring a backup", () => {
  let dir: string;
  let backup: string;
  let target: string;
  const users = (file: string) => {
    const db = new Database(file, { readonly: true });
    try {
      return db.prepare("select name from users where username = 'admin'").pluck().get();
    } finally {
      db.close();
    }
  };
  /** The database as a crash leaves it: the last entry is only in the -wal file. */
  const crash = (name: string) => {
    const live = path.join(dir, "live.db");
    fs.copyFileSync(backup, live);
    const db = new Database(live);
    db.pragma("journal_mode = WAL");
    db.pragma("wal_autocheckpoint = 0");
    db.prepare("update users set name = ? where username = 'admin'").run(name);
    for (const ext of ["", "-wal"]) fs.copyFileSync(live + ext, target + ext);
    db.close();
  };
  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "commerce-restore-"));
    target = path.join(dir, "commerce.db");
    backup = path.join(dir, "backup.db");
    await (await import("./db/client")).sqlite.backup(backup);
  });
  afterEach(() => fs.rmSync(dir, { recursive: true }));

  it("keeps the latest entries of a crashed database in the safety copy", async () => {
    const { restoreDatabase } = await import("./lib/restore");
    const original = users(backup);
    crash("Dernière saisie");
    const { safety } = await restoreDatabase(backup, target);
    expect(users(target)).toBe(original);
    const alone = path.join(dir, "alone.db"); // the file is enough by itself
    fs.copyFileSync(safety!, alone);
    expect(users(alone)).toBe("Dernière saisie");
    // and it can be restored in turn
    await restoreDatabase(safety!, target);
    expect(users(target)).toBe("Dernière saisie");
  });

  it("refuses a wrong file and leaves the database alone", async () => {
    const { restoreDatabase } = await import("./lib/restore");
    crash("En cours");
    const empty = path.join(dir, "vide.db");
    fs.writeFileSync(empty, "");
    const other = path.join(dir, "autre.db");
    new Database(other).exec("create table users (id integer)").close();
    const cut = path.join(dir, "coupee.db");
    fs.writeFileSync(cut, fs.readFileSync(backup).subarray(0, 200_000));
    for (const f of [empty, other, cut, target]) await expect(restoreDatabase(f, target)).rejects.toThrow();
    expect(users(target)).toBe("En cours");
    expect(fs.readdirSync(dir).filter((f) => /part|before-restore/.test(f))).toEqual([]);
  });

  it("refuses while the app is running", async () => {
    const { restoreDatabase } = await import("./lib/restore");
    crash("En cours");
    const running = new Database(target);
    running.prepare("select count(*) from users").get();
    await expect(restoreDatabase(backup, target)).rejects.toThrow("in use");
    running.close();
    expect(users(target)).toBe("En cours");
  });

  it("replaces a damaged database, and keeps it with its -wal file", async () => {
    const { restoreDatabase } = await import("./lib/restore");
    fs.writeFileSync(target, "x".repeat(8192));
    fs.writeFileSync(`${target}-wal`, "wal");
    const { safety } = await restoreDatabase(backup, target);
    expect(users(target)).toBe(users(backup));
    expect(fs.readFileSync(safety!, "utf8")).toBe("x".repeat(8192));
    expect(fs.existsSync(`${safety}-wal`)).toBe(true);
  });
});

describe("periodic backups and their second copy", () => {
  const DAY = 86_400_000;
  let dir: string;
  let copyDir: string;
  let job: typeof import("./lib/backup-job");
  const files = (d: string) => fs.readdirSync(d).filter((f) => f !== "etat.json").sort();
  const run = (more = {}) => job.runBackupJob({ keep: 3, auto: true, dir, copyDir, ...more });
  /** A sound backup of some days ago. */
  const old = (days: number) => {
    const file = path.join(dir, `commerce-${day(-days)}-08-00-00.db`);
    new Database(file).exec(`create table t (n); insert into t values (${days})`).close();
    fs.utimesSync(file, new Date(Date.now() - days * DAY), new Date(Date.now() - days * DAY));
    return path.basename(file);
  };
  /** A database with a page overwritten in the middle. */
  const damaged = () => {
    const file = path.join(dir, "..", `${path.basename(dir)}-abimee.db`);
    const db = new Database(file);
    db.exec("create table t (n integer primary key, x text)");
    const add = db.prepare("insert into t (x) values (?)");
    for (let i = 0; i < 2000; i++) add.run("x".repeat(100));
    db.close();
    const bytes = fs.readFileSync(file);
    bytes.fill(0xff, 4096 * 10, 4096 * 11);
    fs.writeFileSync(file, bytes);
    return file;
  };
  const signals = async () => {
    const { config } = await import("./config");
    const good = config.backupDir;
    config.backupDir = dir;
    try {
      const found = (await ok(admin.get("/core/radar"))).signals as { id: string; level: string; title: string }[];
      return Object.fromEntries(found.filter((s) => s.id.startsWith("core.backup")).map((s) => [s.id, `${s.level} ${s.title}`]));
    } finally {
      config.backupDir = good;
    }
  };
  beforeEach(async () => {
    job = await import("./lib/backup-job");
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "commerce-backups-"));
    copyDir = path.join(dir, "..", `${path.basename(dir)}-copie`);
  });
  afterEach(() => {
    for (const f of [dir, copyDir, `${dir}-abimee.db`]) fs.rmSync(f, { recursive: true, force: true });
  });

  it("retries a failed copy, catches up, and tells the radar", async () => {
    const yesterday = old(1);
    fs.writeFileSync(copyDir, ""); // not a folder: nothing can be copied
    expect(await run()).toBe(false);
    expect(files(dir)).toHaveLength(2); // the backup itself is there
    expect((await signals())["core.backup"]).toContain("ok");
    expect((await signals())["core.backup.copy"]).toContain("act La copie des sauvegardes");
    fs.rmSync(copyDir);
    expect(await run()).toBe(true); // a recent backup exists, the copies are made all the same
    expect(files(dir)).toHaveLength(2);
    expect(files(copyDir)).toEqual(files(dir));
    expect(files(copyDir)).toContain(yesterday);
    expect((await signals())["core.backup.copy"]).toContain("watch La seconde copie est sur le même disque");
    // `make backup` runs without the second folder: what is known about it stays
    expect(await run({ auto: false, copyDir: null })).toBe(true);
    expect((await signals())["core.backup.copy"]).toContain("watch");
    // the backup service stopped days ago
    fs.writeFileSync(path.join(dir, "etat.json"), JSON.stringify({ error: null, copy: { at: Date.now() - 5 * DAY, failed: false, sameDisk: false } }));
    expect((await signals())["core.backup.copy"]).toContain("act");
    fs.writeFileSync(path.join(dir, "etat.json"), JSON.stringify({ error: null, copy: { at: Date.now(), failed: false, sameDisk: false } }));
    expect((await signals())["core.backup.copy"]).toContain("ok");
    // no second folder any more
    expect(await run({ copyDir: null })).toBe(true);
    expect((await signals())["core.backup.copy"]).toBeUndefined();
  });

  it("does not take a damaged database for a good backup, and deletes nothing", async () => {
    const kept = [5, 4, 3, 2].map(old);
    const file = damaged();
    const source = new Database(file);
    for (let i = 0; i < 2; i++) expect(await run({ source })).toBe(false);
    source.close();
    expect(files(dir)).toEqual(kept);
    expect((await signals())["core.backup"]).toContain("act Sauvegarde impossible : la base de données est abîmée");
    // repaired: a new backup at once, and the oldest go
    expect(await run()).toBe(true);
    expect(files(dir)).toHaveLength(3);
    expect((await signals())["core.backup"]).toContain("ok");
  });

  it("leaves partial files out of the backups and of the copy", async () => {
    const good = old(1);
    const cut = `commerce-${day(-1)}-09-00-00.db`; // written by an older version
    fs.writeFileSync(path.join(dir, cut), fs.readFileSync(path.join(dir, good)).subarray(0, 5000));
    fs.utimesSync(path.join(dir, good), new Date(Date.now() - 3600_000), new Date(Date.now() - 3600_000));
    const [stale, busy] = ["commerce-a.db.part", "commerce-b.db.part"].map((f) => path.join(dir, f));
    for (const f of [stale, busy]) fs.writeFileSync(f, "");
    fs.utimesSync(stale, new Date(Date.now() - DAY), new Date(Date.now() - DAY));
    expect(await run()).toBe(true);
    expect(fs.existsSync(stale)).toBe(false);
    expect(fs.existsSync(busy)).toBe(true);
    expect(files(copyDir)).toHaveLength(2);
    expect(files(copyDir)).not.toContain(cut);
  });
});

describe("prices of a TTC list", () => {
  let list: number;
  let client: number;
  /** An article at a TTC price in the list. */
  const priced = async (ttc: number, more = {}) => article(1000, { prices: [{ priceListId: list, price: ttc }], ...more });
  const sold = (variantId: number, qty: number, more = {}) => ({ variantId, quantity: qty * 1000, unitPrice: 0, taxBp: 1900, ...more });
  const ht = (ttc: number) => Math.round((ttc * 100) / 119);
  const settings = async (more: object) => ok(admin.put("/sales/settings", { ...(await admin.get("/sales/settings")).data, ...more }));
  const read = (id: number) => ok(admin.get(`/sales/documents/${id}`));

  beforeAll(async () => {
    list = (await ok(admin.post("/products/price-lists", { code: "TTCX", name: "Comptoir TTC", pricesIncludeTax: true }))).id;
    client = (await customer({ priceListId: list, stampExempt: true })).id;
  });

  it("stay exact from the devis to the avoir", async () => {
    const [a, b] = [await priced(10_000), await priced(1_200)];
    const order = await make("sales", "order", client, [sold(a.id, 100, { unitPrice: ht(10_000) }), sold(b.id, 500, { unitPrice: ht(1_200) })]);
    expect(order.total).toBe(1_600_000);
    expect(order.lines.map((l: any) => l.priceTtc)).toEqual([10_000, 1_200]);
    const bl = await ok(convert("sales", order.id, "delivery"));
    expect(bl.total).toBe(1_600_000);
    await validate("sales", bl.id);
    const invoice = await validate("sales", (await ok(convert("sales", bl.id, "invoice"))).id);
    expect(invoice.total).toBe(1_600_000);
    // returned in three times: nothing left, to the millime
    let back = 0;
    for (const qty of [33, 33, 34]) {
      const c = await credit("sales", invoice.id, {}, (l) => ({ ...l, quantity: l.variantId === a.id ? qty * 1000 : (qty === 34 ? 170 : 165) * 1000 }));
      expect(c.total).toBe(qty * 10_000 + (qty === 34 ? 170 : 165) * 1_200);
      back += c.total;
    }
    expect(back).toBe(invoice.total);
  });

  it("are kept when saving again, after a new tariff too, and in a copy", async () => {
    const a = await priced(10_000);
    const d = await create("sales", "quote", client, [sold(a.id, 3, { unitPrice: ht(10_000) })]);
    expect(d.total).toBe(30_000);
    const p = (await admin.get(`/products/items/${a.productId}`)).data;
    const raised = await admin.put(`/products/items/${a.productId}`, { ...p, prices: [{ priceListId: list, price: 11_000 }] });
    expect(raised.status, JSON.stringify(raised.data)).toBe(200);
    const again = await ok(admin.put(`/sales/documents/${d.id}`, { ...d, notes: "modifié" }));
    expect([again.total, again.lines[0].priceTtc]).toEqual([30_000, 10_000]);
    expect((await ok(admin.post(`/sales/documents/${d.id}/duplicate`))).total).toBe(30_000);
  });

  it("give way to a price typed by hand and to an exemption", async () => {
    const a = await priced(10_000);
    const typed = await create("sales", "quote", client, [sold(a.id, 3, { unitPrice: 8_000, priceTtc: 10_000 })]);
    expect([typed.total, typed.lines[0].priceTtc]).toEqual([28_560, null]);
    const exempt = await customer({ priceListId: list, stampExempt: true, vatExempt: true });
    const free = await create("sales", "quote", exempt.id, [sold(a.id, 3, { unitPrice: ht(10_000) })]);
    expect([free.total, free.lines[0].priceTtc]).toEqual([3 * ht(10_000), null]);
  });

  it("can be turned off, without touching what exists", async () => {
    const a = await priced(10_000);
    const order = await make("sales", "order", client, [sold(a.id, 100, { unitPrice: ht(10_000) })]);
    await settings({ exactTtc: false });
    try {
      const d = await create("sales", "quote", client, [sold(a.id, 100, { unitPrice: ht(10_000) })]);
      expect([d.total, d.lines[0].priceTtc]).toEqual([999_957, null]);
      expect((await ok(convert("sales", order.id, "invoice"))).total).toBe(1_000_000);
      expect((await read(order.id)).total).toBe(1_000_000);
    } finally {
      await settings({ exactTtc: true });
    }
  });
});

// The anomalies of the store audit of 28/12/2026 (docs/audit/magasin): each test replays one.
describe("double entries and odd figures are pointed out", () => {
  const says = async (id: number, text: RegExp, mod: Mod = "sales") => (await issues(id, mod)).some((i) => i.level === "warn" && text.test(i.message));

  it("a BL retyped by hand while a colleague's draft already takes the order", async () => {
    const c = await customer();
    const a = await article(100);
    const order = await make("sales", "order", c.id, [line(a.id, 4, 100)]);
    const linked = await ok(convert("sales", order.id, "delivery"));
    const typed = await create("sales", "delivery", c.id, [line(a.id, 4, 100)]);
    expect(await says(typed.id, /déjà repris par un autre brouillon/)).toBe(true);
    expect(await says(linked.id, /autre brouillon|doublon/)).toBe(false);
    // and the other way round, once one of them is validated
    await validate("sales", linked.id);
    expect(await says(typed.id, /doublon/)).toBe(true);
  });

  it("an invoice retyped by hand for a BL already on a draft, whichever is validated first", async () => {
    const c = await customer();
    const a = await article(100);
    const bl = await make("sales", "delivery", c.id, [line(a.id, 6, 100)]);
    const linked = await ok(convert("sales", bl.id, "invoice"));
    const typed = await create("sales", "invoice", c.id, [line(a.id, 6, 100)]);
    expect(await says(typed.id, /déjà repris par un autre brouillon/)).toBe(true);
    await validate("sales", typed.id);
    expect(await says(linked.id, /doublon/)).toBe(true);
  });

  it("says nothing of two identical sales that have no source", async () => {
    const c = await customer();
    const a = await article(100);
    await make("sales", "invoice", c.id, [line(a.id, 1, 100)]);
    expect(await issues((await create("sales", "invoice", c.id, [line(a.id, 1, 100)])).id)).toEqual([]);
  });

  it("the same supplier BL received twice", async () => {
    const s = await supplier();
    const a = await article(10);
    await make("purchases", "receipt", s.id, [line(a.id, 24, 14)], { supplierReference: "BL-55 30" });
    const again = await create("purchases", "receipt", s.id, [line(a.id, 24, 14)], { supplierReference: "bl-5530" });
    expect(await says(again.id, /BL n° bl-5530 .* déjà sur BR/, "purchases")).toBe(true);
    const other = await create("purchases", "receipt", (await supplier()).id, [line(a.id, 24, 14)], { supplierReference: "BL-5530" });
    expect(await issues(other.id, "purchases")).toEqual([]);
  });

  it("the price of a box typed as the price of a piece", async () => {
    const s = await supplier();
    const a = await article();
    await make("purchases", "receipt", s.id, [line(a.id, 100, 3)]);
    for (const [price, odd] of [[200, true], [4, false], [1, true]] as const) {
      const r = await create("purchases", "receipt", s.id, [line(a.id, 10, price)]);
      expect(await says(r.id, /très différent du coût habituel/, "purchases"), String(price)).toBe(odd);
    }
  });

  it("a TVA rate that is not the article's, again on the invoice", async () => {
    const c = await customer();
    const a = await article(100);
    const quote = await create("sales", "quote", c.id, [line(a.id, 1, 100, { taxBp: 700 })]);
    expect(await says(quote.id, /TVA différente de la fiche article : .*7 % au lieu de 19 %/)).toBe(true);
    await validate("sales", quote.id);
    const order = await ok(convert("sales", quote.id, "order"));
    expect(await issues(order.id)).toEqual([]);
    await validate("sales", order.id);
    expect(await says((await ok(convert("sales", order.id, "invoice"))).id, /TVA différente/)).toBe(true);
    const bare = await article(10, { taxRateId: null });
    expect(await issues((await create("sales", "invoice", c.id, [line(bare.id, 1, 100)])).id)).toEqual([]);
  });
});
