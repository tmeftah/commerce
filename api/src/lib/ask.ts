// « Demander »: what every module needs to read a question, and to tell dates and amounts in a sentence.
import { frDate } from "./http";
import { askTerms, COMMON_WORDS, formatAmount, normalizeAsk, parseQuestion, type AskFact, type AskPeriod, type Question, type StoryEvent } from "@app/shared";

/** Asks how, or why: the handbook answers, not the data. */
const HOW = new RegExp([
  "\\b(comment|kif+e(ch|h)|kifach|pourquoi|3le(ch|h)|(que|quoi) faire|que se passe|expliquer?|difference|c'est quoi|qu'est[- ]ce qu(e c'est|'une?)|a quoi sert|procedure|etapes?)\\b",
  "(?<!combien |qui |que )\\bdois[- ]je\\b|\\b(puis[- ]je|peut[- ]on|faut[- ]il|il faut|est[- ]ce que (je|on) (peu[xt]|doi[st])|je n'arrive|impossible)\\b",
  "(?<!\\bcombien\\b.*)\\bje (veux|voudrais|souhaite|dois) (?!savoir|voir|connaitre)[a-z]+(er|ir|re)\\b|\\bou (voir|trouver|saisir|mettre|se trouve|cliquer)\\b",
  "^(faire|enregistrer|saisir|ajouter|creer|corriger|annuler|modifier|supprimer|imprimer|importer|encaisser|payer|regler|remettre|declarer|deposer|transformer|valider|envoyer|comptabiliser|changer|rendre)\\b",
  "كيف|علاش|شنوه",
].join("|"));
/** An amount that is told is a situation to explain ("facture steg 240 dt"), not a figure to look for. */
const TOLD = /\d ?(dt|tnd|dinars?|millions?|mlayen|milles?|millimes?|دينار)(?![a-z])/;

/** Around any question, without changing what it is about. */
const NEUTRAL = new Set(("mois annee an annees dernier derniere passe passee precedent precedente cours aujourd hui jour lyoum chhar hedha "
  + "janvier fevrier mars avril mai juin juillet aout septembre octobre novembre decembre montre montrer donne donner affiche afficher voir savoir connaitre liste lister total totaux montant tout tous toutes "
  + "actuel actuellement maintenant moment encore deja svp stp merci bonjour salut alors 9adech 9addech gadech gaddech kadech chkoun qu veux voudrais souhaite قداش شكون اليوم عندي").split(" "));
const split = (s: string) => s.split(/[^a-z0-9\u0621-\u064a]+/).filter((w) => w.length > 1);
const singular = (w: string) => (w.length > 3 ? w.replace(/[sx]$/, "") : w);

export interface Asked {
  plain: string;
  /** For the handbook: no figure answers it. */
  how: boolean;
  /** One of these words, or another way to say it, is in the question. */
  has: (...words: string[]) => boolean;
  /** What is left without those words and the empty ones: the name of someone or something. Nothing left: the question is fully understood. */
  rest: (ignore: string) => string[];
}
const read = new WeakMap<Question, Asked>();
/** Every module reads the same question: worked out once. */
export function asked(q: Question): Asked {
  const known = read.get(q);
  if (known) return known;
  const terms = askTerms(q.plain);
  const all = new Set(terms.flatMap((t) => [...t, singular(t[0])]));
  const out: Asked = {
    plain: q.plain, how: HOW.test(q.plain) || TOLD.test(q.plain),
    has: (...words) => words.some((w) => all.has(w)),
    rest: (ignore) => {
      const known = new Set(ignore.split(" "));
      return terms.filter((t) => !NEUTRAL.has(t[0]) && !(q.period && /^20\d\d$/.test(t[0])) && ![singular(t[0]), ...t].some((w) => known.has(w))).map((t) => t[0]);
    },
  };
  read.set(q, out);
  return out;
}

/* ───────────────────────────── names ───────────────────────────── */

/** One letter wrong, missing or too many; two in a long word. */
function near(a: string, b: string): boolean {
  const max = Math.min(a.length, b.length) >= 8 ? 2 : 1;
  if (Math.min(a.length, b.length) < 5 || Math.abs(a.length - b.length) > max) return false;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length] <= max;
}
const hit = (w: string, words: string[]) => Math.max(0, ...words.map((x) => (x === w || singular(x) === singular(w) ? 1 : w.length > 2 && x.startsWith(w) ? 0.9 : near(x, w) ? 0.8 : 0)));
export const namesWord = (w: string, text: string) => hit(w, split(normalizeAsk(text))) > 0;

/** Written or left out, they don't tell two companies apart. */
const LEGAL = new Set("ste societe sarl suarl sa ets etablissement etablissements monsieur madame mr mme".split(" "));

/**
 * The rows a question names: every word asked is in the name (or in `also`). `sure`: only one can be meant.
 * Nothing rather than a doubtful one.
 */
export function closest<T extends { name: string; also?: string }>(asked: string[], rows: T[], limit = 5): { sure: boolean; rows: T[] } {
  const own = asked.filter((w) => !LEGAL.has(w));
  if (!own.length) return { sure: false, rows: [] };
  const found = rows.flatMap((row) => {
    const name = split(normalizeAsk(row.name)).filter((w) => !LEGAL.has(w) && !COMMON_WORDS.has(w));
    const words = [...name, ...split(normalizeAsk(row.also ?? ""))];
    const hits = own.map((w) => hit(w, words));
    if (hits.some((h) => !h)) return [];
    const score = hits.reduce((n, h) => n + h, 0) / own.length;
    return [{ row, score, whole: score === 1 && name.every((w) => hit(w, own) === 1) }];
  });
  const whole = found.filter((f) => f.whole);
  if (whole.length === 1) return { sure: true, rows: [whole[0].row] };
  const best = Math.max(0, ...found.map((f) => f.score));
  const kept = found.filter((f) => f.score > best - 0.05).map((f) => f.row);
  return { sure: kept.length === 1, rows: kept.slice(0, limit) };
}

/* ───────────────────────────── sentences ───────────────────────────── */

export const dt = (n: number) => `${formatAmount(n)} DT`;
export const many = (n: number, one: string, more: string) => `${n} ${n > 1 ? more : one}`;
/** Day of a moment, where the company is. */
export const dayOf = (at: Date | number) => new Date(at).toLocaleDateString("sv-SE");
/** "en décembre 2026", "aujourd'hui". */
export const during = (p: AskPeriod) => (p.from === p.to ? "aujourd'hui" : `en ${p.label.replace(/^(de |d')/, "")}`);
/** The same period as the date filter of the lists. */
export const periodTag = (p: AskPeriod) => `tag=date:${p.from === p.to ? p.from : p.from.slice(0, 7) === p.to.slice(0, 7) ? p.from.slice(0, 7) : p.from.slice(0, 4)}`;
/** The period asked, or the one meant when none is said. */
export const periodOr = (q: Question, usual: "ce mois" | "mois dernier" | "cette annee", today: string) => q.period ?? parseQuestion(usual, today).period!;

/* ───────────────────────────── documents ───────────────────────────── */

interface LinkedDocument { id: number; type: string; number: string | null; status: string; date: string }
interface LivedDocument extends LinkedDocument {
  total: number; createdAt: Date; validatedAt: Date | null; cancelledAt: Date | null; cancelReason: string | null; closedAt: Date | null; closeReason: string | null
  correctedAt?: Date | null; correctReason?: string | null; sources: LinkedDocument[]; derived: LinkedDocument[]
}
const FEMININE = /^(facture|commande|livraison|reception)/;
/** "validée" for a facture, "validé" for a devis. */
export const agree = (word: string, label: string) => word + (FEMININE.test(normalizeAsk(label)) ? "e" : "");
const because = (reason?: string | null) => (reason ? ` : ${reason}` : "");
export const documentTitle = (d: { number: string | null }, label: string, party?: string) => `${label}${d.number ? ` ${d.number}` : " (brouillon)"}${party ? ` · ${party}` : ""}`;

/** What happened to a sales or purchase document. Linked ones are told only when the user may open them. */
export function lifeEvents(d: LivedDocument, base: string, label: (type: string) => string, sees: (type: string) => boolean): StoryEvent[] {
  const own = label(d.type);
  const is = (word: string) => agree(word, own);
  const out: StoryEvent[] = [];
  const after = (day: string) => (day > d.date ? day : d.date);
  for (const s of d.sources) if (sees(s.type)) out.push({ date: s.date < d.date ? s.date : d.date, text: `Vient de : ${label(s.type).toLowerCase()} ${s.number ?? "en brouillon"}`, url: `${base}/${s.id}` });
  if (d.status === "draft") return [...out, { date: dayOf(d.createdAt), text: "Brouillon créé" }];
  const validated = d.validatedAt ? dayOf(d.validatedAt) : d.date;
  if (validated > d.date) out.push({ date: d.date, text: `Date ${/^[aeiou]/i.test(own) ? "de l'" : is("") ? "de la " : "du "}${own.toLowerCase()} : ${dt(d.total)}` }, { date: validated, text: `${is("Validé")} sous le numéro ${d.number}` });
  else out.push({ date: d.date, text: `${is("Validé")} sous le numéro ${d.number} : ${dt(d.total)}` });
  if (d.correctedAt) out.push({ date: dayOf(d.correctedAt), text: `${is("Corrigé")}${because(d.correctReason)}` });
  for (const t of d.derived) if (sees(t.type)) out.push({ date: after(t.date), text: `${label(t.type)} ${t.number ?? "en brouillon"} ${agree("fait", label(t.type))} à partir de ce document${t.status === "cancelled" ? `, ${agree("annulé", label(t.type))} depuis` : ""}`, url: `${base}/${t.id}` });
  if (d.closedAt) out.push({ date: dayOf(d.closedAt), text: `${is("Soldé")}${because(d.closeReason)}` });
  if (d.cancelledAt) out.push({ date: dayOf(d.cancelledAt), text: `${is("Annulé")}${because(d.cancelReason)}`, tone: "warn" });
  return out;
}

/** Kind of document asked for in "dernière facture de …". */
export function lastOf<T extends string>(q: Asked, kinds: [RegExp, T][]): T | undefined {
  const said = /\bderni(?:er|ere)s? (?:bons? (?:de |d')?)?(\w+)/.exec(q.plain)?.[1];
  return said ? kinds.find(([re]) => re.test(said))?.[1] : undefined;
}

interface Found { id: number; number: string; date: string; total: number }
/** Last document of the party that was named; of each one when several names are close. */
export function lastFacts(id: string, names: string[], parties: { id: number; name: string; also: string }[], label: string, base: string, last: (partyId: number) => Found | undefined): AskFact[] {
  const found = closest(names, parties);
  if (!found.rows.length) return [];
  const rows = found.rows.map((p) => ({ p, d: last(p.id) }));
  const the = agree("x", label) === "xe" ? "Dernière" : "Dernier";
  if (found.sure) {
    const { p, d } = rows[0];
    return [{ id, score: 0.95, title: d ? `${the} ${label.toLowerCase()} de ${p.name} : ${d.number}, ${dt(d.total)}` : `${agree("Aucun", label)} ${label.toLowerCase()} pour ${p.name}`, detail: d ? `${agree("Daté", label)} du ${frDate(d.date)}.` : undefined, url: d ? `${base}/${d.id}` : undefined }];
  }
  return [{ id, score: 0.8, title: `${rows.length} noms sont proches`, items: rows.map(({ p, d }) => ({ label: p.name, note: d ? `${d.number}, le ${frDate(d.date)}` : "aucun document", amount: d?.total, url: d ? `${base}/${d.id}` : undefined })) }];
}
