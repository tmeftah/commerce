import { eq, inArray } from "drizzle-orm";
import { chartLabel, DEFAULT_LEDGER_ACCOUNTS, LEDGER_CHART, normalizeSearch, type LedgerRole } from "@app/shared";
import { getSetting, setSetting } from "../../core/services";
import { db, type Tx } from "../../db/client";
import { conflict, validationError } from "../../lib/errors";
import { frDate } from "../../lib/http";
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
}
const DEFAULTS: LedgerSettings = { startedOn: null, lockedUntil: null, accounts: DEFAULT_LEDGER_ACCOUNTS, banks: {} };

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

export const closedYears = (tx: Tx = db) => tx.select().from(ledgerYears).orderBy(ledgerYears.year).all();
export { chartLabel };
