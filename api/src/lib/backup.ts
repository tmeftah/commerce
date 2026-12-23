import fs from "node:fs";
import path from "node:path";
import { config } from "../config";
import { sqlite } from "../db/client";

const stamp = () => new Date().toLocaleString("sv-SE").replace(/[: ]/g, "-");

/** Consistent online backup (safe while the app is running, WAL included). */
export async function backupDatabase(dir = config.backupDir): Promise<string> {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `commerce-${stamp()}.db`);
  await sqlite.backup(file);
  return file;
}

/** Deletes the oldest backups, keeping `keep` files. */
export function pruneBackups(keep: number, dir = config.backupDir): string[] {
  if (!fs.existsSync(dir)) return [];
  const files = fs
    .readdirSync(dir)
    .filter((f) => /^commerce-.*\.db$/.test(f))
    .sort()
    .reverse();
  const removed = files.slice(keep);
  for (const f of removed) fs.unlinkSync(path.join(dir, f));
  return removed;
}
