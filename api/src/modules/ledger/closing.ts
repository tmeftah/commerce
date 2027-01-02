import { eq } from "drizzle-orm";
import { formatAmount, VAT_KINDS, type LedgerRole, MONTH_NAMES, periodEnd, periodLabel, shiftPeriod, type JournalCode } from "@app/shared";
import { nextSequence } from "../../core/services";
import { db, type Tx } from "../../db/client";
import { raw } from "../../db/raw";
import { ChainQuota } from "../../lib/chain";
import { conflict, validationError } from "../../lib/errors";
import { frDate, localToday } from "../../lib/http";
import type { AuthUser } from "../types";
import { taxResult } from "./tax";
import { isModuleEnabled, runHook } from "../hooks";
import { assetsToCreate } from "./asset-lines";
import { depreciationAccount, listAssets } from "./assets";
import { bankAccounts, openLines } from "./bank";
import { creditBefore } from "./declarations";
import { balanceOf, statements, trialBalance } from "./reports";
import { checkParties } from "./entries";
import { ledgerAssets, ledgerEntries, ledgerYears } from "./schema";
import { assertAccounts, assertOpenEntryDate, closedYears, currentAccount, firstOpenDay, ledgerSettings, openingDone, proposedVatAccounts, saveLedgerSettings, saveVatSplit, startedOn, vatSplit, type LedgerSettings } from "./settings";
import { balancesBefore, forgetSync, insertEntry, LineSet, syncLedger, type DraftLine } from "./sync";

export const yearEnd = (y: string) => `${y}-12-31`;
const isClosed = (y: string, tx: Tx) => closedYears(tx).some((x) => x.year === y);

/* ───────────────────────────── start and opening balances ───────────────────────────── */

export function startLedger(year: string, tx: Tx = db) {
  const s = ledgerSettings(tx);
  if (s.lockedUntil) throw conflict("Des mois sont déjà validés : la date de départ ne change plus.");
  const typed = raw().get<{ n: number }>("select count(*) as n from ledger_entries where hash is null and coalesce(source_key, '') <> 'opening' and date < ?", `${year}-01-01`)!.n;
  if (typed) throw conflict(`Des écritures saisies (${typed}) sont avant le 01/01/${year} : supprimez-les d'abord, ou gardez l'ancienne année de départ.`);
  saveLedgerSettings({ startedOn: `${year}-01-01` }, tx);
  if (raw().get("select 1 from ledger_entries where source_key = 'opening'")) raw().run("update ledger_entries set date = ? where source_key = 'opening'", `${year}-01-01`);
  forgetSync();
  syncLedger(tx);
}

/** The opening entry as saved, and what the application can fill in itself. */
export function openingView(tx: Tx = db) {
  const start = startedOn(tx);
  const A = ledgerSettings(tx).accounts;
  const saved = raw().all<DraftLine>("select l.account, l.party_kind as partyKind, l.party_id as partyId, l.debit, l.credit from ledger_lines l join ledger_entries e on e.id = l.entry_id where e.source_key = 'opening' order by l.position");
  const known = balancesBefore(start, tx);
  const credit = creditBefore(start.slice(0, 7), tx);
  if (credit) known.push({ account: A.vatCredit, debit: credit, credit: 0 });
  const stock = stockValue(start, true);
  if (stock) known.push({ account: A.stock, debit: stock, credit: 0 });
  return { startedOn: start, saved, known, none: ledgerSettings(tx).noOpening, locked: !!ledgerSettings(tx).lockedUntil };
}

export function saveOpening(lines: DraftLine[], user: AuthUser, tx: Tx = db) {
  const start = startedOn(tx);
  assertOpenEntryDate(start, tx);
  const set = new LineSet();
  for (const l of lines) set.add(l.account, l.debit - l.credit, l.partyId && l.partyKind ? { kind: l.partyKind, id: l.partyId } : undefined);
  const clean = set.lines;
  if (clean.length) assertAccounts(clean.map((l) => l.account), tx);
  checkParties(clean, tx);
  if (clean.some((l) => /^[67]/.test(l.account))) throw validationError({ lines: "Les soldes de départ n'ont que des comptes de bilan (classes 1 à 5) : les charges et produits repartent à zéro." });
  const gap = clean.reduce((n, l) => n + l.debit - l.credit, 0);
  if (gap) throw validationError({ lines: `Il manque ${formatAmount(Math.abs(gap))} DT au ${gap > 0 ? "crédit" : "débit"} pour que les soldes soient équilibrés.` });
  keepingStock("", user, tx, () => {
    tx.delete(ledgerEntries).where(eq(ledgerEntries.sourceKey, "opening")).run();
    if (clean.length) insertEntry({ journal: "AN", date: start, label: `Soldes au ${frDate(start)}`, sourceKey: "opening", createdBy: user.id, facts: JSON.stringify(balancesBefore(start, tx)) }, clean);
  });
  // saved empty: a new company, nothing to take over
  saveLedgerSettings({ noOpening: !clean.length }, tx);
  forgetSync();
  syncLedger(tx);
}

/** A document from before the first day changed after the opening balances were saved: they no longer say the same. */
export function openingChanged(tx: Tx = db): boolean {
  const saved = raw().get<{ facts: string | null }>("select facts from ledger_entries where source_key = 'opening'")?.facts;
  return !!saved && saved !== JSON.stringify(balancesBefore(startedOn(tx), tx));
}

/* ───────────────────────────── replaced accounts ───────────────────────────── */

/** Accounts that entries of the application fill and empty: replaced, what they hold has to follow. The others (rent, bank…) are only a default. */
const FOLLOWED: LedgerRole[] = [
  "customers", "suppliers", "checksReceived", "draftsReceived", "draftsPayable", ...VAT_KINDS, "vatDue", "vatCredit", "vatAdjust", "fodecCollected", "stampCollected", "withheldByUs", "withheldFromUs", "taxesDue",
  "salariesDue", "socialDue", "instalments", "incomeTaxDue", "stock",
];
/** An account was replaced in the settings. Open entries go to the new one; what validated months left on the old one is carried over. */
export function followAccounts(before: LedgerSettings, tx: Tx = db) {
  const s = ledgerSettings(tx);
  const used = new Set<string>(Object.values(s.accounts));
  const pairs = FOLLOWED.map((r) => ({ from: before.accounts[r], to: s.accounts[r] }));
  if (vatSplit(before)) for (const k of VAT_KINDS) for (const [rate, from] of Object.entries(before.vatAccounts[k])) pairs.push({ from, to: s.vatAccounts[k][rate] ?? from });
  const moved = pairs.filter((p) => p.from !== p.to && !used.has(p.from));
  for (const p of moved) {
    raw().run("update ledger_lines set account = ? where account = ? and entry_id in (select id from ledger_entries where number is null and hash is null and coalesce(source_key, '') not like 'carry:%')", p.to, p.from);
  }
  if (moved.length) saveLedgerSettings({ moves: [...s.moves, ...moved] }, tx);
  carryMoved(tx);
}
/** The entry that empties the replaced accounts, on the first open day. Made again when a month is reopened. */
function carryMoved(tx: Tx) {
  raw().run("delete from ledger_entries where source_key like 'moved:%' and number is null");
  const s = ledgerSettings(tx);
  if (!s.lockedUntil) return;
  const day = firstOpenDay(s);
  const trial = trialBalance(`${s.lockedUntil.slice(0, 4)}-01-01`, s.lockedUntil, true, tx);
  for (const from of new Set(s.moves.map((m) => m.from))) {
    const to = currentAccount(s, from);
    const set = new LineSet();
    if (to !== from) for (const r of trial) if (r.account === from) {
      const party = r.partyId ? { kind: r.partyKind!, id: r.partyId } : undefined;
      set.add(from, -r.closing, party).add(to, r.closing, party);
    }
    if (set.lines.length) insertEntry({ journal: "OD", date: day, label: `Changement de compte : ${from} devient ${to}`, sourceKey: `moved:${from}:${day}` }, set.lines);
  }
}

/* ───────────────────────────── validating the months ───────────────────────────── */

/** Months of the accounts, oldest first, with where each one stands. */
export function monthStates(year: string, tx: Tx = db) {
  const s = ledgerSettings(tx);
  const totals = new Map(raw().all<{ period: string; income: number; charges: number; entries: number; reviews: number }>(
    `select substr(e.date, 1, 7) as period, coalesce(sum(case when l.account like '7%' then l.credit - l.debit end), 0) as income, coalesce(sum(case when l.account like '6%' then l.debit - l.credit end), 0) as charges,
       count(distinct e.id) as entries, count(distinct case when e.review is not null then e.id end) as reviews
     from ledger_entries e join ledger_lines l on l.entry_id = e.id where e.date between ? and ? and e.journal <> 'AN' group by 1`, `${year}-01-01`, yearEnd(year)).map((r) => [r.period, r]));
  const now = localToday().slice(0, 7);
  return MONTH_NAMES.map((name, i) => {
    const period = `${year}-${String(i + 1).padStart(2, "0")}`;
    const t = totals.get(period);
    const locked = !!s.lockedUntil && periodEnd(period) <= s.lockedUntil;
    return { period, name, income: t?.income ?? 0, charges: t?.charges ?? 0, entries: t?.entries ?? 0, reviews: t?.reviews ?? 0, state: locked ? ("validated" as const) : period > now ? ("future" as const) : period === now ? ("running" as const) : ("open" as const) };
  });
}

/** Gives the entries up to the end of a month their final number, in the order of their dates, and freezes them. */
export function validateUntil(period: string, tx: Tx = db): number {
  const s = ledgerSettings(tx);
  const end = periodEnd(period);
  if (end < startedOn(tx)) throw conflict("Ce mois est avant le début de la comptabilité.");
  if (s.lockedUntil && end <= s.lockedUntil) throw conflict(`${periodLabel(period)} est déjà validé.`);
  if (localToday() <= end) throw conflict(`${periodLabel(period)} n'est pas terminé : validez-le à partir du mois suivant.`);
  const before = String(Number(period.slice(0, 4)) - 1);
  if (`${before}-01-01` >= s.startedOn! && !isClosed(before, tx)) throw conflict(`L'exercice ${before} n'est pas clôturé : clôturez-le avant de valider un mois de ${period.slice(0, 4)}.`);
  const n = number(end, tx);
  saveLedgerSettings({ lockedUntil: end }, tx);
  forgetSync();
  return n;
}
/** VT26-00012: one series per journal and year. */
function number(until: string, tx: Tx): number {
  const rows = raw().all<{ id: number; journal: JournalCode; date: string }>("select id, journal, date from ledger_entries where number is null and date <= ? order by date, id", until);
  for (const e of rows) raw().run("update ledger_entries set number = ? where id = ?", `${e.journal}${e.date.slice(2, 4)}-${String(nextSequence(`ledger.${e.journal}.${e.date.slice(0, 4)}`, tx)).padStart(5, "0")}`, e.id);
  return rows.length;
}

/** Opens a month again, and those after it. Their numbers are given back and will be handed out anew. */
export function reopenFrom(period: string, tx: Tx = db) {
  const s = ledgerSettings(tx);
  if (!s.lockedUntil || `${period}-01` > s.lockedUntil) throw conflict("Ce mois n'est pas validé.");
  const year = period.slice(0, 4);
  const later = closedYears(tx).filter((y) => y.year > year).at(-1);
  if (later) throw conflict(`L'exercice ${later.year} est clôturé et part des soldes de ${year} : rouvrez-le d'abord.`);
  if (isClosed(year, tx)) {
    tx.delete(ledgerEntries).where(eq(ledgerEntries.sourceKey, `carry:${year}`)).run();
    tx.delete(ledgerYears).where(eq(ledgerYears.year, year)).run();
  }
  raw().run("update ledger_entries set number = null where date >= ?", `${period}-01`);
  for (const r of raw().all<{ key: string }>("select key from sequences where key like 'ledger.%'")) {
    const [, journal, y] = r.key.split(".");
    if (y < year) continue;
    const last = raw().get<{ n: string }>("select number as n from ledger_entries where journal = ? and number like ? order by length(number) desc, number desc limit 1", journal, `${journal}${y.slice(2)}-%`)?.n;
    raw().run("update sequences set value = ? where key = ?", last ? Number(last.split("-")[1]) : 0, r.key);
  }
  const start = s.startedOn!.slice(0, 7);
  saveLedgerSettings({ lockedUntil: period <= start ? null : periodEnd(shiftPeriod(period, -1)) }, tx);
  // a correction and what it corrects, both open again: the document alone says what is right
  const pairs = raw().all<{ a: number; b: number }>("select x.id as a, y.id as b from ledger_entries x join ledger_entries y on y.source_key = x.source_key || '#x' where x.source_key like '%#%' and x.number is null and y.number is null");
  for (const p of pairs) raw().run("delete from ledger_entries where id in (?, ?)", p.a, p.b);
  const now = ledgerSettings(tx);
  saveVatSplit({ on: !!vatSplit(now), accounts: proposedVatAccounts(now, tx) }, now, tx, true);
  carryMoved(tx);
  forgetSync();
  syncLedger(tx);
}

/* ───────────────────────────── the end of the year ───────────────────────────── */

/** Goods on hand at the end of a day (or before it began), at today's weighted average cost: a proposal to compare with the count. */
export function stockValue(date: string, before = false): number {
  if (!isModuleEnabled("stock")) return 0;
  return Math.round(raw().get<{ v: number | null }>(
    `select sum(q * cost) / 1000.0 as v from (select m.variant_id, sum(m.quantity) as q, coalesce(c.avg_cost, max(m.unit_cost), 0) as cost
       from stock_movements m left join stock_costs c on c.variant_id = m.variant_id where m.date ${before ? "<" : "<="} ? group by m.variant_id) where q > 0`, date)!.v ?? 0);
}

/** First day of a period on which the cash box is below zero: impossible, so something is missing. */
export function negativeCash(account: string, from: string, to: string, opening: number) {
  let balance = opening;
  for (const d of raw().all<{ date: string; n: number }>("select e.date, sum(l.debit - l.credit) as n from ledger_lines l join ledger_entries e on e.id = l.entry_id where l.account = ? and e.journal <> 'AN' and e.date between ? and ? group by e.date order by e.date", account, from, to)) {
    balance += d.n;
    if (balance < 0) return { date: d.date, balance };
  }
  return null;
}

export interface YearCheck { id: string; text: string; url: string }
/** What would make the figures of the year wrong: to look at before the closing, never in the way of it. */
export function yearChecks(year: string, user: AuthUser, tx: Tx = db): YearCheck[] {
  const s = ledgerSettings(tx);
  const A = s.accounts;
  const [from, end] = [`${year}-01-01`, yearEnd(year)];
  const day = localToday() < end ? localToday() : end;
  const rows = trialBalance(from, day, false, tx);
  const out: YearCheck[] = [];
  const accountUrl = (code: string) => `/ledger/accounts/${code}?from=${from}&to=${end}`;
  if (s.startedOn!.slice(0, 4) === year && !openingDone(tx)) out.push({ id: "opening", text: "Les soldes de départ ne sont pas enregistrés : le bilan est incomplet.", url: "/ledger/closing?tab=opening" });
  const reviews = raw().get<{ n: number }>("select count(*) as n from ledger_entries where review is not null and number is null and date between ? and ?", from, end)!.n;
  if (reviews) out.push({ id: "review", text: `${reviews} écriture${reviews > 1 ? "s" : ""} à confirmer : le compte a été choisi d'après les mots de la facture.`, url: `/ledger/entries?review=1&from=${from}&to=${end}` });
  for (const b of bankAccounts(tx)) {
    const left = openLines(b.code).filter((l) => l.date <= end).length;
    if (left) out.push({ id: `bank-${b.code}`, text: `${b.label} : ${left} ligne${left > 1 ? "s" : ""} du relevé à traiter.`, url: `/ledger/bank?account=${b.code}` });
    const last = raw().get<{ d: string | null }>("select max(date) as d from ledger_bank_lines where account = ?", b.code)!.d;
    if (last && day === end && last < `${year}-12-20`) out.push({ id: `statement-${b.code}`, text: `${b.label} : le relevé importé s'arrête au ${frDate(last)}.`, url: `/ledger/bank?account=${b.code}` });
  }
  const cash = negativeCash(A.cash, from, day, rows.find((r) => r.account === A.cash)?.opening ?? 0);
  if (cash) out.push({ id: "cash", text: `Caisse négative le ${frDate(cash.date)} : il manque un encaissement, un retrait de la banque ou un apport.`, url: accountUrl(A.cash) });
  const suspense = rows.find((r) => r.account === A.suspense)?.closing ?? 0;
  if (suspense) out.push({ id: "suspense", text: `Compte d'attente : ${formatAmount(suspense)} DT à classer.`, url: accountUrl(A.suspense) });
  const assets = assetsToCreate().filter((a) => a.date <= end).length;
  if (assets) out.push({ id: "assets", text: `${assets} immobilisation${assets > 1 ? "s" : ""} à inscrire : sans elles, l'amortissement est trop petit.`, url: "/ledger/assets" });
  const due = listAssets(year, tx).reduce((n, a) => n + (a.disposedOn?.slice(0, 4) === year ? 0 : a.amount), 0);
  const booked = movedBy(`depreciation:${year}`, A.depreciation);
  if (keyed(`depreciation:${year}`) && booked !== due) out.push({ id: "depreciation", text: `Amortissements : ${formatAmount(booked)} DT enregistrés, ${formatAmount(due)} DT d'après la liste des biens, qui a changé depuis.`, url: "/ledger/assets" });
  const periods = monthStates(year, tx).map((m) => m.period).filter((p) => p >= s.startedOn!.slice(0, 7) && p < localToday().slice(0, 7));
  const missing = runHook("declaration.months", tx, periods, user).flat().filter((d) => d.state === "late" || d.state === "due");
  if (missing.length) out.push({ id: "declarations", text: `${missing.length > 1 ? `${missing.length} déclarations ne sont pas déposées` : "Une déclaration n'est pas déposée"} : ${missing.map((d) => periodLabel(d.period).split(" ")[0]).join(", ")}. Leurs taxes ne sont pas dans les charges.`, url: `/accounting/declarations?year=${year}` });
  return out;
}

const keyed = (key: string) => raw().get<{ id: number }>("select id from ledger_entries where source_key = ?", key)?.id ?? null;
/** What a year-end entry changes, left out: to propose it again. */
const movedBy = (key: string, account: string) => raw().get<{ n: number | null }>("select sum(l.debit - l.credit) as n from ledger_lines l join ledger_entries e on e.id = l.entry_id where e.source_key = ? and l.account = ?", key, account)!.n ?? 0;

export function yearView(year: string, user: AuthUser, tx: Tx = db) {
  syncLedger(tx);
  const A = ledgerSettings(tx).accounts;
  const end = yearEnd(year);
  const closed = closedYears(tx).find((y) => y.year === year) ?? null;
  const assets = listAssets(year, tx);
  const due = assets.filter((a) => a.amount && !(a.disposedOn && a.disposedOn.slice(0, 4) === year));
  const stockBefore = balanceOf(A.stock, end, tx) - movedBy(`stock:${year}`, A.stock);
  const st = statements(end, tx);
  const taxBooked = movedBy(`tax:${year}`, A.incomeTax);
  const cut = cutoffLines(year, tx);
  const { facts, result: owed } = taxResult(year, tx);
  return {
    year, closed: !!closed, over: localToday() > end, months: monthStates(year, tx),
    cutoff: {
      received: cut.received, delivered: cut.delivered, late: cut.late, proposed: cut.delivered - cut.received - cut.late,
      booked: keyed(`cutoff:${year}`) ? -raw().get<{ n: number | null }>("select sum(l.debit - l.credit) as n from ledger_lines l join ledger_entries e on e.id = l.entry_id where e.source_key = ? and l.account glob '[67]*'", `cutoff:${year}`)!.n! : null,
      typed: raw().all<{ id: number; label: string; date: string; amount: number }>(`select e.id, e.label, e.date, (select sum(l.debit) from ledger_lines l where l.entry_id = e.id) as amount from ledger_entries e join ledger_entries m on m.source_key = 'mirror:' || e.id where e.date between ? and ? order by e.id`, `${year}-01-01`, end),
    },
    stock: { entryId: keyed(`stock:${year}`), before: stockBefore, proposed: stockValue(end), booked: keyed(`stock:${year}`) ? stockBefore + movedBy(`stock:${year}`, A.stock) : null },
    depreciation: { entryId: keyed(`depreciation:${year}`), proposed: due.reduce((n, a) => n + a.amount, 0), booked: keyed(`depreciation:${year}`) ? movedBy(`depreciation:${year}`, A.depreciation) : null, assets: due.length },
    tax: { entryId: keyed(`tax:${year}`), booked: keyed(`tax:${year}`) ? taxBooked : null, profit: facts.profit, taxable: owed.taxable, loss: owed.loss, estimate: owed.total, minimum: owed.minimum, solidarity: owed.solidarity },
    result: st.result, balanced: st.gap === 0, checks: closed ? [] : yearChecks(year, user, tx),
  };
}

/**
 * What belongs to the year although its invoice is of the next one: goods received or delivered and not invoiced,
 * and supplier invoices of the year that came in after it. HT: the TVA follows the invoice.
 */
export function cutoffLines(year: string, tx: Tx = db) {
  const A = ledgerSettings(tx).accounts;
  const end = yearEnd(year);
  const open = (module: "sales" | "purchases", type: string) => {
    const t = module === "sales" ? "sales_document" : "purchase_document";
    const quota = new ChainQuota(tx, module, "invoice", { validatedOnly: true, until: end });
    // most lines went whole into an invoice nothing came back on: nothing is left of them, without following each chain
    const invoiced = `select sum(i.quantity) from ${t}_lines i join ${t}s v on v.id = i.document_id where i.source_line_id = l.id and +v.type = 'invoice' and +v.status = 'validated' and v.date <= ?
      and not exists (select 1 from ${t}_lines c where c.source_line_id = i.id)`;
    return raw().all<{ id: number; quantity: number; net: number }>(`select l.id, l.quantity, l.net from ${t}_lines l join ${t}s d on d.id = l.document_id where d.type = ? and d.status = 'validated' and d.date between ? and ? and l.quantity > 0 and l.net > 0
      and l.quantity > coalesce((${invoiced}), 0) order by d.date, d.id, l.position`, type, startedOn(tx), end, end)
      .reduce((n, l) => n + Math.round((l.net * quota.takeUpTo(l.id, l.quantity)) / l.quantity), 0);
  };
  const received = open("purchases", "receipt");
  const delivered = open("sales", "delivery");
  const late = raw().all<{ account: string; n: number }>(
    `select l.account, sum(l.debit - l.credit) as n from purchase_documents d join ledger_entries e on e.source_key = 'purchases:' || d.id join ledger_lines l on l.entry_id = e.id
     where d.type = 'invoice' and d.status = 'validated' and d.date between ? and ? and e.date > ? and l.account like '6%' group by 1`, `${year}-01-01`, end, end);
  const set = new LineSet().add(A.purchasesGoods, received).add(A.accruedIncome, delivered).add(A.salesGoods, -delivered);
  for (const l of late) set.add(l.account, l.n);
  const lateTotal = late.reduce((n, l) => n + l.n, 0);
  set.add(A.accruedCharges, -(received + lateTotal));
  return { received, delivered, late: lateTotal, set };
}
export function bookCutoff(year: string, user: AuthUser, tx: Tx = db) {
  const { set } = cutoffLines(year, tx);
  const back = new LineSet();
  for (const l of set.lines) back.add(l.account, l.credit - l.debit);
  removeYearEntry(year, "cutoff", user, tx);
  yearEntry(`cutoff:${year}`, year, `Livré ou reçu en ${year}, pas encore facturé`, set, user, tx);
  const next = String(Number(year) + 1);
  if (back.lines.length) insertEntry({ journal: "OD", date: `${next}-01-01`, label: `Reprise : livré ou reçu en ${year}, pas encore facturé`, sourceKey: `uncutoff:${year}`, createdBy: user.id }, back.lines);
}

function yearEntry(key: string, year: string, label: string, set: LineSet, user: AuthUser, tx: Tx) {
  assertOpenEntryDate(yearEnd(year), tx);
  tx.delete(ledgerEntries).where(eq(ledgerEntries.sourceKey, key)).run();
  if (set.lines.length) insertEntry({ journal: "OD", date: yearEnd(year), label, sourceKey: key, createdBy: user.id }, set.lines);
}
/** The stock counted at the end of the years after stays what was counted, when what comes before it changes. */
function keepingStock(year: string, user: AuthUser, tx: Tx, change: () => void) {
  const { stock } = ledgerSettings(tx).accounts;
  const later = raw().all<{ year: string }>("select substr(source_key, 7) as year from ledger_entries where source_key like 'stock:%' and substr(source_key, 7) > ? order by 1", year).map((y) => ({ ...y, value: balanceOf(stock, yearEnd(y.year), tx) }));
  change();
  for (const y of later) writeStock(y.year, y.value, user, tx);
}
export const bookStock = (year: string, value: number, user: AuthUser, tx: Tx = db) => keepingStock(year, user, tx, () => writeStock(year, value, user, tx));
function writeStock(year: string, value: number, user: AuthUser, tx: Tx) {
  const A = ledgerSettings(tx).accounts;
  const change = value - (balanceOf(A.stock, yearEnd(year), tx) - movedBy(`stock:${year}`, A.stock));
  yearEntry(`stock:${year}`, year, `Variation du stock ${year}`, new LineSet().add(A.stock, change).add(A.stockChange, -change), user, tx);
}
export function bookDepreciation(year: string, user: AuthUser, tx: Tx = db) {
  const A = ledgerSettings(tx).accounts;
  const set = new LineSet();
  for (const a of listAssets(year, tx)) {
    // sold this year: its part went with the sale
    if (!a.amount || (a.disposedOn && a.disposedOn.slice(0, 4) === year)) continue;
    set.add(A.depreciation, a.amount).add(depreciationAccount(a.account, tx), -a.amount);
  }
  yearEntry(`depreciation:${year}`, year, `Amortissements ${year}`, set, user, tx);
}
/** The tax of the year, less what was already paid: withheld by customers, then the instalments. The rest is due. */
export function bookIncomeTax(year: string, amount: number, user: AuthUser, tx: Tx = db) {
  const A = ledgerSettings(tx).accounts;
  removeYearEntry(year, "tax", user, tx);
  const set = new LineSet().add(A.incomeTax, amount);
  let left = amount;
  for (const account of [A.withheldFromUs, A.instalments]) {
    const used = Math.min(left, Math.max(0, balanceOf(account, yearEnd(year), tx)));
    set.add(account, -used);
    left -= used;
  }
  set.add(A.incomeTaxDue, -left);
  yearEntry(`tax:${year}`, year, `Impôt sur les bénéfices ${year}`, set, user, tx);
}
/** Takes back a step of the year end. */
export function removeYearEntry(year: string, step: "cutoff" | "stock" | "depreciation" | "tax", user: AuthUser, tx: Tx = db) {
  assertOpenEntryDate(yearEnd(year), tx);
  if (step === "cutoff") tx.delete(ledgerEntries).where(eq(ledgerEntries.sourceKey, `uncutoff:${year}`)).run();
  const remove = () => void tx.delete(ledgerEntries).where(eq(ledgerEntries.sourceKey, `${step}:${year}`)).run();
  if (step === "stock") keepingStock(year, user, tx, remove);
  else remove();
}

export function closeYear(year: string, user: AuthUser, tx: Tx = db) {
  const s = ledgerSettings(tx);
  const end = yearEnd(year);
  if (end < startedOn(tx)) throw conflict("Cet exercice est avant le début de la comptabilité.");
  if (isClosed(year, tx)) throw conflict(`L'exercice ${year} est déjà clôturé.`);
  if (localToday() <= end) throw conflict(`L'exercice ${year} n'est pas terminé.`);
  syncLedger(tx);
  if (!s.lockedUntil || s.lockedUntil < end) validateUntil(`${year}-12`, tx);
  const rows = trialBalance(`${year}-01-01`, end, true, tx);
  const set = new LineSet();
  let result = 0;
  for (const r of rows) {
    if (/^[67]/.test(r.account)) result += r.closing;
    else set.add(r.account, r.closing, r.partyId ? { kind: r.partyKind!, id: r.partyId } : undefined);
  }
  set.add(result < 0 ? s.accounts.resultProfit : s.accounts.resultLoss, result);
  tx.insert(ledgerYears).values({ year, closedAt: new Date(), closedBy: user.id, result: -result }).run();
  if (set.lines.length) insertEntry({ journal: "AN", date: `${Number(year) + 1}-01-01`, label: `À nouveaux : soldes de ${year}`, sourceKey: `carry:${year}`, createdBy: user.id }, set.lines);
  forgetSync();
  syncLedger(tx);
}

export const assetCount = (tx: Tx = db) => tx.select({ id: ledgerAssets.id }).from(ledgerAssets).all().length;
