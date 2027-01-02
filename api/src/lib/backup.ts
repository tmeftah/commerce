import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { config } from "../config";
import { sqlite } from "../db/client";

const stamp = () => new Date().toLocaleString("sv-SE").replace(/[: ]/g, "-");

export class DamagedDatabase extends Error {}

/** Throws when a database file is damaged or incomplete. */
export function assertSound(file: string) {
  let result: unknown;
  try {
    const db = new Database(file, { fileMustExist: true });
    try {
      result = db.pragma("quick_check(1)", { simple: true });
      if (result === "ok" && !db.prepare("select 1 from sqlite_master").get()) result = "empty";
      // SQLite fills up a last page that was cut, and finds nothing wrong
      const size = Number(db.pragma("page_count", { simple: true })) * Number(db.pragma("page_size", { simple: true }));
      if (result === "ok" && fs.statSync(file).size < size) result = "incomplete";
    } finally {
      db.close();
    }
  } catch (e) {
    result = (e as Error).message;
  }
  if (result !== "ok") throw new DamagedDatabase(`${path.basename(file)} is damaged: ${result}`);
}

/** Writes and checks a backup under a temporary name: only a complete and sound file gets the real one. */
async function writeBackup(file: string, source: Database.Database, accept: (part: string) => boolean = () => true) {
  const part = `${file}.part`;
  try {
    await source.backup(part);
    assertSound(part);
    // one file, that can be read without leaving a -wal and a -shm next to it
    const copy = new Database(part);
    try {
      copy.pragma("journal_mode = DELETE");
    } finally {
      copy.close();
    }
    if (accept(part)) fs.renameSync(part, file);
  } finally {
    for (const ext of ["", "-wal", "-shm", "-journal"]) fs.rmSync(part + ext, { force: true });
  }
}

const PERIODIC = /^commerce-.*\.db$/;
/** Periodic backups of a folder, newest first. */
export const listBackups = (dir = config.backupDir) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => PERIODIC.test(f)).sort().reverse() : []);

/** Consistent online backup (safe while the app is running, WAL included). */
export async function backupDatabase(dir = config.backupDir, source: Database.Database = sqlite): Promise<string> {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `commerce-${stamp()}.db`);
  await writeBackup(file, source);
  return file;
}

/**
 * A backup to send to someone, apart from those of the server: it must not count as the backup of the day, nor push
 * an old one out. The file is deleted at once and stays readable until it is closed.
 */
export async function backupToSend(): Promise<{ fd: number; size: number; name: string }> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "commerce-backup-"));
  try {
    const file = await backupDatabase(dir);
    return { fd: fs.openSync(file, "r"), size: fs.statSync(file).size, name: path.basename(file) };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Number of backups to keep. Anything but a whole number from 1 up (empty, "30 jours", 0) means the default. */
export function backupsToKeep(value: string | undefined, fallback = 30): number {
  if (value === undefined) return fallback;
  const n = /^\s*\d+\s*$/.test(value) ? Number(value) : 0;
  if (n >= 1) return n;
  console.warn(`BACKUP_KEEP="${value}" is not a number of files: keeping ${fallback}.`);
  return fallback;
}

/** Hours between two backups. Anything but a number from 1 to 720 (empty, "12h", 0) means the default: the service would stop, or never rest. */
export function backupHours(value: string | undefined, fallback = 24): number {
  if (value === undefined) return fallback;
  const n = value.trim() ? Number(value.trim().replace(",", ".")) : Number.NaN;
  if (n >= 1 && n <= 720) return n;
  console.warn(`BACKUP_INTERVAL_HOURS="${value}" is not a number of hours from 1 to 720: every ${fallback} hours.`);
  return fallback;
}

/** Deletes the oldest backups, keeping `keep` files. */
export function pruneBackups(keep: number, dir = config.backupDir): string[] {
  if (!Number.isInteger(keep) || keep < 1) throw new Error(`Refusing to prune backups down to ${keep}.`);
  const removed = listBackups(dir).slice(keep);
  for (const f of removed) fs.unlinkSync(path.join(dir, f));
  return removed;
}

/** Milliseconds since the newest backup, or null when there is none. */
export function latestBackupAge(dir = config.backupDir): number | null {
  const times = listBackups(dir).map((f) => fs.statSync(path.join(dir, f)).mtimeMs);
  return times.length ? Date.now() - Math.max(...times) : null;
}

/** Copies a backup elsewhere, under a temporary name first so a cut never leaves half a file. */
export function copyBackup(file: string, dir: string): { copy: string; sameDisk: boolean } {
  fs.mkdirSync(dir, { recursive: true });
  const copy = path.join(dir, path.basename(file));
  try {
    fs.copyFileSync(file, `${copy}.part`);
    fs.renameSync(`${copy}.part`, copy);
  } finally {
    fs.rmSync(`${copy}.part`, { force: true });
  }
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
  const last = existing()[0] && path.join(dir, existing()[0]);
  let same = false;
  await writeBackup(path.join(dir, name), sqlite, (part) => {
    same = !!last && fs.statSync(last).size === fs.statSync(part).size && fs.readFileSync(last).equals(fs.readFileSync(part));
    return !same;
  });
  if (same) return last;
  for (const f of existing().slice(keep)) fs.unlinkSync(path.join(dir, f));
  return path.join(dir, name);
}
