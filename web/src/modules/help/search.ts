import { normalizeSearch } from "@app/shared";
import { ARTICLES } from "./content";
import { ASSISTANTS } from "./content/assistants";
import { explain, MESSAGES } from "./content/messages";
import type { Article, Assistant, Block, MessageHelp } from "./types";

/** The words of a text, without its marks. */
export const plain = (x: string) => x.replace(/\[\[(.+?)\]\]/g, "$1").replace(/\{\{(.+?)\}\}/g, "$1").replace(/\[(.+?)\]\(.+?\)/g, "$1").replace(/\*\*|`/g, "");

/** Every marked text of an article, wherever it is. */
export function textsOf(a: Article): string[] {
  const of = (b: Block): string[] => {
    switch (b.t) {
      case "p": case "tip": case "warn": case "h": return [b.x];
      case "steps": case "list": return b.items;
      case "table": return [...b.head, ...b.rows.flat()];
      case "faq": return b.items.flatMap((i) => [i.q, i.a]);
      default: return [];
    }
  };
  return [a.summary, ...a.blocks.flatMap(of)];
}

export type HelpHit =
  | { type: "article"; article: Article; score: number }
  | { type: "message"; message: MessageHelp; score: number }
  | { type: "assistant"; assistant: Assistant; score: number };

interface Indexed { hit: HelpHit; title: string[]; words: string[]; body: string }
const STOP = new Set("le la les un une des de du d l a au aux et ou en je j ma mon mes que qui comment faire est ce se sur pour dans pas ne n avec par il elle on".split(" "));
const split = (s: string) => normalizeSearch(s).split(/[^a-z0-9%]+/).filter(Boolean);

const INDEX: Indexed[] = [
  ...ARTICLES.map((a) => ({ hit: { type: "article" as const, article: a, score: 0 }, title: split(a.title), words: split(a.keywords), body: normalizeSearch(textsOf(a).map(plain).join(" ")) })),
  ...ASSISTANTS.map((a) => ({ hit: { type: "assistant" as const, assistant: a, score: 0 }, title: split(a.title), words: split(a.summary), body: normalizeSearch(Object.values(a.nodes).flatMap((n) => [n.q ?? "", ...(n.choices ?? []).map((c) => c.label), n.answer?.title ?? ""]).join(" ")) })),
  ...MESSAGES.map((m) => ({ hit: { type: "message" as const, message: m, score: 0 }, title: split(m.title), words: [], body: normalizeSearch(plain(`${m.why} ${m.fix.join(" ")}`)) })),
];

/** One letter wrong, missing, added or swapped: enough for a typing mistake. */
function close(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const [ra, rb] = [a.slice(i), b.slice(i)];
  return ra.slice(1) === rb.slice(1) || ra === rb.slice(1) || ra.slice(1) === rb || (ra[0] === rb[1] && ra[1] === rb[0] && ra.slice(2) === rb.slice(2));
}

/** Plural and conjugated forms meet on their first letters: "factures" finds "facture", "encaissé" finds "encaisser". */
const stem = (w: string) => (w.length > 5 ? w.replace(/(ements?|ations?|er|ees?|es?|s)$/, "") : w.replace(/s$/, ""));

function score(q: string, x: Indexed): number {
  const s = stem(q);
  const starts = (w: string) => w.startsWith(s);
  if (x.title.some(starts)) return 10;
  if (x.words.some(starts)) return 6;
  if (s.length > 2 && x.body.includes(s)) return 2;
  if (q.length > 4 && [...x.title, ...x.words].some((w) => close(q, w))) return 4;
  return 0;
}

/** Articles, assistants and messages that answer the question, best first. A pasted message finds its explanation. */
export function searchHelp(query: string, limit = 12): HelpHit[] {
  const all = split(query);
  const words = all.filter((w) => !STOP.has(w) && w.length > 1);
  if (!words.length) return [];
  const exact = explain(query);
  const hits = INDEX.flatMap(({ hit, ...x }) => {
    const scores = words.map((w) => score(w, { hit, ...x }));
    const found = scores.filter(Boolean).length;
    // long questions hold words the handbook doesn't have: most of them is enough
    if (found < Math.ceil(words.length * 0.6)) return [];
    const total = scores.reduce((a, b) => a + b, 0) / words.length;
    return [{ ...hit, score: total * (found / words.length) * (hit.type === "message" ? 0.8 : 1) }];
  });
  if (exact) {
    const rest = hits.filter((h) => !(h.type === "message" && h.message.id === exact.id));
    return [{ type: "message" as const, message: exact, score: 100 }, ...rest.sort((a, b) => b.score - a.score)].slice(0, limit);
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, limit);
}
