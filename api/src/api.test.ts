// End-to-end API tests: a fresh SQLite file is migrated, seeded with demo data and
// exercised through the real Hono app (auth, permissions, pricing, document flow).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "commerce-test-"));
process.env.DATABASE_PATH = path.join(dir, "test.db");
process.env.BACKUP_DIR = path.join(dir, "backups");
process.env.MIGRATIONS_DIR = path.resolve(import.meta.dirname, "../drizzle");
process.env.ADMIN_USERNAME = "admin";
process.env.ADMIN_PASSWORD = "admin-test-pass";

type App = { request: (url: string, init?: RequestInit) => Response | Promise<Response> };
let app: App;
let closeDb: () => void;

beforeAll(async () => {
  const { runMigrations } = await import("./db/migrate");
  const { runSeed, runDemoSeed } = await import("./db/seed");
  const { createApp } = await import("./app");
  const { sqlite } = await import("./db/client");
  await runMigrations();
  await runSeed();
  await runDemoSeed();
  app = createApp();
  closeDb = () => sqlite.close();
});

afterAll(() => {
  closeDb?.();
  fs.rmSync(dir, { recursive: true, force: true });
});

/** A logged-in client: keeps the session cookie between calls. */
async function session(username: string, password: string) {
  let cookie = "";
  const call = async <T = any>(method: string, url: string, body?: unknown): Promise<{ status: number; data: T }> => {
    const res = await app.request(`http://test/api${url}`, {
      method,
      headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0];
    const text = await res.text();
    return { status: res.status, data: text ? JSON.parse(text) : null };
  };
  const login = await call("POST", "/auth/login", { username, password });
  expect(login.status).toBe(200);
  return {
    get: <T = any>(url: string) => call<T>("GET", url),
    post: <T = any>(url: string, body: unknown = {}) => call<T>("POST", url, body),
    put: <T = any>(url: string, body: unknown) => call<T>("PUT", url, body),
  };
}

type Client = Awaited<ReturnType<typeof session>>;
let admin: Client;

const customerId = async (code: string) => (await admin.get(`/sales/customers?q=${code}`)).data.items.find((c: any) => c.code === code).id;
const variantId = async (q: string) => (await admin.get(`/products/lookup?q=${encodeURIComponent(q)}`)).data.items[0];

describe("auth", () => {
  it("rejects anonymous requests and bad passwords", async () => {
    expect((await app.request("http://test/api/products/items")).status).toBe(401);
    const res = await app.request("http://test/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "admin", password: "nope" }),
    });
    expect(res.status).toBe(401);
  });

  it("requires a JSON body on mutations (CSRF guard)", async () => {
    const res = await app.request("http://test/api/auth/login", { method: "POST", body: "username=admin" });
    expect(res.status).toBe(415);
  });

  it("logs the superadmin in", async () => {
    admin = await session("admin", "admin-test-pass");
    const me = await admin.get("/auth/me");
    expect(me.data.user.username).toBe("admin");
  });
});

describe("products", () => {
  it("finds the right variant from words in any order, accents ignored", async () => {
    const r = await admin.get("/products/lookup?q=noir%20prise");
    expect(r.data.items[0].sku).toBe("PRISE-MOS-NOI");
    const g = await admin.get("/products/lookup?q=gilet%20bleu%20xl");
    expect(g.data.items[0].variantName).toBe("Bleu / XL");
  });

  it("resolves an exact SKU or barcode first (scanner input)", async () => {
    const r = await admin.get("/products/lookup?q=3165140371711");
    expect(r.data.exact).toBe(true);
    expect(r.data.items).toHaveLength(1);
    expect(r.data.items[0].sku).toBe("PERC-GSB13");
  });
});

describe("sales document flow", () => {
  let quote: any;

  it("creates and validates a quote with a gap-free yearly number", async () => {
    const paint = await variantId("PEINT-ACR-BLA");
    const res = await admin.post("/sales/documents", {
      type: "quote", customerId: await customerId("C0002"), date: "2026-03-10",
      lines: [{ variantId: paint.variantId, quantity: 12_000, unitPrice: 80_000, discountBp: 0, taxBp: 1900, fodec: false }],
    });
    expect(res.status).toBe(201);
    expect(res.data.status).toBe("draft");
    const v = await admin.post(`/sales/documents/${res.data.id}/validate`);
    expect(v.status).toBe(200);
    expect(v.data.number).toMatch(/^DV26-\d{5}$/);
    quote = v.data;
  });

  it("converts partially and only carries the remaining quantity afterwards", async () => {
    const bl = await admin.post("/sales/documents/convert", { type: "delivery", sourceIds: [quote.id] });
    expect(bl.status).toBe(201);
    expect(bl.data.lines[0].quantity).toBe(12_000);
    expect(bl.data.lines[0].unitPrice).toBe(80_000);

    // deliver 5 of 12
    const draft = bl.data;
    const lines = draft.lines.map((l: any) => ({ ...l, quantity: 5_000 }));
    const saved = await admin.put(`/sales/documents/${draft.id}`, { ...draft, lines });
    expect(saved.status).toBe(200);
    expect((await admin.post(`/sales/documents/${draft.id}/validate`)).status).toBe(200);

    const q = await admin.get(`/sales/documents/${quote.id}`);
    expect(q.data.lines[0].transformed.delivery).toBe(5_000);
    const list = await admin.get("/sales/documents?type=quote");
    const row = list.data.items.find((d: any) => d.id === quote.id);
    expect(row.derivedCount).toBe(1);
    expect(row.pendingLines).toBe(1);

    const rest = await admin.post("/sales/documents/convert", { type: "delivery", sourceIds: [quote.id] });
    expect(rest.data.lines[0].quantity).toBe(7_000);
  });

  it("refuses to carry more than what is left on the source line", async () => {
    const list = await admin.get("/sales/documents?type=delivery&status=draft");
    const draft = (await admin.get(`/sales/documents/${list.data.items[0].id}`)).data;
    const res = await admin.put(`/sales/documents/${draft.id}`, { ...draft, lines: draft.lines.map((l: any) => ({ ...l, quantity: 8_000 })) });
    expect(res.status).toBe(422);
    expect(Object.keys(res.data.error.fields ?? {})).toContain("lines.0.quantity");
  });

  it("does not convert a fully transformed document twice", async () => {
    const list = await admin.get("/sales/documents?type=delivery&status=draft");
    expect((await admin.post(`/sales/documents/${list.data.items[0].id}/validate`)).status).toBe(200);
    const again = await admin.post("/sales/documents/convert", { type: "delivery", sourceIds: [quote.id] });
    expect(again.status).toBe(409);
  });

  it("blocks cancelling a document that has active derived documents", async () => {
    const res = await admin.post(`/sales/documents/${quote.id}/cancel`, { reason: "test" });
    expect(res.status).toBe(409);
  });

  it("adds the 1.000 DT fiscal stamp on invoices", async () => {
    const deliveries = await admin.get("/sales/documents?type=delivery&status=validated");
    const mine = deliveries.data.items.filter((d: any) => d.customerCode === "C0002").map((d: any) => d.id);
    const inv = await admin.post("/sales/documents/convert", { type: "invoice", sourceIds: mine });
    expect(inv.status).toBe(201);
    expect(inv.data.stamp).toBe(1_000);
    expect(inv.data.total).toBe(inv.data.net + inv.data.fodec + inv.data.tax + 1_000);
  });
});

describe("permissions", () => {
  let commercial: Client;

  beforeAll(async () => {
    const roles = (await admin.get("/core/roles")).data;
    const role = (roles.items ?? roles).find((r: any) => r.name === "Commercial");
    const res = await admin.post("/core/users", { username: "sami", name: "Sami", roleIds: [role.id], password: "sami-pass-123" });
    expect(res.status).toBe(201);
    commercial = await session("sami", "sami-pass-123");
  });

  it("hides purchase costs and suppliers without products.costs.view", async () => {
    const list = (await commercial.get("/products/items?q=perceuse")).data.items;
    const p = (await commercial.get(`/products/items/${list[0].id}`)).data;
    expect(p.suppliers).toBeUndefined();
    expect(JSON.stringify(p)).not.toMatch(/purchasePrice/);
  });

  it("re-resolves prices sent by a user without price override", async () => {
    const drill = await variantId("PERC-GSB13");
    const fair = (await admin.get(`/products/variants/${drill.variantId}/price?qty=1000`)).data;
    const res = await commercial.post("/sales/documents", {
      type: "quote", customerId: await customerId("C0003"), date: "2026-03-11",
      lines: [{ variantId: drill.variantId, quantity: 1_000, unitPrice: 1, discountBp: 9_000, taxBp: 0, fodec: false }],
    });
    expect(res.status).toBe(201);
    expect(res.data.lines[0].unitPrice).toBe(fair.ht);
    expect(res.data.lines[0].discountBp).toBe(0);
    expect(res.data.lines[0].taxBp).toBe(1900);
  });

  it("forbids document types outside the role", async () => {
    const res = await commercial.post("/sales/documents", { type: "invoice", customerId: await customerId("C0003"), date: "2026-03-11", lines: [] });
    expect(res.status).toBe(403);
  });
});
