// The dashboard: the key figures, what needs action and the money expected, as each module reports them.
import type { AbcGroup } from "./abc";
import { formatAmount, formatRate } from "./money";

/** act: someone has to do something; watch: worth a look; ok: checked, nothing to do. */
export type RadarLevel = "act" | "watch" | "ok";
export const RADAR_AREAS = {
  money: "Trésorerie",
  sales: "Ventes",
  purchases: "Achats",
  stock: "Stock",
  tax: "Fiscalité",
  system: "Application",
} as const;
export type RadarArea = keyof typeof RADAR_AREAS;

export interface RadarSignal {
  /** Stable, e.g. "payments.overdue.customer". */
  id: string;
  area: RadarArea;
  level: RadarLevel;
  title: string;
  /** Why it matters, or what to do. */
  detail?: string;
  /** Millimes at stake. */
  amount?: number;
  /** Before this date (YYYY-MM-DD). */
  due?: string;
  /** Screen where it is dealt with. */
  url?: string;
  /** Daily work (quotes to chase, goods to order), not control: shown to whoever may see the data, without the right to the alerts. */
  followUp?: boolean;
  /** The few that weigh most. */
  items?: { label: string; amount?: number; url?: string }[];
}

/** Who or what is behind a figure. `signed`: amounts are changes, up or down. */
export interface RadarDrivers { title: string; signed?: boolean; /** Numbers of things, not millimes. */ count?: boolean; items: { label: string; amount: number; url?: string }[] }

export interface RadarFigure {
  /** Stable: users keep it in their own choice of figures. */
  id: string;
  area: RadarArea;
  label: string;
  /** Millimes, basis points for a rate, or a number of things. */
  value: number;
  unit: "amount" | "rate" | "count";
  note?: string;
  url?: string;
  /** The same over the compared period. Absent: a state of today, which has no past here. */
  previous?: number;
  /** Direction that is good news. Absent: neither (purchases). */
  better?: "up" | "down";
  /** Basis points of a goal: reached, and expected at the end. */
  progress?: { done: number; expected: number };
  /** Last twelve months, oldest first ("YYYY-MM"). */
  trend?: { month: string; value: number }[];
  drivers?: RadarDrivers[];
  /** The articles by class, best sellers first. */
  abc?: AbcGroup[];
  /** Worth saying in one sentence. `impact`: millimes at stake, to say the heaviest first. */
  insight?: { text: string; impact: number; tone: "good" | "bad" | "info" };
}

/** Money expected in or out at a date. `date` in the past: late. */
export interface RadarFlow { date: string; direction: "in" | "out"; amount: number }

export interface RadarDraft { label: string; count: number; url: string }
export interface RadarPart { signals: RadarSignal[]; figures?: RadarFigure[]; flows?: RadarFlow[]; drafts?: RadarDraft[] }

export interface RadarSettings {
  /** An invoice late by more days than this needs action, before that it is watched. */
  lateDays: number;
  /** Fall of the turnover over 30 days that is worth a look; twice as much needs action. */
  turnoverDropBp: number;
  /** Margin at current costs below which to look at the prices. */
  marginBp: number;
  /** Goods delivered (or received) and still not invoiced after this many days. */
  uninvoicedDays: number;
  /** Deadlines and payments are announced this many days before. */
  aheadDays: number;
  /** Turnover HT to reach each month, in millimes. 0: no goal. */
  monthlyGoal: number;
}
export const DEFAULT_RADAR_SETTINGS: RadarSettings = { lateDays: 30, turnoverDropBp: 2000, marginBp: 1000, uninvoicedDays: 30, aheadDays: 10, monthlyGoal: 0 };

export interface RadarWeek { from: string; to: string; in: number; out: number }
export interface RadarView {
  signals: RadarSignal[];
  figures: RadarFigure[];
  drafts: RadarDraft[];
  /** Null when the user may see no money expected. */
  cash: { late: { in: number; out: number }; weeks: RadarWeek[] } | null;
  range: RadarRange;
  /** Null without the right to the alerts. */
  settings: RadarSettings | null;
}

export function shiftDate(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

/** Flows by week from today; what is late is kept apart, as nobody knows when it will come. */
export function radarWeeks(flows: RadarFlow[], today: string, count = 6): { late: { in: number; out: number }; weeks: RadarWeek[] } {
  const late = { in: 0, out: 0 };
  const weeks = Array.from({ length: count }, (_, i): RadarWeek => ({ from: shiftDate(today, i * 7), to: shiftDate(today, i * 7 + 6), in: 0, out: 0 }));
  for (const f of flows) {
    const target = f.date < today ? late : weeks[Math.floor(daysBetween(today, f.date) / 7)];
    if (target) target[f.direction] += f.amount;
  }
  return { late, weeks };
}

const ORDER: RadarLevel[] = ["act", "watch", "ok"];
/** What needs action first, then the nearest deadline, then the largest amount. */
export const sortSignals = (signals: RadarSignal[]) =>
  [...signals].sort((a, b) =>
    ORDER.indexOf(a.level) - ORDER.indexOf(b.level) || (a.due ?? "9999").localeCompare(b.due ?? "9999") || (b.amount ?? 0) - (a.amount ?? 0));

/* ───────────────────────────── periods ───────────────────────────── */

export const RADAR_PERIODS = { "30d": "30 jours", month: "Ce mois", quarter: "Ce trimestre", year: "Cette année" } as const;
export type RadarPeriod = keyof typeof RADAR_PERIODS;
export const RADAR_COMPARES = { previous: "Période d'avant", year: "Un an avant" } as const;
export type RadarCompare = keyof typeof RADAR_COMPARES;
export interface RadarRange {
  from: string;
  to: string;
  before: { from: string; to: string };
  /** The compared period inside a sentence: "les 30 jours d'avant". */
  beforeLabel: string;
}

/** The same day `n` months earlier, or the last of a shorter month. */
export function backMonths(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const last = new Date(Date.UTC(y, m - n, 0)); // day 0: the end of the month before
  last.setUTCDate(Math.min(d, last.getUTCDate()));
  return last.toISOString().slice(0, 10);
}

/** A period up to today, and one of the same progress to compare with: never a whole month against its first days. */
export function radarRange(period: RadarPeriod, compare: RadarCompare, today: string): RadarRange {
  const [y, m] = [today.slice(0, 4), Number(today.slice(5, 7))];
  const from = period === "30d" ? shiftDate(today, -29)
    : period === "month" ? `${today.slice(0, 7)}-01`
    : period === "quarter" ? `${y}-${String(m - ((m - 1) % 3)).padStart(2, "0")}-01`
    : `${y}-01-01`;
  if (compare === "year" || period === "year") return { from, to: today, before: { from: backMonths(from, 12), to: backMonths(today, 12) }, beforeLabel: "l'an dernier, mêmes dates" };
  if (period === "30d") return { from, to: today, before: { from: shiftDate(from, -30), to: shiftDate(from, -1) }, beforeLabel: "les 30 jours d'avant" };
  const n = period === "month" ? 1 : 3;
  return { from, to: today, before: { from: backMonths(from, n), to: backMonths(today, n) }, beforeLabel: `${n === 1 ? "le mois" : "le trimestre"} d'avant, mêmes dates` };
}

/** The last twelve months, empty ones included. */
export function lastMonths(rows: { month: string; value: number }[], today: string): { month: string; value: number }[] {
  const known = new Map(rows.map((r) => [r.month, r.value]));
  return Array.from({ length: 12 }, (_, i) => backMonths(`${today.slice(0, 7)}-01`, 11 - i).slice(0, 7)).map((month) => ({ month, value: known.get(month) ?? 0 }));
}

/* ───────────────────────────── what is worth saying ───────────────────────────── */

/** Change in basis points, or null when there is nothing to compare with. */
export const changeOf = (now: number, before: number | undefined) => (before == null || before <= 0 ? null : Math.round(((now - before) * 10_000) / before));
export const signedAmount = (n: number) => `${n < 0 ? "−" : "+"}${formatAmount(Math.abs(n))}`;
export const signedRate = (bp: number) => `${bp < 0 ? "−" : "+"}${formatRate(Math.abs(bp))}`;

/** What changed most between two periods, by its `key`: the largest moves first, whichever way. */
export function movers<T extends { key: string | number; label: string; now: number; before: number; url?: string }>(rows: T[], count = 5) {
  return rows.map((r) => ({ label: r.label, amount: r.now - r.before, url: r.url })).filter((r) => r.amount).sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount)).slice(0, count);
}

/** The sentences on top of the dashboard: the most money at stake first, but every area once before any comes back. */
export function briefing(figures: RadarFigure[], count = 3): RadarFigure[] {
  const said = figures.filter((f) => f.insight && f.insight.impact > 0).sort((a, b) => b.insight!.impact - a.insight!.impact);
  const firsts = said.filter((f, i) => said.findIndex((x) => x.area === f.area) === i);
  return [...firsts, ...said.filter((f) => !firsts.includes(f))].slice(0, count);
}

/* ───────────────────────────── views ───────────────────────────── */

/** Beyond this many figures, none stands out. */
export const MAX_FIGURES = 7;

/** Points of view on the same business. `figures`: shown until the user chooses, the first one in large. */
export const RADAR_VIEWS = [
  { id: "all", label: "Vue d'ensemble", areas: Object.keys(RADAR_AREAS) as RadarArea[], figures: ["sales.turnover", "sales.margin", "payments.owed.customer", "cash.net", "sales.goal", "sales.mine", "sales.quotes", "sales.orders", "stock.abc", "purchases.awaited", "stock.low"] },
  { id: "sales", label: "Ventes", areas: ["sales"] as RadarArea[], figures: ["sales.goal", "sales.turnover", "sales.margin", "sales.quotes", "sales.orders", "sales.mine"] },
  { id: "money", label: "Trésorerie", areas: ["money", "tax"] as RadarArea[], figures: ["cash.net", "payments.collected", "payments.owed.customer", "payments.owed.supplier", "accounting.vat"] },
  { id: "stock", label: "Stock et achats", areas: ["stock", "purchases"] as RadarArea[], figures: ["stock.abc", "stock.value", "stock.sleeping", "stock.low", "purchases.awaited", "purchases.bought"] },
] as const;
export type RadarViewId = (typeof RADAR_VIEWS)[number]["id"];

/** The figures of a view in order: the user's choice, else the usual ones that their rights allow. */
export function figuresOf(view: { figures: readonly string[] }, figures: RadarFigure[], chosen?: string[]): RadarFigure[] {
  const byId = new Map(figures.map((f) => [f.id, f]));
  const pick = (ids: readonly string[], n: number) => ids.flatMap((id) => byId.get(id) ?? []).slice(0, n);
  const mine = pick(chosen ?? [], MAX_FIGURES);
  return mine.length ? mine : pick(view.figures, 5); // one large and four small: a full block
}
