/** French number spelling (1990 rectified rules not applied: classic "vingt et un"). */
const UNITS = ["zéro", "un", "deux", "trois", "quatre", "cinq", "six", "sept", "huit", "neuf", "dix", "onze", "douze", "treize", "quatorze", "quinze", "seize", "dix-sept", "dix-huit", "dix-neuf"];
const TENS = ["", "dix", "vingt", "trente", "quarante", "cinquante", "soixante", "soixante", "quatre-vingt", "quatre-vingt"];

function below100(n: number): string {
  if (n < 20) return UNITS[n];
  const t = Math.floor(n / 10), u = n % 10;
  if (t === 7 || t === 9) return `${TENS[t]}${u === 1 && t === 7 ? " et " : "-"}${UNITS[10 + u]}`;
  if (u === 0) return t === 8 ? "quatre-vingts" : TENS[t];
  if (u === 1 && t !== 8) return `${TENS[t]} et un`;
  return `${TENS[t]}-${UNITS[u]}`;
}

function below1000(n: number): string {
  const h = Math.floor(n / 100), r = n % 100;
  const head = h === 0 ? "" : h === 1 ? "cent" : `${UNITS[h]} cent${r === 0 ? "s" : ""}`;
  if (r === 0) return head || "zéro";
  return head ? `${head} ${below100(r)}` : below100(r);
}

export function numberToWords(n: number): string {
  n = Math.floor(Math.abs(n));
  if (n === 0) return "zéro";
  const parts: string[] = [];
  const scales: [number, string, string][] = [
    [1e9, "milliard", "milliards"],
    [1e6, "million", "millions"],
    [1e3, "mille", "mille"],
  ];
  for (const [value, one, many] of scales) {
    const q = Math.floor(n / value);
    if (q) {
      // "mille" is not a noun: quatre-vingt mille, deux cent mille, but quatre-vingts millions
      if (value === 1e3) parts.push(q === 1 ? "mille" : `${below1000(q).replace(/(cent|vingt)s$/, "$1")} mille`);
      else parts.push(`${below1000(q)} ${q > 1 ? many : one}`);
      n %= value;
    }
  }
  if (n) parts.push(below1000(n));
  return parts.join(" ");
}

/** 1534779 millimes → "mille cinq cent trente-quatre dinars et sept cent soixante-dix-neuf millimes" */
export function amountToWords(millimes: number): string {
  const d = Math.floor(Math.abs(millimes) / 1000), m = Math.abs(millimes) % 1000;
  const dinars = `${numberToWords(d)} ${d >= 1e6 && d % 1e6 === 0 ? "de " : ""}dinar${d > 1 ? "s" : ""}`;
  return m ? `${dinars} et ${numberToWords(m)} millime${m > 1 ? "s" : ""}` : dinars;
}
