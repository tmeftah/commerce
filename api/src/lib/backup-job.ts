// The periodic backup, its second copy, and what the radar needs to know about both.
import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import { config } from "../config";
import { assertSound, backupDatabase, copyBackup, DamagedDatabase, latestBackupAge, listBackups, pruneBackups } from "./backup";

/** Kept next to the backups: the app does not see the folder of the second copy, only this file. */
export interface BackupStatus {
  /** Why the last backup failed. */
  error: "damaged" | "failed" | null;
  /** Second copy, or null when none is configured. `at`: last time everything was copied. */
  copy: { at: number | null; failed: boolean; sameDisk: boolean } | null;
}
const statusFile = (dir: string) => path.join(dir, "etat.json");

export function readBackupStatus(dir = config.backupDir): BackupStatus | null {
  try {
    return JSON.parse(fs.readFileSync(statusFile(dir), "utf8")) as BackupStatus;
  } catch {
    return null; // no periodic backup yet
  }
}

/** What an interrupted run left behind. A recent file may belong to a backup still being written. */
function removeLeftovers(dir: string) {
  if (!fs.existsSync(dir)) return;
  for (const f of fs.readdirSync(dir)) {
    const file = path.join(dir, f);
    if (/^(commerce|avant-mise-a-jour)-.*\.db\.part/.test(f) && Date.now() - fs.statSync(file).mtimeMs > 3600_000) fs.rmSync(file, { force: true });
  }
}

/** A backup of less than half an interval ago, and sound: older versions could leave half a file. */
function hasRecentBackup(dir: string, intervalMs: number): boolean {
  const age = latestBackupAge(dir);
  if (age == null || age >= intervalMs / 2) return false;
  try {
    assertSound(path.join(dir, listBackups(dir)[0]));
    return true;
  } catch (e) {
    console.warn(`${(e as Error).message}. A new backup is made.`);
    return false;
  }
}

/** Copies every backup the second folder does not have, newest first. A damaged one is left out. */
function copyMissing(dir: string, copyDir: string, keep: number): boolean {
  fs.mkdirSync(copyDir, { recursive: true });
  removeLeftovers(copyDir);
  for (const f of listBackups(dir).slice(0, keep)) {
    const file = path.join(dir, f);
    const there = fs.statSync(path.join(copyDir, f), { throwIfNoEntry: false });
    if (there?.size === fs.statSync(file).size) continue;
    try {
      assertSound(file);
    } catch (e) {
      console.warn(`Not copied: ${(e as Error).message}`);
      continue;
    }
    console.log(`Copied to: ${copyBackup(file, copyDir).copy}`);
    pruneBackups(keep, copyDir);
  }
  const sameDisk = fs.statSync(copyDir).dev === fs.statSync(dir).dev;
  if (sameDisk) console.warn("WARNING: the copy is on the same disk as the backups; it would be lost with it.");
  return sameDisk;
}

/**
 * Backs up, then copies. `auto` (backup service): no new backup when a recent one exists, but missing copies are
 * still made. Old backups are only deleted after a new one was written. Returns false when something failed.
 */
export async function runBackupJob(opts: { keep: number; auto?: boolean; intervalMs?: number; dir?: string; copyDir?: string | null; source?: Database.Database }): Promise<boolean> {
  const { keep, auto = false, intervalMs = 24 * 3600_000, dir = config.backupDir, copyDir = config.backupCopyDir, source } = opts;
  const before = readBackupStatus(dir);
  const status: BackupStatus = { error: null, copy: auto ? null : (before?.copy ?? null) }; // `make backup` does not see the second folder
  try {
    removeLeftovers(dir);
    if (auto && !before?.error && hasRecentBackup(dir, intervalMs)) {
      console.log("A recent backup exists: no new one.");
    } else {
      console.log(`Backup written: ${await backupDatabase(dir, source)}`);
      const removed = pruneBackups(keep, dir);
      if (removed.length) console.log(`Pruned ${removed.length} old backup(s).`);
    }
  } catch (e) {
    console.error(`BACKUP FAILED, no old backup was deleted: ${(e as Error).message}`);
    status.error = e instanceof DamagedDatabase ? "damaged" : "failed";
  }
  if (copyDir) {
    try {
      status.copy = { sameDisk: copyMissing(dir, copyDir, keep), at: Date.now(), failed: false };
    } catch (e) {
      console.error(`SECOND COPY FAILED: ${(e as Error).message}`);
      status.copy = { sameDisk: false, at: before?.copy?.at ?? null, failed: true };
    }
  }
  try {
    fs.writeFileSync(`${statusFile(dir)}.part`, JSON.stringify(status));
    fs.renameSync(`${statusFile(dir)}.part`, statusFile(dir));
  } catch (e) {
    console.error(`The state of the backups could not be saved: ${(e as Error).message}`);
    return false;
  }
  return !status.error && !status.copy?.failed;
}
