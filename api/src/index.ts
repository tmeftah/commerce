import { serve } from "@hono/node-server";
import { createApp } from "./app";
import { config } from "./config";
import { sqlite } from "./db/client";
import { runMigrations, updateStatistics } from "./db/migrate";
import { runSeed } from "./db/seed";

await runMigrations();
await runSeed();
const app = createApp();

const server = serve({ fetch: app.fetch, port: config.port, hostname: "0.0.0.0" }, (info) => {
  console.log(`API ready on http://localhost:${info.port} (${config.env}) — db: ${config.databasePath}`);
});

if (config.isProd && !config.cookieSecure) {
  console.warn("COOKIE_SECURE is not set: set COOKIE_SECURE=true in .env when the app is served over HTTPS.");
}

setInterval(updateStatistics, 24 * 3600_000).unref();

const shutdown = () => {
  server.close();
  sqlite.close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
