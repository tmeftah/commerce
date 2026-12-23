import type Database from "better-sqlite3";
import { sqlite } from "./client";

/**
 * Plain SQL with statements prepared once per connection. For hot loops (imports, search
 * rebuilds) where building each query through drizzle costs more than running it.
 * Statements run on the connection as it is, so inside any transaction already open on it.
 */
export class RawSql {
  private cache = new Map<string, Database.Statement>();
  constructor(readonly conn: Database.Database) {}

  private st(sql: string) {
    let s = this.cache.get(sql);
    if (!s) this.cache.set(sql, (s = this.conn.prepare(sql)));
    return s;
  }
  get<T>(sql: string, ...params: unknown[]): T | undefined {
    return this.st(sql).get(...params) as T | undefined;
  }
  all<T>(sql: string, ...params: unknown[]): T[] {
    return this.st(sql).all(...params) as T[];
  }
  run(sql: string, ...params: unknown[]) {
    return this.st(sql).run(...params);
  }
  /** Inserts and returns the new row id. */
  insert(sql: string, ...params: unknown[]): number {
    return Number(this.st(sql).run(...params).lastInsertRowid);
  }
}

const byConn = new WeakMap<Database.Database, RawSql>();

export function raw(conn: Database.Database = sqlite): RawSql {
  let r = byConn.get(conn);
  if (!r) byConn.set(conn, (r = new RawSql(conn)));
  return r;
}

/** SQLite has no boolean type. */
export const b = (v: boolean) => (v ? 1 : 0);
