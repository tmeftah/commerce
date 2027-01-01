import { journalLabel, statementRows, TAX_LINES, TAX_REGIMES, type JournalCode, type StatementPart } from "@app/shared";
import { DEFAULT_COMPANY, getSetting } from "../../core/services";
import { db, type Tx } from "../../db/client";
import { raw } from "../../db/raw";
import type { Column, Sheet } from "../../lib/xlsx";
import { frDate } from "../../lib/http";
import { listAssets } from "./assets";
import { statements, trialBalance } from "./reports";
import { taxResult } from "./tax";
import { ledgerSettings } from "./settings";
import { syncLedger } from "./sync";

interface Row { number: string | null; id: number; journal: JournalCode; date: string; piece: string | null; label: string; account: string; accountLabel: string; code: string | null; party: string | null; debit: number; credit: number; letter: string | null }
const rowsOf = (from: string, to: string) => raw().all<Row>(
  `select e.number, e.id, e.journal, e.date, e.piece, e.label, l.account, a.label as accountLabel, coalesce(c.code, s.code) as code, coalesce(c.name, s.name) as party, l.debit, l.credit, l.letter
   from ledger_entries e join ledger_lines l on l.entry_id = e.id join ledger_accounts a on a.code = l.account
     left join customers c on l.party_kind = 'customer' and c.id = l.party_id left join suppliers s on l.party_kind = 'supplier' and s.id = l.party_id
   where e.date between ? and ? order by e.date, e.id, l.position`, from, to);

const amount = (n: number) => `${Math.floor(n / 1000)},${String(n % 1000).padStart(3, "0")}`;
/** Text cells may not start a formula in the spreadsheet that opens the file. */
const text = (s: string) => { const t = s.replace(/[\r\n;"]+/g, " ").trim(); return /^[=+\-@]/.test(t) ? `'${t}` : t; };

/** One line per entry line, as accounting programs import them (Ciel, Sage…): separator « ; », dates 31/12/2026, decimal comma. */
export function entriesCsv(from: string, to: string, tx: Tx = db): string {
  syncLedger(tx);
  const head = ["N° mouvement", "Journal", "Date", "N° compte", "Intitulé du compte", "Code tiers", "Tiers", "N° pièce", "Libellé", "Débit", "Crédit", "Lettrage"];
  return `\uFEFF${[head, ...rowsOf(from, to).map((r) => [r.number ?? String(r.id), r.journal, frDate(r.date), r.account, text(r.accountLabel), text(r.code ?? ""), text(r.party ?? ""), text(r.piece ?? ""), text(r.label), amount(r.debit), amount(r.credit), r.letter ?? ""])].map((r) => r.join(";")).join("\r\n")}\r\n`;
}

const money = (header: string, sum = true): Column => ({ header, type: "amount", width: 15, sum });

/** The way from the accounting result to the tax, line by line. */
function taxSheet(year: string, tx: Tx): Sheet {
  const { facts, input, result: r } = taxResult(year, tx);
  const lines = (kind: string, sign: string) => TAX_LINES.filter((l) => l.kind === kind && r.amounts[l.id]).map((l): [string, number] => [`${sign} ${l.label}`, r.amounts[l.id]!]);
  const rows: [string, number | null][] = [
    ["Résultat comptable avant impôt", facts.profit], ...lines("add", "+"), ["Total des réintégrations", r.added], ...lines("deduct", "−"), ["Total des déductions", r.deducted],
    ["Résultat fiscal avant provisions", r.beforeProvisions], ["− Provisions admises", r.allowed], ["− Déficits des années antérieures", r.lossesUsed], ["− Amortissements reportés", r.depreciationUsed], ["− Revenus non imposables", r.exempted],
    r.loss ? ["Déficit de l'exercice, hors amortissements", r.loss] : ["Résultat imposable", r.taxable],
    [`Impôt${r.minimum ? " minimum" : ""} (${TAX_REGIMES[input.regime].label})`, r.tax], ["Contribution sociale de solidarité", r.solidarity], ["Total dû pour l'exercice", r.total],
    ...r.next.losses.map((l): [string, number] => [`À reporter : déficit ${l.year}`, l.amount]), ...(r.next.depreciation ? [["À reporter : amortissements", r.next.depreciation] as [string, number]] : []),
    ...(input.note ? [[`Note : ${input.note}`, null] as [string, null]] : []),
  ];
  return { name: "Résultat fiscal", columns: [{ header: `Exercice ${year}`, width: 70 }, money(year, false)], rows, bold: rows.flatMap(([l], i) => (/^(Résultat|Total|Déficit)/.test(l) ? [i] : [])) };
}

/** Everything the expert-comptable asks for at the end of a year, in one file. */
export function ledgerWorkbook(from: string, to: string, tx: Tx = db): Sheet[] {
  syncLedger(tx);
  const rows = rowsOf(from, to);
  const own = ledgerSettings(tx).journals;
  const st = statements(to, tx);
  const company = getSetting("company", DEFAULT_COMPANY, tx);
  const trial = trialBalance(from, to, false, tx);
  const byParty = trialBalance(from, to, true, tx);
  const openings = new Map(trial.map((r) => [r.account, r.opening]));
  const D = (n: number) => (n > 0 ? n : null);
  const balanceSheet = (name: string, list: typeof trial, party: boolean): Sheet => ({
    name, filter: true,
    columns: [{ header: "Compte", width: 10 }, { header: "Intitulé", width: 46 }, ...(party ? [{ header: "Tiers", width: 34 }] : []), money("Ouverture débit"), money("Ouverture crédit"), money("Mouvements débit"), money("Mouvements crédit"), money("Solde débit"), money("Solde crédit")],
    rows: list.map((r) => [r.account, r.label, ...(party ? [r.partyName] : []), D(r.opening), D(-r.opening), r.debit || null, r.credit || null, D(r.closing), D(-r.closing)]),
  });
  const statement = (name: string, part: StatementPart): Sheet => {
    const list = statementRows(st, part);
    return {
      name, bold: list.flatMap((r, i) => (r.bold ? [i] : [])),
      columns: [{ header: `${company.legalName || company.name}${company.matriculeFiscal ? ` · ${company.matriculeFiscal}` : ""} · au ${frDate(to)}`, width: 70 }, ...(part === "assets" ? [money("Brut", false), money("Amortissements", false)] : []), money(to.slice(0, 4), false), money(String(Number(to.slice(0, 4)) - 1), false)],
      rows: list.map((r) => [r.label, ...(part === "assets" ? [r.gross ?? null, r.less ?? null] : []), r.amount, r.previous]),
    };
  };
  // the grand livre: by account, each with its opening and its running balance
  const ledger: Sheet = { name: "Grand livre", filter: true, columns: [{ header: "Compte", width: 10 }, { header: "Intitulé", width: 34 }, { header: "Date", type: "date", width: 11 }, { header: "Journal", width: 8 }, { header: "N°", width: 13 }, { header: "Pièce", width: 15 }, { header: "Libellé", width: 48 }, { header: "Tiers", width: 28 }, money("Débit"), money("Crédit"), money("Solde", false), { header: "Lettre", width: 8 }], rows: [], bold: [] };
  const byAccount = new Map<string, Row[]>();
  for (const r of rows) if (r.journal !== "AN") (byAccount.get(r.account) ?? byAccount.set(r.account, []).get(r.account)!).push(r);
  for (const t of trial) {
    let balance = openings.get(t.account) ?? 0;
    ledger.bold!.push(ledger.rows.length);
    ledger.rows.push([t.account, t.label, null, null, null, null, "Solde à l'ouverture", null, null, null, balance, null]);
    for (const r of byAccount.get(t.account) ?? []) {
      balance += r.debit - r.credit;
      ledger.rows.push([r.account, t.label, r.date, r.journal, r.number, r.piece, r.label, r.party, r.debit || null, r.credit || null, balance, r.letter]);
    }
  }
  const year = to.slice(0, 4);
  return [
    statement("Actif", "assets"), statement("Passif", "liabilities"), statement("État de résultat", "income"), statement("Flux de trésorerie", "cash"), taxSheet(to.slice(0, 4), tx),
    balanceSheet("Balance générale", trial, false),
    balanceSheet("Balance des tiers", byParty.filter((r) => r.partyId), true),
    {
      name: "Livre-journal", filter: true,
      columns: [{ header: "N°", width: 13 }, { header: "Journal", width: 18 }, { header: "Date", type: "date", width: 11 }, { header: "Pièce", width: 15 }, { header: "Compte", width: 10 }, { header: "Intitulé", width: 36 }, { header: "Libellé", width: 48 }, { header: "Tiers", width: 28 }, money("Débit"), money("Crédit")],
      rows: rows.map((r) => [r.number ?? "provisoire", journalLabel(r.journal, own), r.date, r.piece, r.account, r.accountLabel, r.label, r.party, r.debit || null, r.credit || null]),
    },
    ledger,
    {
      name: "Immobilisations", filter: true,
      columns: [{ header: "Bien", width: 40 }, { header: "Compte", width: 10 }, { header: "Mise en service", type: "date", width: 14 }, { header: "Taux", type: "rate", width: 9 }, money("Prix HT"), money("Amorti avant"), money(`Dotation ${year}`), money("Valeur nette"), { header: "Cédé le", type: "date", width: 11 }],
      rows: listAssets(year, tx).map((a) => [a.label, a.account, a.startDate, a.rateBp, a.cost, a.before || null, a.amount || null, a.net, a.disposedOn]),
    },
  ];
}
