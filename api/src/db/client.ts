import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { normalizeSearch } from "@app/shared";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { config } from "../config";
import * as schema from "./schema";

fs.mkdirSync(path.dirname(config.databasePath), { recursive: true });

export const sqlite = new Database(config.databasePath);
sqlite.pragma("journal_mode = WAL");
sqlite.pragma("foreign_keys = ON");
sqlite.pragma("busy_timeout = 5000");
// each entry is on the disk before its answer: with NORMAL, a power cut takes back the last ones, perhaps a printed invoice
sqlite.pragma("synchronous = FULL");
// alphabetical order as people expect it, see lib/sort.ts. Not for an index: only this program knows it
sqlite.function("sort_text", { deterministic: true }, (s: unknown) => (s == null ? null : normalizeSearch(String(s)) || null));

export const db = drizzle(sqlite, { schema });
export type DB = typeof db;
/** Either the db itself or a transaction handle. */
export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0] | DB;
