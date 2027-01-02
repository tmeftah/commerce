/**
 * Monetary and quantity helpers.
 *
 * All money is stored as integer **millimes** (1 TND = 1000 millimes), so
 * arithmetic stays exact. Quantities are stored as integer **thousandths**
 * (1 unit = 1000) so we can sell 1.250 kg or 2.5 m without floats.
 * Rates (TVA, discounts, FODEC) are stored in **basis points** (19% = 1900).
 */

export const MILLIMES = 1000;
export const QTY_SCALE = 1000;
export const BP = 10000;

const amountFmt = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 3, maximumFractionDigits: 3 });
const qtyFmt = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 0, maximumFractionDigits: 3 });
const pctFmt = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 0, maximumFractionDigits: 2 });

/** Banker-safe rounding of a possibly fractional millime value to an integer. */
export function roundHalfUp(n: number): number {
  return Math.sign(n) * Math.round(Math.abs(n) + Number.EPSILON);
}

/** 1234567 -> "1 234,567" (narrow no-break spaces replaced by regular spaces) */
export function formatAmount(millimes: number | null | undefined): string {
  if (millimes == null) return "";
  return amountFmt.format(millimes / MILLIMES).replace(/\u202f|\u00a0/g, " ");
}

export function formatTND(millimes: number | null | undefined): string {
  if (millimes == null) return "";
  return `${formatAmount(millimes)} DT`;
}

export function formatQty(thousandths: number | null | undefined): string {
  if (thousandths == null) return "";
  return qtyFmt.format(thousandths / QTY_SCALE).replace(/\u202f|\u00a0/g, " ");
}

export function formatRate(bp: number | null | undefined): string {
  if (bp == null) return "";
  return `${pctFmt.format(bp / 100)} %`;
}

/** "1.234,500" or "1,234.500", copied from a bank or a spreadsheet: the last separator is the decimal one. */
const ungroup = (s: string) =>
  /^-?\d{1,3}(\.\d{3})+,\d*$/.test(s) ? s.replace(/\./g, "") : /^-?\d{1,3}(,\d{3})+\.\d*$/.test(s) ? s.replace(/,/g, "") : s;

/** Parses user input like "1 234,5", "1234.500", "12" into an integer scaled value. */
function parseScaled(input: string | number | null | undefined, scale: number): number | null {
  if (input == null) return null;
  if (typeof input === "number") return Number.isFinite(input) ? roundHalfUp(input * scale) : null;
  const s = ungroup(input.trim().replace(/[\s\u00a0\u202f]/g, "").replace(/(DT|TND|%)$/i, "")).replace(",", ".");
  if (s === "" || !/^-?\d*\.?\d*$/.test(s) || s === "." || s === "-") return null;
  return roundHalfUp(Number(s) * scale);
}

export const parseAmount = (v: string | number | null | undefined) => parseScaled(v, MILLIMES);
export const parseQty = (v: string | number | null | undefined) => parseScaled(v, QTY_SCALE);
/** "19" or "19 %" -> 1900 */
export const parseRate = (v: string | number | null | undefined) => parseScaled(v, 100);

/** Plain editable string (no grouping) for inputs: 1234500 -> "1234,500" */
export function amountToInput(millimes: number | null | undefined): string {
  if (millimes == null) return "";
  return (millimes / MILLIMES).toFixed(3).replace(".", ",");
}
export function qtyToInput(thousandths: number | null | undefined): string {
  if (thousandths == null) return "";
  return String(thousandths / QTY_SCALE).replace(".", ",");
}
export function rateToInput(bp: number | null | undefined): string {
  if (bp == null) return "";
  return String(bp / 100).replace(".", ",");
}

/** Converts a tax-inclusive price into the tax-exclusive price. */
export function htFromTtc(ttc: number, taxBp: number): number {
  return roundHalfUp((ttc * BP) / (BP + taxBp));
}
export function ttcFromHt(ht: number, taxBp: number): number {
  return roundHalfUp((ht * (BP + taxBp)) / BP);
}
