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

/** Number of backups to keep. Anything but a whole number from 1 up (empty, "30 jours", 0) means the default. */
export function backupsToKeep(value: string | undefined, fallback = 30): number {
  if (value === undefined) return fallback;
  const n = /^\s*\d+\s*$/.test(value) ? Number(value) : 0;
  if (n >= 1) return n;
  console.warn(`BACKUP_KEEP="${value}" is not a number of files: keeping ${fallback}.`);
  return fallback;
}

/** Deletes the oldest backups, keeping `keep` files. */
export function pruneBackups(keep: number, dir = config.backupDir): string[] {
  if (!Number.isInteger(keep) || keep < 1) throw new Error(`Refusing to prune backups down to ${keep}.`);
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

/** Milliseconds since the newest backup, or null when there is none. */
export function latestBackupAge(dir = config.backupDir): number | null {
  if (!fs.existsSync(dir)) return null;
  const times = fs.readdirSync(dir).filter((f) => /^commerce-.*\.db$/.test(f)).map((f) => fs.statSync(path.join(dir, f)).mtimeMs);
  return times.length ? Date.now() - Math.max(...times) : null;
}

/** Copies a backup elsewhere, under a temporary name first so a cut never leaves half a file. */
export function copyBackup(file: string, dir: string): { copy: string; sameDisk: boolean } {
  fs.mkdirSync(dir, { recursive: true });
  const copy = path.join(dir, path.basename(file));
  fs.copyFileSync(file, `${copy}.part`);
  fs.renameSync(`${copy}.part`, copy);
  return { copy, sameDisk: fs.statSync(dir).dev === fs.statSync(path.dirname(file)).dev };
}

const BEFORE_UPDATE = /^avant-mise-a-jour-.*\.db$/;

/**
 * Backup taken before the database is migrated. Its name keeps it out of the periodic backups, so that they
 * can't push it out; the newest `keep` stay. When an update fails and the app keeps restarting, the database
 * has not changed: the same backup serves again.
 */
export async function backupBeforeUpdate(dir = config.backupDir, keep = 5): Promise<string> {
  fs.mkdirSync(dir, { recursive: true });
  const existing = () => fs.readdirSync(dir).filter((f) => BEFORE_UPDATE.test(f)).sort().reverse();
  const name = `avant-mise-a-jour-${stamp()}-${String(Date.now() % 1000).padStart(3, "0")}.db`;
  const part = path.join(dir, `${name}.part`);
  try {
    await sqlite.backup(part);
    const last = existing()[0];
    if (last && fs.statSync(path.join(dir, last)).size === fs.statSync(part).size && fs.readFileSync(path.join(dir, last)).equals(fs.readFileSync(part))) return path.join(dir, last);
    fs.renameSync(part, path.join(dir, name));
  } finally {
    fs.rmSync(part, { force: true });
  }
  for (const f of existing().slice(keep)) fs.unlinkSync(path.join(dir, f));
  return path.join(dir, name);
}
