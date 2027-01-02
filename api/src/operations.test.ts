// The server as a program: stopping, starting on another database, telling what it is.
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { type Client, session, startApp, stopApp } from "./test-app";

const api = path.resolve(import.meta.dirname, "..");
const dirs: string[] = [];
const servers: ReturnType<typeof spawn>[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.kill("SIGKILL");
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const freePort = () => new Promise<number>((resolve) => {
  const s = net.createServer().listen(0, "127.0.0.1", () => {
    const { port } = s.address() as net.AddressInfo;
    s.close(() => resolve(port));
  });
});

/** Starts `src/index.ts` and waits until it answers or ends. */
async function start(env: Record<string, string> = {}, dir = fs.mkdtempSync(path.join(os.tmpdir(), "commerce-server-"))) {
  if (!dirs.includes(dir)) dirs.push(dir);
  const port = await freePort();
  const child = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], {
    cwd: api,
    env: { ...process.env, NODE_ENV: "production", PORT: String(port), DATABASE_PATH: path.join(dir, "test.db"), BACKUP_DIR: path.join(dir, "backups"), MIGRATIONS_DIR: path.join(api, "drizzle"), ADMIN_PASSWORD: "admin-test-pass", ...env },
  });
  servers.push(child);
  let log = "";
  child.stdout.on("data", (d) => (log += d));
  child.stderr.on("data", (d) => (log += d));
  const ended = new Promise<number | null>((resolve) => child.on("exit", resolve));
  const ready = await Promise.race([
    ended.then(() => false),
    (async () => {
      while (!log.includes("API ready")) await new Promise((r) => setTimeout(r, 50));
      return true;
    })(),
  ]);
  return { child, port, dir, ended, ready, log: () => log };
}

/** Logs in with a password of one's own: the first one has to be changed. */
async function signIn(port: number) {
  const call = (url: string, init: RequestInit, cookie = "") => fetch(`http://127.0.0.1:${port}/api${url}`, { ...init, headers: { "content-type": "application/json", cookie } });
  const login = await call("/auth/login", { method: "POST", body: JSON.stringify({ username: "admin", password: "admin-test-pass" }) });
  const cookie = login.headers.get("set-cookie")!.split(";")[0];
  await call("/auth/password", { method: "PUT", body: JSON.stringify({ current: "admin-test-pass", next: "another-test-pass" }) }, cookie);
  return (url: string) => call(url, {}, cookie);
}

describe("downloading a backup", () => {
  it("gives a whole file to each of two people, and leaves the backups of the server alone", async () => {
    const { port, dir } = await start();
    const get = await signIn(port);
    const answers = await Promise.all([get("/core/backup"), get("/core/backup")]);
    for (const [i, res] of answers.entries()) {
      expect(res.status).toBe(200);
      const file = path.join(dir, `download-${i}.db`);
      fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
      expect(fs.statSync(file).size).toBe(Number(res.headers.get("content-length")));
      const db = new Database(file, { readonly: true });
      expect(db.pragma("integrity_check", { simple: true })).toBe("ok");
      expect(db.prepare("select count(*) from users").pluck().get()).toBe(1);
      db.close();
    }
    expect(fs.existsSync(path.join(dir, "backups"))).toBe(false);
  }, 30_000);
});

describe("when something is wrong with the server", () => {
  let admin: Client;
  beforeAll(async () => {
    await startApp();
    admin = await session("admin", "admin-test-pass");
  }, 60_000);
  afterAll(stopApp);

  it("says that the disk is full, and saves nothing", async () => {
    const { sqlite } = await import("./db/client");
    let saved = 0;
    const limit = sqlite.pragma("max_page_count", { simple: true }) as number;
    sqlite.pragma(`max_page_count = ${sqlite.pragma("page_count", { simple: true })}`);
    const silent = vi.spyOn(console, "error").mockImplementation(() => {});
    let refused: { status: number; data: { error: { message: string } } } | undefined;
    for (let i = 0; i < 500 && !refused; i++) {
      const r = await admin.post("/sales/customers", { code: `PLEIN${i}`, name: `Client ${i}`, kind: "individual", notes: "x".repeat(1900) });
      if (r.status === 201) saved++;
      else refused = r;
    }
    sqlite.pragma(`max_page_count = ${limit}`);
    silent.mockRestore();
    expect(refused?.status).toBe(503);
    expect(refused!.data.error.message).toContain("le disque du serveur est plein");
    expect(saved).toBe(sqlite.prepare("select count(*) from customers where code like 'PLEIN%'").pluck().get());
    expect(sqlite.pragma("integrity_check", { simple: true })).toBe("ok");
    expect((await admin.post("/sales/customers", { code: "APRES", name: "Après", kind: "individual" })).status).toBe(201);
  }, 30_000);

  it("has each entry on the disk before it answers: a power cut takes nothing back", async () => {
    const { sqlite } = await import("./db/client");
    expect(sqlite.pragma("synchronous", { simple: true })).toBe(2); // FULL
  });

  it("warns on the dashboard before the disk is full", async () => {
    const signal = async () => (await admin.get("/core/radar")).data.signals.find((s: { id: string }) => s.id === "core.disk");
    const disk = vi.spyOn(fs, "statfsSync").mockReturnValue({ bavail: 100_000_000, bsize: 4096 } as ReturnType<typeof fs.statfsSync>);
    expect(await signal()).toBeUndefined();
    disk.mockReturnValue({ bavail: 51_200, bsize: 4096 } as ReturnType<typeof fs.statfsSync>);
    expect((await signal())?.detail).toContain("200 Mo");
    disk.mockRestore();
  });

  it("leaves one file per backup, before and after it is restored", async () => {
    const { backupDatabase } = await import("./lib/backup");
    const { restoreDatabase } = await import("./lib/restore");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "commerce-one-file-"));
    dirs.push(dir);
    const file = await backupDatabase(dir);
    await restoreDatabase(file, path.join(dir, "restored.db"));
    expect(fs.readdirSync(dir).sort()).toEqual([path.basename(file), "restored.db"]);
  });

  it("refuses a backup made by a newer version", async () => {
    const { sqlite } = await import("./db/client");
    const { restoreDatabase } = await import("./lib/restore");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "commerce-newer-"));
    dirs.push(dir);
    const file = path.join(dir, "newer.db");
    await sqlite.backup(file);
    await restoreDatabase(file, path.join(dir, "ok.db"));
    const db = new Database(file);
    db.prepare("insert into __drizzle_migrations (hash, created_at) values ('later', 4102444800000)").run();
    db.close();
    await expect(restoreDatabase(file, path.join(dir, "target.db"))).rejects.toThrow("newer version");
    expect(fs.existsSync(path.join(dir, "target.db"))).toBe(false);
  });
});

describe("starting the server", () => {
  it("says which version runs, and refuses a database of a newer one", async () => {
    const first = await start();
    expect(await (await fetch(`http://127.0.0.1:${first.port}/api/health`)).json()).toMatchObject({ ok: true, version: expect.any(String) });
    first.child.kill("SIGTERM");
    await first.ended;
    const db = new Database(path.join(first.dir, "test.db"));
    db.prepare("insert into __drizzle_migrations (hash, created_at) values ('later', 4102444800000)").run();
    db.close();
    const second = await start({}, first.dir);
    expect(second.ready).toBe(false);
    expect(await second.ended).not.toBe(0);
    expect(second.log()).toContain("newer version");
  }, 30_000);
});

describe("stopping the server", () => {
  it("answers the request under way before it ends", async () => {
    const { child, port, ended } = await start();
    const body = JSON.stringify({ username: "admin", password: "admin-test-pass" });
    const socket = net.connect(port, "127.0.0.1");
    let answer = "";
    socket.on("data", (d) => (answer += d));
    const closed = new Promise((resolve) => socket.on("close", resolve));
    socket.on("error", () => {});
    socket.write(`POST /api/auth/login HTTP/1.1\r\nHost: test\r\nContent-Type: application/json\r\nContent-Length: ${body.length}\r\n\r\n${body.slice(0, 10)}`);
    await new Promise((r) => setTimeout(r, 300));
    child.kill("SIGTERM");
    await new Promise((r) => setTimeout(r, 300));
    socket.write(body.slice(10));
    await closed;
    expect(answer).toMatch(/^HTTP\/1\.1 200/);
    expect(await ended).toBe(0);
  }, 30_000);
});
