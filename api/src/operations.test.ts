// The server as a program: stopping, starting on another database, telling what it is.
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";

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
