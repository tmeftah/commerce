/**
 * Reads the files an accountant has at hand: the statement of a bank, the balance of another program. Every bank
 * and program has its own columns: they are found by their titles, wherever the table starts.
 */
export type FileCell = string | number | boolean | null;

const plain = (c: FileCell | undefined) => String(c ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim();

/** "1 234,567", "1.234,567", "1,234.567", "(250)", "250-" or a number, in millimes. */
export function readMoney(c: FileCell | undefined): number | null {
  if (typeof c === "number") return Math.round(c * 1000);
  let s = String(c ?? "").replace(/[\s\u00a0\u202f']/g, "").replace(/(dt|tnd)$/i, "");
  if (!s) return null;
  const negative = /^\(.*\)$|^-|-$/.test(s);
  s = s.replace(/[()+-]/g, "");
  if (!/^[\d.,]+$/.test(s) || !/\d/.test(s)) return null;
  const [dot, comma] = [s.lastIndexOf("."), s.lastIndexOf(",")];
  if (dot >= 0 && comma >= 0) s = dot > comma ? s.replace(/,/g, "") : s.replace(/\./g, "").replace(",", ".");
  // one kind of mark only: several times, it groups thousands; once, it is the decimal one
  else if (/([.,]).*\1/.test(s)) s = s.replace(/[.,]/g, "");
  else s = s.replace(",", ".");
  const n = Math.round(Number(s) * 1000);
  return Number.isFinite(n) ? (negative ? -n : n) : null;
}

/** 05/03/2026, 5-3-26, 05.03.2026, 2026-03-05. */
export function readDay(c: FileCell | undefined): string | null {
  const s = String(c ?? "").trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  const fr = /^(\d{1,2})[/.\- ](\d{1,2})[/.\- ](\d{4}|\d{2})\b/.exec(s);
  const [y, m, d] = iso ? iso.slice(1) : fr ? [fr[3].length === 2 ? `20${fr[3]}` : fr[3], fr[2], fr[1]] : [];
  if (!y) return null;
  const day = `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
  const t = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === day ? day : null;
}

/** First row whose cells include all of these titles. */
function findHeader(rows: FileCell[][], needs: RegExp[]): number {
  return rows.slice(0, 40).findIndex((r) => needs.every((n) => r.some((c) => typeof c === "string" && n.test(plain(c)))));
}
const column = (head: FileCell[], ...tests: RegExp[]) => {
  for (const t of tests) {
    const i = head.findIndex((c) => t.test(plain(c)));
    if (i >= 0) return i;
  }
  return -1;
};

/** A balance or a total of the statement, not an operation. « TOTAL ENERGIES » and « REPORT ECHEANCE » are operations. */
const BALANCE = /^(ancien |nouveau )?solde( (au|du|de|a|en|initial|final|precedent|anterieur|reporte|crediteur|debiteur|comptable|ouverture|cloture)\b.*)?$|^(sous.?)?total( (au|du|de|des|general|debits?|credits?|mouvements?|operations?|page|periode|mois)\b.*)?$|^(a )?report(er)?( (a nouveau|solde|de la page|page|du|au)\b.*)?$/;
/** Nothing there (empty, a dash), or an amount. */
const readable = (c: FileCell | undefined) => !/\d/.test(String(c ?? "")) || readMoney(c) !== null;

export interface StatementLine { date: string; label: string; amount: number }
/** `skipped`: rows with an amount that could not be read. An error is what to tell the user. */
export function readBankStatement(rows: FileCell[][]): { lines: StatementLine[]; skipped: number; error?: string } {
  const at = findHeader(rows, [/\bdate\b/, /debit|credit|montant|amount/]);
  if (at < 0) return { lines: [], skipped: 0, error: "Colonnes introuvables : le fichier doit avoir un titre « Date » et « Débit » / « Crédit », ou « Montant »." };
  const head = rows[at];
  const date = column(head, /date (d.)?operation|date comptable/, /^date$/, /\bdate\b/);
  const label = column(head, /libelle|designation/, /description|nature|operation(?! *date)|detail|motif/);
  const [debit, credit] = [column(head, /debit/), column(head, /credit/)];
  const amount = column(head, /montant|amount/);
  const side = column(head, /^sens$|^d ?\/ ?c$/);
  const body = rows.slice(at + 1);
  const two = debit >= 0 && credit >= 0;
  // most banks write a debit without sign, some with a minus: a sign the others don't have is a correction
  const turned = (i: number) => { const all = body.map((r) => readMoney(r[i])).filter((n) => n); return all.filter((n) => n! < 0).length * 2 > all.length ? -1 : 1; };
  const signs = two ? [turned(debit), turned(credit)] : [1, 1];
  const lines: StatementLine[] = [];
  let skipped = 0;
  for (const r of body) {
    const text = String(r[label >= 0 && label !== date ? label : -1] ?? "").replace(/\s+/g, " ").trim();
    const day = readDay(r[date]);
    let value: number | null;
    if (two) value = signs[1]! * (readMoney(r[credit]) ?? 0) - signs[0]! * (readMoney(r[debit]) ?? 0);
    else {
      value = readMoney(r[amount]);
      if (value && side >= 0 && /^d/.test(plain(r[side]))) value = -Math.abs(value);
    }
    // totals and balances are not operations
    const said = plain(text);
    if (BALANCE.test(said) || (!day && /solde|total|report/.test(said))) continue;
    if (!(two ? [r[debit], r[credit]] : [r[amount]]).every(readable)) { if (day) skipped++; continue; }
    if (!value) continue;
    if (!day) { skipped++; continue; }
    lines.push({ date: day, label: (text || "Opération bancaire").slice(0, 400), amount: value });
  }
  return lines.length ? { lines, skipped } : { lines, skipped, error: "Aucune opération lue dans ce fichier." };
}

export interface OpeningLine { code: string; label: string; debit: number; credit: number }
/** A balance générale: the last pair of debit and credit columns is the closing balance. */
export function readTrialBalance(rows: FileCell[][]): { lines: OpeningLine[]; error?: string } {
  const at = findHeader(rows, [/compte|numero|^n[°o]/, /debit|solde/]);
  if (at < 0) return { lines: [], error: "Colonnes introuvables : le fichier doit avoir un titre « Compte » et « Débit » / « Crédit », ou « Solde »." };
  // some programs write « Solde » over « Débit | Crédit »: two rows of titles
  const next = rows[at + 1] ?? [];
  const two = next.some((c) => /^(solde )?debit/.test(plain(c))) && !rows[at].some((c) => /debit/.test(plain(c)));
  const head = two ? rows[at].map((c, i) => `${plain(c)} ${plain(next[i])}`) : rows[at];
  const all = (t: RegExp) => head.flatMap((c, i) => (t.test(plain(c)) ? [i] : []));
  const code = column(head, /n.* ?compte|^compte|numero/, /^n[°o]/);
  const label = column(head, /intitule|libelle|designation|nom/);
  const [debit, credit] = [all(/debit/).at(-1) ?? -1, all(/credit/).at(-1) ?? -1];
  const single = column(head, /solde/);
  const lines: OpeningLine[] = [];
  for (const r of rows.slice(at + (two ? 2 : 1))) {
    const c = String(r[code] ?? "").replace(/\s/g, "").toUpperCase();
    if (!/^[1-5]\d/.test(c)) continue; // titles, totals, and the charges and income, which start again from zero
    const net = debit >= 0 && credit >= 0 ? (readMoney(r[debit]) ?? 0) - (readMoney(r[credit]) ?? 0) : readMoney(r[single]) ?? 0;
    if (net) lines.push({ code: c, label: String(r[label] ?? "").trim(), debit: Math.max(0, net), credit: Math.max(0, -net) });
  }
  return lines.length ? { lines } : { lines, error: "Aucun solde lu dans ce fichier." };
}

/** 4110000, 41100001 or 411ALPHA of another program → the longest account that exists here. */
export function nearestAccount(code: string, exists: (c: string) => boolean): string | null {
  const digits = /^\d+/.exec(code)?.[0] ?? "";
  for (let c = digits; c.length > 1; c = c.slice(0, -1)) if (exists(c)) return c;
  return null;
}
