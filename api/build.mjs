// Bundles the API and its maintenance scripts into dist/ (only native deps stay external).
import { build } from "esbuild";

await build({
  entryPoints: {
    index: "src/index.ts",
    migrate: "src/scripts/migrate.ts",
    seed: "src/scripts/seed.ts",
    backup: "src/scripts/backup.ts",
    restore: "src/scripts/restore.ts",
    "reset-password": "src/scripts/reset-password.ts",
  },
  outdir: "dist",
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  sourcemap: true,
  external: ["better-sqlite3"],
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: "info",
});
