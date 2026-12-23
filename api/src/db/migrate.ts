import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { config } from "../config";
import { db } from "./client";

export async function runMigrations() {
  migrate(db, { migrationsFolder: config.migrationsDir });
}
