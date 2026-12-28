import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { config } from "../config";
import { db, sqlite } from "./client";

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

/**
 * Foreign keys are off while migrating: a migration that rebuilds a table drops the old one, which would
 * delete the rows that depend on it. The `PRAGMA foreign_keys=OFF` of the generated files has no effect,
 * because drizzle runs them inside a transaction. The links are checked afterwards instead.
 */
export async function runMigrations(migrationsFolder = config.migrationsDir) {
  const before = orphans();
  sqlite.pragma("foreign_keys = OFF");
  try {
    migrate(db, { migrationsFolder });
  } finally {
    sqlite.pragma("foreign_keys = ON");
  }
  const broken = [...orphans()].filter(([key, n]) => n > (before.get(key) ?? 0));
  if (broken.length) throw new Error(`The migration left rows without their parent: ${broken.map(([key, n]) => `${key} (${n})`).join(", ")}. Restore the last backup.`);
  updateStatistics();
}

/** Lets SQLite measure its tables: without it, it picks indexes blindly and some screens get very slow. */
export const updateStatistics = () => void sqlite.pragma("optimize = 0x10002");
