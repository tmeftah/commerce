import { Link, useNavigate } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Plus } from "lucide-react";
import { formatAmount, INSTRUMENT_METHODS, PAYMENT_METHOD_LABELS, type SettlementState } from "@app/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useHotkey } from "@/lib/hotkeys";
import { cn, formatDate } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/misc";
import type { SlotProps } from "@/modules/slots";
import { KIND_SLUGS, MODULE_KIND, payPerm, viewPerms, type DocumentSettlement, type PartySummary } from "./api";
import { InstrumentBadge, SettlementBadge } from "./components";

/** Payment state next to the status in sales / purchase lists (invoices and credit notes). */
export function DocumentListPayment({ row }: SlotProps["documents.list.status"]) {
  const p = row.payment as { state: SettlementState; remaining: number } | undefined;
  if (!p) return null;
  if (row.type === "credit_note") return p.state === "paid" ? <span className="text-[11px] text-fg-subtle">imputé</span> : null;
  return <SettlementBadge state={p.state} remaining={p.remaining} />;
}

/** "Règlements" card at the bottom of a validated invoice or credit note. */
export function DocumentPayments({ module, documentId, type, status }: SlotProps["documents.editor.footer"]) {
  const kind = MODULE_KIND[module];
  const navigate = useNavigate();
  const { can } = useAuth();
  const relevant = status === "validated" && (type === "invoice" || type === "credit_note") && viewPerms(kind).some(can);
  const q = useQuery({
    queryKey: ["/payments/documents", module, documentId],
    queryFn: () => api.get<DocumentSettlement>(`/payments/documents/${module}/${documentId}`),
    enabled: relevant,
  });
  const s = q.data;
  const canPay = can(payPerm(kind, "edit")) && !!s && s.remaining > 0;
  const refund = type === "credit_note";
  const go = () => s && navigate(`/payments/new/${KIND_SLUGS[kind]}?partyId=${s.partyId}&documentId=${documentId}${refund ? "&refund=1" : ""}`);
  useHotkey("e", go, { enabled: canPay });
  if (!relevant || !s) return null;

  const actionLabel = refund ? "Rembourser" : kind === "customer" ? "Encaisser" : "Régler";
  return (
    <Card
      title={<span className="flex items-center gap-2">{refund ? "Remboursement / imputation" : "Règlements"} <SettlementBadge state={s.state} /></span>}
      bodyClassName="p-0"
      actions={canPay && <Button variant="secondary" icon={<Plus size={13} />} onClick={go} shortcut="e">{actionLabel}</Button>}
    >
      {s.allocations.length ? (
        <table className="w-full text-[12.5px]">
          <tbody>
            {s.allocations.map((a) => (
              <tr key={a.id} className={cn("border-b border-border/70 last:border-0", !a.active && "text-fg-subtle line-through")}>
                {a.payment ? (
                  <>
                    <td className="px-4 py-1.5"><Link to={`/payments/${a.payment.id}`} className="font-mono text-[12px] hover:underline">{a.payment.number}</Link></td>
                    <td className="px-2 tnum text-fg-muted">{formatDate(a.payment.date)}</td>
                    <td className="px-2 text-fg-muted">
                      {PAYMENT_METHOD_LABELS[a.payment.method]}
                      {INSTRUMENT_METHODS.includes(a.payment.method) && a.payment.status === "validated" && <span className="ml-2 inline-block no-underline"><InstrumentBadge status={a.payment.instrumentStatus} direction={a.payment.direction} /></span>}
                      {a.payment.status === "cancelled" && <span className="ml-2">annulé</span>}
                    </td>
                  </>
                ) : (
                  <>
                    <td className="px-4 py-1.5"><Link to={`/${module}/${a.credit!.id}`} className="font-mono text-[12px] hover:underline">{a.credit!.number}</Link></td>
                    <td className="px-2 tnum text-fg-muted">{formatDate(a.credit!.date)}</td>
                    <td className="px-2 text-fg-muted">{a.credit!.type === "credit_note" ? "Avoir imputé" : "Imputé sur la facture"}</td>
                  </>
                )}
                <td className="w-[120px] px-4 text-right font-medium tnum">{formatAmount(a.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="px-4 py-3 text-[12.5px] text-fg-subtle">{refund ? "Ni remboursé ni imputé." : "Aucun règlement."}</div>
      )}
      <div className="flex justify-between border-t border-border bg-subtle/50 px-4 py-2 text-[12.5px] rounded-b-lg">
        <span className="text-fg-muted">{refund ? "Reste à rembourser ou imputer" : "Reste à payer"}</span>
        <span className={cn("tnum font-semibold", s.state === "overdue" && "text-danger")}>{formatAmount(s.remaining)}</span>
      </div>
    </Card>
  );
}

/** Balance and credit limit under the customer of a sales document. */
export function CustomerExposure({ customerId, total, editable }: SlotProps["sales.document.customer"]) {
  const q = useQuery({
    queryKey: ["/payments/parties", "customer", "one", customerId],
    queryFn: () => api.get<PartySummary>(`/payments/parties/customer/${customerId}`),
    enabled: !!customerId,
    retry: false,
  });
  const s = q.data;
  if (!s || (!s.balance && !s.pending && s.creditLimit == null)) return null;
  const after = s.exposure + (editable ? total : 0);
  const over = s.creditLimit != null && s.creditLimitMode !== "off" && after > s.creditLimit;
  return (
    <div className={cn("mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md px-2.5 py-1.5 text-[12px]", over ? "bg-danger/8 text-danger" : "bg-subtle text-fg-muted")}>
      {over && <AlertTriangle size={13} />}
      <span>Solde : <span className="tnum font-medium">{formatAmount(s.balance)}</span></span>
      {s.overdue > 0 && <span>dont échu : <span className="tnum font-medium text-danger">{formatAmount(s.overdue)}</span></span>}
      {s.pending > 0 && <span>Effets : <span className="tnum">{formatAmount(s.pending)}</span></span>}
      {s.creditLimit != null && <span>Plafond : <span className="tnum">{formatAmount(s.creditLimit)}</span>{over && " — dépassé avec ce document"}</span>}
    </div>
  );
}
