import { and, asc, count, eq, type SQL } from "drizzle-orm";
import type { SQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";
import { Hono } from "hono";
import type { z } from "zod";
import { requirePerm } from "../core/auth";
import { audit } from "../core/services";
import { db, type Tx } from "../db/client";
import type { AppEnv } from "../modules/types";
import { fromSqliteError, notFound } from "./errors";
import { body, idParam, pageQuery, paged } from "./http";
import { hasWords } from "./search";

interface CrudOptions<T extends SQLiteTable & { id: SQLiteColumn }, S extends z.ZodType> {
  table: T;
  entity: string; // audit entity, e.g. "products.brand"
  input: S;
  viewPerm: string | string[];
  managePerm: string;
  searchColumns?: SQLiteColumn[];
  orderBy?: SQLiteColumn[];
  label?: (row: any) => string;
  /** Map validated input into column values (e.g. compute search text). */
  toRow?: (input: z.infer<S>) => Record<string, unknown>;
  /** Runs inside the write transaction, after insert/update. */
  afterWrite?: (tx: Tx, id: number, input: z.infer<S>) => void;
  /** Builds the full object returned by GET /:id, POST and PUT. */
  load?: (id: number) => unknown;
  /** The list gives these full objects too: what is edited from it is then complete. */
  withAll?: boolean;
  /** Extra filter from query string. */
  filter?: (q: Record<string, string | undefined>) => SQL | undefined;
  /** Default: hard delete. */
  beforeDelete?: (id: number) => void;
}

/** Standard list/get/create/update/delete REST routes for reference tables. */
export function crud<T extends SQLiteTable & { id: SQLiteColumn }, S extends z.ZodType>(o: CrudOptions<T, S>) {
  const view = Array.isArray(o.viewPerm) ? o.viewPerm : [o.viewPerm];
  const load = o.load ?? ((id: number) => db.select().from(o.table as SQLiteTable).where(eq(o.table.id, id)).get());
  const getOr404 = (id: number) => {
    const r = load(id);
    if (!r) throw notFound();
    return r;
  };
  const write = <R>(fn: () => R): R => {
    try {
      return fn();
    } catch (e) {
      throw fromSqliteError(e) ?? e;
    }
  };

  return new Hono<AppEnv>()
    .get("/", requirePerm(...view, o.managePerm), (c) => {
      const p = pageQuery(c, 200);
      const search = p.q && o.searchColumns?.length ? hasWords(o.searchColumns, p.q) : undefined;
      const extra = o.filter?.(c.req.query());
      const cond = and(search, extra);
      const items = db
        .select()
        .from(o.table as SQLiteTable)
        .where(cond)
        .orderBy(...(o.orderBy ?? [o.table.id]).map((col) => asc(col)))
        .limit(p.pageSize)
        .offset(p.offset)
        .all()
        .map((r) => (o.withAll ? load((r as { id: number }).id) : r));
      const total = db.select({ n: count() }).from(o.table as SQLiteTable).where(cond).get()!.n;
      return c.json(paged(items, total, p));
    })
    .get("/:id", requirePerm(...view, o.managePerm), (c) => c.json(getOr404(idParam(c))))
    .post("/", requirePerm(o.managePerm), async (c) => {
      const input = await body(c, o.input);
      const id = write(() =>
        db.transaction((tx) => {
          const row = tx
            .insert(o.table)
            .values((o.toRow ? o.toRow(input) : input) as any)
            .returning({ id: o.table.id })
            .get() as { id: number };
          o.afterWrite?.(tx, row.id, input);
          audit(c.get("user"), "create", o.entity, row.id, o.label?.(input), undefined, tx);
          return row.id;
        }),
      );
      return c.json(getOr404(id), 201);
    })
    .put("/:id", requirePerm(o.managePerm), async (c) => {
      const id = idParam(c);
      const input = await body(c, o.input);
      write(() =>
        db.transaction((tx) => {
          const r = tx.update(o.table).set((o.toRow ? o.toRow(input) : input) as any).where(eq(o.table.id, id)).run();
          if (!r.changes) throw notFound();
          o.afterWrite?.(tx, id, input);
          audit(c.get("user"), "update", o.entity, id, o.label?.(input), undefined, tx);
        }),
      );
      return c.json(getOr404(id));
    })
    .delete("/:id", requirePerm(o.managePerm), (c) => {
      const id = idParam(c);
      o.beforeDelete?.(id);
      const gone = write(() => db.delete(o.table).where(eq(o.table.id, id)).returning().get());
      if (!gone) throw notFound();
      audit(c.get("user"), "delete", o.entity, id, o.label?.(gone));
      return c.json({ ok: true });
    });
}
