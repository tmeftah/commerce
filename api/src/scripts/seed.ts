// Loads demo data (catalogue, customers, documents) on top of a migrated database.
import { runMigrations } from "../db/migrate";
import { runDemoSeed, runSeed } from "../db/seed";

await runMigrations();
await runSeed();
await runDemoSeed();
console.log("Demo data loaded.");
