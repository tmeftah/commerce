import { and, count, desc, eq, gt, gte, inArray, lt, lte, or, type SQL } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import { normalizeSearch, parseTag, tagDates, type PayTag, type Tag, type TagKind } from "@app/shared";
import { users } from "../core/schema";
import { db } from "../db/client";
import type { AuthUser } from "../modules/types";
import { badRequest } from "./errors";
import { localToday } from "./http";

/** The filter tags of a request (`tags=customer:12,date:month`, see shared/src/tags.ts). */
export function readTags(raw: string | undefined): Tag[] {
  return (raw ?? "").split(",").filter(Boolean).slice(0, 50).map((t) => {
    const tag = parseTag(t);
    // left out silently, the list and its total would not be what the tags on screen say
    if (!tag) throw badRequest("Filtre inconnu.");
    return tag;
  });
}

interface TagColumns {
  customer?: SQLiteColumn;
  supplier?: SQLiteColumn;
  user: SQLiteColumn;
  date: SQLiteColumn;
  amount: SQLiteColumn;
  method?: SQLiteColumn;
  pay?: (state: PayTag) => SQL;
}

export function tagWhere(tags: Tag[], cols: TagColumns, user: AuthUser): SQL | undefined {
  if (!tags.length) return undefined;
  const today = localToday();
  const values = (k: TagKind) => tags.filter((t) => t.kind === k).map((t) => t.value);
  const any = (kinds: TagKind[], one: (value: string, kind: TagKind) => SQL | undefined) => {
    const list = kinds.flatMap((k) => values(k).map((v) => one(v, k) ?? unknown()));
    return list.length ? or(...list) : undefined;
  };
  const unknown = (): never => { throw badRequest("Filtre inconnu."); };
  return and(
    any(["customer", "supplier"], (v, k) => { const col = cols[k as "customer" | "supplier"]; return col && eq(col, Number(v)); }),
    any(["user"], (v) => eq(cols.user, v === "me" ? user.id : Number(v))),
    any(["date"], (v) => { const d = tagDates(v, today)!; return and(gte(cols.date, d.from), lte(cols.date, d.to)); }),
    any(["after"], (v) => gt(cols.date, tagDates(v, today)!.to)),
    any(["from"], (v) => gte(cols.date, tagDates(v, today)!.from)),
    any(["before"], (v) => lt(cols.date, tagDates(v, today)!.from)),
    any(["to"], (v) => lte(cols.date, tagDates(v, today)!.to)),
    any(["min"], (v) => gte(cols.amount, Number(v))),
    any(["max"], (v) => lte(cols.amount, Number(v))),
    any(["pay"], (v) => cols.pay?.(v as PayTag)),
    any(["method"], (v) => cols.method && eq(cols.method, v)),
  );
}

/** The same for rows worked out in code: `of` gives what each kind of tag looks at. */
export function tagTest<T>(tags: Tag[], of: { party: "customer" | "supplier"; id: (row: T) => number; amount: (row: T) => number }): (row: T) => boolean {
  if (tags.some((t) => ![of.party, "min", "max"].includes(t.kind))) throw badRequest("Filtre inconnu.");
  const values = (k: TagKind) => tags.filter((t) => t.kind === k).map((t) => Number(t.value));
  const [ids, min, max] = [values(of.party), values("min"), values("max")];
  return (row) => (!ids.length || ids.includes(of.id(row))) && (!min.length || min.some((v) => of.amount(row) >= v)) && (!max.length || max.some((v) => of.amount(row) <= v));
}

type Named = SQLiteColumn;
/** Names of the clients, suppliers and users the tags speak of. */
export function tagLabels(tags: Tag[], parties: Partial<Record<"customer" | "supplier", { id: Named; name: Named }>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [kind, t] of Object.entries({ ...parties, user: { id: users.id, name: users.name } })) {
    const ids = tags.filter((x) => x.kind === kind && x.value !== "me").map((x) => Number(x.value));
    if (ids.length) for (const r of db.select({ id: t!.id, name: t!.name }).from(t!.id.table).where(inArray(t!.id, ids)).all()) out[`${kind}:${r.id}`] = r.name as string;
  }
  return out;
}

export interface TagHit { tag: string; label: string; count: number }

/** Who entered what this list holds, for the words typed. */
export function creatorHits(rows: { id: number | null; name: string | null; n: number }[], q: string): TagHit[] {
  const words = normalizeSearch(q).split(" ").filter(Boolean);
  return rows
    .filter((r) => r.id && words.every((w) => normalizeSearch(r.name).split(" ").some((x) => x.startsWith(w))))
    .slice(0, 3)
    .map((r) => ({ tag: `user:${r.id}`, label: r.name!, count: r.n }));
}
export const byCount = desc(count());
