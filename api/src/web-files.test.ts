import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { app, startApp, stopApp } from "./test-app";

const web = fs.mkdtempSync(path.join(os.tmpdir(), "web-files-"));
const get = async (url: string, headers: Record<string, string> = {}) => app.request(`http://test${url}`, { headers });

beforeAll(async () => {
  fs.mkdirSync(path.join(web, "assets"));
  fs.writeFileSync(path.join(web, "index.html"), "<!doctype html><title>Page</title>");
  fs.writeFileSync(path.join(web, "assets/app-1.js"), "console.log(1)");
  fs.writeFileSync(path.join(web, "assets/app-1.js.gz"), gzipSync("console.log(1)"));
  (await import("./config")).config.webDir = web;
  await startApp();
}, 60_000);
afterAll(() => {
  stopApp();
  fs.rmSync(web, { recursive: true, force: true });
});

describe("files of the web application", () => {
  it("asks for the page again each time: after an upgrade it names other files", async () => {
    for (const url of ["/", "/sales/t/factures"]) {
      const res = await get(url);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain("<title>Page</title>");
      expect(res.headers.get("cache-control")).toBe("no-cache");
    }
  });
  it("keeps the scripts for good, and sends them compressed", async () => {
    const res = await get("/assets/app-1.js", { "accept-encoding": "gzip, deflate" });
    expect(res.headers.get("cache-control")).toContain("immutable");
    expect(res.headers.get("content-encoding")).toBe("gzip");
    expect(await (await get("/assets/app-1.js")).text()).toBe("console.log(1)");
  });
  it("says that a script of an earlier version is gone, rather than sending the page", async () => {
    const res = await get("/assets/app-0.js");
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain("<title>");
  });
});
