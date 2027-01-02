import { eq } from "drizzle-orm";
import {
  computeDeclaration, declarationDrift, DEFAULT_TAX_SETTINGS, emptyInputs, formatAmount, latePenalty, monthlyDeadline, NO_WITHHOLDING, periodEnd, periodLabel, roundHalfUp, shiftPeriod,
  type Declaration, type DeclarationInputs, type DeclarationMonth, type MonthFigures, type TaxGroup, type TaxSettings, type VatLine,
} from "@app/shared";
import { getSetting } from "../../core/services";
import { users } from "../../core/schema";
import { db, type Tx } from "../../db/client";
import { raw } from "../../db/raw";
import { ChainQuota } from "../../lib/chain";
import { frDate, localToday } from "../../lib/http";
import { runHook } from "../hooks";
import { listSome } from "../issues";
import { paymentSettings } from "../payments/service";
import { DEDUCTED_ON } from "../purchases/service";
import { taxDeclarations } from "./schema";

export const taxSettings = (tx: Tx = db) => getSetting<TaxSettings>("accounting", DEFAULT_TAX_SETTINGS, tx);

/* ───────────────────────────── journals ───────────────────────────── */

/** One validated invoice or credit note, as in the sales and purchase journals. Amounts are positive. */
export interface JournalRow {
  id: number;
  type: "invoice" | "credit_note";
  number: string;
  date: string;
  partyId: number;
  partyName: string;
  matriculeFiscal: string | null;
  /** Supplier invoices: the day it arrived, when typed. */
  receivedOn: string | null;
  /** The supplier's own number. */
  supplierReference: string | null;
  /** Sold without TVA to an exempt customer. */
  vatExempt: boolean;
  exemptionRef: string | null;
  isCompany: boolean;
  taxGroups: TaxGroup[];
  net: number;
  fodec: number;
  fodecBase: number;
  tax: number;
  stamp: number;
  total: number;
}

export interface WithholdingRow {
  id: number;
  number: string;
  date: string;
  partyId: number;
  partyName: string;
  matriculeFiscal: string | null;
  documents: string | null;
  certificate: string | null;
  /** TEJ operation, when it was chosen. */
  code: string | null;
  rateBp: number;
  base: number;
  amount: number;
}

type RawJournal = Omit<JournalRow, "taxGroups" | "vatExempt" | "isCompany"> & { taxGroups: string; vatExempt: number; isCompany: number };

/**
 * The declaration adds up these very rows, so a journal always equals the figure it details.
 * Raw statements run on the open connection, inside the caller's transaction if there is one.
 */
export function journal(kind: "sales" | "purchases", from: string, to: string): JournalRow[] {
  const rows = kind === "sales"
    ? raw().all<RawJournal>(
        `select d.id, d.type, d.number, d.date, d.customer_id as partyId, coalesce(json_extract(d.customer_snapshot, '$.name'), c.name) as partyName,
           coalesce(nullif(json_extract(d.customer_snapshot, '$.matriculeFiscal'), ''), nullif(c.matricule_fiscal, '')) as matriculeFiscal, null as supplierReference, null as receivedOn,
           coalesce(json_extract(d.customer_snapshot, '$.vatExempt'), c.vat_exempt) as vatExempt,
           coalesce(nullif(json_extract(d.customer_snapshot, '$.exemptionRef'), ''), nullif(c.exemption_ref, '')) as exemptionRef, c.kind = 'company' as isCompany,
           d.tax_groups as taxGroups, d.net, d.fodec, d.tax, d.stamp, d.total,
           (select coalesce(sum(l.net), 0) from sales_document_lines l where l.document_id = d.id and l.fodec = 1) as fodecBase
         from sales_documents d join customers c on c.id = d.customer_id
         where d.type in ('invoice', 'credit_note') and d.status = 'validated' and d.date between ? and ? order by d.date, d.type desc, d.number`, from, to)
    : raw().all<RawJournal>(
        `select d.id, d.type, d.number, d.date, d.supplier_id as partyId, coalesce(json_extract(d.supplier_snapshot, '$.name'), s.name) as partyName,
           coalesce(nullif(json_extract(d.supplier_snapshot, '$.matriculeFiscal'), ''), nullif(s.matricule_fiscal, '')) as matriculeFiscal, d.supplier_reference as supplierReference, d.received_on as receivedOn,
           0 as vatExempt, null as exemptionRef, 1 as isCompany, d.tax_groups as taxGroups, d.net, d.fodec, d.tax, d.stamp, d.total, 0 as fodecBase
         from purchase_documents d join suppliers s on s.id = d.supplier_id
         where d.type in ('invoice', 'credit_note') and d.status = 'validated' and ${DEDUCTED_ON} between ? and ? order by ${DEDUCTED_ON}, d.type desc, d.number`, from, to);
  return rows.map((r) => ({ ...r, taxGroups: JSON.parse(r.taxGroups) as TaxGroup[], vatExempt: !!r.vatExempt, isCompany: !!r.isCompany }));
}

/** Withholdings that stand: same rule as the « Retenues à la source » screen (dates are payment dates). */
export const withholdings = (kind: "customer" | "supplier", from: string, to: string) =>
  raw().all<WithholdingRow>(
    `select p.id, p.number, p.date, coalesce(p.customer_id, p.supplier_id) as partyId, coalesce(c.name, s.name) as partyName,
       nullif(coalesce(c.matricule_fiscal, s.matricule_fiscal), '') as matriculeFiscal, nullif(p.withholding_ref, '') as certificate,
       (select group_concat(coalesce(sd.number, pd.supplier_reference, pd.number), ', ') from payment_allocations a
          left join sales_documents sd on a.module = 'sales' and sd.id = a.document_id
          left join purchase_documents pd on a.module = 'purchases' and pd.id = a.document_id where a.payment_id = p.id) as documents,
       p.withholding_code as code, p.withholding_bp as rateBp, p.withholding_base as base, p.withholding as amount
     from payments p left join customers c on c.id = p.customer_id left join suppliers s on s.id = p.supplier_id
     where p.party_kind = ? and p.withholding > 0 and p.status = 'validated' and p.instrument_status <> 'rejected' and p.date between ? and ?
     order by p.date, p.id`, kind, from, to);

/* ───────────────────────────── figures of a month ───────────────────────────── */

function vatLines(rows: JournalRow[]): VatLine[] {
  const by = new Map<number, VatLine>();
  for (const g of rows.flatMap((r) => r.taxGroups)) {
    if (!g.rateBp) continue;
    const line = by.get(g.rateBp) ?? { rateBp: g.rateBp, base: 0, vat: 0 };
    line.base += g.base;
    line.vat += g.amount;
    by.set(g.rateBp, line);
  }
  return [...by.values()].sort((a, b) => a.rateBp - b.rateBp);
}
const untaxed = (r: JournalRow) => r.taxGroups.reduce((s, g) => s + (g.rateBp ? 0 : g.base), 0);
/** Invoices count for, credit notes against. */
const net = (rows: JournalRow[], of: (r: JournalRow) => number) => rows.reduce((s, r) => s + (r.type === "invoice" ? 1 : -1) * of(r), 0);

export function monthFigures(period: string): MonthFigures {
  const [from, to] = [`${period}-01`, periodEnd(period)];
  const [sales, purchases, suffered] = [journal("sales", from, to), journal("purchases", from, to), withholdings("customer", from, to)];
  const of = (rows: JournalRow[], type: JournalRow["type"]) => rows.filter((r) => r.type === type);
  const rates = new Map<number, MonthFigures["withheld"][number]>();
  for (const w of withholdings("supplier", from, to)) {
    const g = rates.get(w.rateBp) ?? { rateBp: w.rateBp, count: 0, base: 0, amount: 0 };
    g.count++;
    g.base += w.base;
    g.amount += w.amount;
    rates.set(w.rateBp, g);
  }
  return {
    sales: {
      invoiceCount: of(sales, "invoice").length,
      creditCount: of(sales, "credit_note").length,
      invoiced: vatLines(of(sales, "invoice")),
      credited: vatLines(of(sales, "credit_note")),
      suspended: net(sales, (r) => (r.vatExempt ? untaxed(r) : 0)),
      exempt: net(sales, (r) => (r.vatExempt ? 0 : untaxed(r))),
      fodecBase: net(sales, (r) => r.fodecBase),
      fodec: net(sales, (r) => r.fodec),
      stampCount: sales.filter((r) => r.stamp > 0).length,
      stamp: sales.reduce((s, r) => s + r.stamp, 0),
      turnover: net(sales, (r) => r.total - r.stamp),
    },
    purchases: {
      invoiceCount: of(purchases, "invoice").length,
      creditCount: of(purchases, "credit_note").length,
      invoiced: vatLines(of(purchases, "invoice")),
      credited: vatLines(of(purchases, "credit_note")),
      untaxed: net(purchases, untaxed),
    },
    withheld: [...rates.values()].sort((a, b) => a.rateBp - b.rateBp),
    suffered: {
      count: suffered.length,
      base: suffered.reduce((s, w) => s + w.base, 0),
      amount: suffered.reduce((s, w) => s + w.amount, 0),
      missing: suffered.filter((w) => !w.certificate).length,
    },
  };
}

/* ───────────────────────────── checks before filing ───────────────────────────── */

export interface TaxCheck {
  /** block: can't be filed; warn: probably wrong; info: to know. */
  level: "block" | "warn" | "info";
  title: string;
  detail: string;
  items: { label: string; url: string }[];
}

const MAX_ITEMS = 8;

/** Deliveries between two dates not invoiced at the end of `until` (default: not invoiced at all), with the TVA of what is left. */
function uninvoicedTax(from: string, to: string, until: string | undefined, tx: Tx) {
  const quota = new ChainQuota(tx, "sales", "invoice", { validatedOnly: true, until });
  const out = new Map<number, { id: number; number: string; name: string; tax: number }>();
  const lines = raw().all<{ line: number; quantity: number; vat: number; id: number; number: string; name: string }>(
    `select l.id as line, l.quantity, l.tax as vat, d.id, d.number, c.name from sales_documents d join customers c on c.id = d.customer_id join sales_document_lines l on l.document_id = d.id
     where d.type = 'delivery' and d.status = 'validated' and d.date between ? and ? and l.quantity > 0 order by d.date, d.id, l.position`, from, to);
  quota.preload(lines.map((l) => l.line));
  for (const l of lines) {
    const left = quota.takeUpTo(l.line, l.quantity);
    if (!left) continue;
    const doc = out.get(l.id) ?? { id: l.id, number: l.number, name: l.name, tax: 0 };
    doc.tax += roundHalfUp((l.vat * left) / l.quantity);
    out.set(l.id, doc);
  }
  return [...out.values()];
}

/** Validated invoices made from a delivery after a date: "FA26-00037 du 02/03/2026". */
const invoicedAfter = (deliveryId: number, date: string) => raw().all<{ number: string; date: string }>(
  `with recursive tree(id) as (
     select id from sales_document_lines where document_id = ?
     union
     select l.id from sales_document_lines l join tree t on l.source_line_id = t.id
   )
   select distinct d.number, d.date from sales_document_lines l join tree t on t.id = l.id join sales_documents d on d.id = l.document_id
   where d.type = 'invoice' and d.status = 'validated' and d.date > ? order by d.date, d.number`, deliveryId, date)
  .map((i) => `${i.number} du ${frDate(i.date)}`).join(", ");

/** `carried`: TVA credit of the month before. */
export function taxChecks(period: string, f: MonthFigures, inputs: DeclarationInputs, carried: PreviousCredit, tx: Tx = db): TaxCheck[] {
  const [from, to] = [`${period}-01`, periodEnd(period)];
  const s = taxSettings(tx);
  const checks: TaxCheck[] = [];
  const add = (level: TaxCheck["level"], title: string, detail: string, items: TaxCheck["items"] = []) =>
    checks.push({ level, title, detail, items: items.slice(0, MAX_ITEMS) });
  const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;

  if (localToday() <= to) add("block", "Le mois n'est pas terminé", `La déclaration de ${periodLabel(period)} pourra être déposée à partir du mois suivant. Les montants affichés sont provisoires.`);

  const drafts = raw().all<{ id: number; type: string; name: string; total: number; module: string }>(
    `select d.id, d.type, c.name, d.total, 'sales' as module from sales_documents d join customers c on c.id = d.customer_id
       where d.type in ('invoice', 'credit_note') and d.status = 'draft' and d.date between ? and ?
     union all select d.id, d.type, s.name, d.total, 'purchases' from purchase_documents d join suppliers s on s.id = d.supplier_id
       where d.type in ('invoice', 'credit_note') and d.status = 'draft' and ${DEDUCTED_ON} between ? and ?`, from, to, from, to);
  if (drafts.length) {
    add("warn", plural(drafts.length, "facture ou avoir en brouillon", "factures ou avoirs en brouillon"), "Ils ne sont pas comptés. Une fois le mois déclaré, ils ne pourront plus être validés à cette date.",
      drafts.map((d) => ({ label: `${d.name} · ${formatAmount(d.total)}`, url: `/${d.module}/${d.id}` })));
  }

  // goods: the TVA is due at delivery (art. 5 of the code), whenever the invoice comes
  const dueNow = uninvoicedTax(from, to, to, tx);
  const notInvoiced = uninvoicedTax(from, to, undefined, tx);
  const stillLeft = new Map(notInvoiced.map((d) => [d.id, d.tax]));
  if (notInvoiced.length) {
    const vat = notInvoiced.reduce((n, d) => n + d.tax, 0);
    add("warn", `${plural(notInvoiced.length, "livraison du mois non facturée", "livraisons du mois non facturées")}${vat ? ` : ${formatAmount(vat)} DT de TVA` : ""}`, `Pour des marchandises, la TVA est due dès la livraison. Le plus simple est de les facturer dans le mois.${vat ? ` Sinon, ajoutez ${formatAmount(vat)} DT dans « TVA à reverser », et déduisez-les le mois de la facture dans « TVA à déduire » : l'application vous le rappellera.` : ""}`,
      notInvoiced.map((d) => ({ label: `${d.number} · ${d.name} · TVA ${formatAmount(d.tax)}`, url: `/sales/${d.id}` })));
  }
  const invoicedLater = dueNow.map((d) => ({ ...d, tax: d.tax - (stillLeft.get(d.id) ?? 0) })).filter((d) => d.tax > 0);
  if (invoicedLater.length) {
    const vat = invoicedLater.reduce((n, d) => n + d.tax, 0);
    const covered = inputs.vatRepayOther >= dueNow.reduce((n, d) => n + d.tax, 0);
    add(covered ? "info" : "warn", `${plural(invoicedLater.length, "livraison du mois facturée", "livraisons du mois facturées")} un autre mois : ${formatAmount(vat)} DT de TVA`,
      covered
        ? `« TVA à reverser » couvre cette TVA, due en ${periodLabel(period)}. Pensez à la déduire dans « TVA à déduire » le mois de la facture.`
        : `Pour des marchandises, la TVA est due dès la livraison, donc en ${periodLabel(period)}. Ajoutez ${formatAmount(vat)} DT dans « TVA à reverser », et déduisez-les le mois de la facture dans « TVA à déduire ».`,
      invoicedLater.map((d) => {
        const invoices = invoicedAfter(d.id, to);
        return { label: `${d.number} · ${d.name}${invoices ? ` · facture ${invoices}` : ""} · TVA ${formatAmount(d.tax)}`, url: `/sales/${d.id}` };
      }));
  }
  // …and is counted again with the invoice, when it was added by hand in the month of the delivery
  const late = raw().all<{ id: number; number: string; name: string; month: string; tax: number }>(
    `select i.id, i.number, c.name, substr(d.date, 1, 7) as month, sum(il.tax) as tax
     from sales_document_lines il join sales_documents i on i.id = il.document_id join customers c on c.id = i.customer_id
       join sales_document_lines dl on dl.id = il.source_line_id join sales_documents d on d.id = dl.document_id
     where i.type = 'invoice' and i.status = 'validated' and i.date between ? and ? and d.type = 'delivery' and d.date < ? and il.tax > 0
     group by i.id, month order by i.date, i.id`, from, to, from)
    .filter((r) => (declarationRow(r.month, tx)?.inputs?.vatRepayOther ?? 0) > 0);
  if (late.length) {
    const vat = late.reduce((n, r) => n + r.tax, 0);
    const done = inputs.vatDeductionOther > 0;
    add(done ? "info" : "warn", `TVA peut-être déjà déclarée à la livraison : ${formatAmount(vat)} DT`, `Ces factures portent sur des livraisons d'un mois où vous avez rempli « TVA à reverser ». Si c'était pour ces livraisons, ${done ? "vérifiez que « TVA à déduire » reprend leur TVA" : "saisissez leur TVA dans « TVA à déduire »"} : sinon vous la payez deux fois.`,
      late.map((r) => ({ label: `${r.number} · ${r.name} · livrée en ${periodLabel(r.month)} · TVA ${formatAmount(r.tax)}`, url: `/sales/${r.id}` })));
  }
  const untaxed = raw().all<{ id: number; number: string; name: string; net: number }>(
    `select d.id, d.number, c.name, sum(l.net) as net from sales_document_lines l join sales_documents d on d.id = l.document_id join customers c on c.id = d.customer_id
       join product_variants v on v.id = l.variant_id join products p on p.id = v.product_id join tax_rates t on t.id = p.tax_rate_id
     where d.type = 'invoice' and d.status = 'validated' and d.date between ? and ? and l.tax_bp = 0 and l.net > 0 and t.rate_bp > 0 and json_extract(d.customer_snapshot, '$.vatExempt') is not 1
     group by d.id order by d.date, d.id`, from, to);
  if (untaxed.length) {
    add("warn", `${plural(untaxed.length, "facture", "factures")} sans TVA à un client qui n'est pas exonéré`, "L'article a normalement une TVA. Si c'est une erreur, corrigez la facture, ou faites un avoir et une nouvelle facture.",
      untaxed.map((d) => ({ label: `${d.number} · ${d.name} · ${formatAmount(d.net)} HT`, url: `/sales/${d.id}` })));
  }

  const sales = journal("sales", from, to);
  const purchases = journal("purchases", from, to);
  const noMf = sales.filter((r) => r.isCompany && !r.matriculeFiscal);
  if (noMf.length) add("warn", plural(noMf.length, "facture à une société sans matricule fiscal", "factures à des sociétés sans matricule fiscal"), "Le matricule fiscal du client est obligatoire sur la facture.", noMf.map((r) => ({ label: `${r.number} · ${r.partyName}`, url: `/sales/${r.id}` })));
  const supplierNoMf = purchases.filter((r) => r.tax > 0 && !r.matriculeFiscal);
  if (supplierNoMf.length) {
    add("warn", plural(supplierNoMf.length, "facture fournisseur sans matricule fiscal", "factures fournisseurs sans matricule fiscal"), "Sans facture conforme, la TVA n'est pas déductible. Complétez la fiche du fournisseur.",
      supplierNoMf.map((r) => ({ label: `${r.supplierReference ?? r.number} · ${r.partyName} · TVA ${formatAmount(r.tax)}`, url: `/purchases/${r.id}` })));
  }
  const noCertificate = sales.filter((r) => r.type === "invoice" && r.vatExempt && !r.exemptionRef);
  if (noCertificate.length) add("warn", plural(noCertificate.length, "vente sans TVA sans n° d'attestation", "ventes sans TVA sans n° d'attestation"), "Une vente en suspension ou en exonération se justifie par l'attestation du client.", noCertificate.map((r) => ({ label: `${r.number} · ${r.partyName}`, url: `/sales/${r.id}` })));

  const out = raw().all<{ id: number; number: string; name: string; amount: number; method: string; withholding: number; usual: string | null; largest: number }>(
    `select p.id, p.number, s.name, p.amount, p.method, p.withholding, s.withholding_code as usual,
       (select coalesce(max(d.total), 0) from payment_allocations a join purchase_documents d on d.id = a.document_id where a.payment_id = p.id and a.module = 'purchases') as largest from payments p join suppliers s on s.id = p.supplier_id
     where p.party_kind = 'supplier' and p.direction = 'out' and p.status = 'validated' and p.instrument_status <> 'rejected' and p.date between ? and ? order by p.date, p.id`, from, to);
  const link = (p: { id: number; number: string; name: string; amount: number }) => ({ label: `${p.number} · ${p.name} · ${formatAmount(p.amount)}`, url: `/payments/${p.id}` });
  const threshold = paymentSettings(tx).withholdingThreshold;
  // the threshold is reached by the payment or by the invoice it pays, even in small instalments
  const bare = out.filter((p) => !p.withholding && p.usual !== NO_WITHHOLDING && Math.max(p.amount, p.largest) >= threshold);
  if (bare.length) add("warn", plural(bare.length, "règlement fournisseur sans retenue à la source", "règlements fournisseurs sans retenue à la source"), `La retenue s'applique dès que la facture ou le règlement atteint ${formatAmount(threshold)} DT (sauf eau, électricité, téléphone, assurance, leasing… : indiquez-le alors dans la fiche du fournisseur). Une retenue oubliée reste due par vous, avec une pénalité du même montant.`, bare.map(link));
  const cashOut = out.filter((p) => p.method === "cash" && p.amount >= s.cashThreshold);
  if (cashOut.length) add("warn", plural(cashOut.length, "fournisseur payé en espèces au-dessus du seuil", "fournisseurs payés en espèces au-dessus du seuil"), `Un achat réglé en espèces à partir de ${formatAmount(s.cashThreshold)} DT expose à une amende de 20 % du montant (2 000 DT au moins).`, cashOut.map(link));
  const cashIn = raw().all<{ id: number; number: string; name: string; amount: number }>(
    `select p.id, p.number, c.name, p.amount from payments p join customers c on c.id = p.customer_id
     where p.party_kind = 'customer' and p.direction = 'in' and p.method = 'cash' and p.status = 'validated' and p.amount >= ? and p.date between ? and ? order by p.date, p.id`, s.cashThreshold, from, to);
  if (cashIn.length) add("info", plural(cashIn.length, "encaissement en espèces à signaler", "encaissements en espèces à signaler"), "À reprendre, avec l'identité du client, dans la déclaration annuelle de l'employeur.", cashIn.map(link));

  if (f.sales.fodec) add("warn", "FODEC facturé à des clients", "Le FODEC est dû par les fabricants et à l'importation. Un revendeur ne le facture pas : si vous n'êtes pas fabricant, décochez-le sur les produits concernés. Ce qui a été facturé est repris dans la déclaration.");
  const exported = f.sales.suspended + f.sales.exempt;
  if (inputs.exports > Math.max(0, exported)) add("warn", "Exportations supérieures aux ventes sans TVA", `Vous indiquez ${formatAmount(inputs.exports)} d'exportations pour ${formatAmount(exported)} de ventes sans TVA.`);
  if (f.suffered.missing) add("info", plural(f.suffered.missing, "retenue subie sans certificat", "retenues subies sans certificat"), "Sans certificat, elle ne pourra pas être déduite de votre impôt annuel.", [{ label: "Voir les certificats manquants", url: "/payments/withholdings?kind=clients&missing=1" }]);
  if (!inputs.payrollGross) add("info", "Aucun salaire saisi", "L'application ne gère pas la paie. S'il y a des salariés, saisissez les salaires bruts et l'impôt retenu.");

  // expenses and salaries typed in the accounts, when they are kept here: the declaration does not know them
  const [books] = runHook("declaration.typedInBooks", tx, period);
  if (books) {
    const link = [{ label: "Voir les écritures saisies", url: books.url }];
    if (books.expenses.vat > inputs.otherLocal.vat + inputs.otherImport.vat) add("warn", `Comptabilité : ${formatAmount(books.expenses.vat)} DT de TVA sur des dépenses`, "Ces dépenses n'ont pas de facture dans « Achats ». Cliquez sur « Reprendre » dans « TVA sur les achats hors application », sinon vous ne la récupérez pas.", link);
    if (books.income.vat > inputs.vatRepayOther) add("warn", `Comptabilité : ${formatAmount(books.income.vat)} DT de TVA sur d'autres recettes`, "Ces recettes n'ont pas de facture dans « Ventes » : leur TVA est à déclarer. Cliquez sur « Reprendre » dans « Autres éléments ».", link);
    if (books.assets.vat > inputs.realEstate.vat + inputs.equipmentLocal.vat + inputs.equipmentImport.vat) add("warn", `Comptabilité : ${formatAmount(books.assets.vat)} DT de TVA sur des immobilisations`, "Cliquez sur « Reprendre » dans « TVA sur les achats hors application », sinon vous ne la récupérez pas.", link);
    if (books.salaries.gross && books.salaries.gross !== inputs.payrollGross) add("warn", `Comptabilité : ${formatAmount(books.salaries.gross)} DT de salaires bruts`, "Le montant saisi dans la déclaration est différent. La TFP, le FOPROLOS et l'impôt retenu en dépendent. « Reprendre », dans « Salaires », met les mêmes montants.", link);
  }

  const before = shiftPeriod(period, -1);
  const previous = [{ label: `Ouvrir ${periodLabel(before)}`, url: `/accounting/declarations/${before}` }];
  if (inputs.openingCredit == null && carried.provisional) {
    add("warn", `La déclaration de ${periodLabel(before)} n'est pas déposée dans l'application`, `${carried.credit ? `Le crédit de TVA repris, ${formatAmount(carried.credit)} DT, est celui calculé à ce jour : il peut encore changer.` : "Aucun crédit de TVA n'est repris : à ce jour, l'application n'en calcule pas pour ce mois-là."} Déposez-la d'abord, ou saisissez le crédit du mois précédent.`, previous);
  } else if (inputs.openingCredit != null && !carried.provisional && inputs.openingCredit !== carried.credit) {
    add("warn", "Le crédit de TVA saisi n'est pas celui du mois précédent", `Vous avez saisi ${formatAmount(inputs.openingCredit)} DT ; la déclaration déposée de ${periodLabel(before)} en laisse ${formatAmount(carried.credit)}. Videz le champ pour reprendre ce montant.`, previous);
  }
  return checks;
}

/* ───────────────────────────── declaration ───────────────────────────── */

export const declarationRow = (period: string, tx: Tx = db) => tx.select().from(taxDeclarations).where(eq(taxDeclarations.period, period)).get();

/** TVA credit left by the month before. Provisional while that month is not filed: as it stands now. */
export interface PreviousCredit { credit: number; provisional: boolean }

const MAX_CHAIN = 24;
/**
 * The credit goes from month to month, also through those not filed yet: the running month would otherwise show
 * too much TVA to pay until the last one is filed. It starts from a filed month, a credit typed by hand or an empty month.
 */
export function previousCredit(period: string, tx: Tx = db, known = new Map<string, PreviousCredit>(), depth = 0): PreviousCredit {
  const found = known.get(period);
  if (found) return found;
  const before = shiftPeriod(period, -1);
  const row = declarationRow(before, tx);
  let out: PreviousCredit = { credit: 0, provisional: true };
  if (row?.status === "filed") out = { credit: row.snapshot!.declaration.vat.credit, provisional: false };
  else if (depth < MAX_CHAIN) {
    const figures = monthFigures(before);
    if (row || figures.sales.invoiceCount + figures.sales.creditCount + figures.purchases.invoiceCount + figures.purchases.creditCount) {
      const inputs = { ...emptyInputs(), ...row?.inputs };
      const opening = inputs.openingCredit ?? previousCredit(before, tx, known, depth + 1).credit;
      out.credit = computeDeclaration(figures, inputs, taxSettings(tx), opening).vat.credit;
    }
  }
  known.set(period, out);
  return out;
}

/** The rates a month was filed with: a rate changed in the settings since is no change of that month. */
function filedRates(filed: Declaration, settings: TaxSettings): TaxSettings {
  const rate = (key: string, now: number) => filed.sections.flatMap((x) => x.lines).find((l) => l.key === key)?.rateBp ?? now;
  return { ...settings, tfpBp: rate("tfp", settings.tfpBp), foprolosBp: rate("foprolos", settings.foprolosBp), tclBp: rate("tcl", settings.tclBp), tclExportBp: rate("tcl-export", settings.tclExportBp) };
}

/** A month reopened after it was filed: what was declared and paid then. Only the difference is still to pay. */
function filedBefore(row: ReturnType<typeof declarationRow>, total: number) {
  if (row?.status !== "draft" || !row.snapshot || !row.filedOn) return null;
  const before = row.snapshot.declaration.total;
  return { filedOn: row.filedOn, reference: row.reference, total: before, left: Math.max(0, total - before) };
}

/** `checks: false` leaves out what to verify before filing: most of the work, for a screen that follows many months. */
export function loadDeclaration(period: string, tx: Tx = db, { checks = true }: { checks?: boolean } = {}) {
  const row = declarationRow(period, tx);
  const settings = taxSettings(tx);
  const inputs: DeclarationInputs = { ...emptyInputs(), ...row?.inputs };
  const current = monthFigures(period);
  const carried = previousCredit(period, tx);
  const filed = row?.status === "filed" ? row.snapshot! : null;
  const now = computeDeclaration(current, inputs, filed ? filedRates(filed.declaration, settings) : settings, carried.credit);
  const declaration = filed?.declaration ?? now;
  const deadline = monthlyDeadline(period, settings.filer);
  const today = localToday();
  const earlier = filedBefore(row, declaration.total);
  const late = (total: number, paidOn: string) => latePenalty(total, deadline, paidOn);
  return {
    period,
    status: row?.status ?? ("draft" as const),
    inputs,
    settings,
    figures: filed?.figures ?? current,
    previousCredit: carried.credit,
    previousProvisional: carried.provisional,
    declaration,
    checks: filed || !checks ? [] : taxChecks(period, current, inputs, carried, tx),
    /** Filed, and the documents have changed since: a corrective declaration may be needed. */
    drift: filed ? declarationDrift(filed.declaration, now) : [],
    deadline,
    penalty: earlier ? late(earlier.total, earlier.filedOn) + late(earlier.left, today) : late(declaration.total, filed ? row!.filedOn! : today),
    /** Reopened: the last time it was filed. */
    earlier,
    filedOn: filed ? row!.filedOn : null,
    filedByName: filed && row?.filedBy ? tx.select({ name: users.name }).from(users).where(eq(users.id, row.filedBy)).get()?.name ?? null : null,
    reference: filed ? row!.reference : null,
    reopened: row?.reopened ?? 0,
    updatedAt: row?.updatedAt ?? null,
  };
}

/** Where the declaration of each month stands. */
export function declarationMonths(periods: string[], tx: Tx = db): DeclarationMonth[] {
  const today = localToday();
  const settings = taxSettings(tx);
  const credits = new Map<string, PreviousCredit>();
  return periods.map((period) => {
    const row = declarationRow(period, tx);
    const declaration: Declaration = row?.status === "filed"
      ? row.snapshot!.declaration
      : computeDeclaration(monthFigures(period), { ...emptyInputs(), ...row?.inputs }, settings, previousCredit(period, tx, credits).credit);
    const deadline = monthlyDeadline(period, settings.filer);
    return {
      period, deadline,
      state: row?.status === "filed" ? "filed" : period === today.slice(0, 7) ? "running" : deadline < today ? "late" : "due",
      vatDue: declaration.vat.due, vatCredit: declaration.vat.credit, total: declaration.total,
      filedOn: row?.status === "filed" ? row.filedOn : null, reference: row?.status === "filed" ? row.reference : null,
      refile: !!filedBefore(row, declaration.total),
    };
  });
}

/**
 * The months of a year up to the current one, latest first. `books`: once filed, what the accounts say of its payment.
 * `also`: months of the years before that are still to file (December, in January).
 */
export function yearOverview(year: string, also: string[] = [], tx: Tx = db) {
  const now = localToday().slice(0, 7);
  const months = declarationMonths([...Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`).filter((p) => p <= now).reverse(), ...also], tx);
  const books = inBooks(months.map((m) => m.period), tx);
  return months.map((m) => ({ ...m, books: books?.get(m.period) ?? null }));
}

/** Null when the accounts are not kept here. */
export const inBooks = (periods: string[], tx: Tx = db) => runHook("declaration.inBooks", tx, periods)[0] ?? null;

/** The declaration with what the accounts know of it, for its screen. */
export const declarationView = (period: string) => ({
  ...loadDeclaration(period),
  books: inBooks([period])?.get(period) ?? null,
  typedInBooks: runHook("declaration.typedInBooks", db, period)[0] ?? null,
});

export const blockers = (checks: TaxCheck[]) => listSome(checks.filter((c) => c.level === "block").map((c) => c.title));
