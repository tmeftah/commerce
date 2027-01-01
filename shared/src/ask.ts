// "Demander": a question in everyday words. What it holds (amounts, rate, month, document number) and the words
// people here use for a thing. Nothing leaves the company: no service reads the questions.
import { formatAmount } from "./money";
import { normalizeSearch } from "./text";

/** Arabic letters are written with and without their signs: أ and ا, ة and ه. */
const arabic = (s: string) => s.replace(/[\u064b-\u0655\u0640]/g, "").replace(/[أإآ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه");
/** Small letters, no accents, one space: what questions and texts are compared in. */
export const normalizeAsk = (s: string) => arabic(normalizeSearch(s)).replace(/[’`]/g, "'");

/**
 * Words that mean the same here, the first being the one the handbook uses. French, Tunisian in Latin letters and in
 * Arabic ones. Several words are one expression. Every entry is written as `normalizeAsk` gives it.
 */
export const SAME_WORDS: readonly (readonly string[])[] = [
  ["steg", "electricite", "courant", "dhaw", "dhou", "dhaou", "kahraba", "gaz", "الستاغ", "ستاغ", "ضوء", "كهرباء"],
  ["sonede", "eau", "maa", "الصوناد", "ماء"],
  ["loyer", "kraya", "kra", "kira", "bailleur", "كراء", "الكراء"],
  ["telephone", "internet", "telecom", "ooredoo", "orange", "topnet", "adsl", "fibre", "forfait", "تليفون", "انترنات"],
  ["carburant", "essence", "gasoil", "mazout", "mazot", "gazoil", "station", "مازوط", "بنزين"],
  ["cheque", "cheques", "chek", "check", "شيك", "الشيك", "شيكات"],
  ["impaye", "impayes", "sans provision", "en bois", "rejete", "retourne", "rja3", "rjaa", "رجع", "بدون رصيد"],
  ["traite", "lettre de change", "kimbyela", "kembyela", "كمبياله", "كمبيالات"],
  ["facture", "fatoura", "fatura", "faktoura", "فاتوره", "الفاتوره", "فواتير"],
  ["argent", "flous", "flouss", "floss", "liquidite", "tresorerie", "فلوس"],
  ["especes", "liquide", "cash", "نقدا"],
  ["client", "klient", "clien", "hrif", "7rif", "حريف", "الحريف", "حرفاء"],
  ["fournisseur", "fournisor", "mzawed", "مزود", "المزود"],
  ["salaire", "salaires", "paie", "paye du personnel", "chahria", "chahriya", "شهريه", "خلاص الخدامه"],
  ["employe", "salarie", "ouvrier", "personnel", "khaddem", "خدام"],
  ["marchandise", "sel3a", "sal3a", "selaa", "سلعه", "السلعه"],
  ["impot", "impots", "fisc", "dhariba", "dharayeb", "اداءات", "ضرايب", "ضريبه"],
  ["tva", "الاداء علي القيمه المضافه"],
  ["avoir", "note de credit", "facture d'avoir"],
  ["voiture", "karhba", "vehicule", "كرهبه", "سياره"],
  ["caisse", "tiroir", "sandou9", "صندوق"],
  ["banque", "banka", "compte bancaire", "بانكه", "بنك"],
  ["credit", "emprunt", "pret", "kredi", "kridi", "قرض", "كريدي"],
  ["douane", "diwana", "dedouanement", "ديوانه"],
  ["assurance", "assurances", "تامين"],
  ["retenue", "retenue a la source", "خصم من المورد"],
  ["retard", "en retard", "tard", "m3atel", "metakher", "متاخر"],
  ["vole", "volee", "vol", "cambriolage", "masrou9", "سرقه", "مسروق"],
  ["casse", "cassee", "abime", "abimee", "mkassar", "مكسر"],
  ["perime", "perimes", "peremption", "expire", "فاسد"],
  ["comptable", "expert comptable", "expert-comptable", "محاسب"],
  ["gerant", "patron", "associe", "dirigeant", "مدير"],
  ["inventaire", "jard", "جرد"],
  ["remise", "rabais", "ristourne", "takhfidh", "تخفيض"],
  ["livraison", "livrer", "livre", "tawsil", "توصيل"],
  ["relance", "relancer", "recouvrement", "reclamer"],
  ["acompte", "avance", "arrhes", "3arboun", "arboun", "عربون", "تسبقه"],
  ["ordinateur", "pc", "laptop", "imprimante", "حاسوب"],
  ["cadeau", "cadeaux", "echantillon", "gratuit", "هديه"],
  ["restaurant", "repas", "hotel", "invitation", "مطعم"],
];

const MONTHS = ["janvier", "fevrier", "mars", "avril", "mai", "juin", "juillet", "aout", "septembre", "octobre", "novembre", "decembre"];

export interface AskPeriod { from: string; to: string; label: string }
export interface Question {
  /** As it was typed. */
  text: string;
  /** As it is compared. */
  plain: string;
  /** Without the amounts, rates and numbers: what it is about. */
  words: string[];
  /** Millimes, in the order they are written. */
  amounts: number[];
  rateBp: number | null;
  /** Numbers of documents: FA26-00012. */
  documents: string[];
  period: AskPeriod | null;
}

const last = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const pad = (n: number) => String(n).padStart(2, "0");
const month = (y: number, m: number): AskPeriod => ({ from: `${y}-${pad(m)}-01`, to: `${y}-${pad(m)}-${last(y, m)}`, label: `${/^[ao]/.test(MONTHS[m - 1]) ? "d'" : "de "}${["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"][m - 1]} ${y}` });

function periodOf(s: string, today: string): AskPeriod | null {
  const [y, m] = today.split("-").map(Number);
  if (/\b(aujourd'?hui|lyoum|اليوم)/.test(s)) return { from: today, to: today, label: "d'aujourd'hui" };
  if (/\b(mois (dernier|passe|precedent)|chhar li fet)\b/.test(s)) return m === 1 ? month(y - 1, 12) : month(y, m - 1);
  if (/\b(ce mois|mois en cours|du mois|chhar hedha)\b/.test(s)) return month(y, m);
  if (/\b(annee (derniere|passee|precedente)|an dernier)\b/.test(s)) return { from: `${y - 1}-01-01`, to: `${y - 1}-12-31`, label: `de ${y - 1}` };
  if (/\b(cette annee|annee en cours|de l'annee|el ?3am)\b/.test(s)) return { from: `${y}-01-01`, to: `${y}-12-31`, label: `de ${y}` };
  // "mai" alone may be anything; "mars" too, but nobody asks about the planet
  const named = MONTHS.findIndex((x) => new RegExp(`\\b${x}\\b`).test(s));
  const year = /\b(20\d\d)\b/.exec(s);
  if (named >= 0) return month(year ? Number(year[1]) : named + 1 > m ? y - 1 : y, named + 1);
  return year ? { from: `${year[1]}-01-01`, to: `${year[1]}-12-31`, label: `de ${year[1]}` } : null;
}

/** Number written the French way or the English way: "1 190,500", "1190.5", "1.190,500". */
function numberOf(s: string): number {
  let t = s.replace(/\s/g, "");
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) t = t.replace(/\./g, "");
  return Number(t.replace(",", "."));
}

const NUMBER = String.raw`\d{1,3}(?: \d{3})+(?:[.,]\d{1,3})?|\d+(?:\.\d{3})*(?:[.,]\d{1,3})?`;
/** After a number, these say it is not money. */
const COUNTED = /^\s*(jours?|j\b|mois|ans?\b|annees?|semaines?|heures?|h\b|fois|pieces?|unites?|cartons?|kg|litres?|articles?|%|km|personnes?|employes?|salaries?|factures?|cheques?|clients?|e\b|er\b|eme\b|\/)/;

/** What a question holds. Amounts are in millimes, as everywhere. */
export function parseQuestion(text: string, today: string): Question {
  const plain = normalizeAsk(text);
  const period = periodOf(plain, today);
  let rest = plain;
  const documents = [...rest.matchAll(/\b[a-z]{1,5}\d{2,4}-\d{2,8}\b/g)].map((m) => m[0].toUpperCase());
  rest = rest.replace(/\b[a-z]{1,5}\d{2,4}-\d{2,8}\b/g, " ");
  const rate = /\b(\d{1,2}(?:[.,]\d{1,2})?) ?%/.exec(rest);
  rest = rest.replace(/\b\d{1,2}(?:[.,]\d{1,2})? ?%/g, " ");
  // dates are not amounts
  rest = rest.replace(/\b\d{1,2}[/.-]\d{1,2}(?:[/.-]\d{2,4})?\b/g, (d) => (/^\d+\.\d{1,2}$/.test(d) ? d : " "));
  rest = rest.replace(new RegExp(`\\b(?:le |au |du )?\\d{1,2}(?:er)? (?=${MONTHS.join("|")})`, "g"), " ");

  const amounts: number[] = [];
  rest = rest.replace(new RegExp(`(^|[^\\w.,])(${NUMBER})(?: ?(millions?|milles?|mlayen|dt|tnd|dinars?|d\\b|دينار|millimes?))?(?![\\w])`, "g"), (all, before: string, n: string, unit: string | undefined, at: number, whole: string) => {
    const after = whole.slice(at + all.length);
    const value = numberOf(n);
    if (!unit && (COUNTED.test(after) || /^(19|20)\d\d$/.test(n))) return before + " ";
    // "trois millions" is said of millimes: 3 000 DT
    const dinars = /^(million|mlayen)/.test(unit ?? "") ? value * 1000 : /^mille/.test(unit ?? "") ? value * 1000 : /^millime/.test(unit ?? "") ? value / 1000 : value;
    if (dinars > 0 && dinars < 1e9) amounts.push(Math.round(dinars * 1000));
    return before + " ";
  });
  const words = rest.split(/[^a-z0-9\u0621-\u064a]+/).filter((w) => w.length > 1 && !/^\d+$/.test(w));
  return { text, plain, words, amounts, rateBp: rate ? Math.round(Number(rate[1].replace(",", ".")) * 100) : null, documents, period };
}

/** Words too common to say what a question is about. */
export const COMMON_WORDS: ReadonlySet<string> = new Set(
  ("le la les un une des de du d l a au aux et ou en je j ma mon mes me moi que qui quoi comment faire fait est ce se sa son ses sur pour dans pas ne n avec par il elle on nous vous ils notre nos votre vos "
    + "cet cette ces c s y dt tnd dinar dinars si mais plus puis quand quel quelle quels quelles combien dois doit ai as ont avons etre ete suis sont peut peux dire quelqu chez sans vers car donc alors "
    + "chnowa chnoua kifech kifeh 3andi aandi nheb mte3 mta3 fi el fel").split(" "));

const EXPRESSIONS = SAME_WORDS.flatMap((g) => g.slice(1).filter((w) => w.includes(" ")).map((w) => [w, g[0]] as const)).sort((a, b) => b[0].length - a[0].length);
const SAME = new Map(SAME_WORDS.flatMap((g) => g.map((w) => [normalizeAsk(w), g] as const)));

/**
 * The words to look for, each with the other ways to say it: [["dhaw", "steg", "electricite", …], ["payer"]].
 * The first of each is what was typed.
 */
export function askTerms(plain: string): string[][] {
  let s = ` ${plain} `;
  for (const [said, word] of EXPRESSIONS) s = s.replaceAll(` ${said} `, ` ${word} `);
  const typed = s.split(/[^a-z0-9%\u0621-\u064a]+/).filter((w) => w.length > 1 && !COMMON_WORDS.has(w));
  return [...new Set(typed)].map((w) => {
    const group = SAME.get(w) ?? (w.length > 3 ? SAME.get(w.replace(/s$/, "")) : undefined);
    return group ? [w, ...group.filter((x) => x !== w && !x.includes(" "))] : [w];
  });
}

const PERIOD_WORDS = new Set([...MONTHS, ..."mois dernier derniere derniers dernieres passe passee precedent precedente annee annees semaine trimestre hier aujourd hui avant prochain prochaine depuis".split(" ")]);
const SAID_AMOUNT = /(?<![\w-])(?:(?:de|à|a|avec|pour) )?\d[\d \u00a0\u202f.,]*(?: ?(?:dt|tnd|dinars?|milles?|millions?|millimes?))?(?![\w%-])(?! ?%)/gi;
const SAID_RATE = /(?:(?:de|à|a|avec) )?\d{1,2}(?:[.,]\d{1,2})? ?%/gi;
const SAID_PERIOD = /(?:\b(?:en|de|du|depuis|pour|ce|cette|le|au|sur) |\bd'|\bl')*(?:\b(?:mois|année|annee|semaine|trimestre)(?: (?:derni[eè]re?|pass[ée]e?|pr[ée]c[ée]dente?|en cours))?|\b(?:janvier|f[ée]vrier|mars|avril|mai|juin|juillet|ao[uû]t|septembre|octobre|novembre|d[ée]cembre)|hier|aujourd'hui)(?: \d{4})?(?![\wéèû])/gi;

/**
 * "et avec 500 DT ?", "et en novembre ?": only a figure or a period, so it goes on with the question before.
 * Gives the whole question to ask, or null when it stands on its own.
 */
export function followUp(before: string, text: string, today: string): string | null {
  const said = text.trim().replace(/^et (?:si (?:c'est|c'était|c'etait) )?/i, "").replace(/[ ?!.]+$/, "");
  const q = parseQuestion(said, today);
  if (!before.trim() || q.documents.length || (!q.amounts.length && q.rateBp == null && !q.period)) return null;
  if (q.words.some((w) => !COMMON_WORDS.has(w) && !(q.period && PERIOD_WORDS.has(w)))) return null;
  let kept = before;
  if (q.period) kept = kept.replace(SAID_PERIOD, " ");
  if (q.rateBp != null) kept = kept.replace(SAID_RATE, " ");
  if (q.amounts.length) kept = kept.replace(SAID_AMOUNT, " ");
  return `${kept.replace(/[ ?!.]+$/, "")} ${said}`.replace(/\s+/g, " ").trim();
}

/* ───────────────────────────── answers from the company's own data ───────────────────────────── */

/** An answer read in the data of the company, by one module. */
export interface AskFact {
  /** Stable, e.g. "payments.balance.customer". */
  id: string;
  /** How sure it is that this was asked, 0 to 1. Under 0.5 it is not shown. */
  score: number;
  /** The answer itself: "Sotuvi vous doit 1 250,000 DT". */
  title: string;
  detail?: string;
  tone?: "ok" | "warn";
  items?: { label: string; note?: string; amount?: number; url?: string }[];
  /** Screen that shows the whole of it. */
  url?: string;
  /** Situation of the handbook that says what to do about it. */
  case?: string;
}

/* ───────────────────────────── the life of one document ───────────────────────────── */

export type StorySubject = "sales" | "purchases" | "payments";
/** One thing that happened to a document, or that is expected of it. */
export interface StoryEvent {
  /** YYYY-MM-DD */
  date: string;
  text: string;
  tone?: "ok" | "warn";
  url?: string;
  /** Not yet: a due date, a declaration to file. */
  expected?: boolean;
}
export interface StoryPart {
  events: StoryEvent[];
  /** Where things stand, one sentence each: "Il reste 300,000 DT à encaisser." */
  state: { text: string; tone?: "ok" | "warn"; url?: string }[];
  /** What to do next, or what can no longer be done and why. */
  next: { text: string; url?: string; case?: string; article?: string }[];
  /** Entries in the books, as the user may see them. */
  entries?: { id: number; date: string; label: string; url: string; lines: { account: string; label: string; debit: number; credit: number }[] }[];
}
export interface Story extends StoryPart { title: string }

/* ───────────────────────────── what the team knows ───────────────────────────── */

export const NOTE_REPEATS = { none: "Une seule fois", monthly: "Chaque mois", quarterly: "Chaque trimestre", yearly: "Chaque année" } as const;
export type NoteRepeat = keyof typeof NOTE_REPEATS;
/** Something the company wants to remember: "STEG : prélevée le 15 sur le compte BIAT, contrat 123". */
export interface HelpNote {
  id: number;
  title: string;
  body: string;
  /** Where it is offered: address of a screen ("/customers/12"), or "case:facture-steg", "article:encaisser". */
  place: string | null;
  /** Everyone reads it. Otherwise only its author. */
  shared: boolean;
  /** Reminder (YYYY-MM-DD). */
  remindOn: string | null;
  repeat: NoteRepeat;
  author: string | null;
  mine: boolean;
  /** The user may change it. */
  editable: boolean;
  updatedAt: string;
}
/** A question the handbook had no answer to. */
export interface OpenQuestion { id: number; text: string; times: number; lastAt: string; askedBy: string | null }

/** Day of the next reminder after this one: the 31st stays at the end of the month. */
export function nextReminder(day: string, repeat: NoteRepeat, anchor = day): string | null {
  if (repeat === "none") return null;
  const [y, m] = day.split("-").map(Number);
  const wanted = Number(anchor.slice(8));
  const n = y * 12 + m - 1 + { monthly: 1, quarterly: 3, yearly: 12 }[repeat];
  const [ny, nm] = [Math.floor(n / 12), (n % 12) + 1];
  return `${ny}-${pad(nm)}-${pad(Math.min(wanted, last(ny, nm)))}`;
}

/** What was understood of a question, to show it back. */
export const understood = (q: Question) => [...q.amounts.map((a) => `${formatAmount(a)} DT`), ...(q.rateBp != null ? [`${q.rateBp / 100} %`.replace(".", ",")] : []), ...q.documents];
