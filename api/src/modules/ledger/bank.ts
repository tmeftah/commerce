import { eq } from "drizzle-orm";
import { bankRuleKey, BP, formatAmount, formatRate, guessBankLine, normalizeSearch, roundHalfUp, shiftDate } from "@app/shared";
import { db, type Tx } from "../../db/client";
import { raw } from "../../db/raw";
import { conflict, notFound, validationError } from "../../lib/errors";
import { frDate } from "../../lib/http";
import type { AuthUser } from "../types";
import { instrumentAction, paymentSettings } from "../payments/service";
import { accountLabels } from "./accounts";
import { createEntry, setRule } from "./entries";
import { balanceOf } from "./reports";
import { ledgerBankLines, ledgerEntries } from "./schema";
import { assertAccounts, bankAccount, ensureVatAccounts, firstOpenDay, ledgerSettings, vatAccount } from "./settings";
import { forgetSync, syncLedger } from "./sync";

/**
 * Bank reconciliation: each line of the statement meets the entries that say the same thing. What is certain
 * is matched on its own; the rest comes with a proposal, and the application remembers what was answered.
 */
interface BankLine { id: number; account: string; date: string; label: string; amount: number; ignored: string | null }
/** An entry on the bank account that no statement line has confirmed. */
interface OpenEntry { id: number; date: string; label: string; piece: string | null; amount: number; key: string | null; instrument: string | null; name: string | null; depositId: number | null; deposit: string | null }

export type Proposal =
  | { kind: "entries"; sure: boolean; ids: number[]; text: string }
  /** Cheques and traites the bank has cashed or debited, still waiting in the portfolio. */
  | { kind: "instruments"; ids: number[]; text: string }
  | { kind: "account"; account: string; accountLabel: string; vatBp: number; text: string; learned: boolean };

const LINKED = "(select coalesce(sum(x.debit - x.credit), 0) from ledger_entries y join ledger_lines x on x.entry_id = y.id where y.bank_line_id = b.id and x.account = b.account)";
/** Still to settle: not set aside, and what is linked does not add up to it (nothing linked, or an entry that changed since). */
const openLines = (account: string) => raw().all<BankLine>(`select b.id, b.account, b.date, b.label, b.amount, b.ignored from ledger_bank_lines b where b.account = ? and b.ignored is null and ${LINKED} <> b.amount order by b.date, b.id`, account);

const openEntries = (account: string) => raw().all<OpenEntry>(
  `select e.id, e.date, e.label, e.piece, sum(l.debit - l.credit) as amount, e.source_key as key, p.instrument_number as instrument, coalesce(c.name, s.name) as name, p.deposit_id as depositId, d.number as deposit
   from ledger_entries e join ledger_lines l on l.entry_id = e.id
     left join payments p on (e.source_key = 'payment:' || p.id or e.source_key = 'paid:' || p.id or e.source_key = 'rejected:' || p.id)
     left join customers c on c.id = p.customer_id left join suppliers s on s.id = p.supplier_id left join payment_deposits d on d.id = p.deposit_id
   where l.account = ? and e.bank_line_id is null and e.journal <> 'AN' group by e.id having amount <> 0 order by e.date, e.id`, account);

const days = (a: string, b: string) => Math.round((Date.parse(a) - Date.parse(b)) / 86_400_000);
const words = (s: string | null) => normalizeSearch(s ?? "").split(/[^a-z0-9]+/).filter((w) => w.length > 3 && !/^(societe|sarl|suarl|cheque|virement|facture)$/.test(w));
/** The cheque number or the name of the party is written on the statement. */
const named = (line: BankLine, e: { instrument: string | null; name: string | null }) => {
  const text = normalizeSearch(line.label);
  const digits = (e.instrument ?? "").replace(/\D/g, "").replace(/^0+/, "");
  return (digits.length > 3 && text.replace(/\D+/g, " ").split(" ").some((n) => n.replace(/^0+/, "") === digits)) || words(e.name).some((w) => text.includes(w));
};
// the bank is late more often than early, and a supplier may keep a cheque for weeks
const near = (line: BankLine, e: OpenEntry) => { const d = days(line.date, e.date); return d >= -5 && d <= 60; };

function entryProposal(line: BankLine, open: OpenEntry[]): Extract<Proposal, { kind: "entries" }> | null {
  const same = open.filter((e) => e.amount === line.amount && near(line, e)).sort((a, b) => Number(named(line, b)) - Number(named(line, a)) || Math.abs(days(line.date, a.date)) - Math.abs(days(line.date, b.date)));
  if (same.length) {
    const [first, second] = same;
    const sure = !second ? Math.abs(days(line.date, first.date)) <= 7 || named(line, first) : named(line, first) && !named(line, second);
    return { kind: "entries", sure, ids: [first.id], text: `${first.label} du ${frDate(first.date)}` };
  }
  // one credit for a whole deposit slip
  const slips = new Map<number, OpenEntry[]>();
  for (const e of open) if (e.depositId && e.key?.startsWith("paid:")) slips.set(e.depositId, [...(slips.get(e.depositId) ?? []), e]);
  for (const list of slips.values()) {
    if (list.length > 1 && near(line, list[0]) && list.reduce((n, e) => n + e.amount, 0) === line.amount) return { kind: "entries", sure: true, ids: list.map((e) => e.id), text: `Remise ${list[0].deposit} : ${list.length} effets` };
  }
  return null;
}

interface Waiting { id: number; number: string; name: string; instrument: string | null; amount: number; date: string; dueDate: string | null; depositId: number | null; deposit: string | null; direction: "in" | "out"; bank: string | null }
const waitingInstruments = () => raw().all<Waiting>(
  `select p.id, p.number, coalesce(c.name, s.name) as name, p.instrument_number as instrument, p.amount, p.date, p.due_date as dueDate, p.deposit_id as depositId, d.number as deposit, p.direction, case when p.direction = 'in' then d.bank else p.bank end as bank
   from payments p left join customers c on c.id = p.customer_id left join suppliers s on s.id = p.supplier_id left join payment_deposits d on d.id = p.deposit_id
   where p.status = 'validated' and p.method in ('check', 'draft') and p.instrument_status in ('pending', 'deposited')`);

function instrumentProposal(line: BankLine, waiting: Waiting[], s: ReturnType<typeof ledgerSettings>): Extract<Proposal, { kind: "instruments" }> | null {
  const direction = line.amount > 0 ? "in" : "out";
  const list = waiting.filter((w) => w.direction === direction && w.date <= shiftDate(line.date, 3) && (!w.bank || bankAccount(s, w.bank) === line.account));
  const single = list.filter((w) => w.amount === Math.abs(line.amount)).sort((a, b) => Number(named(line, b)) - Number(named(line, a)) || Number(!!b.depositId) - Number(!!a.depositId));
  if (single.length) return { kind: "instruments", ids: [single[0].id], text: `${single[0].instrument ? `Chèque ou traite n° ${single[0].instrument}` : single[0].number} de ${single[0].name}` };
  const slips = new Map<number, Waiting[]>();
  for (const w of list) if (w.depositId) slips.set(w.depositId, [...(slips.get(w.depositId) ?? []), w]);
  for (const g of slips.values()) if (g.reduce((n, w) => n + w.amount, 0) === line.amount) return { kind: "instruments", ids: g.map((w) => w.id), text: `Remise ${g[0].deposit} : ${g.length} effets` };
  return null;
}

/** The state of one bank account: what the statement says, what the books say, and what is between them. */
export function bankView(account: string, tx: Tx = db) {
  assertAccounts([account], tx);
  syncLedger(tx);
  const s = ledgerSettings(tx);
  const labels = accountLabels(tx);
  const rules = new Map(raw().all<{ key: string; account: string }>("select key, account from ledger_rules where kind = 'bank'").map((r) => [r.key, r.account]));
  const [lines, open, waiting] = [openLines(account), openEntries(account), waitingInstruments()];
  const todo = lines.map((line) => {
    let proposal: Proposal | null = entryProposal(line, open) ?? instrumentProposal(line, waiting, s);
    if (!proposal) {
      const learned = rules.get(bankRuleKey(line.label));
      const guess = guessBankLine(line.label, line.amount, line.date);
      const to = learned ?? guess?.account;
      if (to && labels.has(to)) proposal = { kind: "account", account: to, accountLabel: labels.get(to)!, vatBp: guess?.vatBp && (!learned || learned === guess.account) ? guess.vatBp : 0, text: learned ? "Comme la dernière fois" : guess!.why, learned: !!learned };
    }
    return { ...line, proposal };
  });
  const last = raw().get<{ d: string | null; first: string | null; n: number }>("select max(date) as d, min(date) as first, count(*) as n from ledger_bank_lines where account = ?", account)!;
  const until = last.d ?? new Date().toLocaleDateString("sv-SE");
  const book = balanceOf(account, until, tx, true);
  // before the first statement imported, nothing could be matched: those entries are not "missing"
  const unseen = open.filter((e) => last.first && e.date >= last.first && e.date <= until);
  return {
    account, label: labels.get(account)!, imported: last.n, from: last.first, until: last.d, book,
    /** What the bank should show that day if everything is right. */
    expected: book - unseen.reduce((n, e) => n + e.amount, 0) + lines.reduce((n, l) => n + l.amount, 0),
    todo, unseen: unseen.map(({ id, date, label, piece, amount }) => ({ id, date, label, piece, amount })),
    done: raw().all<BankLine & { entries: string | null; entryIds: string | null }>(
      `select b.id, b.account, b.date, b.label, b.amount, b.ignored, (select group_concat(e.label, ' · ') from ledger_entries e where e.bank_line_id = b.id) as entries
       from ledger_bank_lines b where b.account = ? and (b.ignored is not null or ${LINKED} = b.amount) order by b.date desc, b.id desc limit 200`, account),
  };
}

export const bankAccounts = (tx: Tx = db) => {
  const s = ledgerSettings(tx);
  const labels = accountLabels(tx);
  const used = raw().all<{ account: string }>("select distinct account from ledger_lines where account like '532%' union select distinct account from ledger_bank_lines").map((r) => r.account);
  return [...new Set([s.accounts.bank, ...Object.values(s.banks), ...used])].map((code) => ({ code, label: labels.get(code) ?? code, todo: openLines(code).length }));
};

/* ───────────────────────────── import and answers ───────────────────────────── */

export function importStatement(account: string, rows: { date: string; label: string; amount: number }[], tx: Tx = db) {
  assertAccounts([account], tx);
  if (!account.startsWith("53")) throw validationError({ account: "Choisissez un compte de banque." });
  // two identical lines the same day are two operations: they are told apart by their rank
  const rank = new Map<string, number>();
  let added = 0;
  for (const r of rows) {
    if (!r.amount) continue;
    const k = `${r.date}|${normalizeSearch(r.label)}|${r.amount}`;
    const n = (rank.get(k) ?? 0) + 1;
    rank.set(k, n);
    added += tx.insert(ledgerBankLines).values({ account, date: r.date, label: r.label, amount: r.amount, fingerprint: `${k}|${n}` }).onConflictDoNothing().run().changes;
  }
  syncLedger(tx);
  return { added, known: rows.length - added, matched: matchSure(account, tx) };
}

/** Matches what leaves no doubt. Two lines wanting the same entry: the first by date has it. */
export function matchSure(account: string, tx: Tx = db): number {
  let open = openEntries(account);
  let n = 0;
  for (const line of openLines(account)) {
    const p = entryProposal(line, open);
    if (!p?.sure) continue;
    link(line.id, p.ids, tx);
    open = open.filter((e) => !p.ids.includes(e.id));
    n++;
  }
  return n;
}

function lineRow(id: number, tx: Tx) {
  const l = tx.select().from(ledgerBankLines).where(eq(ledgerBankLines.id, id)).get();
  if (!l) throw notFound("Ligne du relevé introuvable.");
  return l;
}
function link(lineId: number, entryIds: number[], tx: Tx) {
  release(lineId, tx);
  for (const id of entryIds) tx.update(ledgerEntries).set({ bankLineId: lineId }).where(eq(ledgerEntries.id, id)).run();
}
export function release(lineId: number, tx: Tx = db) {
  lineRow(lineId, tx);
  tx.update(ledgerEntries).set({ bankLineId: null }).where(eq(ledgerEntries.bankLineId, lineId)).run();
  tx.update(ledgerBankLines).set({ ignored: null }).where(eq(ledgerBankLines.id, lineId)).run();
}

export function matchLine(lineId: number, entryIds: number[], tx: Tx = db) {
  const line = lineRow(lineId, tx);
  const open = new Map(openEntries(line.account).map((e) => [e.id, e]));
  if (!entryIds.length || entryIds.some((id) => !open.has(id))) throw conflict("Une de ces écritures est déjà rapprochée, ou n'est pas sur ce compte.");
  const total = entryIds.reduce((n, id) => n + open.get(id)!.amount, 0);
  if (total !== line.amount) throw conflict(`Ces écritures font ${formatAmount(total)} DT, la ligne du relevé ${formatAmount(line.amount)} DT.`);
  link(lineId, entryIds, tx);
}

/** The bank has cashed or debited these cheques: says so in the portfolio, then matches. */
export function settleInstruments(lineId: number, ids: number[], user: AuthUser, tx: Tx = db) {
  const line = lineRow(lineId, tx);
  // still in the drawer, and cashed by a bank that is not the main one: the slip says which
  const s = ledgerSettings(tx);
  const name = paymentSettings(tx).banks.find((b) => bankAccount(s, b) === line.account);
  if (name && line.account !== s.accounts.bank) {
    const loose = raw().all<{ id: number }>(`select id from payments where id in (${ids.map(() => "?").join(", ")}) and direction = 'in' and instrument_status = 'pending'`, ...ids).map((r) => r.id);
    if (loose.length) instrumentAction(tx, loose, "deposit", { date: line.date, bank: name }, user.id);
  }
  instrumentAction(tx, ids, "paid", { date: line.date }, user.id);
  forgetSync();
  syncLedger(tx);
  // a cheque we signed is on the bank account since its date, a traite since it was debited
  const keys = ids.flatMap((id) => [`paid:${id}`, `payment:${id}`]);
  const entries = openEntries(line.account).filter((e) => e.key && keys.includes(e.key));
  matchLine(lineId, entries.map((e) => e.id), tx);
}

/** Makes the entry of a line the books did not know: bank charges, a bill paid by direct debit… */
export function bookLine(lineId: number, input: { account: string; vatBp: number; label: string | null; remember: boolean }, user: AuthUser, tx: Tx = db): number {
  const line = lineRow(lineId, tx);
  if (!openLines(line.account).some((l) => l.id === lineId)) throw conflict("Cette ligne du relevé est déjà traitée : défaites-la d'abord.");
  const s = ensureVatAccounts(tx);
  // the month is validated: the bank keeps its date, the books take the first open day
  const date = line.date < firstOpenDay(s) ? firstOpenDay(s) : line.date;
  const late = date === line.date ? "" : ` (du ${frDate(line.date)}, enregistré après validation)`;
  const A = s.accounts;
  if (input.account === A.customers || input.account === A.suppliers) throw conflict("Un règlement de client ou de fournisseur se saisit dans « Règlements » : son écriture se fait toute seule, puis se rapproche ici.");
  if (input.account === line.account) throw validationError({ account: "C'est le compte de cette banque : choisissez l'autre compte." });
  const amount = Math.abs(line.amount);
  const net = roundHalfUp((amount * BP) / (BP + input.vatBp));
  const out = line.amount < 0;
  const side = (account: string, n: number, debit: boolean, label: string | null = null) => ({ account, partyKind: null, partyId: null, label, debit: debit ? n : 0, credit: debit ? 0 : n });
  const kind = out ? "vatDeductible" : "vatCollected";
  const vat = vatAccount(s, kind, input.vatBp, date);
  const id = createEntry({
    journal: "BQ", date, label: `${input.label ?? line.label}${late}`, piece: null,
    lines: [side(input.account, net, out), side(vat, amount - net, out, vat === A[kind] ? null : `TVA ${formatRate(input.vatBp)}`), side(line.account, amount, !out)],
  }, user, tx, { bankLineId: lineId });
  if (input.remember) setRule("bank", bankRuleKey(line.label), input.account, tx);
  return id;
}

export function ignoreLine(lineId: number, reason: string, tx: Tx = db) {
  release(lineId, tx);
  tx.update(ledgerBankLines).set({ ignored: reason }).where(eq(ledgerBankLines.id, lineId)).run();
}
export function deleteLine(lineId: number, tx: Tx = db) {
  release(lineId, tx);
  tx.delete(ledgerBankLines).where(eq(ledgerBankLines.id, lineId)).run();
}
