import { eq, inArray } from "drizzle-orm";
import { chartLabel, DEFAULT_LEDGER_ACCOUNTS, journalFor, JOURNALS, formatRate, LEDGER_CHART, normalizeSearch, proposeVatAccounts, shiftDate, splitRates, VAT_KIND_LABELS, VAT_KINDS, vatAccountOf, vatRateOf, type JournalCode, type LedgerRole, type OwnJournal, type VatAccounts, type VatKind, type VatSplit } from "@app/shared";
import { getSetting, setSetting } from "../../core/services";
import { db, type Tx } from "../../db/client";
import { raw } from "../../db/raw";
import { conflict, validationError } from "../../lib/errors";
import { frDate, localToday } from "../../lib/http";
import { paymentSettings } from "../payments/service";
import { ledgerAccounts, ledgerYears } from "./schema";

export interface LedgerSettings {
  /** First day kept here: always the first of a January. Null: the accounts are not started. */
  startedOn: string | null;
  /** Entries up to this day are validated: numbered, and never changed. */
  lockedUntil: string | null;
  /** Account each kind of amount goes to. */
  accounts: Record<LedgerRole, string>;
  /** Account of each bank of « Paramètres → Banques ». */
  banks: Record<string, string>;
  /** When the TVA has one account per rate. `to` null: still the case. Validated months keep what they had. */
  vatPeriods: { from: string; to: string | null }[];
  vatAccounts: VatAccounts;
  /** Accounts replaced after entries on them were validated, oldest first. */
  moves: { from: string; to: string }[];
  /** A new company: nothing to take over on the first day. */
  noOpening: boolean;
  /** Journals the company added, after those of everyone. */
  journals: OwnJournal[];
}
const DEFAULTS: LedgerSettings = { startedOn: null, lockedUntil: null, accounts: DEFAULT_LEDGER_ACCOUNTS, banks: {}, vatPeriods: [], vatAccounts: { vatCollected: {}, vatDeductible: {}, vatAssets: {} }, moves: [], noOpening: false, journals: [] };

export function ledgerSettings(tx: Tx = db): LedgerSettings {
  const s = getSetting<LedgerSettings>("ledger", DEFAULTS, tx);
  return { ...s, accounts: { ...DEFAULT_LEDGER_ACCOUNTS, ...s.accounts } };
}
export const saveLedgerSettings = (patch: Partial<LedgerSettings>, tx: Tx = db) => setSetting("ledger", { ...ledgerSettings(tx), ...patch }, tx);

export function startedOn(tx: Tx = db): string {
  const { startedOn } = ledgerSettings(tx);
  if (!startedOn) throw conflict("La comptabilité n'est pas encore démarrée : ouvrez « Comptabilité → Accueil comptable ».");
  return startedOn;
}

/** Saves the journals of the company. Open entries follow; numbered ones keep theirs, so a journal that has some stays. */
export function saveJournals(journals: OwnJournal[], tx: Tx = db) {
  const s = ledgerSettings(tx);
  const errors: Record<string, string> = {};
  journals.forEach((j, i) => {
    if (j.code in JOURNALS) errors[`journals.${i}.code`] = `${j.code} existe déjà : ${(JOURNALS as Record<string, string>)[j.code]}.`;
    else if (journals.findIndex((x) => x.code === j.code) !== i) errors[`journals.${i}.code`] = `Deux journaux ont le code ${j.code}.`;
    if (j.account && !/^5[34]/.test(j.account)) errors[`journals.${i}.account`] = "Choisissez une banque ou une caisse.";
    else if (j.account && journals.findIndex((x) => x.account === j.account) !== i) errors[`journals.${i}.account`] = "Cette banque a déjà son journal.";
  });
  if (Object.keys(errors).length) throw validationError(errors);
  assertAccounts(journals.flatMap((j) => j.account ?? []), tx);
  for (const old of s.journals) {
    if (journals.some((j) => j.code === old.code)) continue;
    const typed = raw().get("select 1 from ledger_entries where journal = ? and (number is not null or (hash is null and ? is null))", old.code, old.account);
    if (typed) throw conflict(`Le journal ${old.code} a des écritures : gardez-le, ou changez seulement son nom.`);
    raw().run("update ledger_models set journal = 'OD' where journal = ?", old.code);
  }
  // typed entries of a bank: back to the common journal, then to the new one. The automatic ones are written again by the sync
  const open = "number is null and hash is null and journal <> 'AN'";
  for (const old of s.journals) if (old.account) raw().run(`update ledger_entries set journal = ? where journal = ? and ${open}`, old.account.startsWith("54") ? "CA" : "BQ", old.code);
  for (const e of raw().all<{ id: number; journal: JournalCode; accounts: string }>(`select e.id, e.journal, group_concat(l.account) as accounts from ledger_entries e join ledger_lines l on l.entry_id = e.id where ${open} and e.journal in ('BQ', 'CA') group by e.id`)) {
    const to = journalFor(journals, e.journal, e.accounts.split(","));
    if (to !== e.journal) raw().run("update ledger_entries set journal = ? where id = ?", to, e.id);
  }
  saveLedgerSettings({ journals }, tx);
}

/** The exercise at work: the oldest one that is not closed. */
export function workYear(tx: Tx = db): string {
  const closed = new Set(closedYears(tx).map((c) => c.year));
  const now = localToday().slice(0, 4);
  let y = startedOn(tx).slice(0, 4);
  while (closed.has(y) && y < now) y = String(Number(y) + 1);
  return y;
}
export const openingDone = (tx: Tx = db) => ledgerSettings(tx).noOpening || !!raw().get("select 1 from ledger_entries where source_key = 'opening'");

/** Refuses what would change a validated month, or fall before the first day kept here. */
export function assertOpenEntryDate(date: string, tx: Tx = db) {
  const s = ledgerSettings(tx);
  if (date < startedOn(tx)) throw validationError({ date: `La comptabilité commence le ${frDate(s.startedOn!)}.` });
  if (s.lockedUntil && date <= s.lockedUntil) throw conflict(`Les écritures sont validées jusqu'au ${frDate(s.lockedUntil)} : choisissez une date plus récente.`);
}

export const accountExists = (code: string, tx: Tx = db) => !!tx.select({ code: ledgerAccounts.code }).from(ledgerAccounts).where(eq(ledgerAccounts.code, code)).get();

export function assertAccounts(codes: string[], tx: Tx = db) {
  const wanted = [...new Set(codes)];
  const known = new Set(tx.select({ code: ledgerAccounts.code }).from(ledgerAccounts).where(inArray(ledgerAccounts.code, wanted)).all().map((a) => a.code));
  const missing = wanted.filter((c) => !known.has(c));
  if (missing.length) throw validationError({ account: `Compte inconnu : ${missing.join(", ")}.` });
}

/** The nomenclature, once per database; accounts added by a later version come in too. */
export function seedChart(tx: Tx = db) {
  tx.insert(ledgerAccounts).values(LEDGER_CHART.map(([code, label]) => ({ code, label }))).onConflictDoNothing().run();
}

/** The account that took over from this one, or itself. */
export const currentAccount = (s: LedgerSettings, code: string) => s.moves.reduce((c, m) => (m.from === c ? m.to : c), code);

const key = (name: string) => normalizeSearch(name).trim();

/** A bank of the settings that has no account yet gets one: 53211, 53212… */
export function ensureBankAccounts(tx: Tx): LedgerSettings {
  const s = ledgerSettings(tx);
  const missing = paymentSettings(tx).banks.filter((b) => b.trim() && !s.banks[key(b)]);
  if (!missing.length) return s;
  const banks = { ...s.banks };
  for (const name of missing) {
    let n = 1;
    while (accountExists(`5321${n}`, tx)) n++;
    const code = `5321${n}`;
    tx.insert(ledgerAccounts).values({ code, label: /^banque\b/i.test(name.trim()) ? name.trim() : `Banque ${name.trim()}`, isCustom: true }).run();
    banks[key(name)] = code;
  }
  // with a single bank to choose from, that is where the money goes
  const accounts = s.accounts.bank === DEFAULT_LEDGER_ACCOUNTS.bank && !Object.keys(s.banks).length ? { ...s.accounts, bank: banks[key(missing[0])] } : s.accounts;
  saveLedgerSettings({ banks, accounts }, tx);
  return ledgerSettings(tx);
}

export const bankAccount = (s: LedgerSettings, name: string | null | undefined) => (name ? s.banks[key(name)] : undefined) ?? s.accounts.bank;

/* ───────────────────────────── TVA by rate ───────────────────────────── */

export const firstOpenDay = (s: LedgerSettings) => (s.lockedUntil ? shiftDate(s.lockedUntil, 1) : "2000-01-01");

/** The split in force for what is entered now. */
export function vatSplit(s: LedgerSettings): VatSplit | null {
  const p = s.vatPeriods.find((x) => !x.to);
  return p ? { from: p.from, accounts: s.vatAccounts } : null;
}
/** Account of the TVA of a document, by its own date: a month validated before the split keeps the single account. */
export function vatAccount(s: LedgerSettings, kind: VatKind, rateBp: number | null, date: string): string {
  const p = s.vatPeriods.find((x) => date >= x.from && (!x.to || date <= x.to));
  return vatAccountOf(s.accounts, p && { from: p.from, accounts: s.vatAccounts }, kind, rateBp, date);
}

const TAX_ROLES: LedgerRole[] = [...VAT_KINDS, "vatDue", "vatCredit", "vatAdjust", "fodecCollected", "stampCollected"];
/** Which type of TVA an account belongs to, whatever its rate. */
export function vatKindOf(s: LedgerSettings, code: string): VatKind | null {
  const role = TAX_ROLES.filter((r) => code.startsWith(s.accounts[r])).sort((a, b) => s.accounts[b].length - s.accounts[a].length)[0];
  return VAT_KINDS.find((k) => k === role) ?? null;
}
export const vatRateOfAccount = (s: LedgerSettings, code: string): number | null => {
  for (const k of VAT_KINDS) for (const [rate, c] of Object.entries(s.vatAccounts[k])) if (c === code) return Number(rate);
  return null;
};

/** The accounts by rate as they are, or as they would be. */
export function proposedVatAccounts(s: LedgerSettings, tx: Tx = db): VatAccounts {
  const rates = raw().all<{ r: number }>(
    `select rate_bp as r from tax_rates where is_active = 1
     union select json_extract(g.value, '$.rateBp') from sales_documents d, json_each(d.tax_groups) g where d.status = 'validated'
     union select json_extract(g.value, '$.rateBp') from purchase_documents d, json_each(d.tax_groups) g where d.status = 'validated'`).map((x) => x.r);
  const roles = new Set(Object.values(s.accounts));
  return proposeVatAccounts(s.accounts, rates, s.vatAccounts, (code) => roles.has(code) || accountExists(code, tx));
}

/** Every rate in use has its account, a rate that appears later included. */
export function ensureVatAccounts(tx: Tx): LedgerSettings {
  const s = ledgerSettings(tx);
  if (!s.vatPeriods.length) return s;
  const vatAccounts = proposedVatAccounts(s, tx);
  for (const k of VAT_KINDS) for (const [rate, code] of Object.entries(vatAccounts[k])) {
    if (!accountExists(code, tx)) tx.insert(ledgerAccounts).values({ code, label: `${VAT_KIND_LABELS[k]} ${formatRate(Number(rate))}`, isCustom: true }).run();
  }
  if (JSON.stringify(vatAccounts) !== JSON.stringify(s.vatAccounts)) saveLedgerSettings({ vatAccounts }, tx);
  return ledgerSettings(tx);
}

/** Validated months keep what they had; every open one follows the choice of today, a month opened again included. */
function periodsOf(s: LedgerSettings, on: boolean): LedgerSettings["vatPeriods"] {
  const first = firstOpenDay(s);
  const kept = s.vatPeriods.filter((p) => p.from < first).map((p) => ({ from: p.from, to: p.to && p.to < first ? p.to : s.lockedUntil }));
  const last = kept.at(-1);
  // the same stretch goes on
  if (on && last && last.to === s.lockedUntil) return [...kept.slice(0, -1), { from: last.from, to: null }];
  return on ? [...kept, { from: first, to: null }] : kept;
}

/**
 * Turns the split on or off and changes its numbers, for the months still open. The entries of documents follow by
 * themselves; those typed here are moved when their rate is known or can be told from their amounts.
 */
export function saveVatSplit(input: { on: boolean; accounts: VatAccounts }, before: LedgerSettings, tx: Tx = db, reopened = false) {
  let s = ledgerSettings(tx);
  const first = firstOpenDay(s);
  const was = !!vatSplit(before);
  const vatPeriods = periodsOf(s, input.on);
  const old = proposedVatAccounts(before, tx);
  const seen = new Map<string, string>();
  const roles = new Set(Object.values(s.accounts));
  for (const k of VAT_KINDS) for (const [rate, code] of Object.entries(input.accounts[k])) {
    const field = `vatAccounts.${k}.${rate}`;
    if (!old[k][rate]) throw validationError({ [field]: "Ce taux n'est pas utilisé." });
    // the account of the type was changed along with it: the numbers follow
    if (code === old[k][rate] && !code.startsWith(s.accounts[k])) continue;
    if (!code.startsWith(s.accounts[k]) || code === s.accounts[k]) throw validationError({ [field]: `Commencez par ${s.accounts[k]}, puis au moins un chiffre.` });
    if (seen.has(code) || roles.has(code)) throw validationError({ [field]: `Le compte ${code} sert déjà à autre chose.` });
    seen.set(code, k);
  }
  saveLedgerSettings({ vatPeriods, vatAccounts: input.accounts }, tx);
  // off and never used: the numbers stay a proposal
  s = ensureVatAccounts(tx);

  const split = vatSplit(s);
  if (!was && !split && !reopened) return;
  const rates = split ? splitRates(split) : [];
  const lines = raw().all<{ id: number; entryId: number; account: string; label: string | null; amount: number; date: string; net: number }>(
    `select l.id, l.entry_id as entryId, l.account, l.label, abs(l.debit - l.credit) as amount, e.date,
       (select coalesce(sum(abs(x.debit - x.credit)), 0) from ledger_lines x where x.entry_id = e.id and substr(x.account, 1, 1) in ('2', '6', '7')) as net
     from ledger_lines l join ledger_entries e on e.id = l.entry_id where e.source_key is null and e.number is null and e.date >= ?`, first);
  const taxes = new Map<number, number>();
  for (const l of lines) if (vatKindOf(before, l.account)) taxes.set(l.entryId, (taxes.get(l.entryId) ?? 0) + 1);
  for (const l of lines) {
    const kind = vatKindOf(before, l.account);
    if (!kind) continue;
    const known = was || reopened ? vatRateOfAccount(before, l.account) : null;
    const rate = known ?? (split && (!was || reopened) && l.account === before.accounts[kind] && taxes.get(l.entryId) === 1 ? vatRateOf(l.net, l.amount, rates) : null);
    if (!rate) continue;
    const account = vatAccount(s, kind, rate, l.date);
    if (account === l.account) continue;
    const own = `TVA ${formatRate(rate)}`;
    const label = account === s.accounts[kind] ? (l.label === own ? null : l.label) : l.label ?? own;
    raw().run("update ledger_lines set account = ?, label = ? where id = ?", account, label, l.id);
    raw().run("update ledger_entries set updated_at = ? where id = ?", Date.now(), l.entryId);
  }
}

export const closedYears = (tx: Tx = db) => tx.select().from(ledgerYears).orderBy(ledgerYears.year).all();
export { chartLabel };
