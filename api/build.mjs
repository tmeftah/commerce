// Bundles the API and its maintenance scripts into dist/ (only native deps stay external).
import fs from "node:fs";
import { build } from "esbuild";

// the version is the first release of the change log, the one the users read
const version = /version: "([\d.]+)"/.exec(fs.readFileSync(new URL("../web/src/modules/help/content/changelog.ts", import.meta.url), "utf8"))[1];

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
  define: { "process.env.APP_VERSION": JSON.stringify(version), "process.env.APP_COMMIT": JSON.stringify(process.env.COMMIT ?? "") },
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: "info",
});
