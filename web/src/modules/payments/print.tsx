import { useMemo } from "react";
import { useParams, useSearchParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { LoadError, loadFailed } from "@/components/load-error";
import { PrintView } from "@/components/print/view";
import { kindFromSlug, usePaymentSettings, type Payment } from "./api";
import { depositPrintData, paymentPrintData, receiptKind, statementPrintData, type DepositDetail } from "./print-data";
import { useStatement } from "./statement";

/** Reçu de règlement, or certificat de retenue à la source for supplier payments with a withholding. */
export function PrintPayment() {
  const { id } = useParams();
  const { me } = useAuth();
  const settings = usePaymentSettings();
  const q = useQuery({ queryKey: ["/payments/payments", Number(id)], queryFn: () => api.get<Payment>(`/payments/payments/${id}`) });
  const p = q.data;
  const company = me?.company;
  const data = useMemo(() => (p && settings.data && company ? paymentPrintData(p, company, settings.data) : null), [p, settings.data, company]);
  const failed = [q, settings].find(loadFailed);
  if (failed) return <LoadError query={failed} notFound={failed === q ? "Règlement introuvable" : undefined} />;
  const kind = p ? receiptKind(p) : null;
  return <PrintView kind={kind} title={p ? `${kind === "payments.certificate" ? "Certificat de retenue" : "Reçu"} ${p.number}` : ""} data={data} />;
}

/** Bordereau de remise de chèques / traites. */
export function PrintDeposit() {
  const { id } = useParams();
  const { me } = useAuth();
  const settings = usePaymentSettings();
  const q = useQuery({ queryKey: ["/payments/deposits", Number(id)], queryFn: () => api.get<DepositDetail>(`/payments/deposits/${id}`) });
  const company = me?.company;
  const data = useMemo(() => (q.data && settings.data && company ? depositPrintData(q.data, company, settings.data) : null), [q.data, settings.data, company]);
  const failed = [q, settings].find(loadFailed);
  if (failed) return <LoadError query={failed} notFound={failed === q ? "Bordereau introuvable" : undefined} />;
  return <PrintView kind="payments.deposit" title={q.data ? `Bordereau ${q.data.number}` : ""} data={data} />;
}

export function PrintStatement() {
  const { kind: slug, id } = useParams();
  const [params] = useSearchParams();
  const kind = kindFromSlug(slug);
  const from = params.get("from") ?? "";
  const to = params.get("to") ?? "";
  const { me } = useAuth();
  const q = useStatement(kind, Number(id), from, to);
  const company = me?.company;
  const data = useMemo(() => (q.data && kind && company ? statementPrintData(q.data, kind, from, to, company) : null), [q.data, kind, from, to, company]);
  if (loadFailed(q)) return <LoadError query={q} notFound="Compte introuvable" />;
  return <PrintView kind="payments.statement" title={q.data ? `Relevé ${q.data.party.name}` : ""} data={data} />;
}
