import { normalizeSearch } from "@app/shared";
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { useEffect, useState } from "react";

export const cn = (...inputs: ClassValue[]) => twMerge(clsx(inputs));

export function useDebounced<T>(value: T, ms = 200): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
export const modKey = isMac ? "⌘" : "Ctrl";

const dateFmt = new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" });
const dateTimeFmt = new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
const pastTimeFmt = new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

export function formatDate(d: string | number | Date | null | undefined) {
  if (!d) return "";
  const date = typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(d + "T00:00:00") : new Date(d);
  return dateFmt.format(date);
}
/** With the year when it isn't this one. */
export function formatDateTime(d: string | number | Date | null | undefined) {
  if (!d) return "";
  const date = new Date(d);
  return (date.getFullYear() === new Date().getFullYear() ? dateTimeFmt : pastTimeFmt).format(date);
}
export const todayISO = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};

/**
 * Server-search pickers keep showing the previous results while the next query is in flight.
 * Until fresh results arrive, narrow them to what is typed, so Enter never picks a stale
 * entry that doesn't match (fast typists, scanners).
 */
export function narrowStale<T>(items: T[], query: string, stale: boolean, text: (i: T) => string): T[] {
  if (!stale) return items;
  const words = normalizeSearch(query).split(" ").filter(Boolean);
  if (!words.length) return items;
  return items.filter((i) => {
    const hay = normalizeSearch(text(i));
    return words.every((w) => hay.includes(w));
  });
}
