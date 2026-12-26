import { z } from "zod";

const hasYear = (format: string) => /\{YY(YY)?\}/.test(format);

/** Counters restart every year: without the year in it, a number would come back in January. */
export const zNumberFormat = z.string().trim().min(1, "Requis.").max(60, "60 caractères max.")
  .refine((s) => /\{SEQ\d?\}/.test(s), "Le format doit contenir {SEQ}, {SEQ4}, {SEQ5}…")
  .refine(hasYear, "Ajoutez l'année, {YY} ou {YYYY} : le compteur repart à 1 chaque année, et un même numéro reviendrait.");

export function formatNumber(format: string, prefix: string, date: string, seq: number) {
  const yyyy = date.slice(0, 4);
  return format
    .replace("{PREFIX}", prefix)
    .replace("{YYYY}", yyyy)
    .replace("{YY}", yyyy.slice(2))
    .replace(/\{SEQ(\d)?\}/, (_, n: string | undefined) => String(seq).padStart(n ? Number(n) : 1, "0"));
}

/** Next number of a series. A format saved without the year (before it was required) goes on after the numbers already used. */
export function nextFreeNumber(format: string, prefix: string, date: string, next: () => number, taken: (number: string) => boolean): string {
  for (;;) {
    const number = formatNumber(format, prefix, date, next());
    if (hasYear(format) || !taken(number)) return number;
  }
}
