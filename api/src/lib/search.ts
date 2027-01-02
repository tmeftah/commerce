import { and, or, sql, type SQL } from "drizzle-orm";
import { normalizeSearch } from "@app/shared";

/** `%` and `_` as the letters they are. */
export const escapeLike = (s: string) => s.replace(/[\\%_]/g, "\\$&");

/** Every word somewhere in these columns, whatever the accents and the case: "elec" finds "Électricité". */
export function hasWords(cols: (SQL | SQL.Aliased | { getSQL(): SQL })[], q: string): SQL | undefined {
  const words = normalizeSearch(q).split(" ").filter(Boolean).slice(0, 8);
  return and(...words.map((w) => or(...cols.map((c) => sql`sort_text(${c}) like ${`%${escapeLike(w)}%`} escape '\\'`))));
}
