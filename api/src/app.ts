import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { logger } from "hono/logger";
import { secureHeaders } from "hono/secure-headers";
import { serveStatic } from "@hono/node-server/serve-static";
import { config } from "./config";
import { requireAuth, requireOwnPassword } from "./core/auth";
import { authRoutes } from "./core/auth.routes";
import { themeRoutes } from "./core/theme";
import { db, sqlite } from "./db/client";
import { AppError, fromSqliteError, storageError } from "./lib/errors";
import { COMMIT, VERSION } from "./lib/version";
import { resolveModules } from "./modules/registry";
import type { AppEnv, SearchHit } from "./modules/types";

const MB = 1024 * 1024;

/**
 * What the pages may load: only this application. `index`: its inline script (light or dark before the first paint) is
 * recognised by its hash. Styles may be inline: the print sheets and the component library write some.
 */
export function contentPolicy(index: string) {
  const inline = [...index.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => `'sha256-${createHash("sha256").update(m[1]).digest("base64")}'`);
  return {
    defaultSrc: ["'self'"], scriptSrc: ["'self'", ...inline], styleSrc: ["'self'", "'unsafe-inline'"],
    imgSrc: ["'self'", "data:", "blob:"], fontSrc: ["'self'", "data:"],
    workerSrc: ["'self'", "blob:"], // the reader of Excel files unpacks a large one apart
    objectSrc: ["'none'"], baseUri: ["'none'"], formAction: ["'self'"], frameAncestors: ["'self'"],
  };
}

export function createApp() {
  const modules = resolveModules();
  const app = new Hono<AppEnv>();

  if (!config.isProd) app.use("/api/*", logger());
  const page = config.webDir && fs.existsSync(config.webDir) ? fs.readFileSync(path.join(config.webDir, "index.html"), "utf8") : "";
  app.use("*", secureHeaders({ contentSecurityPolicy: contentPolicy(page) }));
  // figures of the company: not in the cache of the browser, where the next person would find them
  app.use("/api/*", async (c, next) => {
    await next();
    if (!c.res.headers.has("Cache-Control")) c.res.headers.set("Cache-Control", "no-store");
  });

  const tooLarge = () => { throw new AppError(413, "too_large", "Données trop volumineuses."); };
  const [normal, imports] = [bodyLimit({ maxSize: 2 * MB, onError: tooLarge }), bodyLimit({ maxSize: 64 * MB, onError: tooLarge })];
  // only a signed-in user may send a whole file of products
  app.use("/api/products/import", requireAuth);
  app.use("/api/*", (c, next) => (c.req.path === "/api/products/import" ? imports : normal)(c, next));

  // Reject cross-site form posts: mutations must be JSON (SameSite cookie + this = CSRF-safe).
  // DELETE has no body and no Content-Type; another site can't send one without a CORS preflight.
  app.use("/api/*", async (c, next) => {
    const changes = !["GET", "HEAD", "OPTIONS"].includes(c.req.method);
    // another application on the same domain counts as « same-site » for the cookie, not here
    if (changes && ["cross-site", "same-site"].includes(c.req.header("sec-fetch-site") ?? "")) throw new AppError(403, "foreign_origin", "Requête envoyée par un autre site.");
    // the type itself: « text/plain; x=application/json » needs no preflight
    if (changes && c.req.method !== "DELETE" && c.req.header("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
      if (c.req.header("content-length") !== "0" && c.req.raw.body) {
        throw new AppError(415, "unsupported_media_type", "Content-Type application/json requis.");
      }
    }
    await next();
  });

  const api = new Hono<AppEnv>();
  // read by Docker, and to know what runs on a server
  api.get("/health", (c) => {
    sqlite.prepare("select 1 from users limit 1").get();
    return c.json({ ok: true, version: VERSION, commit: COMMIT });
  });
  api.route("/auth", authRoutes);
  api.route("/theme", themeRoutes);

  const secured = new Hono<AppEnv>();
  secured.use("*", requireAuth, requireOwnPassword);
  secured.get("/search", (c) => {
    const q = (c.req.query("q") ?? "").trim();
    if (q.length < 1) return c.json({ items: [] });
    const user = c.get("user");
    const items: SearchHit[] = modules.flatMap((m) => m.search?.(db, q, user) ?? []);
    return c.json({ items });
  });
  for (const m of modules) secured.route(`/${m.id}`, m.routes());
  api.route("/", secured);
  api.all("*", (c) => c.json({ error: { code: "not_found", message: "Route inconnue." } }, 404));

  app.route("/api", api);

  // Production: serve the built web app (SPA fallback to index.html).
  if (config.webDir && fs.existsSync(config.webDir)) {
    const root = path.relative(process.cwd(), config.webDir);
    app.use("/assets/*", serveStatic({ root, precompressed: true, onFound: (_p, c) => c.header("Cache-Control", "public, max-age=31536000, immutable") }));
    // a file of the version before, asked by a tab left open: never the page in its place
    app.get("/assets/*", (c) => c.text("Fichier introuvable", 404));
    // the page names the files of this version: asked again each time, or an upgrade leaves a blank screen
    const fresh = "no-cache";
    app.use("*", serveStatic({ root, onFound: (_p, c) => c.header("Cache-Control", fresh) }));
    const index = fs.readFileSync(path.join(config.webDir, "index.html"), "utf8");
    app.get("*", (c) => c.html(index, 200, { "Cache-Control": fresh }));
  }

  app.onError((thrown, c) => {
    // something deleted in the meantime by someone else is an answer to give, not a breakdown
    const err = thrown instanceof AppError ? thrown : fromSqliteError(thrown) ?? thrown;
    if (err instanceof AppError) {
      return c.json({ error: { code: err.code, message: err.message, fields: err.fields } }, err.status as 400);
    }
    console.error(`${c.req.method} ${c.req.path}`, err);
    const storage = storageError(err);
    if (storage) return c.json({ error: { code: storage.code, message: storage.message } }, 503);
    return c.json({ error: { code: "internal", message: "Erreur interne du serveur." } }, 500);
  });

  return app;
}
