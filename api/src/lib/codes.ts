/** Next code of a series such as C0001, C0002…: one more than the highest number used, whatever the gaps. */
export function nextCode(prefix: string, codes: string[], digits: number): string {
  const series = new RegExp(`^${prefix}(\\d{1,6})$`, "i"); // longer ones are phone numbers and the like
  const last = codes.reduce((max, c) => Math.max(max, Number(c.match(series)?.[1] ?? 0)), 0);
  return prefix + String(last + 1).padStart(digits, "0");
}
