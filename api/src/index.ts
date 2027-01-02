import { serve } from "@hono/node-server";
import { createApp } from "./app";
import { config } from "./config";
import { sqlite } from "./db/client";
import { runMigrations, updateStatistics } from "./db/migrate";
import { COMMIT, VERSION } from "./lib/version";
import { runSeed } from "./db/seed";

await runMigrations();
await runSeed();
const app = createApp();

const server = serve({ fetch: app.fetch, port: config.port, hostname: "0.0.0.0" }, (info) => {
  console.log(`API ready on http://localhost:${info.port} (${config.env}, version ${VERSION}${COMMIT ? ` ${COMMIT}` : ""}) — db: ${config.databasePath}`);
});

if (config.isProd && !config.cookieSecure) {
  console.warn("COOKIE_SECURE is not set: set COOKIE_SECURE=true in .env when the app is served over HTTPS.");
}

setInterval(updateStatistics, 24 * 3600_000).unref();

// Requests under way get their answer first: someone whose entry was saved without an answer would type it again.
// Docker waits 10 s before it kills.
let stopping = false;
const shutdown = () => {
  if (stopping) return;
  stopping = true;
  const stop = () => {
    sqlite.close();
    process.exit(0);
  };
  server.close(stop);
  setInterval(() => "closeIdleConnections" in server && server.closeIdleConnections(), 50);
  setTimeout(stop, 8000);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
