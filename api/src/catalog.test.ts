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
    const actions = [...code.matchAll(/\baudit\((?:[^"(]|\([^)]*\))*?"([a-z]+)"/g)].map((m) => m[1]);
    const entities = [...code.matchAll(/(?:\bentity: |\bE(?:NTITY|NTRY) = |"[a-z]+", )"([a-z]+\.[a-z_]+)"(?=[,;])/g)].map((m) => m[1]);
    expect(entities.length).toBeGreaterThan(60);
    expect(actions.length).toBeGreaterThan(60);
    expect([...new Set(actions)].filter((a) => !AUDIT_ACTIONS[a])).toEqual([]);
    expect([...new Set(entities)].filter((e) => !AUDIT_ENTITIES[e])).toEqual([]);
  });
});
