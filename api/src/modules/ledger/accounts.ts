import { eq } from "drizzle-orm";
import { db, type Tx } from "../../db/client";
import { raw } from "../../db/raw";
import { conflict, notFound, validationError } from "../../lib/errors";
import { ledgerAccounts } from "./schema";
import { ledgerSettings, saveLedgerSettings, vatRateOfAccount, vatSplit } from "./settings";

export const accountLabels = (tx: Tx = db) => new Map(tx.select({ code: ledgerAccounts.code, label: ledgerAccounts.label }).from(ledgerAccounts).all().map((a) => [a.code, a.label]));

export const listAccounts = (tx: Tx = db) => {
  const used = new Set(raw().all<{ account: string }>("select distinct account from ledger_lines").map((r) => r.account));
  return tx.select({ code: ledgerAccounts.code, label: ledgerAccounts.label, isCustom: ledgerAccounts.isCustom }).from(ledgerAccounts).orderBy(ledgerAccounts.code).all().map((a) => ({ ...a, used: used.has(a.code) }));
};

export function createAccount(code: string, label: string, tx: Tx = db) {
  if (tx.select().from(ledgerAccounts).where(eq(ledgerAccounts.code, code)).get()) throw validationError({ code: "Ce compte existe déjà." });
  tx.insert(ledgerAccounts).values({ code, label, isCustom: true }).run();
}
const accountOf = (code: string, tx: Tx) => {
  const a = tx.select().from(ledgerAccounts).where(eq(ledgerAccounts.code, code)).get();
  if (!a) throw notFound("Compte introuvable.");
  return a;
};
export function renameAccount(code: string, label: string, tx: Tx = db) {
  accountOf(code, tx);
  tx.update(ledgerAccounts).set({ label }).where(eq(ledgerAccounts.code, code)).run();
}
export function deleteAccount(code: string, tx: Tx = db) {
  const a = accountOf(code, tx);
  if (!a.isCustom) throw conflict("Ce compte fait partie du plan comptable : il ne se supprime pas.");
  const s = ledgerSettings(tx);
  if (Object.values(s.accounts).includes(code) || (vatSplit(s) && vatRateOfAccount(s, code))) throw conflict("Ce compte sert aux écritures automatiques : choisissez-en un autre dans les paramètres d'abord.");
  const journal = s.journals.find((j) => j.account === code);
  if (journal) throw conflict(`Ce compte a son journal (${journal.code}) : retirez-le dans les paramètres d'abord.`);
  if (raw().get("select 1 from ledger_lines where account = ? union select 1 from ledger_rules where account = ? union select 1 from ledger_assets where account = ? union select 1 from ledger_bank_lines where account = ? limit 1", code, code, code, code)) {
    throw conflict("Ce compte a déjà servi : il ne peut plus être supprimé.");
  }
  if (Object.values(s.banks).includes(code)) saveLedgerSettings({ banks: Object.fromEntries(Object.entries(s.banks).filter(([, c]) => c !== code)) }, tx);
  tx.delete(ledgerAccounts).where(eq(ledgerAccounts.code, code)).run();
}
