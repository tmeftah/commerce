import { article } from "../content";
import { CASES, valuesOf } from "./content";
import type { Case } from "./types";

const at = new Map<string, Case[]>();
/** Situations that are dealt with on this screen: one of their moments opens it, or one of their articles explains it. */
export function casesAt(pathname: string): Case[] {
  const screen = pathname.replace(/\/\d+(?=\/|$)/g, "/:id");
  let found = at.get(screen);
  if (!found) {
    const opens = (c: Case) => c.play(valuesOf(c)).some((m) => m.open && m.open.to.split("?")[0] === pathname);
    const explains = (c: Case) => (c.articles ?? []).some((a) => article(a)?.routes?.some((r) => r.replace(/:\w+/g, ":id") === screen));
    found = pathname === "/" ? [] : [...CASES.filter(opens), ...CASES.filter((c) => !opens(c) && explains(c))];
    at.set(screen, found);
  }
  return found;
}
