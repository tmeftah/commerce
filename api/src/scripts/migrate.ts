import { runMigrations } from "../db/migrate";
import { runSeed } from "../db/seed";

await runMigrations();
await runSeed();
console.log("Database migrated.");
