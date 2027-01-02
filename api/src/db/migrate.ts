import { readMigrationFiles } from "drizzle-orm/migrator";
import { config } from "../config";
import { backupBeforeUpdate } from "../lib/backup";
import { isFromNewerVersion } from "../lib/version";
import { sqlite } from "./client";

type Orphans = Map<string, number>;
/** Rows whose parent is missing, counted per table and parent. */
const orphans = (): Orphans => {
  const out: Orphans = new Map();
  for (const r of sqlite.pragma("foreign_key_check") as { table: string; parent: string }[]) {
    const key = `${r.table} → ${r.parent}`;
    out.set(key, (out.get(key) ?? 0) + 1);
  }
  return out;
};

type Migration = ReturnType<typeof readMigrationFiles>[number];

/** Migrations still to apply: those newer than the last one applied, as drizzle's own migrator does. */
function pendingMigrations(migrationsFolder: string): { pending: Migration[]; existing: boolean } {
  const tracked = sqlite.prepare("select 1 from sqlite_master where name = '__drizzle_migrations'").get();
  const last = tracked ? sqlite.prepare("select max(created_at) from __drizzle_migrations").pluck().get() : null;
  return { pending: readMigrationFiles({ migrationsFolder }).filter((m) => last == null || m.folderMillis > Number(last)), existing: last != null };
}

/**
 * Backs up an existing database, then migrates it. Without a backup there is no migration.
 *
 * Foreign keys are off while migrating: a migration that rebuilds a table drops the old one, which would
 * delete the rows that depend on it. The `PRAGMA foreign_keys=OFF` of the generated files has no effect
 * inside a transaction. The links are checked before that transaction ends: if some are broken, everything
 * is undone. Drizzle's `migrate` commits by itself, too early for that check; the tracking table is the same.
 */
export async function runMigrations(migrationsFolder = config.migrationsDir) {
  const { pending, existing } = pendingMigrations(migrationsFolder);
  if (existing && isFromNewerVersion(sqlite, migrationsFolder)) {
    const message = "This database was updated by a newer version of the app, which this one does not know. Install that version, or restore the backup made before the update (make restore FILE=avant-mise-a-jour-….db).";
    if (config.isProd) throw new Error(message);
    console.warn(message); // in development, going from one branch to another
  }
  if (pending.length && existing) {
    const file = await backupBeforeUpdate().catch((e: Error) => {
      throw new Error(`The database was not updated, because it could not be backed up first: ${e.message}`);
    });
    console.log(`Backup before the update: ${file}`);
  }
  if (pending.length) {
    const before = orphans();
    sqlite.pragma("foreign_keys = OFF");
    try {
      sqlite.transaction(() => {
        sqlite.exec("CREATE TABLE IF NOT EXISTS __drizzle_migrations (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at numeric)");
        const done = sqlite.prepare("INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)");
        for (const m of pending) {
          for (const statement of m.sql) sqlite.exec(statement);
          done.run(m.hash, m.folderMillis);
        }
        const broken = [...orphans()].filter(([key, n]) => n > (before.get(key) ?? 0));
        if (broken.length) throw new Error(`The update was undone, because it left rows without their parent: ${broken.map(([key, n]) => `${key} (${n})`).join(", ")}.`);
      })();
    } finally {
      sqlite.pragma("foreign_keys = ON");
    }
  }
  updateStatistics();
}

/** Lets SQLite measure its tables: without it, it picks indexes blindly and some screens get very slow. */
export const updateStatistics = () => void sqlite.pragma("optimize = 0x10002");
