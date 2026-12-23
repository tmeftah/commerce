// Usage: restore <file>  — replaces the database with a backup. Stop the API first.
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { config } from "../config";

const file = process.argv[2];
if (!file) {
  console.error("Usage: restore <backup-file>");
  process.exit(1);
}
const src = path.isAbsolute(file) ? file : fs.existsSync(file) ? path.resolve(file) : path.join(config.backupDir, file);
if (!fs.existsSync(src)) {
  console.error(`Backup not found: ${src}`);
  process.exit(1);
}
const check = new Database(src, { readonly: true });
const ok = check.pragma("integrity_check", { simple: true });
check.close();
if (ok !== "ok") {
  console.error(`Integrity check failed for ${src}: ${ok}`);
  process.exit(1);
}
// keep a safety copy of the current database
if (fs.existsSync(config.databasePath)) {
  const safety = `${config.databasePath}.before-restore-${Date.now()}`;
  fs.copyFileSync(config.databasePath, safety);
  console.log(`Current database saved as ${safety}`);
}
for (const ext of ["-wal", "-shm"]) fs.rmSync(config.databasePath + ext, { force: true });
fs.copyFileSync(src, config.databasePath);
console.log(`Restored ${src} → ${config.databasePath}`);
