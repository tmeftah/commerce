import { asc, sql, type SQL } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import { normalizeSearch } from "@app/shared";

type Sortable = SQLiteColumn | SQL | SQL.Aliased;

/** For names: "Électricité" goes with the E's, and an empty text counts as none. `sort_text` is defined in db/client.ts. */
export const byText = (col: Sortable) => sql`sort_text(${col})`;

/** For codes such as "check": in the order of the names the user reads. */
export function byLabel(col: Sortable, labels: Record<string, string>): SQL {
  const names = Object.entries(labels).sort((a, b) => a[1].localeCompare(b[1], "fr"));
  return sql`case ${col} ${sql.join(names.map(([k], i) => sql`when ${k} then ${i}`), sql` `)} end`;
}

/** "total" or "-total" (largest first). null: not a column of this list, which then keeps its usual order. */
function readSort(raw: string | undefined, keys: string[]): { key: string; desc: boolean } | null {
  const desc = !!raw?.startsWith("-");
  const key = desc ? raw!.slice(1) : raw ?? "";
  return keys.includes(key) ? { key, desc } : null;
}

/**
 * Order of a list, for the `sort` of the request. `cols`: by key of the column on screen; `usual`: without a sort,
 * and between equal rows. Rows without a value come last both ways. `sorts` tells the screen which titles can be clicked.
 */
export function sorting(raw: string | undefined, cols: Record<string, Sortable>, usual: SQL[]): { orderBy: SQL[]; sorts: string[] } {
  const sorts = Object.keys(cols);
  const s = readSort(raw, sorts);
  return { sorts, orderBy: s ? [asc(sql`${cols[s.key]} is null`), s.desc ? sql`${cols[s.key]} desc` : sql`${cols[s.key]} asc`, ...usual] : usual };
}

/** The same for rows worked out in code. They come in their usual order. */
export function sortRows<T>(raw: string | undefined, rows: T[], cols: Record<string, (row: T) => string | number | null | undefined>): { rows: T[]; sorts: string[] } {
  const sorts = Object.keys(cols);
  const s = readSort(raw, sorts);
  if (!s) return { rows, sorts };
  const keyed = rows.map((row) => {
    const v = cols[s.key](row);
    return { row, v: typeof v === "string" ? normalizeSearch(v) || null : v ?? null };
  });
  keyed.sort((a, b) => {
    if (a.v === null || b.v === null) return Number(a.v === null) - Number(b.v === null);
    return (a.v < b.v ? -1 : a.v > b.v ? 1 : 0) * (s.desc ? -1 : 1);
  });
  return { rows: keyed.map((k) => k.row), sorts };
}
