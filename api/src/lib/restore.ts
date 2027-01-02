import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { isFromNewerVersion } from "./version";

const SIDE_FILES = ["-wal", "-shm"];
const removeSideFiles = (file: string) => SIDE_FILES.forEach((ext) => fs.rmSync(file + ext, { force: true }));

/** Refuses a damaged file, and one that is not a database of this app (an empty file is a valid SQLite database). */
function assertBackup(db: Database.Database, file: string) {
  let result: unknown;
  try {
    result = db.pragma("integrity_check", { simple: true });
  } catch (e) {
    result = (e as Error).message;
  }
  if (result !== "ok") throw new Error(`Integrity check failed for ${file}: ${result}`);
  const tables = db.prepare("select count(*) from sqlite_master where type = 'table' and name in ('users', 'sales_documents', '__drizzle_migrations')").pluck().get();
  if (tables !== 3 || !db.prepare("select count(*) from users").pluck().get()) throw new Error(`${file} is not a backup of this app.`);
  if (isFromNewerVersion(db)) throw new Error(`${file} comes from a newer version of the app: install that version first.`);
}

/** Brings what the -wal file holds into the main file. Fails if another program has the database open. */
function mergeWal(file: string) {
  const db = new Database(file);
  try {
    db.pragma("journal_mode = DELETE");
  } finally {
    db.close();
  }
}

/** Copies the current database aside, with its latest entries: after a crash they are still in the -wal file. */
function saveCurrent(target: string): string {
  const safety = `${target}.before-restore-${Date.now()}`;
  const copy = () => {
    for (const ext of ["", "-wal"]) if (fs.existsSync(target + ext)) fs.copyFileSync(target + ext, safety + ext);
  };
  copy();
  try {
    mergeWal(safety); // one file is easier to keep
  } catch {
    // too damaged to be read: kept as it is, with the -wal file that SQLite may just have deleted
    removeSideFiles(safety);
    copy();
  }
  try {
    mergeWal(target);
  } catch (e) {
    if (/^SQLITE_(BUSY|LOCKED)/.test((e as { code?: string }).code ?? "")) {
      fs.rmSync(safety, { force: true });
      removeSideFiles(safety);
      throw new Error("The database is in use: stop the app first.");
    }
  }
  return safety;
}

/** Replaces the database `target` with a backup. The current one stays in place until the new one is complete. */
export async function restoreDatabase(source: string, target: string): Promise<{ safety: string | null }> {
  if (path.resolve(source) === path.resolve(target)) throw new Error("This file is the current database.");
  const part = `${target}.part`;
  const clean = () => {
    fs.rmSync(part, { force: true });
    removeSideFiles(part);
  };
  clean();
  try {
    const src = new Database(source, { readonly: true, fileMustExist: true });
    try {
      assertBackup(src, source);
      await src.backup(part); // unlike a file copy, takes what a -wal file next to the source holds
    } finally {
      src.close();
    }
    const copy = new Database(part);
    try {
      assertBackup(copy, part);
    } finally {
      copy.close();
    }
    const safety = fs.existsSync(target) ? saveCurrent(target) : null;
    removeSideFiles(target);
    fs.renameSync(part, target);
    return { safety };
  } finally {
    clean();
  }
}
