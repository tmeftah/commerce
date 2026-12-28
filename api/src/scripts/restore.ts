// Usage: restore <file>  — replaces the database with a backup. Stop the API first.
import fs from "node:fs";
import path from "node:path";
import { config } from "../config";
import { restoreDatabase } from "../lib/restore";

const stop = (message: string): never => {
  console.error(message);
  process.exit(1);
};

const file = process.argv[2] ?? stop("Usage: restore <backup-file>");
const src = path.isAbsolute(file) ? file : fs.existsSync(file) ? path.resolve(file) : path.join(config.backupDir, file);
if (!fs.existsSync(src)) stop(`Backup not found: ${src}`);
try {
  const { safety } = await restoreDatabase(src, config.databasePath);
  if (safety) console.log(`Previous database saved as ${safety}`);
  console.log(`Restored ${src} → ${config.databasePath}`);
} catch (e) {
  stop(`Nothing was restored. ${(e as Error).message}`);
}
