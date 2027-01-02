import { eq } from "drizzle-orm";
import { bankRuleKey, formatAmount, formatRate, guessBankLine, normalizeSearch, shiftDate, splitRates, vatRateOf, vatWithin, type PartyKind } from "@app/shared";
import { db, type Tx } from "../../db/client";
import { raw } from "../../db/raw";
import { conflict, notFound, validationError } from "../../lib/errors";
import { frDate } from "../../lib/http";
import type { AuthUser } from "../types";
import { instrumentAction, openDocuments, paymentSettings, writePayment } from "../payments/service";
import { accountLabels } from "./accounts";
import { createEntry, setRule } from "./entries";
import { balanceOf } from "./reports";
import { ledgerBankLines, ledgerEntries } from "./schema";
import { assertAccounts, bankAccount, ensureVatAccounts, firstOpenDay, ledgerSettings, vatAccount, vatSplit } from "./settings";
import { forgetSync, syncLedger } from "./sync";

/**
 * Bank reconciliation: each line of the statement meets the entries that say the same thing. What is certain
 * is matched on its own; the rest comes with a proposal, and the application remembers what was answered.
 */
interface BankLine { id: number; account: string; date: string; label: string; amount: number; ignored: string | null }
/** An entry on the bank account that no statement line has confirmed. */
interface OpenEntry { id: number; date: string; label: string; piece: string | null; amount: number; key: string | null; instrument: string | null; name: string | null; depositId: number | null; deposit: string | null }

export type Proposal =
  /** `named`: the statement names the same cheque or party. False: only the amount is the same. */
  | { kind: "entries"; sure: boolean; named: boolean; ids: number[]; text: string }
  /** Cheques and traites the bank has cashed or debited, still waiting in the portfolio. */
  | { kind: "instruments"; ids: number[]; text: string }
  /** `ask`: the TVA has to be read on the bill, yes is not enough. */
  | { kind: "account"; account: string; accountLabel: string; vatBp: number; vat: number; ask: boolean; text: string; learned: boolean }
  /** A transfer of a customer, or to a supplier, that nobody has entered: the statement names them. */
  | { kind: "party"; partyKind: PartyKind; partyId: number; name: string; text: string };

const LINKED = "(select coalesce(sum(x.debit - x.credit), 0) from ledger_entries y join ledger_lines x on x.entry_id = y.id where y.bank_line_id = b.id and x.account = b.account)";
/** Still to settle: not set aside, and what is linked does not add up to it (nothing linked, or an entry that changed since). */
export const openLines = (account: string) => raw().all<BankLine & { linked: number }>(`select b.id, b.account, b.date, b.label, b.amount, b.ignored, ${LINKED} as linked from ledger_bank_lines b where b.account = ? and b.ignored is null and ${LINKED} <> b.amount order by b.date, b.id`, account);

const openEntries = (account: string) => raw().all<OpenEntry>(
  `select e.id, e.date, e.label, e.piece, sum(l.debit - l.credit) as amount, e.source_key as key, p.instrument_number as instrument, coalesce(c.name, s.name) as name, p.deposit_id as depositId, d.number as deposit
   from ledger_entries e join ledger_lines l on l.entry_id = e.id
     left join payments p on (e.source_key = 'payment:' || p.id or e.source_key = 'paid:' || p.id or e.source_key = 'rejected:' || p.id)
     left join customers c on c.id = p.customer_id left join suppliers s on s.id = p.supplier_id left join payment_deposits d on d.id = p.deposit_id
   where l.account = ? and e.bank_line_id is null and e.journal <> 'AN' group by e.id having sum(l.debit - l.credit) <> 0 order by e.date, e.id`, account);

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
    return { kind: "entries", sure, named: named(line, first), ids: [first.id], text: `${first.label} du ${frDate(first.date)}` };
  }
  // one credit for a whole deposit slip
  const slips = new Map<number, OpenEntry[]>();
  for (const e of open) if (e.depositId && e.key?.startsWith("paid:")) slips.set(e.depositId, [...(slips.get(e.depositId) ?? []), e]);
  for (const list of slips.values()) {
    if (list.length > 1 && near(line, list[0]) && list.reduce((n, e) => n + e.amount, 0) === line.amount) return { kind: "entries", sure: true, named: true, ids: list.map((e) => e.id), text: `Remise ${list[0].deposit} : ${list.length} effets` };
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

interface PartyName { partyKind: PartyKind; partyId: number; name: string; words: string[] }
const partyNames = (): PartyName[] => (["customer", "supplier"] as const).flatMap((partyKind) =>
  raw().all<{ id: number; name: string }>(`select id, name from ${partyKind}s where is_active = 1`).map((p) => ({ partyKind, partyId: p.id, name: p.name, words: words(p.name) })).filter((p) => p.words.length));
/** The party the statement names, when one only fits best. Money in: a customer. Money out: a supplier. */
function partyOf(line: BankLine, all: PartyName[]) {
  const text = ` ${normalizeSearch(line.label).replace(/[^a-z0-9]+/g, " ")} `;
  const kind = line.amount > 0 ? "customer" : "supplier";
  const found = all.filter((p) => p.partyKind === kind).map((p) => ({ p, n: p.words.filter((w) => text.includes(` ${w} `)).length })).filter((x) => x.n * 2 > x.p.words.length).sort((a, b) => b.n - a.n);
  if (!found.length || found[0].n === found[1]?.n) return null;
  const { partyKind, partyId, name } = found[0].p;
  return { partyKind, partyId, name, text: partyKind === "customer" ? "Nommé sur le relevé : son règlement n'est pas encore saisi" : "Nommé sur le relevé : ce paiement n'est pas encore saisi" };
}

/** What a transfer would settle: the invoice of exactly that amount, or else the oldest ones first. */
export function partyInvoices(lineId: number, partyId: number, tx: Tx = db) {
  const line = lineRow(lineId, tx);
  const partyKind: PartyKind = line.amount > 0 ? "customer" : "supplier";
  const open = openDocuments(tx, partyKind, { partyId });
  const exact = open.find((d) => d.remaining === Math.abs(line.amount));
  let left = Math.abs(line.amount);
  return open.map((d) => {
    const take = exact ? d === exact : left > 0;
    if (take) left -= Math.min(left, d.remaining);
    return { id: d.id, number: d.number, date: d.date, remaining: d.remaining, chosen: take };
  });
}
/** Records the transfer of a customer, or to a supplier, as a payment on the chosen invoices, and matches it. */
export function payFromLine(lineId: number, input: { partyId: number; documentIds: number[] }, user: AuthUser, tx: Tx = db): { id: number; partyKind: PartyKind; name: string } {
  const line = lineRow(lineId, tx);
  assertUntreated(line);
  const partyKind: PartyKind = line.amount > 0 ? "customer" : "supplier";
  const amount = Math.abs(line.amount);
  let left = amount;
  const open = openDocuments(tx, partyKind, { partyId: input.partyId }).filter((d) => input.documentIds.includes(d.id));
  const allocations = open.map((d) => { const n = Math.min(left, d.remaining); left -= n; return { documentId: d.id, amount: n }; }).filter((a) => a.amount > 0);
  const s = ledgerSettings(tx);
  const id = writePayment(tx, {
    partyKind, direction: line.amount > 0 ? "in" : "out", partyId: input.partyId, date: line.date, method: "transfer", amount, withholdingBase: 0, withholdingBp: 0, withholdingRef: null,
    instrumentNumber: null, bank: paymentSettings(tx).banks.find((b) => bankAccount(s, b) === line.account) ?? null, drawer: null, dueDate: null, reference: line.label.slice(0, 100), notes: null, allocations,
  }, user.id);
  forgetSync();
  syncLedger(tx);
  // the name of a bank may not lead to this account: then the entry is found nowhere here, and nothing is kept
  const entry = openEntries(line.account).find((e) => e.key === `payment:${id}`);
  if (!entry) throw conflict("Ce compte n'est pas celui d'une banque des paramètres : ajoutez la banque dans Paramètres → Banques, ou saisissez le règlement dans « Règlements ».");
  matchLine(lineId, [entry.id], tx);
  return { id, partyKind, name: raw().get<{ name: string }>(`select name from ${partyKind}s where id = ?`, input.partyId)!.name };
}

/** The state of one bank account: what the statement says, what the books say, and what is between them. */
export function bankView(account: string, tx: Tx = db) {
  assertAccounts([account], tx);
  syncLedger(tx);
  const s = ledgerSettings(tx);
  const labels = accountLabels(tx);
  const rules = new Map(raw().all<{ key: string; account: string }>("select key, account from ledger_rules where kind = 'bank'").map((r) => [r.key, r.account]));
  const [lines, open, waiting] = [openLines(account), openEntries(account), waitingInstruments()];
  const parties = lines.length ? partyNames() : [];
  const todo = lines.map(({ linked: _, ...line }) => {
    let proposal: Proposal | null = entryProposal(line, open) ?? instrumentProposal(line, waiting, s);
    if (!proposal) {
      const learned = rules.get(bankRuleKey(line.label));
      const guess = guessBankLine(line.label, line.amount, line.date);
      const to = learned ?? guess?.account;
      const same = !learned || learned === guess?.account;
      const vatBp = same ? guess?.vatBp ?? 0 : 0;
      if (to && labels.has(to)) proposal = { kind: "account", account: to, accountLabel: labels.get(to)!, vatBp, vat: vatWithin(Math.abs(line.amount), vatBp), ask: !!(same && guess?.ask), text: learned ? "Comme la dernière fois" : guess!.why, learned: !!learned };
      else {
        const who = partyOf(line, parties);
        if (who) proposal = { kind: "party", ...who };
      }
    }
    return { ...line, proposal };
  });
  const last = raw().get<{ d: string | null; first: string | null; n: number }>("select max(date) as d, min(date) as first, count(*) as n from ledger_bank_lines where account = ?", account)!;
  const until = last.d ?? new Date().toLocaleDateString("sv-SE");
  const book = balanceOf(account, until, tx, true);
  // before the first statement imported, nothing could be matched: those entries are not "missing"
  const unseen = open.filter((e) => last.first && e.date >= last.first && e.date <= until);
  // a line of a validated month is booked on the first open day: the bank has it, the books of that day not yet
  const later = raw().get<{ n: number | null }>("select sum(l.debit - l.credit) as n from ledger_lines l join ledger_entries e on e.id = l.entry_id join ledger_bank_lines b on b.id = e.bank_line_id and b.account = l.account where l.account = ? and e.date > ?", account, until)!.n ?? 0;
  return {
    account, label: labels.get(account)!, /** Lines from before this day are booked on it: their month is validated. */ openFrom: s.lockedUntil ? firstOpenDay(s) : null, imported: last.n, from: last.first, until: last.d, book,
    /** What the bank should show that day if everything is right. */
    expected: book - unseen.reduce((n, e) => n + e.amount, 0) + lines.reduce((n, l) => n + l.amount - l.linked, 0) + later,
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
function assertUntreated(line: { id: number; account: string }) {
  if (!openLines(line.account).some((l) => l.id === line.id)) throw conflict("Cette ligne du relevé est déjà traitée : défaites-la d'abord.");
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
export function bookLine(lineId: number, input: { account: string; vatBp: number; /** As written on the bill, instead of the rate. */ vat?: number | null; label: string | null; remember: boolean }, user: AuthUser, tx: Tx = db): number {
  const line = lineRow(lineId, tx);
  assertUntreated(line);
  const s = ensureVatAccounts(tx);
  // the month is validated: the bank keeps its date, the books take the first open day
  const date = line.date < firstOpenDay(s) ? firstOpenDay(s) : line.date;
  const late = date === line.date ? "" : ` (du ${frDate(line.date)}, enregistré après validation)`;
  const A = s.accounts;
  if (input.account === A.customers || input.account === A.suppliers) throw conflict("Un règlement de client ou de fournisseur se saisit dans « Règlements » : son écriture se fait toute seule, puis se rapproche ici.");
  if (input.account === line.account) throw validationError({ account: "C'est le compte de cette banque : choisissez l'autre compte." });
  const amount = Math.abs(line.amount);
  const taken = input.vat ?? vatWithin(amount, input.vatBp);
  if (taken >= amount) throw validationError({ vat: "La TVA est plus grande que le montant." });
  const net = amount - taken;
  const split = vatSplit(s);
  const rate = input.vat == null ? input.vatBp : split ? vatRateOf(net, taken, splitRates(split)) ?? 0 : 0;
  const out = line.amount < 0;
  const side = (account: string, n: number, debit: boolean, label: string | null = null) => ({ account, partyKind: null, partyId: null, label, debit: debit ? n : 0, credit: debit ? 0 : n });
  const kind = out ? "vatDeductible" : "vatCollected";
  const vat = vatAccount(s, kind, rate, date);
  const id = createEntry({
    journal: "BQ", date, label: `${input.label ?? line.label}${late}`, piece: null,
    lines: [side(input.account, net, out), side(vat, taken, out, vat === A[kind] ? null : `TVA ${formatRate(rate)}`), side(line.account, amount, !out)],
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
