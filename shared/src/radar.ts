// The radar: what each module reports to whoever runs the business, and the money expected.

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
  /** The few that weigh most. */
  items?: { label: string; amount?: number; url?: string }[];
}

export interface RadarFigure {
  id: string;
  label: string;
  /** Millimes, or basis points for a rate. */
  value: number;
  unit: "amount" | "rate";
  note?: string;
  url?: string;
}

/** Money expected in or out at a date. `date` in the past: late. */
export interface RadarFlow { date: string; direction: "in" | "out"; amount: number }

export interface RadarPart { signals: RadarSignal[]; figures?: RadarFigure[]; flows?: RadarFlow[] }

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
}
export const DEFAULT_RADAR_SETTINGS: RadarSettings = { lateDays: 30, turnoverDropBp: 2000, marginBp: 1000, uninvoicedDays: 30, aheadDays: 10 };

export interface RadarWeek { from: string; to: string; in: number; out: number }
export interface RadarView {
  signals: RadarSignal[];
  figures: RadarFigure[];
  /** Null when the user may see no money. */
  cash: { late: { in: number; out: number }; weeks: RadarWeek[] } | null;
  settings: RadarSettings;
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
