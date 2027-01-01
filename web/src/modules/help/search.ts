import { askTerms, COMMON_WORDS, normalizeAsk, type Question } from "@app/shared";
import { CASES, valuesOf } from "./cases/content";
import { entriesOf } from "./cases/book";
import type { Case, CaseValues } from "./cases/types";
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

/** Every marked text of a situation, with its figures as they come. */
export function caseTexts(c: Case): string[] {
  const v = valuesOf(c);
  return [
    c.story, typeof c.answer === "function" ? c.answer(v) : c.answer, c.confirm ?? "", ...(c.traps ?? []), ...(c.whatIf ?? []).flatMap((w) => [w.q, w.a ?? ""]),
    ...c.play(v).flatMap((m) => [m.title, m.text ?? "", ...(m.steps ?? [])]),
  ].filter(Boolean);
}

export type HelpHit =
  | { type: "case"; case: Case; score: number; sure?: boolean }
  | { type: "article"; article: Article; score: number }
  | { type: "message"; message: MessageHelp; score: number }
  | { type: "assistant"; assistant: Assistant; score: number };

interface Indexed { hit: HelpHit; title: string[]; words: string[]; body: string; asks?: string[][] }
const split = (s: string) => normalizeAsk(s).split(/[^a-z0-9%\u0621-\u064a]+/).filter(Boolean);
const meaning = (s: string) => split(s).filter((w) => !COMMON_WORDS.has(w) && w.length > 1);

/** Words between spaces: looked up at every letter typed. */
const bodyOf = (x: string) => ` ${split(x).join(" ")} `;
const INDEX: Indexed[] = [
  ...CASES.map((c) => ({ hit: { type: "case" as const, case: c, score: 0 }, title: split(c.title), words: split(`${c.keywords} ${c.asks.join(" ")}`), body: bodyOf([...caseTexts(c).map(plain), ...c.play(valuesOf(c)).flatMap(entriesOf).map((e) => e.title)].join(" ")), asks: [c.title, ...c.asks].map(meaning) })),
  ...ARTICLES.map((a) => ({ hit: { type: "article" as const, article: a, score: 0 }, title: split(a.title), words: split(a.keywords), body: bodyOf(textsOf(a).map(plain).join(" ")), asks: [meaning(a.title)] })),
  ...ASSISTANTS.map((a) => ({ hit: { type: "assistant" as const, assistant: a, score: 0 }, title: split(a.title), words: split(a.summary), body: bodyOf(Object.values(a.nodes).flatMap((n) => [n.q ?? "", ...(n.choices ?? []).map((c) => c.label), n.answer?.title ?? ""]).join(" ")), asks: [meaning(a.title)] })),
  ...MESSAGES.map((m) => ({ hit: { type: "message" as const, message: m, score: 0 }, title: split(m.title), words: [], body: bodyOf(plain(`${m.why} ${m.fix.join(" ")}`)) })),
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
/** A short word must be the whole word: "eau" is not the beginning of everything. */
const starts = (w: string, s: string) => (s.length < 4 ? stem(w) === s : w.startsWith(s));

function scoreOne(q: string, x: Indexed): number {
  const s = stem(q);
  if (x.title.some((w) => starts(w, s))) return 10;
  if (x.words.some((w) => starts(w, s))) return 6;
  if (s.length > 2 && (s.length < 4 ? x.body.includes(` ${s} `) || x.body.includes(` ${s}s `) : x.body.includes(` ${s}`))) return 2;
  return q.length > 4 && [...x.title, ...x.words].some((w) => close(q, w)) ? 4 : 0;
}
/** A word against the whole handbook, kept: a question is searched at each letter, and its words come back. */
const known = new Map<string, number[]>();
function scoresOf(w: string): number[] {
  let all = known.get(w);
  if (!all) {
    if (known.size > 2000) known.clear();
    known.set(w, all = INDEX.map((x) => scoreOne(w, x)));
  }
  return all;
}
/** What was typed, or another way to say it. */
const score = (term: string[]) => {
  const each = term.map(scoresOf);
  return INDEX.map((_, n) => each.reduce((best, all, i) => Math.max(best, all[n] * (i ? 0.9 : 1)), 0));
};

/** How close a question is to one of the ways a situation is asked for: 1 when they say the same. */
function likeness(terms: string[][], weights: number[], asks: string[][]): number {
  const all = weights.reduce((a, b) => a + b, 0);
  return asks.reduce((best, ask) => {
    if (!ask.length) return best;
    const same = (t: string[], w: string) => t.some((x) => starts(w, stem(x)) || (x.length > 4 && close(x, w)));
    const found = terms.reduce((n, t, i) => n + (ask.some((w) => same(t, w)) ? weights[i] : 0), 0) / all;
    const covered = ask.filter((w) => terms.some((t) => same(t, w))).length / ask.length;
    return Math.max(best, found + covered ? (2 * found * covered) / (found + covered) : 0);
  }, 0);
}

/**
 * Situations, articles, assistants and messages that answer the question, best first. A pasted message finds its
 * explanation. A word that few texts have weighs more than one they all have: in "facture steg", "steg" decides.
 */
export function searchHelp(query: string, limit = 12): HelpHit[] {
  const terms = askTerms(normalizeAsk(query)).filter((t) => !/^\d+$/.test(t[0]));
  if (!terms.length) return [];
  const exact = explain(query);
  const scores = terms.map(score);
  const weights = scores.map((s) => {
    const n = s.filter(Boolean).length;
    // in no text: a name, or a word the handbook doesn't have
    return n ? Math.log(1 + INDEX.length / n) : 1;
  });
  const all = weights.reduce((a, b) => a + b, 0);
  const hits = INDEX.flatMap(({ hit, asks }, i): HelpHit[] => {
    const found = weights.reduce((n, w, t) => n + (scores[t][i] ? w : 0), 0) / all;
    // long questions hold words the handbook doesn't have: most of them is enough
    if (found < 0.55) return [];
    const total = weights.reduce((n, w, t) => n + w * scores[t][i], 0) / all;
    const like = asks ? likeness(terms, weights, asks) : 0;
    return [{ ...hit, score: total * found * (hit.type === "message" ? 0.8 : 1) + like * 6, ...(hit.type === "case" && like >= 0.6 && { sure: true }) } as HelpHit];
  }).sort((a, b) => b.score - a.score);
  // many situations speak of the same thing: the manual keeps a place among the first four
  const manual = hits.findIndex((h) => h.type !== "case");
  if (manual > 3) hits.splice(3, 0, ...hits.splice(manual, 1));
  if (!exact) return hits.slice(0, limit);
  const rest = hits.filter((h) => !(h.type === "message" && h.message.id === exact.id));
  return [{ type: "message" as const, message: exact, score: 100 }, ...rest].slice(0, limit);
}

/** The figures of a situation, with those the question gives: "facture steg 240 dt". */
export function valuesFrom(c: Case, q: Question | null): CaseValues {
  const given: CaseValues = {};
  for (const i of c.inputs ?? []) {
    const n = i.fill === "amount" ? q?.amounts[0] : i.fill === "amount2" ? q?.amounts[1] : i.fill === "rate" ? q?.rateBp : undefined;
    if (n != null) given[i.key] = n;
  }
  // parts of an amount follow it: 10 DT of 240 is not 10 DT of 5
  const main = c.inputs?.find((i) => i.fill === "amount");
  if (main && given[main.key] != null && main.value) {
    for (const i of c.inputs!) if (i.type === "amount" && !i.fill && !i.fixed) given[i.key] = Math.round((i.value * given[main.key]) / main.value);
  }
  return valuesOf(c, given);
}
