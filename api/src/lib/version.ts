import type Database from "better-sqlite3";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { config } from "../config";

/** Written by build.mjs: the first release of the change log, and the commit the image was built from. */
export const VERSION = process.env.APP_VERSION || "dev";
export const COMMIT = process.env.APP_COMMIT || null;

/** Whether a database was migrated by a newer version than this one, which would write wrong things in it. */
export function isFromNewerVersion(database: Database.Database, migrationsFolder = config.migrationsDir): boolean {
  const last = Number(database.prepare("select max(created_at) from __drizzle_migrations").pluck().get() ?? 0);
  return last > Math.max(...readMigrationFiles({ migrationsFolder }).map((m) => m.folderMillis));
}
