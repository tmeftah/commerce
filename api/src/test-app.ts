// Test harness: a fresh SQLite file, migrated and seeded with demo data, behind the real Hono app.
// Import it before anything that opens the database (the environment is read once).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect } from "vitest";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "commerce-test-"));
process.env.DATABASE_PATH = path.join(dir, "test.db");
process.env.BACKUP_DIR = path.join(dir, "backups");
process.env.MIGRATIONS_DIR = path.resolve(import.meta.dirname, "../drizzle");
process.env.ADMIN_USERNAME = "admin";
process.env.ADMIN_PASSWORD = "admin-test-pass";

type App = { request: (url: string, init?: RequestInit) => Response | Promise<Response> };
export let app: App;
let closeDb: () => void;

/** `demo`: the few records most tests build on, or five months of the real demo (`make seed-demo`). */
export async function startApp({ demo = "short" }: { demo?: "short" | "full" } = {}) {
  const { runMigrations } = await import("./db/migrate");
  const { runSeed, runDemoSeed } = await import("./db/seed");
  const { createApp } = await import("./app");
  const { sqlite } = await import("./db/client");
  await runMigrations();
  await runSeed();
  if (demo === "full") await (await import("./db/demo")).runDemo({ months: 5 });
  else await runDemoSeed();
  app = createApp();
  closeDb = () => sqlite.close();
}

/** The same data, started again with other modules (`MODULES`). */
export async function restartApp(modules: string) {
  const { config } = await import("./config");
  const { runSeed } = await import("./db/seed");
  const { createApp } = await import("./app");
  config.modules = modules.split(",");
  await runSeed();
  app = createApp();
}

export function stopApp() {
  closeDb?.();
  fs.rmSync(dir, { recursive: true, force: true });
}

/** A logged-in client: keeps the session cookie between calls. */
export async function session(username: string, password: string) {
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
    del: <T = any>(url: string) => call<T>("DELETE", url),
  };
}

export type Client = Awaited<ReturnType<typeof session>>;
