import { formatAmount, operationOf, PAYMENT_METHOD_LABELS, periodEnd, periodLabel, shiftPeriod, tejOperation, type PaymentMethod } from "@app/shared";
import { DEFAULT_COMPANY, getSetting } from "../../core/services";
import { raw } from "../../db/raw";
import { frDate } from "../../lib/http";
import type { CellType, CellValue, Column, Sheet } from "../../lib/xlsx";
import { journal, loadDeclaration, monthFigures, taxChecks, withholdings, type JournalRow, type TaxCheck } from "./service";

/**
 * Everything the accountant needs to prepare and check the taxes of some months, in one workbook. The
 * journals are the rows the declaration adds up, so both always agree.
 */
const money = (header: string, sum = true): Column => ({ header, type: "amount", width: 14, sum });
const date = (header = "Date"): Column => ({ header, type: "date", width: 11 });
const LEVELS: Record<TaxCheck["level"], string> = { block: "Bloquant", warn: "À vérifier", info: "À savoir" };
const TYPES = { invoice: "Facture", credit_note: "Avoir" };

export const periodsBetween = (from: string, to: string) => {
  const out: string[] = [];
  for (let p = from; p <= to; p = shiftPeriod(p, 1)) out.push(p);
  return out;
};

/** Credit notes are negative, one pair of columns per TVA rate met. */
function journalSheet(kind: "sales" | "purchases", rows: JournalRow[]): Sheet {
  const sales = kind === "sales";
  const rates = [...new Set(rows.flatMap((r) => r.taxGroups.map((g) => g.rateBp)))].filter(Boolean).sort((a, b) => b - a);
  const pct = (bp: number) => `${String(bp / 100).replace(".", ",")} %`;
  return {
    name: sales ? "Ventes" : "Achats", filter: true,
    columns: [
      date(), { header: "Type", width: 9 }, { header: "N°", width: 16 },
      ...(sales ? [] : [{ header: "N° du fournisseur", width: 18 }, date("Reçue le")]),
      { header: sales ? "Client" : "Fournisseur", width: 32 }, { header: "Matricule fiscal", width: 20 },
      ...(sales ? [{ header: "Régime", width: 16 }, { header: "N° d'attestation", width: 18 }] : []),
      money("HT"), money("FODEC"),
      ...rates.flatMap((r) => [money(`Base TVA ${pct(r)}`), money(`TVA ${pct(r)}`)]),
      money("Base sans TVA"), money("Total TVA"), money("Timbre"), money("TTC"),
    ],
    rows: rows.map((r) => {
      const sign = r.type === "credit_note" ? -1 : 1;
      const group = (bp: number, of: "base" | "amount") => sign * r.taxGroups.reduce((s, g) => s + (g.rateBp === bp ? g[of] : 0), 0) || null;
      return [
        r.date, TYPES[r.type], r.number, ...(sales ? [] : [r.supplierReference, r.receivedOn]), r.partyName, r.matriculeFiscal,
        ...(sales ? [r.vatExempt ? "Sans TVA" : "Taxé", r.vatExempt ? r.exemptionRef : null] : []),
        sign * r.net, sign * r.fodec || null, ...rates.flatMap((bp) => [group(bp, "base"), group(bp, "amount")]), group(0, "base"), sign * r.tax || null, sign * r.stamp || null, sign * r.total,
      ];
    }),
  };
}

const STATUS: Record<string, string> = { pending: "En portefeuille", deposited: "Remis en banque", paid: "Encaissé ou débité", rejected: "Impayé" };

function paymentsSheet(from: string, to: string): Sheet {
  const rows = raw().all<{
    date: string; number: string; direction: "in" | "out"; name: string; mf: string | null; method: PaymentMethod; instrument: string | null; bank: string | null; dueDate: string | null; status: string;
    amount: number; withholding: number; documents: string | null; reference: string | null;
  }>(
    `select p.date, p.number, p.direction, coalesce(c.name, s.name) as name, nullif(coalesce(c.matricule_fiscal, s.matricule_fiscal), '') as mf, p.method, p.instrument_number as instrument, p.bank, p.due_date as dueDate,
       p.instrument_status as status, p.amount, p.withholding, p.reference,
       (select group_concat(coalesce(sd.number, pd.supplier_reference, pd.number), ', ') from payment_allocations a
          left join sales_documents sd on a.module = 'sales' and sd.id = a.document_id
          left join purchase_documents pd on a.module = 'purchases' and pd.id = a.document_id where a.payment_id = p.id) as documents
     from payments p left join customers c on c.id = p.customer_id left join suppliers s on s.id = p.supplier_id
     where p.status = 'validated' and p.date between ? and ? order by p.date, p.id`, from, to);
  return {
    name: "Règlements", filter: true,
    columns: [
      date(), { header: "N°", width: 13 }, { header: "Client ou fournisseur", width: 32 }, { header: "Matricule fiscal", width: 20 }, { header: "Mode", width: 12 }, { header: "N° chèque ou traite", width: 16 }, { header: "Banque", width: 14 }, date("Échéance"),
      { header: "État", width: 18 }, { header: "Factures réglées", width: 28 }, { header: "Référence", width: 16 }, money("Encaissé"), money("Décaissé"), money("Retenue"), money("Impayé"),
    ],
    rows: rows.map((p) => {
      // a bounced cheque settled nothing: apart, so that the totals are those of the money that counts
      const bounced = p.status === "rejected";
      return [p.date, p.number, p.name, p.mf, PAYMENT_METHOD_LABELS[p.method], p.instrument, p.bank, p.dueDate, p.instrument || bounced ? STATUS[p.status] : null, p.documents, p.reference,
        !bounced && p.direction === "in" ? p.amount : null, !bounced && p.direction === "out" ? p.amount : null, (!bounced && p.withholding) || null, bounced ? p.amount : null];
    }),
  };
}

type Loaded = ReturnType<typeof loadDeclaration>;

/** The declarations side by side, one column per month. */
function summarySheet(months: Loaded[]): Sheet {
  const company = getSetting("company", DEFAULT_COMPANY);
  const rows: CellValue[][] = [];
  const bold: number[] = [];
  const types: Record<string, CellType> = {};
  const add = (label: string, values: CellValue[], opts: { bold?: boolean; type?: CellType } = {}) => {
    if (opts.bold) bold.push(rows.length);
    if (opts.type) values.forEach((_, i) => { types[`${rows.length}:${i + 1}`] = opts.type!; });
    rows.push([label, ...values]);
  };
  add("Société", [company.legalName || company.name], { type: "text" });
  add("Matricule fiscal", [company.matriculeFiscal], { type: "text" });
  add("État", months.map((d) => (d.status === "filed" ? "Déposée" : "Provisoire")), { type: "text" });
  add("Date limite", months.map((d) => d.deadline), { type: "date" });
  add("Déposée le", months.map((d) => d.filedOn), { type: "date" });
  add("N° de dépôt", months.map((d) => d.reference), { type: "text" });
  add("", []);

  const keys = [...new Set(months.flatMap((d) => d.declaration.sections.map((x) => x.key)))];
  for (const key of keys) {
    const sections = months.map((d) => d.declaration.sections.find((x) => x.key === key));
    const lines = new Map(sections.flatMap((x) => (x?.lines ?? []).map((l) => [l.key, l] as const)));
    if (!lines.size) continue;
    add(sections.find(Boolean)!.title, [], { bold: true });
    for (const [k, l] of lines) {
      const values = sections.map((x) => x?.lines.find((y) => y.key === k));
      const label = `${l.label}${l.rateBp ? ` (${String(l.rateBp / 100).replace(".", ",")} %)` : ""}`;
      if (values.some((v) => v?.base)) add(`   ${label} : base`, values.map((v) => v?.base ?? null));
      add(`   ${label}`, values.map((v) => v?.amount ?? null));
    }
    if (key === "vat") add("   Crédit de TVA à reporter", months.map((d) => d.declaration.vat.credit || null));
    add("   À payer", sections.map((x) => x?.due ?? null), { bold: true });
  }
  add("Complément au minimum de perception", months.map((d) => d.declaration.minimumTopUp || null));
  add("Total à payer", months.map((d) => d.declaration.total), { bold: true });
  add("", []);
  add("Pour information", [], { bold: true });
  add("   Ventes en suspension de TVA", months.map((d) => d.declaration.information.suspended || null));
  add("   Ventes exonérées", months.map((d) => d.declaration.information.exempt || null));
  add("   Dont exportations", months.map((d) => d.declaration.information.exports || null));
  add("   Achats sans TVA", months.map((d) => d.declaration.information.untaxedPurchases || null));
  add("   Retenues subies", months.map((d) => d.declaration.information.suffered || null));
  return {
    name: "Synthèse", bold, types, rows,
    columns: [{ header: "En dinars", width: 62 }, ...months.map((d): Column => ({ header: periodLabel(d.period), type: "amount", width: 18 }))],
  };
}

function checksSheet(months: Loaded[]): Sheet {
  return {
    name: "Points à vérifier", filter: true,
    columns: [{ header: "Mois", width: 16 }, { header: "Niveau", width: 12 }, { header: "Point", width: 48 }, { header: "Explication", width: 80 }, { header: "Documents concernés (les premiers)", width: 60 }],
    rows: months.flatMap((d) => d.checks.map((c) => [periodLabel(d.period), LEVELS[c.level], c.title, c.detail, c.items.filter((i) => !i.url.startsWith("/accounting/")).map((i) => i.label).join("\n")])),
  };
}

/**
 * A month with its points to check. Once filed, its figures are frozen but the journals follow the documents: what
 * changed since is said, or the sheets would disagree without a word.
 */
function monthOf(period: string) {
  const d = loadDeclaration(period);
  if (d.status !== "filed") return d;
  const checks = taxChecks(period, monthFigures(period), d.inputs, { credit: d.previousCredit, provisional: d.previousProvisional }).filter((c) => c.level !== "block");
  const drift: TaxCheck[] = d.drift.length ? [{
    level: "warn", title: "Montants changés depuis le dépôt", items: [{ label: `Déclaration de ${periodLabel(period)}`, url: `/accounting/declarations/${period}` }],
    detail: `La synthèse garde ce qui a été déposé, les autres feuilles montrent les documents d'aujourd'hui. ${d.drift.map((x) => `${x.label} : ${formatAmount(x.filed)} déposé, ${formatAmount(x.now)} à ce jour`).join(" ; ")}.`,
  }] : [];
  return { ...d, checks: [...drift, ...checks] };
}

export function buildDossier(from: string, to: string) {
  const [first, last] = [`${from}-01`, periodEnd(to)];
  const months = periodsBetween(from, to).map(monthOf);
  const withheld = withholdings("supplier", first, last);
  const suffered = withholdings("customer", first, last);
  const sheets: Sheet[] = [
    summarySheet(months),
    checksSheet(months),
    journalSheet("sales", journal("sales", first, last)),
    journalSheet("purchases", journal("purchases", first, last)),
    {
      name: "Retenues opérées", filter: true,
      columns: [date(), { header: "Certificat", width: 13 }, { header: "Bénéficiaire", width: 32 }, { header: "Matricule fiscal", width: 20 }, { header: "Factures", width: 28 }, { header: "Nature", width: 48 }, { header: "Taux", type: "rate", width: 9 }, money("Base TTC"), money("Retenue")],
      rows: withheld.map((w) => [w.date, w.number, w.partyName, w.matriculeFiscal, w.documents, tejOperation(operationOf(w.code, w.rateBp))?.label ?? null, w.rateBp, w.base, w.amount]),
    },
    {
      name: "Retenues subies", filter: true,
      columns: [date(), { header: "Règlement", width: 13 }, { header: "Client", width: 32 }, { header: "Matricule fiscal", width: 20 }, { header: "Factures", width: 28 }, { header: "N° de certificat reçu", width: 22 }, { header: "Taux", type: "rate", width: 9 }, money("Base TTC"), money("Retenue")],
      rows: suffered.map((w) => [w.date, w.number, w.partyName, w.matriculeFiscal, w.documents, w.certificate, w.rateBp, w.base, w.amount]),
    },
    paymentsSheet(first, last),
  ];
  return { months, sheets };
}

/** What is in the workbook, before it is downloaded. */
export function dossierPreview(from: string, to: string) {
  const { months, sheets } = buildDossier(from, to);
  return {
    from, to,
    months: months.map((d) => ({ period: d.period, status: d.status, deadline: d.deadline, filedOn: d.filedOn, total: d.declaration.total, checks: d.checks.filter((c) => c.level !== "info").length })),
    checks: months.flatMap((d) => d.checks.map((c) => ({ ...c, period: d.period }))),
    sheets: sheets.slice(2).map((s) => ({
      name: s.name, rows: s.rows.length,
      totals: s.columns.flatMap((c, i) => (c.sum && !/^(Base TVA|TVA) /.test(c.header) ? [{ label: c.header, amount: s.rows.reduce((n, r) => n + ((r[i] as number | null) ?? 0), 0) }] : [])).filter((t) => t.amount),
    })),
  };
}

/** dossier-fiscal_2026-10.xlsx, dossier-fiscal_2026-10_2026-12.xlsx */
export const dossierName = (from: string, to: string) => `dossier-fiscal_${from === to ? from : `${from}_${to}`}.xlsx`;
export const dossierLabel = (from: string, to: string) => (from === to ? periodLabel(from) : `du ${frDate(`${from}-01`)} au ${frDate(periodEnd(to))}`);
