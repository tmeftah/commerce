// Loads demo data into an empty, migrated database (`make seed-demo`).
import { config } from "../config";
import { canRunDemo, DEMO_PASSWORD, hasBusinessData, runDemo } from "../db/demo";
import { runMigrations } from "../db/migrate";
import { runDemoSeed, runSeed } from "../db/seed";

const stop = (message: string) => {
  console.error(message);
  process.exit(1);
};

// the demo accounts have a published password
if (config.isProd) stop("Demo data can't be loaded in production.");
await runMigrations();
await runSeed();
if (hasBusinessData()) stop("This database already has products or documents: nothing was changed. The demo needs an empty one (`make dev-reset` deletes the dev database).");

if (canRunDemo()) {
  // other sales at every run; DEMO_SEED plays a run again
  const seed = Number(process.env.DEMO_SEED) || Math.floor(Math.random() * 1_000_000_000) + 1;
  console.log(`Loading three years of demo business (seed ${seed})…`);
  const { from, to, counts } = await runDemo({ years: 2, seed });
  console.log(`Demo data loaded, from ${from} to ${to}:`);
  for (const [label, n] of Object.entries(counts)) console.log(`  ${String(n).padStart(6)}  ${label}`);
  console.log(`Demo accounts: gerant, commercial, magasin, compta (password: ${DEMO_PASSWORD}). What to look at: README, "Demo data".`);
} else {
  await runDemoSeed();
  console.log("Demo data loaded (short version: the full one needs every module).");
}
