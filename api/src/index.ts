import { serve } from "@hono/node-server";
import { createApp } from "./app";
import { config } from "./config";
import { sqlite } from "./db/client";
import { runMigrations } from "./db/migrate";
import { runSeed } from "./db/seed";

await runMigrations();
await runSeed();
const app = createApp();

const server = serve({ fetch: app.fetch, port: config.port, hostname: "0.0.0.0" }, (info) => {
  console.log(`API ready on http://localhost:${info.port} (${config.env}) — db: ${config.databasePath}`);
});

const shutdown = () => {
  server.close();
  sqlite.close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
