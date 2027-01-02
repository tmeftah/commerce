// Catalogue: products, price lists, search and the product import (audit of January 2027).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { session, startApp, stopApp, type Client } from "./test-app";

let admin: Client;
let list: number;
let tva: number;
let n = 0;
const ok = async <T = any>(call: Promise<{ status: number; data: T }>): Promise<T> => {
  const r = await call;
  if (r.status >= 300) throw new Error(`${r.status} ${JSON.stringify(r.data)}`);
  return r.data;
};
const sql = async <T = any>(query: string, ...params: unknown[]) => (await import("./db/client")).sqlite.prepare(query).all(...params) as T[];
const product = (more: object = {}) => {
  const sku = `CAT-${++n}`;
  return ok(admin.post("/products/items", { sku, name: `Article ${n}`, type: "stock", taxRateId: tva, variants: [{ sku }], ...more }));
};
/** What the sheet sends back when it is saved. */
const sheet = (p: any) => ({ ...p, attributes: p.attributes, variants: p.variants, prices: p.prices, suppliers: p.suppliers });
const supplier = () => ok(admin.post("/products/suppliers", { code: `CF${++n}`, name: `Fournisseur ${n}` }));
const priceList = (more: object = {}) => ok(admin.post("/products/price-lists", { name: `Liste ${++n}`, code: `L${n}`, pricesIncludeTax: false, basis: "manual", baseListId: null, adjustmentBp: 0, floorAtCost: false, ...more }));
const priceOf = async (variant: number, listId: number, qty = 1) => (await ok(admin.get(`/products/variants/${variant}/price?priceListId=${listId}&qty=${qty * 1000}`))) as any;
const run = async (values: object[], options: object = {}) => {
  let job = await ok(admin.post("/products/import", { fileName: "t.csv", options: { mode: "upsert", createMissing: true, dryRun: false, ...options }, rows: values.map((v, i) => ({ line: i + 2, values: v })) }));
  while (job.status === "running") {
    await new Promise((r) => setTimeout(r, 20));
    job = await ok(admin.get(`/products/import/${job.id}`));
  }
  return job.result;
};
const bySku = async (sku: string) => ok(admin.get(`/products/items/${(await sql("select product_id as id from product_variants where sku = ?", sku))[0].id}`));

beforeAll(async () => {
  await startApp();
  admin = await session("admin", "admin-test-pass");
  const o = await ok(admin.get("/products/options"));
  list = (await priceList({ name: "Essai", code: "ESSAI" })).id;
  tva = o.taxRates.find((t: any) => t.rateBp === 1900).id;
});
afterAll(stopApp);

describe("two people on one product sheet", () => {
  it("refuses to undo what an import changed since the sheet was opened", async () => {
    const p = await product({ prices: [{ priceListId: list, price: 32_500 }] });
    await run([{ sku: p.sku, [`price:${list}`]: "40" }]);
    const late = await admin.put(`/products/items/${p.id}`, { ...sheet(p), notes: "x" });
    expect(late).toMatchObject({ status: 409, data: { error: { code: "stale" } } });
    expect((await ok(admin.get(`/products/items/${p.id}`))).prices[0].price).toBe(40_000);
    // without a version (scripts) nothing changes
    expect((await admin.put(`/products/items/${p.id}`, { ...sheet(p), updatedAt: undefined })).status).toBe(200);
  });
  it("lets the same person save twice in a row", async () => {
    const p = await product();
    const again = await ok(admin.put(`/products/items/${p.id}`, { ...sheet(p), notes: "1" }));
    expect((await admin.put(`/products/items/${p.id}`, { ...sheet(again), notes: "2" })).status).toBe(200);
  });
});

describe("variants", () => {
  it("keep their identity when references or barcodes are swapped", async () => {
    const sku = `SW-${++n}`;
    const p = await product({ sku, variants: [{ sku: `${sku}-A`, name: "A", barcodes: [{ code: `${n}111`, kind: "CODE128" }] }, { sku: `${sku}-B`, name: "B", barcodes: [{ code: `${n}222`, kind: "CODE128" }] }] });
    const [a, b] = p.variants;
    const swapped = await ok(admin.put(`/products/items/${p.id}`, { ...sheet(p), variants: [{ ...a, sku: b.sku, barcodes: b.barcodes }, { ...b, sku: a.sku, barcodes: a.barcodes }] }));
    expect(swapped.variants.map((v: any) => [v.id, v.sku, v.name])).toEqual([[a.id, b.sku, "A"], [b.id, a.sku, "B"]]);
  });
  it("do not hand their stock to a new one that takes the reference of a removed one", async () => {
    const sku = `RM-${++n}`;
    const p = await product({ sku, variants: [{ sku: `${sku}-A`, name: "A" }, { sku: `${sku}-B`, name: "B" }] });
    const warehouseId = (await ok(admin.get("/stock/warehouses/options"))).find((w: any) => w.isDefault).id;
    const op = await ok(admin.post("/stock/operations", { type: "adjustment", date: new Date().toLocaleDateString("sv-SE"), warehouseId, reason: "Test", lines: [{ variantId: p.variants[1].id, quantity: 30_000 }] }));
    await ok(admin.post(`/stock/operations/${op.id}/validate`));
    const r = await admin.put(`/products/items/${p.id}`, { ...sheet(p), variants: [p.variants[0], { sku: `${sku}-B`, name: "Vert", isActive: true, valueIds: [], barcodes: [] }] });
    expect(r.status).toBe(409);
    expect(r.data.error.message ?? r.data.message).toContain("déjà utilisée");
  });
  it("accept a reference with spaces in their own prices", async () => {
    const sku = `ES ${++n}`;
    const p = await product({ sku, variants: [{ sku: `${sku} A`, name: "A" }, { sku: `${sku} B`, name: "B" }], prices: [{ priceListId: list, variantSku: `${sku} B`, price: 1000 }] });
    expect(p.prices[0].variantSku).toBe(p.variants[1].sku);
  });
});

describe("prices", () => {
  it("never cost more per unit when more is bought during a promotion", async () => {
    const d = (k: number) => new Date(Date.now() + k * 864e5).toLocaleDateString("sv-SE");
    const p = await product({ prices: [{ priceListId: list, price: 10_000 }, { priceListId: list, price: 8000, minQty: 10_000 }, { priceListId: list, price: 5000, validFrom: d(-1), validTo: d(1) }] });
    expect(await priceOf(p.variants[0].id, list, 1)).toMatchObject({ ht: 5000, regularHt: 10_000 });
    expect(await priceOf(p.variants[0].id, list, 10)).toMatchObject({ ht: 5000, regularHt: 8000 });
  });
  it("apply a promotion without a start date over a dated tariff", async () => {
    const d = (k: number) => new Date(Date.now() + k * 864e5).toLocaleDateString("sv-SE");
    const p = await product({ prices: [{ priceListId: list, price: 10_000, validFrom: d(-300) }, { priceListId: list, price: 5000, validTo: d(1) }] });
    expect(await priceOf(p.variants[0].id, list)).toMatchObject({ ht: 5000, regularHt: 10_000 });
  });
  it("refuse a period that ends before it starts", async () => {
    const r = await admin.post("/products/items", { sku: `PER-${++n}`, name: "x", prices: [{ priceListId: list, price: 1000, validFrom: "2027-02-01", validTo: "2027-01-01" }] });
    expect(r.status).toBe(422);
  });
  it("ignore a supplier without a purchase price instead of selling at 0", async () => {
    const s = await supplier();
    const cost = await priceList({ basis: "cost", adjustmentBp: 3000 });
    const p = await product({ suppliers: [{ supplierId: s.id, purchasePrice: 0, isPreferred: true }] });
    expect(await priceOf(p.variants[0].id, cost.id)).toBeNull();
    expect(p.variants[0].cost).toBeNull();
  });
  it("refuse lists calculated from one another in a circle", async () => {
    const a = await priceList();
    const b = await priceList({ basis: "list", baseListId: a.id });
    expect((await admin.put(`/products/price-lists/${a.id}`, { ...a, basis: "list", baseListId: b.id })).status).toBe(409);
    expect((await admin.put(`/products/price-lists/${a.id}`, { ...a, basis: "list", baseListId: a.id })).status).toBe(409);
  });
});

describe("search", () => {
  const found = async (q: string) => (await ok(admin.get(`/products/items?q=${encodeURIComponent(q)}`))).items.map((i: any) => i.sku);
  const looked = async (q: string) => (await ok(admin.get(`/products/lookup?q=${encodeURIComponent(q)}`))).items.map((i: any) => i.sku);
  it("takes _ and % as they are", async () => {
    await product({ sku: "REF_A12", variants: [{ sku: "REF_A12" }], name: "Joint 100% coton" });
    await product({ sku: "REFXA12", variants: [{ sku: "REFXA12" }], name: "Joint 100 coton" });
    for (const f of [found, looked]) {
      expect(await f("ref_a1")).toEqual(["REF_A12"]);
      expect(await f("100%")).toEqual(["REF_A12"]);
    }
  });
  it("finds sizes and powers however they are spaced", async () => {
    await product({ sku: "VIS-T1", variants: [{ sku: "VIS-T1" }], name: "Vis zinguée 7 × 45" });
    await product({ sku: "VIS-T2", variants: [{ sku: "VIS-T2" }], name: "Vis laiton 7x45" });
    await product({ sku: "ASP-T", variants: [{ sku: "ASP-T" }], name: "Aspirateur 1350 W" });
    for (const f of [found, looked]) {
      for (const q of ["7x45", "7 x 45", "7×45", "7 × 45"]) expect((await f(q)).sort(), q).toEqual(["VIS-T1", "VIS-T2"]);
      for (const q of ["aspirateur 1350w", "1350 w"]) expect(await f(q), q).toEqual(["ASP-T"]);
    }
  });
});

describe("deleting what is in use", () => {
  it("is refused with the reason, not a server error", async () => {
    const s = await supplier();
    await product({ suppliers: [{ supplierId: s.id, purchasePrice: 1 }] });
    expect((await admin.del(`/products/suppliers/${s.id}`)).status).toBe(409);
    expect((await admin.del(`/products/tax-rates/${tva}`)).status).toBe(409);
    const cat = await ok(admin.post("/products/categories", { name: `Parent ${n}` }));
    await ok(admin.post("/products/categories", { name: "Enfant", parentId: cat.id }));
    expect((await admin.del(`/products/categories/${cat.id}`)).status).toBe(409);
    const [used] = await sql("select attribute_id as id from product_attributes limit 1");
    if (used) expect((await admin.del(`/products/attributes/${used.id}`)).status).toBe(409);
  });
  it("keeps the values of an attribute edited from the list", async () => {
    const a = await ok(admin.post("/products/attributes", { name: `Attr ${++n}`, position: 1, values: [{ value: "Un" }, { value: "Deux" }] }));
    const row = (await ok(admin.get("/products/attributes?pageSize=500"))).items.find((x: any) => x.id === a.id);
    expect(row.values?.map((v: any) => v.value)).toEqual(["Un", "Deux"]);
  });
});

describe("import", () => {
  it("reads a supplier discount below 1 % as it is written", async () => {
    const row = { name: "x", supplier: "Alpha", purchasePrice: "100", tax: "0,19" };
    const r = await run([{ ...row, sku: `REM-${++n}`, supplierDiscount: "0,5 %" }, { ...row, sku: `REM-${n}B`, supplierDiscount: "0,5" }, { ...row, sku: `REM-${n}C`, supplierDiscount: 12.5 }]);
    expect(r.rows.map((x: any) => x.action)).toEqual(["create", "error", "create"]);
    expect((await bySku(`REM-${n}`)).suppliers[0].discountBp).toBe(50);
    expect((await bySku(`REM-${n}C`)).suppliers[0].discountBp).toBe(1250);
  });
  it("refuses numbers Excel has shortened", async () => {
    const r = await run([{ sku: `SCI-${++n}`, name: "x", barcode: "6,19123E+12" }, { sku: "6.19E+12", name: "y" }, { sku: `SCI-${n}b`, name: "z", barcode: 6191234567777 }]);
    expect(r.rows.map((x: any) => x.action)).toEqual(["error", "error", "create"]);
    expect(r.rows[0].messages[0]).toContain("Texte");
  });
  it("changes only the variant its row names", async () => {
    const sku = `MV-${++n}`;
    const p = await product({ sku, name: "Peinture", variants: [{ sku: `${sku}-A`, name: "A" }, { sku: `${sku}-B`, name: "B" }] });
    const r = await run([{ sku: `${sku}-B`, name: "Peinture rouge", active: "non", tax: "7" }]);
    expect(r.rows[0].action).toBe("update");
    expect(r.rows[0].messages.join()).toContain("modèle");
    const after = await ok(admin.get(`/products/items/${p.id}`));
    expect(after).toMatchObject({ name: "Peinture", isActive: true, taxRateId: tva });
    expect(after.variants.map((v: any) => v.isActive)).toEqual([true, false]);
  });
  it("creates nothing unknown, values included, when told not to", async () => {
    const [attr] = await sql("select name from attributes limit 1");
    const r = await run([{ sku: `AV-${++n}`, name: "x", [`attr:${attr.name}`]: "Fuchsia" }], { createMissing: false });
    expect(r.rows[0].action).toBe("error");
    expect(await sql("select 1 from attribute_values where value = 'Fuchsia'")).toEqual([]);
  });
  it("leaves nothing behind for a row in error", async () => {
    const r = await run([{ sku: `ORP-${++n}`, name: "x", category: "Orpheline", brand: "Orphelin", [`price:${list}`]: "douze" }]);
    expect(r.rows[0].action).toBe("error");
    expect(r.created.categories).toEqual([]);
    expect(await sql("select 1 from categories where name = 'Orpheline'")).toEqual([]);
  });
  it("gives the same database when the same file is imported twice", async () => {
    const rows = [
      { sku: "IDEM-1", name: "Un", category: "Idem > Sous", brand: "IdB", supplier: "IdF", purchasePrice: "1,5", [`price:${list}`]: "3", barcode: "0012345" },
      { sku: "IDEM-2A", parentSku: "IDEM-2", name: "Deux", "attr:Idemcouleur": "Rouge", [`price:${list}`]: "4", supplier: "IdF", purchasePrice: "2" },
      { sku: "IDEM-2B", parentSku: "IDEM-2", "attr:Idemcouleur": "Bleu", [`price:${list}`]: "5" },
    ];
    await run(rows);
    const state = async () => Promise.all(["products", "product_variants", "product_barcodes", "product_prices", "product_suppliers", "categories", "brands", "suppliers", "attribute_values", "variant_attribute_values", "product_attributes"].map(async (t) => (await sql(`select count(*) as n from ${t}`))[0].n));
    const before = await state();
    const again = await run(rows);
    expect(again.summary).toMatchObject({ create: 0, error: 0 });
    expect(await state()).toEqual(before);
    expect((await bySku("IDEM-1")).variants[0].barcodes[0].code).toBe("0012345");
  });
});

describe("links that survive a save of the sheet", () => {
  it("the supplier price that a cancelled receipt gives back", async () => {
    const s = await supplier();
    const p = await product({ suppliers: [{ supplierId: s.id, purchasePrice: 10_000, isPreferred: true }] });
    const doc = await ok(admin.post("/purchases/documents", { type: "receipt", supplierId: s.id, date: new Date().toLocaleDateString("sv-SE"), supplierReference: `BL${n}`, lines: [{ variantId: p.variants[0].id, quantity: 1000, unitPrice: 12_000, taxBp: 1900 }] }));
    await ok(admin.post(`/purchases/documents/${doc.id}/validate`));
    const now = await ok(admin.get(`/products/items/${p.id}`));
    expect(now.suppliers[0].purchasePrice).toBe(12_000);
    expect((await admin.put(`/products/items/${p.id}`, sheet(p))).status).toBe(409); // the receipt changed the price since
    await ok(admin.put(`/products/items/${p.id}`, { ...sheet(now), notes: "relu" }));
    await ok(admin.post(`/purchases/documents/${doc.id}/cancel`, { reason: "Erreur" }));
    expect((await ok(admin.get(`/products/items/${p.id}`))).suppliers[0].purchasePrice).toBe(10_000);
  });
  it("the search by category and brand, after they are renamed", async () => {
    const cat = await ok(admin.post("/products/categories", { name: "Zinguerie" }));
    const p = await product({ categoryId: cat.id });
    await ok(admin.put(`/products/categories/${cat.id}`, { name: "Quincaillerie fine", parentId: null }));
    expect((await ok(admin.get("/products/items?q=quincaillerie+fine"))).items.map((i: any) => i.id)).toEqual([p.id]);
    expect((await ok(admin.get(`/products/items/${p.id}`))).updatedAt).toBe(p.updatedAt);
  });
});

it("keeps the old and the new price in the activity log, and the name of what was deleted", async () => {
  const p = await product({ prices: [{ priceListId: list, price: 10_000 }] });
  await ok(admin.put(`/products/items/${p.id}`, { ...sheet(p), prices: [{ priceListId: list, price: 12_000 }] }));
  await ok(admin.del(`/products/items/${p.id}`));
  const log = (await ok(admin.get(`/core/audit?entity=products.product&entityId=${p.id}`))).items.map((x: any) => [x.action, x.summary]);
  expect(log).toEqual([["delete", `${p.sku} · ${p.name}`], ["update", `${p.sku} · ${p.name} · Essai : 10,000 → 12,000`], ["create", `${p.sku} · ${p.name}`]]);
});

describe("the lists of the catalogue and the activity log", () => {
  it("are searched whatever the accents, with % and _ as plain characters", async () => {
    const c = await ok(admin.post("/products/categories", { name: "Électricité générale" }));
    const find = async (path: string, q: string) => (await ok(admin.get(`${path}?q=${encodeURIComponent(q)}`))).items.map((x: any) => x.name);
    for (const q of ["electricite", "ÉLECTRICITÉ", "generale elec"]) expect(await find("/products/categories", q), q).toContain(c.name);
    expect(await find("/products/categories", "%")).toEqual([]);
    await ok(admin.post("/core/users", { username: "emna", name: "Élodie Ben Salah", password: "une-longue-phrase" }));
    expect(await find("/core/users", "elodie")).toEqual(["Élodie Ben Salah"]);
    expect(await find("/core/users", "_")).toEqual([]);
    expect((await ok(admin.get("/search?q=ELODIE"))).items.some((h: any) => h.title === "Élodie Ben Salah")).toBe(true);
  });
  it("finds an entry by the words on screen", async () => {
    const log = async (q: string) => (await ok(admin.get(`/core/audit?q=${encodeURIComponent(q)}&pageSize=500`))).items;
    expect(new Set((await log("catégorie")).map((x: any) => x.entity))).toEqual(new Set(["products.category"]));
    expect((await log("suppression")).every((x: any) => x.action === "delete")).toBe(true);
    expect((await log("suppression")).length).toBeGreaterThan(0);
  });
  it("has a French name for every code of the code base", async () => {
    const { AUDIT_ACTIONS, AUDIT_ENTITIES } = await import("@app/shared");
    const fs = await import("node:fs");
    const files = fs.readdirSync(new URL(".", import.meta.url), { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts") && !f.includes("test"));
    const code = files.map((f) => fs.readFileSync(new URL(f, import.meta.url), "utf8")).join("\n");
    const actions = [...code.matchAll(/\baudit\((?:[^"(]|\([^)]*\))*?"([a-z_]+)"/g)].map((m) => m[1]);
    const entities = [...code.matchAll(/(?:\bentity: |\bE(?:NTITY|NTRY) = |"[a-z]+", )"([a-z]+\.[a-z_]+)"(?=[,;])/g)].map((m) => m[1]);
    expect(entities.length).toBeGreaterThan(60);
    expect(actions.length).toBeGreaterThan(60);
    expect([...new Set(actions)].filter((a) => !AUDIT_ACTIONS[a])).toEqual([]);
    expect([...new Set(entities)].filter((e) => !AUDIT_ENTITIES[e])).toEqual([]);
  });
});

describe("import: texts that are too long", () => {
  it("refuses them instead of cutting them", async () => {
    const r = await run([{ sku: "LONG-1", name: "x".repeat(201) }, { sku: "LONG-2", name: "y".repeat(200) }]);
    expect(JSON.stringify(r)).toContain("Désignation : texte trop long (200 caractères max).");
    expect(await sql("select sku from products where sku like 'LONG-%'")).toEqual([{ sku: "LONG-2" }]);
  });
});

describe("roles", () => {
  it("tells two roles apart by more than a capital", async () => {
    const post = (name: string) => admin.post("/core/roles", { name, permissions: [] });
    const own = (await ok(post("Caisse"))) as { id: number };
    const second = await post("caisse");
    expect(second.status).toBe(422);
    expect(second.data.error.fields.name).toBe("Un autre rôle porte déjà ce nom.");
    const other = (await ok(post("Dépôt"))) as { id: number };
    expect((await admin.put(`/core/roles/${other.id}`, { name: "CAISSE", permissions: [] })).status).toBe(422);
    await ok(admin.put(`/core/roles/${own.id}`, { name: "CAISSE", permissions: [] })); // its own name, written differently
  });
});
