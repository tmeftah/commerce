import { amountToInput, formatAmount, parseAmount } from "./money";
import { PAYMENT_METHOD_LABELS, PAYMENT_METHODS, SETTLEMENT_LABELS, type PaymentMethod, type SettlementState } from "./payments";
import { normalizeSearch } from "./text";

/*
 * Filter tags of the lists. A tag is "<kind>:<value>", e.g. "customer:12", "date:month", "min:1000000".
 * Tags of one kind add up (Ben Salah or Trabelsi), those of different kinds narrow (Ben Salah and this month).
 */

export const TAG_KINDS = ["customer", "supplier", "user", "date", "after", "from", "before", "to", "min", "max", "pay", "method"] as const;
export type TagKind = (typeof TAG_KINDS)[number];
/** Limits of dates. They take the values of "date", but narrow it: after the 1st and before the 15th. */
export const DATE_LIMITS: readonly TagKind[] = ["after", "from", "before", "to"];
/** Whether a list that knows `kinds` takes this one: whoever knows dates knows their limits. */
export const hasKind = (kinds: readonly TagKind[], kind: TagKind) => kinds.includes(DATE_LIMITS.includes(kind) ? "date" : kind);
export interface Tag { kind: TagKind; value: string }
/** "open": whatever is left to settle, late or not. */
export type PayTag = SettlementState | "open";
export const PAY_TAG_LABELS: Record<PayTag, string> = { open: "Reste à régler", ...SETTLEMENT_LABELS };

const PERIODS: Record<string, { label: string; words?: string; future?: boolean }> = {
  today: { label: "Aujourd'hui", words: "jour" },
  yesterday: { label: "Hier" },
  week: { label: "Cette semaine" },
  "last-week": { label: "Semaine dernière", words: "la passee precedente" },
  "next-week": { label: "Semaine prochaine", words: "la", future: true },
  month: { label: "Ce mois", words: "ci en cours" },
  "last-month": { label: "Mois dernier", words: "le passe precedent" },
  "next-month": { label: "Mois prochain", words: "le", future: true },
  year: { label: "Cette année" },
  "last-year": { label: "Année dernière", words: "l' passee precedente" },
};
const MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];

const pad = (n: number) => String(n).padStart(2, "0");
const shift = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const isDay = (s: string) => /^20\d\d-\d\d-\d\d$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && shift(s, 0) === s;
const monthRange = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  return { from: `${ym}-01`, to: `${ym}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}` };
};
const addMonths = (ym: string, n: number) => {
  const i = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1 + n;
  return `${Math.floor(i / 12)}-${pad((i % 12) + 1)}`;
};

/** First and last day of a date tag. Worked out when used: "Ce mois" stays right the month after. */
export function tagDates(value: string, today: string): { from: string; to: string } | null {
  const year = Number(today.slice(0, 4));
  const monday = shift(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7));
  const week = (n: number) => ({ from: shift(monday, n * 7), to: shift(monday, n * 7 + 6) });
  const whole = (y: number | string) => ({ from: `${y}-01-01`, to: `${y}-12-31` });
  switch (value) {
    case "today": return { from: today, to: today };
    case "yesterday": return { from: shift(today, -1), to: shift(today, -1) };
    case "week": return week(0);
    case "last-week": return week(-1);
    case "next-week": return week(1);
    case "month": return monthRange(today.slice(0, 7));
    case "last-month": return monthRange(addMonths(today.slice(0, 7), -1));
    case "next-month": return monthRange(addMonths(today.slice(0, 7), 1));
    case "year": return whole(year);
    case "last-year": return whole(year - 1);
  }
  // "2026-12-01..2026-12-15": fixed ends only, so that the order holds whatever the day
  const ends = value.split("..");
  if (ends.length === 2) {
    const [a, b] = ends.map((v) => (Object.hasOwn(PERIODS, v) || v.includes("..") ? null : tagDates(v, today)));
    return a && b && a.from <= b.to ? { from: a.from, to: b.to } : null;
  }
  if (/^20\d\d$/.test(value)) return whole(value);
  if (/^20\d\d-(0[1-9]|1[0-2])$/.test(value)) return monthRange(value);
  return isDay(value) ? { from: value, to: value } : null;
}

/** null: not a tag this version knows. */
export function parseTag(raw: string): Tag | null {
  const i = raw.indexOf(":");
  const [kind, value] = [raw.slice(0, i) as TagKind, raw.slice(i + 1)];
  const id = /^[1-9]\d{0,9}$/.test(value);
  const ok = {
    customer: () => id,
    supplier: () => id,
    user: () => id || value === "me",
    date: () => !!tagDates(value, "2026-01-01"),
    ...Object.fromEntries(DATE_LIMITS.map((k) => [k, () => !value.includes("..") && !!tagDates(value, "2026-01-01")])) as Record<"after" | "from" | "before" | "to", () => boolean>,
    min: () => /^\d{1,14}$/.test(value),
    max: () => /^\d{1,14}$/.test(value),
    pay: () => Object.hasOwn(PAY_TAG_LABELS, value),
    method: () => PAYMENT_METHODS.includes(value as PaymentMethod),
  }[TAG_KINDS.includes(kind) ? kind : "min"];
  return TAG_KINDS.includes(kind) && ok() ? { kind, value } : null;
}

function dateLabel(value: string): string {
  if (Object.hasOwn(PERIODS, value)) return PERIODS[value].label;
  const [y, m, d] = value.split("-");
  if (d) return `${d}/${m}/${y}`;
  const name = m && MONTHS[Number(m) - 1];
  return name ? `${name[0].toUpperCase()}${name.slice(1)} ${y}` : y;
}
/** The same inside a sentence: "le 28/12/2026", "novembre 2026", "la semaine dernière". */
function dateWords(value: string): string {
  const text = dateLabel(value).toLowerCase();
  if (isDay(value)) return `le ${text}`;
  if (/^(last|next)-/.test(value)) return `${value.endsWith("week") ? "la " : value.endsWith("month") ? "le " : "l'"}${text}`;
  return text;
}
const upTo = (words: string) => (words.startsWith("le ") ? `au ${words.slice(3)}` : `à ${words}`);

/** How a tag reads. A client, supplier or user is only known by the server: null. */
export function tagLabel({ kind, value }: Tag): string | null {
  switch (kind) {
    case "user": return value === "me" ? "Moi" : null;
    case "min": return `≥ ${formatAmount(Number(value))}`;
    case "max": return `≤ ${formatAmount(Number(value))}`;
    case "pay": return PAY_TAG_LABELS[value as PayTag];
    case "method": return PAYMENT_METHOD_LABELS[value as PaymentMethod];
    case "date": {
      const [a, b] = value.split("..");
      if (!b) return dateLabel(value);
      return `${isDay(a) ? "Du" : "De"} ${dateWords(a).replace(/^le /, "")} ${upTo(dateWords(b))}`;
    }
    case "after": return `Après ${dateWords(value)}`;
    case "from": return `Depuis ${dateWords(value)}`;
    case "before": return `Avant ${dateWords(value)}`;
    case "to": return `Jusqu'${upTo(dateWords(value))}`;
    default: return null;
  }
}

/** Of these, a new tag takes the place of the old: one lowest and one highest amount, one start and one end. */
const SINGLE: string[][] = [["min"], ["max"], ["after", "from"], ["before", "to"]];
/** Adds a tag; the kinds that are not limits may hold several. */
export function addTag(tags: string[], tag: string): string[] {
  const kind = tag.slice(0, tag.indexOf(":"));
  const same = SINGLE.find((g) => g.includes(kind));
  const kept = same ? tags.filter((t) => t === tag || !same.includes(t.slice(0, t.indexOf(":")))) : tags;
  return kept.includes(tag) ? kept : [...kept, tag];
}

/** All the words of a state: its label would mix up "réglé" and "non réglé". */
const PAY_WORDS: Record<PayTag, string> = { open: "reste a regler impayes impayees du", overdue: "echues echus en retard impayes impayees", partial: "partiels partielles partiellement", unpaid: "impayes impayees", paid: "regles reglees payes payees soldes soldees" };

/** Every word typed starts a word of the texts. */
function means(q: string, ...texts: (string | undefined)[]) {
  const known = normalizeSearch(texts.join(" ")).split(/[\s']+/);
  return q.length >= 2 && q.split(/[\s']+/).every((w) => known.some((k) => k.startsWith(w)));
}

/** The dates some words may mean ("28/12", "1er décembre", "nov", "2025", "mois dernier"), as values of a date tag. */
function dateValues(q: string, today: string, due?: boolean): string[] {
  const out: string[] = [];
  for (const [k, p] of Object.entries(PERIODS)) if ((due || !p.future) && means(q, p.label.replace("'", " "), p.words)) out.push(k);
  const [y, m] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
  const months = (start: string) => MONTHS.flatMap((name, i) => (normalizeSearch(name).startsWith(start) ? [i + 1] : []));
  const month = /^([a-z]{3,})(?: (20\d\d))?$/.exec(q);
  // the last one gone by, or the next one to come for due dates
  if (month) for (const n of months(month[1])) out.push(`${month[2] ?? (due ? (n < m ? y + 1 : y) : n > m ? y - 1 : y)}-${pad(n)}`);
  const day = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{4}|\d{2}))?$/.exec(q);
  const named = /^(\d{1,2})(?:er)? ([a-z]{3,})(?: (20\d\d))?$/.exec(q);
  const found = day ? [[Number(day[2]), day[3] && day[3].slice(-2)] as const] : named ? months(named[2]).map((n) => [n, named[3]?.slice(-2)] as const) : [];
  for (const [n, year] of found) {
    const at = (yy: number | string) => `${yy}-${pad(n)}-${pad(Number((day ?? named)![1]))}`;
    if (year) out.push(...[at(`20${year}`)].filter(isDay));
    else {
      // without a year: the closest for due dates, otherwise the last one, or one that is about to come
      const near = [y - 1, y, y + 1].map(at).filter(isDay);
      const away = (d: string) => Math.abs(Date.parse(d) - Date.parse(today));
      const best = due ? near.sort((a, b) => away(a) - away(b))[0] : near.filter((d) => d <= shift(today, 31) && (d <= today || d.startsWith(String(y)))).at(-1);
      if (best) out.push(best);
    }
  }
  const ym = /^(\d{1,2})\/(20\d\d)$/.exec(q);
  if (ym && tagDates(`${ym[2]}-${pad(Number(ym[1]))}`, today)) out.push(`${ym[2]}-${pad(Number(ym[1]))}`);
  if (/^20\d\d$/.test(q)) out.push(q);
  return out;
}

const LIMIT_WORDS: [TagKind, RegExp][] = [
  ["from", /^(?:>=|≥|depuis|a partir d[eu']|des)\s*(?=[\s\w])/],
  ["to", /^(?:<=|≤|jusqu'(?:au|a|en)(?![a-z]))\s*/],
  ["after", /^(?:>|apres(?![a-z]))\s*/],
  ["before", /^(?:<|avant(?![a-z]))\s*/],
];

/** "après le 28/12", "< novembre", "du 1/12 au 15/12", "entre mars et mai". */
function dateLimits(q: string, today: string, due?: boolean): string[] {
  const read = (s: string) => dateValues(s.trim().replace(/^(?:l[ea] |l'|de |du |mois de )/, ""), today, due);
  const range = /^(?:du|de|entre) (.+?) (?:au|a|et) (.+)$/.exec(q) ?? /^(\S*\d) ?(?: - |\.\.|→) ?(\d\S*)$/.exec(q);
  if (range) {
    const [a, b] = [read(range[1])[0], read(range[2])[0]];
    if (!a || !b) return [];
    const fixed = (v: string, end: "from" | "to") => (Object.hasOwn(PERIODS, v) ? tagDates(v, today)![end] : v);
    let [from, to] = [fixed(a, "from"), fixed(b, "to")];
    if (!tagDates(`${from}..${to}`, today)) {
      // "du 15/12 au 10/01" goes over the new year; with the years given, the ends are the wrong way round
      const move = (v: string, n: number) => `${Number(v.slice(0, 4)) + n}${v.slice(4)}`;
      if (/20\d\d|\d[/.-]\d+[/.-]\d/.test(q)) [from, to] = [to, from];
      else if (due) to = move(to, 1);
      else from = move(from, -1);
    }
    return tagDates(`${from}..${to}`, today) ? [`date:${from}..${to}`] : [];
  }
  for (const [kind, words] of LIMIT_WORDS) if (words.test(q)) return read(q.replace(words, "")).map((v) => `${kind}:${v}`);
  return [];
}

/**
 * What the words typed in the search of a list may mean, besides a client, a supplier or a user.
 * `kinds`: those the list knows. `due`: its dates are due dates, so the future matters too.
 */
export function suggestTags(typed: string, today: string, { kinds, due }: { kinds: readonly TagKind[]; due?: boolean }): string[] {
  const has = (k: TagKind) => kinds.includes(k);
  const q = normalizeSearch(typed).replace(/’/g, "'");
  if (!q) return [...(has("pay") ? ["pay:overdue", "pay:open"] : []), ...(has("date") ? (due ? ["date:week", "date:next-week"] : ["date:month", "date:last-month"]) : []), ...(has("user") ? ["user:me"] : [])];

  const limits = has("date") ? dateLimits(q, today, due) : [];
  const limit = /^(>=?|≥|plus de|plus que|a partir de|au moins|<=?|≤|moins de|moins que|jusqu'a|au plus)\s*(\d[\d\s.,]*?)(?:\s*(?:dt|dinars?|tnd))?$/.exec(q);
  if (limit) {
    const kind = /^(>|≥|plus|a partir|au moins)/.test(limit[1]) && limit[1] !== "au plus" ? "min" : "max";
    const n = parseAmount(limit[2]);
    const amount = has(kind) && n != null && parseTag(`${kind}:${n}`) ? [`${kind}:${n}`] : [];
    // "à partir de 2025" is rather a year, "> 2025" rather an amount
    return /^(a partir|jusqu)/.test(q) ? [...limits, ...amount] : [...amount, ...limits];
  }
  if (limits.length) return limits.slice(0, 6);

  const out: string[] = [];
  const unpaid = /^(non|pas) (paye|regle)e?s?$/.test(q);
  // "réglé" begins "régler" too, which says the opposite
  const paid = /^regle(?!r)/.test(q);
  const payMeans = (known: string) => (paid && known === PAY_WORDS.open ? false : unpaid ? known.includes("impayes") : means(q, known));
  if (has("pay")) for (const k of Object.keys(PAY_TAG_LABELS) as PayTag[]) if (payMeans(PAY_WORDS[k])) out.push(`pay:${k}`);
  if (has("method")) for (const k of PAYMENT_METHODS) if (means(q, PAYMENT_METHOD_LABELS[k])) out.push(`method:${k}`);
  if (has("user") && means(q, "moi", "par mes cree saisi documents")) out.push("user:me");
  if (has("date")) {
    // a date alone may also be where to start or to stop
    const dates = dateValues(q.replace(/^(?:(?:le|du) (?=\d)|en )/, ""), today, due);
    out.push(...dates.map((v) => `date:${v}`));
    if (dates.length === 1 && !Object.hasOwn(PERIODS, dates[0])) out.push(`from:${dates[0]}`, `to:${dates[0]}`);
  }
  return [...new Set(out)].slice(0, 6);
}

/* ─────────── changing the value of a tag ─────────── */

/** What is typed in front of a value to say the same limit. */
const LIMIT_PREFIX: Partial<Record<TagKind, string>> = { min: ">", max: "<", after: "après", from: "depuis", before: "avant", to: "<=" };
/** Kinds one tag may turn into while it is edited: "> 1000" may become "< 500", not a client. */
const FAMILIES: TagKind[][] = [["min", "max"], ["date", ...DATE_LIMITS]];
export const sameFamily = (a: TagKind, b: TagKind) => a === b || FAMILIES.some((f) => f.includes(a) && f.includes(b));

/** The value of a tag, ready to be typed over: "1000", "28/12/2026". null: a name only the server knows. */
export function tagInput(tag: Tag): string | null {
  if (tag.kind === "min" || tag.kind === "max") return amountToInput(Number(tag.value)).replace(/,000$/, "");
  if (DATE_LIMITS.includes(tag.kind)) return dateWords(tag.value).replace(/^(?:l[ea] |l')/, "");
  return tagLabel(tag);
}

/** What a tag may become with the value typed. A bare value keeps the limit it had: 2000 in "≥ 1000" gives "≥ 2000". */
export function retypeTag(tag: Tag, typed: string, today: string, options: { kinds: readonly TagKind[]; due?: boolean }): string[] {
  if (!typed.trim()) return [];
  const prefix = LIMIT_PREFIX[tag.kind];
  const kindOf = (t: string) => t.slice(0, t.indexOf(":")) as TagKind;
  return [...new Set([
    ...(prefix ? suggestTags(`${prefix} ${typed}`, today, options).filter((t) => kindOf(t) === tag.kind) : []),
    ...suggestTags(typed, today, options).filter((t) => sameFamily(kindOf(t), tag.kind)),
  ])];
}

/** Puts a tag in the place of another. */
export function replaceTag(tags: string[], old: string, next: string): string[] {
  const at = tags.indexOf(old);
  if (at < 0 || old === next) return tags;
  const others = addTag(tags.filter((t) => t !== old && t !== next), next).filter((t) => t !== next);
  // those before it that are still there
  const before = tags.slice(0, at).filter((t) => others.includes(t)).length;
  return [...others.slice(0, before), next, ...others.slice(before)];
}
