import { shiftDate } from "./radar";
import { normalizeSearch } from "./text";

export const MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];

const pad = (n: number, size = 2) => String(n).padStart(size, "0");
/** The date, or null when that day doesn't exist (31/02). */
export function isoDate(year: number, month: number, day: number): string | null {
  if (year < 1900 || year > 2099 || month < 1 || month > 12 || day < 1) return null;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return day <= last ? `${year}-${pad(month)}-${pad(day)}` : null;
}
export const endOfMonth = (iso: string) => shiftDate(shiftMonths(`${iso.slice(0, 7)}-01`, 1), -1);
/** The same day of another month, or its last day: 31/01 + 1 month = 28/02. */
export function shiftMonths(iso: string, months: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const i = y * 12 + m - 1 + months;
  const [year, month] = [Math.floor(i / 12), (i % 12) + 1];
  return `${pad(year, 4)}-${pad(month)}-${pad(Math.min(d, new Date(Date.UTC(year, month, 0)).getUTCDate()))}`;
}
/** Six weeks from a Monday, whatever the month: a calendar that never changes height. */
export function calendarDays(month: string): string[] {
  const first = `${month.slice(0, 7)}-01`;
  const monday = shiftDate(first, -((new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7));
  return Array.from({ length: 42 }, (_, i) => shiftDate(monday, i));
}

export interface DateContext {
  today: string;
  /** Value of the field: a day alone stays in its month, a day and a month in its year. */
  current?: string | null;
  /** The date normally comes after this one (due date): what isn't typed is chosen so, and "+30" counts from it. */
  after?: string | null;
  max?: string;
}

/**
 * The date meant by what is typed in a date field: "5", "5/12", "0512", "5/12/26", "051226", "5 déc",
 * "+30", "+2 mois", "hier"… Null when it isn't one: never a guess on a day that doesn't exist.
 */
export function parseDateInput(typed: string, { today, current, after, max }: DateContext): string | null {
  const q = normalizeSearch(typed).replace(/’/g, "'").trim();
  if (/^auj(ourd'?hui)?$/.test(q)) return today;
  if (q === "hier") return shiftDate(today, -1);
  if (q === "demain") return shiftDate(today, 1);

  const move = /^([+-]) ?(\d{1,3}) ?(j|jours?|m|mois)?$/.exec(q);
  if (move) {
    const n = Number(move[1] + move[2]);
    const from = after || today;
    return move[3]?.startsWith("m") ? shiftMonths(from, n) : shiftDate(from, n);
  }
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(q);
  if (iso) return isoDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));

  const parts = /^(\d{1,2})(?:[/. -]+(\d{1,2})(?:[/. -]+(\d{4}|\d{2}))?)?$/.exec(q) ?? /^(\d\d)(\d\d)(\d{4}|\d{2})?$/.exec(q);
  const named = /^(\d{1,2})(?:er)? ?([a-z]{3,})\.?(?: ?(\d{4}|\d{2}))?$/.exec(q);
  const months = named ? MONTHS.flatMap((m, i) => (normalizeSearch(m).startsWith(named[2]) ? [i + 1] : [])) : [];
  if (named ? months.length !== 1 : !parts) return null; // "5 jui": June or July
  const day = Number((named ?? parts)![1]);
  const month = named ? months[0] : parts![2] ? Number(parts![2]) : null;
  const year = (named ?? parts)![3];

  if (month && year?.length === 4) return isoDate(Number(year), month, day);
  if (month && year) {
    // "26" is 2026, "85" is 1985
    const recent = isoDate(2000 + Number(year), month, day);
    const far = Number(year) > Number(today.slice(2, 4)) + 20 || (!!max && !!recent && recent > max);
    return far ? isoDate(1900 + Number(year), month, day) : recent;
  }
  const fits = (d: string | null) => !!d && !(after && d < after) && !(max && d > max);
  if (month) {
    const y = Number((after || current || today).slice(0, 4));
    const asked = isoDate(y, month, day);
    return fits(asked) ? asked : [isoDate(y + 1, month, day), isoDate(y - 1, month, day)].find(fits) ?? asked;
  }
  const at = (n: number) => {
    const m = shiftMonths(`${(current || after || today).slice(0, 7)}-01`, n);
    return isoDate(Number(m.slice(0, 4)), Number(m.slice(5, 7)), day);
  };
  return fits(at(0)) ? at(0) : [at(1), at(-1)].find(fits) ?? at(0);
}
