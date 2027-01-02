/**
 * Release check: opens every screen of a running instance in a real Chrome, and fails on an error in the console
 * (content policy included), a 5xx, a missing file, a blank screen or one that does not load.
 *
 *   APP_PASSWORD=… node web/scripts/screens.mjs http://localhost:8080
 *
 * It only reads: anything else than a GET is stopped before it leaves the browser. Nothing to install: it drives Chrome
 * directly, with what Node 22 has.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const base = (process.argv[2] ?? "http://localhost:8080").replace(/\/$/, "");
const only = process.argv[3] && new RegExp(process.argv[3]);
const { APP_USER: username = "admin", APP_PASSWORD: password } = process.env;
const chrome = process.env.CHROME ?? ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find(existsSync);
const stop = (message) => { console.error(message); process.exit(2); };
if (!password) stop("APP_PASSWORD is missing (and APP_USER, if it is not admin).");
if (!chrome) stop("Chrome was not found: give its path in CHROME.");

/* ───────────── the session, and the screens ───────────── */

const login = await fetch(`${base}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json", Origin: base }, body: JSON.stringify({ username, password }) }).catch((e) => stop(`${base} does not answer: ${e.cause?.code ?? e.message}`));
if (!login.ok) stop(`Login refused (${login.status}).`);
const cookies = login.headers.getSetCookie().map((c) => c.split(";")[0]);
const get = async (path) => {
  const res = await fetch(`${base}/api${path}`, { headers: { Cookie: cookies.join("; ") } });
  return res.ok ? res.json() : null;
};
if ((await get("/auth/me"))?.user?.mustChangePassword) stop("This user must first choose a new password.");
/** Ids of the first records of a list: what there is to open. */
const ids = async (path, count = 1) => {
  const list = await get(path);
  return (Array.isArray(list) ? list : (list?.items ?? [])).slice(0, count).map((x) => x.id);
};
const each = async (paths, count) => (await Promise.all(paths.map((p) => ids(p, count)))).flat();

const SALES = ["devis", "commandes", "livraisons", "factures", "avoirs"];
const PURCHASES = ["commandes", "receptions", "factures", "avoirs"];
const PARTIES = ["clients", "fournisseurs"];
const month = new Date().toISOString().slice(0, 7);
/** What takes the place of a parameter, by the start of the address. The first that matches is used. */
const FILL = [
  [/^\/sales\/(t|new)\/:type/, SALES],
  [/^\/sales\/:id/, await each(["quote", "order", "delivery", "invoice", "credit_note"].map((t) => `/sales/documents?type=${t}`))],
  [/^\/purchases\/(t|new)\/:type/, PURCHASES],
  [/^\/purchases\/:id/, await each(["order", "receipt", "invoice", "credit_note"].map((t) => `/purchases/documents?type=${t}`))],
  [/^\/stock\/operations\/new\/:type/, ["adjustment", "count", "transfer"]],
  [/^\/stock\/operations\/:id/, await ids("/stock/operations", 2)],
  [/^\/customers\/:id/, await ids("/sales/customers")],
  [/^\/suppliers\/:id/, await ids("/products/suppliers")],
  [/^\/products\/:id/, await ids("/products/items", 2)],
  [/^\/payments\/deposits\/:id/, await ids("/payments/deposits")],
  [/^\/payments\/:id/, await each(["/payments/payments?partyKind=customer", "/payments/payments?partyKind=supplier"])],
  [/^\/payments\/.*:kind\/:id/, [...(await ids("/sales/customers")).map((id) => `clients/${id}`), ...(await ids("/products/suppliers")).map((id) => `fournisseurs/${id}`)], ":kind/:id"],
  [/^\/payments\/.*:kind/, PARTIES],
  [/^\/admin\/users\/:id/, await ids("/core/users")],
  [/^\/admin\/roles\/:id/, await ids("/core/roles")],
  [/:period/, [month]],
  [/^\/ledger\/accounts\/:code/, ["411", "707"]],
  [/^\/catalog\/:tab/, ["categories", "brands", "units", "taxes", "price-lists", "attributes"]],
  [/^\/printing\/:id/, ["new?kind=sales.invoice", "new?kind=payments.statement"]],
];
const modules = join(import.meta.dirname, "../src/modules");
const routes = readdirSync(modules).filter((m) => existsSync(join(modules, m, "index.tsx"))).flatMap((m) => [...readFileSync(join(modules, m, "index.tsx"), "utf8").matchAll(/\{ path: "([^"]+)"/g)].map((x) => x[1]));
const skipped = [];
const screens = [...new Set(routes)].flatMap((route) => {
  if (!route.includes(":")) return [route];
  if (route.startsWith("/help/")) return []; // the links of the handbook lead there
  const [, values, name = /:\w+/.exec(route)[0]] = FILL.find(([at]) => at.test(route)) ?? [null, []];
  if (!values.length) skipped.push(route);
  return values.map((v) => route.replace(name, v));
}).filter((s) => !only || only.test(s));

/** Questions sent as a POST because they are long: they change nothing. */
const READS = ["/api/products/prices/resolve", "/api/products/costs"];

/* ───────────── Chrome ───────────── */

const profile = mkdtempSync(join(tmpdir(), "screens-"));
const browser = spawn(chrome, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--disable-extensions", "--disable-gpu", "--window-size=1366,768", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
const closed = new Promise((done) => browser.once("exit", done));
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

async function run() {
  const address = await new Promise((done, fail) => {
    let text = "";
    browser.stderr.on("data", (d) => { const m = /ws:\/\/\S+/.exec((text += d)); if (m) done(m[0]); });
    browser.once("exit", () => fail(new Error(`Chrome did not start: ${text.slice(-300)}`)));
  });
  const ws = new WebSocket(address);
  await new Promise((done, fail) => { ws.onopen = done; ws.onerror = () => fail(new Error("Chrome can't be reached")); });
  let next = 0;
  const waiting = new Map();
  const send = (method, params = {}, sessionId) => new Promise((done, fail) => {
    waiting.set(++next, { done, fail });
    ws.send(JSON.stringify({ id: next, method, params, sessionId }));
  });
  let page = null, faults = new Set(), refused = false, loading = new Map(), quietSince = 0;

  const on = {
    "Runtime.consoleAPICalled": (e) => e.type === "error" && faults.add(`console: ${e.args.map((a) => a.value ?? a.description ?? "").join(" ").slice(0, 300)}`),
    "Runtime.exceptionThrown": (e) => faults.add(`error: ${(e.exceptionDetails.exception?.description ?? e.exceptionDetails.text).slice(0, 300)}`),
    // a refusal (4xx) is an answer the screen deals with; the statuses are looked at below
    "Log.entryAdded": ({ entry }) => entry.level === "error" && entry.source !== "network" && faults.add(`${entry.source}: ${entry.text.slice(0, 300)}`),
    "Network.requestWillBeSent": (e) => loading.set(e.requestId, e.request.url),
    "Network.responseReceived": ({ response: r }) => {
      if (r.status >= 400 && r.status < 500 && r.url.startsWith(`${base}/api/`)) refused = true;
      if (r.status >= 500 || (r.status >= 400 && !r.url.includes("/api/"))) faults.add(`HTTP ${r.status} ${r.url.replace(base, "")}`);
    },
    "Network.loadingFinished": (e) => { loading.delete(e.requestId); quietSince = Date.now(); },
    "Network.loadingFailed": (e) => { loading.delete(e.requestId); quietSince = Date.now(); },
    "Fetch.requestPaused": (e, session) => {
      const read = ["GET", "HEAD"].includes(e.request.method) || READS.includes(e.request.url.replace(base, ""));
      if (!read) faults.add(`this screen writes by itself: ${e.request.method} ${e.request.url.replace(base, "")}`);
      void send(read ? "Fetch.continueRequest" : "Fetch.failRequest", { requestId: e.requestId, ...(read ? {} : { errorReason: "Aborted" }) }, session).catch(() => {});
    },
  };
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) {
      const w = waiting.get(m.id);
      waiting.delete(m.id);
      if (m.error) w.fail(new Error(m.error.message)); else w.done(m.result);
    } else if (m.sessionId === page?.session) on[m.method]?.(m.params, m.sessionId);
  };

  const open = async () => {
    if (page) await send("Target.closeTarget", { targetId: page.target });
    const { targetId } = await send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    page = { target: targetId, session: sessionId };
    for (const domain of ["Page", "Runtime", "Log", "Network"]) await send(`${domain}.enable`, {}, sessionId);
    await send("Fetch.enable", { patterns: [{ urlPattern: `${base}/*` }] }, sessionId);
    for (const c of cookies) await send("Network.setCookie", { url: base, name: c.slice(0, c.indexOf("=")), value: c.slice(c.indexOf("=") + 1) }, sessionId);
    await send("Page.addScriptToEvaluateOnNewDocument", { source: "window.print = () => {}" }, sessionId);
  };
  const look = `(() => {
    const text = document.body.innerText, out = [];
    if (document.querySelector("input[type=password]") && !document.querySelector("main")) out.push("the session is lost");
    else if (text.trim().length < 30) out.push("blank screen");
    if (document.querySelector("main .animate-spin")) out.push("still loading after 15 s");
    for (const w of ["Chargement impossible", "Cet écran n'a pas pu s'afficher", "Page introuvable"]) if (text.includes(w)) out.push(w);
    for (const w of ["undefined", "NaN", "Invalid Date", "[object Object]"]) if (text.includes(w)) out.push("shows « " + w + " »");
    return out;
  })()`;

  const handbook = {};
  const follow = async () => {
    const links = (await send("Runtime.evaluate", { expression: `[...document.querySelectorAll('a[href^="/help/"]')].map((a) => a.pathname)`, returnByValue: true }, page.session)).result.value ?? [];
    for (const link of links) {
      const kind = link.split("/")[2];
      // a few pages of each kind; all of them when the handbook is what is looked at
      if (!/^\/help\/\w+\/./.test(link) || screens.includes(link) || (!only && (handbook[kind] ?? 0) >= 3)) continue;
      handbook[kind] = (handbook[kind] ?? 0) + 1;
      screens.push(link);
    }
  };

  let bad = 0;
  for (let i = 0; i < screens.length; i++) {
    const screen = screens[i];
    if (i % 20 === 0) await open(); // a new tab now and then: the memory stays low
    faults = new Set();
    refused = false;
    loading = new Map();
    quietSince = Date.now();
    await send("Page.navigate", { url: base + screen }, page.session);
    const limit = Date.now() + 15_000;
    const read = async () => (await send("Runtime.evaluate", { expression: look, returnByValue: true }, page.session)).result.value ?? [];
    await wait(150);
    while (Date.now() < limit && (loading.size || Date.now() - quietSince < 300)) await wait(50);
    let seen = await read();
    while (Date.now() < limit && seen.some((x) => /blank|loading/.test(x))) { await wait(200); seen = await read(); }
    if (screen.startsWith("/help")) await follow();
    // refused with its reason (books not started, a right missing): the screen does what it should
    const all = [...faults, ...seen.filter((x) => !refused || x !== "Chargement impossible")];
    if (all.length) { bad++; console.log(`✗ ${screen}\n    ${all.join("\n    ")}`); }
  }
  console.log(`${screens.length} screens opened as ${username}, ${bad} with a fault.`);
  if (skipped.length) console.log(`Not opened, there is nothing to show in them yet: ${skipped.join(", ")}`);
  return bad;
}

let bad = 1;
try {
  bad = await run();
} catch (e) {
  console.error(e.message);
} finally {
  browser.kill();
  await closed;
  await wait(200);
  rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
  await fetch(`${base}/api/auth/logout`, { method: "POST", headers: { Cookie: cookies.join("; "), Origin: base } }).catch(() => {});
}
process.exit(bad ? 1 : 0);
