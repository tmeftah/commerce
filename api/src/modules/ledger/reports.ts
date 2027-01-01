import { chartLabel, computeStatements, shiftDate, VAT_KINDS, type AccountBalance, type JournalCode, type Statements, type VatKind, computeCashFlow, isLoan, type CashDetail, type CashYear } from "@app/shared";
import { raw } from "../../db/raw";
import { db, type Tx } from "../../db/client";
import { ledgerSettings, vatKindOf, vatRateOfAccount, vatSplit } from "./settings";
import { accountLabels } from "./accounts";

/**
 * Every report reads the entries themselves. The opening balance of a year comes from its opening entry
 * (journal AN) when the year before is closed; until then, from the entries before it, the result of the
 * unclosed years being shown on the account of the result.
 */
export interface TrialRow extends AccountBalance {
  partyKind: "customer" | "supplier" | null;
  partyId: number | null;
  partyName: string | null;
  /** Signed, debit above zero. */
  opening: number;
  debit: number;
  credit: number;
  closing: number;
}

const yearStart = (date: string) => `${date.slice(0, 4)}-01-01`;

/** First day to add up from: the latest opening entry made by a closing, on or before the start of the year. */
function baseDate(start: string): string | null {
  return raw().get<{ d: string | null }>("select max(date) as d from ledger_entries where source_key like 'carry:%' and date <= ?", start)?.d ?? null;
}

interface Sum { account: string; partyKind: "customer" | "supplier" | null; partyId: number | null; debit: number; credit: number }
const sums = (from: string | null, to: string, more = "", byParty = true) => raw().all<Sum>(
  `select l.account, ${byParty ? "l.party_kind" : "null"} as partyKind, ${byParty ? "l.party_id" : "null"} as partyId, sum(l.debit) as debit, sum(l.credit) as credit
   from ledger_lines l join ledger_entries e on e.id = l.entry_id where e.date between ? and ? ${more} group by 1, 2, 3`, from ?? "0000", to);

const parties = () => {
  const names = new Map<string, string>();
  for (const k of ["customer", "supplier"] as const) for (const p of raw().all<{ id: number; name: string }>(`select id, name from ${k}s`)) names.set(`${k}:${p.id}`, p.name);
  return names;
};

/** Balance générale between two days of one year. `byParty`: customers and suppliers one by one (balance auxiliaire). */
export function trialBalance(from: string, to: string, byParty = false, tx: Tx = db): TrialRow[] {
  const s = ledgerSettings(tx);
  const start = yearStart(from);
  const base = baseDate(start);
  const rows = new Map<string, TrialRow>();
  const labels = accountLabels(tx);
  const names = byParty ? parties() : new Map<string, string>();
  const row = (account: string, partyKind: TrialRow["partyKind"], partyId: number | null) => {
    const k = `${account}|${partyKind ?? ""}|${partyId ?? ""}`;
    return rows.get(k) ?? rows.set(k, { account, label: labels.get(account) ?? chartLabel(account), partyKind, partyId, partyName: partyId ? names.get(`${partyKind}:${partyId}`) ?? null : null, opening: 0, debit: 0, credit: 0, closing: 0 }).get(k)!;
  };
  // before the year: the balance sheet accounts go on, the others are the result of those years
  let result = 0;
  if (base !== start) {
    for (const x of sums(base, shiftDate(start, -1), "", byParty)) {
      const n = x.debit - x.credit;
      if (/^[67]/.test(x.account)) result += n;
      else row(x.account, x.partyKind, x.partyId).opening += n;
    }
    if (result) row(result < 0 ? s.accounts.resultProfit : s.accounts.resultLoss, null, null).opening += result;
  }
  // opening entries, and what happened in the year before `from`
  const opening = "and e.journal = 'AN'";
  for (const x of sums(start, to, opening, byParty)) row(x.account, x.partyKind, x.partyId).opening += x.debit - x.credit;
  if (from > start) for (const x of sums(start, shiftDate(from, -1), "and e.journal <> 'AN'", byParty)) row(x.account, x.partyKind, x.partyId).opening += x.debit - x.credit;
  for (const x of sums(from, to, "and e.journal <> 'AN'", byParty)) {
    const r = row(x.account, x.partyKind, x.partyId);
    r.debit += x.debit;
    r.credit += x.credit;
  }
  const out = [...rows.values()];
  for (const r of out) r.closing = r.opening + r.debit - r.credit;
  return out.filter((r) => r.opening || r.debit || r.credit).sort((a, b) => a.account.localeCompare(b.account) || (a.partyName ?? "").localeCompare(b.partyName ?? ""));
}

export interface LedgerLine {
  id: number; entryId: number; date: string; journal: JournalCode; number: string | null; piece: string | null; label: string; url: string | null; partyName: string | null;
  debit: number; credit: number; letter: string | null; balance: number; counterpart: string | null;
}

/** Grand livre of one account, or of one customer or supplier on it. */
export function accountLedger(account: string, from: string, to: string, party?: { kind: "customer" | "supplier"; id: number } | null, tx: Tx = db) {
  const opening = trialBalance(from, to, !!party, tx).find((r) => r.account === account && (!party || (r.partyKind === party.kind && r.partyId === party.id)))?.opening ?? 0;
  const names = parties();
  const rows = raw().all<Omit<LedgerLine, "balance" | "partyName"> & { partyKind: string | null; partyId: number | null }>(
    `select l.id, e.id as entryId, e.date, e.journal, e.number, e.piece, coalesce(e.label, '') as label, e.url, l.debit, l.credit, l.letter, l.party_kind as partyKind, l.party_id as partyId,
       (select group_concat(distinct x.account) from ledger_lines x where x.entry_id = e.id and x.account <> l.account) as counterpart
     from ledger_lines l join ledger_entries e on e.id = l.entry_id
     where l.account = ? and e.date between ? and ? and e.journal <> 'AN' ${party ? "and l.party_kind = ? and l.party_id = ?" : ""} order by e.date, e.id, l.position`,
    account, from, to, ...(party ? [party.kind, party.id] : []));
  let balance = opening;
  const lines: LedgerLine[] = rows.map(({ partyKind, partyId, ...r }) => ({ ...r, partyName: partyId ? names.get(`${partyKind}:${partyId}`) ?? null : null, balance: (balance += r.debit - r.credit) }));
  return { opening, lines, closing: balance };
}

/** Movements of a year up to a day, and what the entries say that the balances don't: assets bought or sold, loans. */
function cashYear(to: string, tx: Tx): CashYear {
  const from = `${to.slice(0, 4)}-01-01`;
  const rows = trialBalance(from, to, false, tx);
  const labels = new Map(rows.map((r) => [r.account, r.label]));
  // entry by entry: an asset sold or written off is not one bought, a loan moved to another account is not repaid
  const lines = raw().all<{ id: number; key: string | null; account: string; n: number }>(
    `select e.id, e.source_key as key, l.account, sum(l.debit - l.credit) as n from ledger_entries e join ledger_lines l on l.entry_id = e.id
     where e.journal <> 'AN' and e.date between ? and ? and exists (select 1 from ledger_lines x where x.entry_id = e.id and (x.account glob '2*' or x.account glob '16*' or x.account glob '501*' or x.account glob '505*'))
     group by e.id, l.account`, from, to);
  const entries = new Map<number, typeof lines>();
  for (const l of lines) (entries.get(l.id) ?? entries.set(l.id, []).get(l.id)!).push(l);
  const bought = new Map<string, number>();
  const detail: CashDetail = { bought: [], disposals: 0, transferred: 0, loansIn: 0, loansOut: 0 };
  for (const e of entries.values()) {
    const total = (t: RegExp) => e.reduce((n, l) => n + (t.test(l.account) ? l.n : 0), 0);
    const has = (t: RegExp) => e.some((l) => t.test(l.account));
    const assets = e.filter((l) => /^2/.test(l.account) && !/^2[5689]/.test(l.account));
    if (assets.length) {
      if (has(/^79/)) detail.transferred -= total(/^79/);
      else if (e[0]!.key?.startsWith("disposal:") || has(/^[67]36|^28/)) detail.disposals += total(/^[67]36/);
      else if (!has(/^[67]8|^29/)) for (const a of assets) bought.set(a.account, (bought.get(a.account) ?? 0) + a.n);
    }
    const loan = -e.reduce((n, l) => n + (isLoan(l.account) ? l.n : 0), 0);
    if (loan > 0) detail.loansIn += loan;
    else detail.loansOut -= loan;
  }
  detail.bought = [...bought].filter(([, n]) => n).map(([account, amount]) => ({ account, label: labels.get(account) ?? chartLabel(account), amount }));
  return { rows, detail };
}

/** Bilan and état de résultat at a day, beside the same ones a year before when the accounts go that far. */
export function statements(to: string, tx: Tx = db): Statements & { previousYear: string | null } {
  const at = (day: string) => trialBalance(`${day.slice(0, 4)}-01-01`, day, true, tx);
  const before = `${Number(to.slice(0, 4)) - 1}-12-31`;
  const s = ledgerSettings(tx);
  const known = !!s.startedOn && before >= s.startedOn;
  const cash = computeCashFlow(cashYear(to, tx), known ? cashYear(before, tx) : null, s.accounts.partner);
  const st = computeStatements(at(to), known ? at(before) : null);
  return { ...st, gap: st.gap || cash.gap, cash: cash.rows, previousYear: known ? before.slice(0, 4) : null };
}

export interface VatRow { account: string; label: string; rateBp: number | null; opening: number; added: number; declared: number; closing: number }
/**
 * TVA type by type and rate by rate. It is read from the accounts, so it always agrees with the balance: what was
 * there, what invoices and expenses added, what the filed declarations took away, what is left. TVA collected is
 * counted as what is owed, the others as what is recovered.
 */
export function vatReport(from: string, to: string, tx: Tx = db): { byRate: boolean; groups: { kind: VatKind; rows: VatRow[] }[] } {
  const s = ledgerSettings(tx);
  const declared = new Map(raw().all<{ account: string; n: number }>(
    `select l.account, sum(l.debit - l.credit) as n from ledger_lines l join ledger_entries e on e.id = l.entry_id
     where e.source_key like 'declaration:%' and e.journal <> 'AN' and e.date between ? and ? group by 1`, from, to).map((r) => [r.account, r.n]));
  const trial = trialBalance(from, to, false, tx);
  return {
    byRate: !!vatSplit(s),
    groups: VAT_KINDS.map((kind) => {
      const sign = kind === "vatCollected" ? -1 : 1;
      const rows = trial.filter((r) => vatKindOf(s, r.account) === kind).map((r): VatRow => {
        const taken = declared.get(r.account) ?? 0;
        const of = (n: number) => sign * n || 0;
        return { account: r.account, label: r.label, rateBp: vatRateOfAccount(s, r.account), opening: of(r.opening), added: of(r.debit - r.credit - taken), declared: of(-taken), closing: of(r.closing) };
      });
      return { kind, rows: rows.sort((a, b) => (b.rateBp ?? -1) - (a.rateBp ?? -1)) };
    }),
  };
}

/** Balance of accounts starting with a prefix, at a day of its year. `only`: that very account. */
export const balanceOf = (prefix: string, to: string, tx: Tx = db, only = false) =>
  trialBalance(`${to.slice(0, 4)}-01-01`, to, false, tx).filter((r) => (only ? r.account === prefix : r.account.startsWith(prefix))).reduce((n, r) => n + r.closing, 0);
