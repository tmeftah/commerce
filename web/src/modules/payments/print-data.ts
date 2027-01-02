import { companyFields, operationOf, partyFields, PAYMENT_LABELS, PAYMENT_METHOD_LABELS, tejOperation, type PartyKind, type PaymentMethod, type PrintData, type PrintKind } from "@app/shared";
import { api, type Paged } from "@/lib/api";
import { formatDate, todayISO } from "@/lib/utils";
import type { PrintSource } from "@/components/print/templates";
import type { Payment, PaymentRow, PaymentSettings } from "./api";
import type { Statement } from "./statement";

type Company = Record<string, string>;

/** A supplier payment with a withholding prints its certificate, the others a receipt. */
export const receiptKind = (p: Pick<Payment, "withholding" | "partyKind">): PrintKind => (p.withholding > 0 && p.partyKind === "supplier" ? "payments.certificate" : "payments.receipt");

export function paymentPrintData(p: Payment, company: Company, settings: PaymentSettings): PrintData {
  const certificate = receiptKind(p) === "payments.certificate";
  const cancelled = p.status === "cancelled";
  const bounced = !cancelled && p.instrumentStatus === "rejected";
  const fields = {
    ...companyFields(company), ...partyFields("Tiers", p.party), "Tiers.Libelle": p.partyKind === "customer" ? "Client" : "Fournisseur",
    "Document.Date": p.date, "Document.Mention": cancelled ? `Règlement annulé${p.cancelReason ? ` — ${p.cancelReason}` : ""}` : bounced ? `Effet impayé le ${formatDate(p.rejectedAt)}${p.rejectReason ? ` — ${p.rejectReason}` : ""}` : null,
    "Reglement.Numero": p.number, "Reglement.Mode": PAYMENT_METHOD_LABELS[p.method], "Reglement.NumeroEffet": p.instrumentNumber, "Reglement.Banque": p.bank, "Reglement.Echeance": p.dueDate, "Reglement.Notes": p.notes,
  };
  const watermark = cancelled ? "ANNULÉ" : bounced ? "IMPAYÉ" : undefined;
  // the supplier knows an invoice by their own number
  const numberOf = (a: Payment["allocations"][number]) => a.supplierReference || a.number;
  if (certificate) {
    const nature = tejOperation(operationOf(p.withholdingCode, p.withholdingBp))?.label ?? settings.withholdingRates.find((r) => r.bp === p.withholdingBp && !r.code)?.label;
    return {
      watermark, numberFormat: settings.numberFormat, lines: [],
      fields: {
        ...fields, "Document.Titre": "Certificat de retenue à la source", "Document.Numero": p.withholdingRef ?? p.number,
        "Retenue.Nature": nature ?? "Retenue à la source", "Retenue.Base": p.withholdingBase, "Retenue.Taux": p.withholdingBp, "Retenue.Montant": p.withholding, "Retenue.Net": p.amount,
        "Retenue.TimbreExclu": Math.max(0, p.amount + p.withholding - p.withholdingBase), "Retenue.Factures": p.allocations.map(numberOf).join(", "),
      },
    };
  }
  return {
    watermark, numberFormat: settings.numberFormat,
    fields: {
      ...fields, "Document.Titre": p.direction === "in" ? "Reçu de paiement" : PAYMENT_LABELS[p.partyKind][p.direction].one, "Document.Numero": p.number,
      "Reglement.Sens": p.direction === "in" ? "Reçu de" : "Payé à", "Reglement.Montant": p.amount, "Reglement.Retenue": p.withholding, "Reglement.TauxRetenue": p.withholding ? p.withholdingBp : null, "Reglement.CertificatRetenue": p.withholdingRef,
      "Reglement.Acompte": Math.max(0, p.unallocated), "Reglement.Reserve": p.method === "check" || p.method === "draft" ? "Sous réserve d'encaissement." : null,
    },
    lines: p.allocations.map((a) => ({ "Ligne.Numero": numberOf(a), "Ligne.Date": a.date, "Ligne.TotalTTC": a.total, "Ligne.Regle": a.amount })),
  };
}

export interface DepositDetail {
  id: number;
  number: string;
  date: string;
  bank: string;
  notes: string | null;
  total: number;
  items: { id: number; number: string; method: PaymentMethod; instrumentNumber: string | null; bank: string | null; drawer: string | null; dueDate: string | null; amount: number; partyName: string }[];
}
export const depositPrintData = (d: DepositDetail, company: Company, settings: PaymentSettings): PrintData => ({
  numberFormat: settings.numberFormat,
  fields: { ...companyFields(company), "Document.Titre": "Bordereau de remise", "Document.Numero": d.number, "Document.Date": d.date, "Remise.Banque": d.bank, "Remise.Notes": d.notes, "Totaux.Montant": d.total, "Totaux.Nombre": d.items.length },
  lines: d.items.map((i, k) => ({
    "Ligne.Rang": k + 1, "Ligne.Effet": PAYMENT_METHOD_LABELS[i.method], "Ligne.NumeroEffet": i.instrumentNumber, "Ligne.Banque": i.bank, "Ligne.Tireur": i.drawer || i.partyName, "Ligne.Echeance": i.dueDate, "Ligne.Montant": i.amount,
  })),
});

export function statementPrintData(st: Statement, kind: PartyKind, from: string, to: string, company: Company): PrintData {
  const ours = kind === "customer" ? st.closing >= 0 : st.closing < 0;
  return {
    fields: {
      ...companyFields(company), ...partyFields("Tiers", st.party), "Tiers.Libelle": kind === "customer" ? "Client" : "Fournisseur",
      "Document.Titre": "Relevé de compte", "Document.Date": todayISO(), "Releve.Periode": `${from ? `du ${formatDate(from)}` : "depuis l'origine"} ${to ? `au ${formatDate(to)}` : "à ce jour"}`,
      "Releve.Du": from || null, "Releve.Au": to || todayISO(), "Releve.SoldeAnterieur": st.opening, "Releve.Solde": st.closing, "Releve.SoldeSens": ours ? "Solde en notre faveur" : "Solde en votre faveur",
      "Releve.EffetsEnCours": kind === "customer" && (!to || to >= todayISO()) ? st.summary.pending : 0, "Totaux.Debit": st.lines.reduce((s, l) => s + l.debit, 0), "Totaux.Credit": st.lines.reduce((s, l) => s + l.credit, 0),
    },
    lines: st.lines.map((l) => ({ "Ligne.Date": l.date, "Ligne.Libelle": l.label, "Ligne.Numero": l.number, "Ligne.Debit": l.debit, "Ligne.Credit": l.credit, "Ligne.Solde": l.balance })),
  };
}

const customer = ["payments.customer.view", "payments.customer.edit"];
const supplier = ["payments.supplier.view", "payments.supplier.edit"];
const loadPayment = async (id: string, company: Company) => {
  const [p, s] = await Promise.all([api.get<Payment>(`/payments/payments/${id}`), api.get<PaymentSettings>("/payments/settings")]);
  return paymentPrintData(p, company, s);
};
/** Real payments to try a template on. */
export const paymentPrints: PrintSource[] = [
  { kind: "payments.receipt", perm: customer, load: loadPayment, recent: async () => (await api.get<Paged<PaymentRow>>("/payments/payments", { partyKind: "customer", pageSize: 15 })).items.map((p) => ({ id: String(p.id), label: `${p.number} — ${p.partyName}` })) },
  { kind: "payments.certificate", perm: supplier, load: loadPayment, recent: async () => (await api.get<Paged<PaymentRow>>("/payments/withholdings/supplier", { pageSize: 15 })).items.map((p) => ({ id: String(p.id), label: `${p.number} — ${p.partyName}` })) },
  {
    kind: "payments.deposit", perm: customer, load: async (id, company) => {
      const [d, s] = await Promise.all([api.get<DepositDetail>(`/payments/deposits/${id}`), api.get<PaymentSettings>("/payments/settings")]);
      return depositPrintData(d, company, s);
    },
    recent: async () => (await api.get<Paged<{ id: number; number: string; bank: string }>>("/payments/deposits", { pageSize: 15 })).items.map((d) => ({ id: String(d.id), label: `${d.number} — ${d.bank}` })),
  },
  {
    kind: "payments.statement", perm: customer, load: async (id, company) => statementPrintData(await api.get<Statement>(`/payments/statement/customer/${id}`, { from: `${todayISO().slice(0, 4)}-01-01` }), "customer", `${todayISO().slice(0, 4)}-01-01`, "", company),
    recent: async () => (await api.get<{ items: { id: number; name: string }[] }>("/payments/balances/customer")).items.slice(0, 15).map((p) => ({ id: String(p.id), label: p.name })),
  },
];
