import { Link, useNavigate } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, HandCoins, Link2, Plus, ScrollText, X } from "lucide-react";
import { formatAmount, INSTRUMENT_METHODS, NORMAL_DIRECTION, PAYMENT_METHOD_LABELS, type PartyKind, type SettlementState } from "@app/shared";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useSave } from "@/lib/form";
import { useHotkey } from "@/lib/hotkeys";
import { cn, formatDate } from "@/lib/utils";
import { LoadError, loadFailed } from "@/components/load-error";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/dialog";
import { Card } from "@/components/ui/misc";
import { PartyLink } from "@/components/party-link";
import type { SlotProps } from "@/modules/slots";
import type { DocumentMenuEntry, WebModule } from "@/modules/types";
import { invalidateMoney, KIND_SLUGS, MODULE_KIND, payPerm, viewPerms, type DocumentSettlement, type OpenDocument, type PartySummary } from "./api";
import { InstrumentBadge, SettlementBadge } from "./components";

/** "Relevé de compte" (balance and movements) next to a customer or supplier. */
export function AccountLink({ kind, id, from, hotkeys }: SlotProps["party.links"]) {
  if (from === "statement") return null;
  return <PartyLink to={`/payments/statement/${KIND_SLUGS[kind]}/${id}`} perm={viewPerms(kind)} shortcut="s" hotkeys={hotkeys}>Relevé de compte</PartyLink>;
}

/** Payment state next to the status in sales / purchase lists (invoices and credit notes). */
export function DocumentListPayment({ row }: SlotProps["documents.list.status"]) {
  const p = row.payment as { state: SettlementState; remaining: number } | undefined;
  if (!p) return null;
  if (row.type === "credit_note") return p.state === "paid" ? <span className="text-[11px] text-fg-subtle">imputé</span> : null;
  return <SettlementBadge state={p.state} remaining={p.remaining} />;
}

/** Settling an invoice or a credit note: the word for it, and the screen where it is done. */
function settlement(module: "sales" | "purchases", type: string, partyId: number | undefined, documentId: number) {
  const kind = MODULE_KIND[module];
  const refund = type === "credit_note";
  return {
    label: refund ? "Rembourser" : kind === "customer" ? "Encaisser" : "Régler",
    to: `/payments/new/${KIND_SLUGS[kind]}?partyId=${partyId}&documentId=${documentId}${refund ? "&refund=1" : ""}`,
  };
}

const accountEntry = (kind: PartyKind, id: number): DocumentMenuEntry => ({ id: "account", group: "party", label: "Relevé de compte", icon: ScrollText, shortcut: "s", to: `/payments/statement/${KIND_SLUGS[kind]}/${id}` });

/** Payment and account statement in the menu of a customer or supplier. */
export const partyMenu: WebModule["partyMenu"] = ({ kind, party, can }) => {
  const out: DocumentMenuEntry[] = [];
  if (can(payPerm(kind, "edit"))) out.push({ id: "pay", group: "action", label: kind === "customer" ? "Encaisser" : "Régler", icon: HandCoins, shortcut: "e", to: `/payments/new/${KIND_SLUGS[kind]}?partyId=${party.id}` });
  if (viewPerms(kind).some(can)) out.push(accountEntry(kind, party.id));
  return out;
};

/** Payment and account statement in the menu of the sales / purchase lists. */
export const paymentMenu: WebModule["documentMenu"] = ({ module, doc, can }) => {
  const kind = MODULE_KIND[module];
  const due = doc.payment as { remaining: number } | undefined;
  const out: DocumentMenuEntry[] = [];
  if (doc.status === "validated" && due && due.remaining > 0 && can(payPerm(kind, "edit"))) out.push({ id: "pay", group: "action", icon: HandCoins, shortcut: "e", ...settlement(module, doc.type, doc.partyId, doc.id) });
  if (viewPerms(kind).some(can)) out.push(accountEntry(kind, doc.partyId));
  return out;
};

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
  const canEdit = can(payPerm(kind, "edit"));
  const canPay = can(payPerm(kind, "edit")) && !!s && s.remaining > 0;
  const refund = type === "credit_note";
  const { label: actionLabel, to } = settlement(module, type, s?.partyId, documentId);
  const go = () => s && navigate(to);
  useHotkey("e", go, { enabled: canPay });

  // the other side of an imputation: open credit notes for an invoice, open invoices for a credit note
  const qc = useQueryClient();
  const confirm = useConfirm();
  const normal = NORMAL_DIRECTION[kind];
  const open = useQuery({
    queryKey: ["/payments/open", kind, s?.partyId, "impute", type],
    queryFn: () => api.get<{ items: OpenDocument[] }>(`/payments/open/${kind}/${s!.partyId}`, { direction: refund ? normal : normal === "in" ? "out" : "in" }),
    enabled: canPay,
  });
  const usable = canPay ? (open.data?.items ?? []).slice(0, 5) : [];
  const impute = useSave(
    (other: OpenDocument) => api.post<{ amount: number }>("/payments/imputations", { kind, creditNoteId: refund ? documentId : other.id, invoiceId: refund ? other.id : documentId }),
    { success: (r) => `${formatAmount(r.amount)} DT imputés`, onSuccess: () => invalidateMoney(qc) },
  );
  const undo = useSave((allocationId: number) => api.del(`/payments/imputations/${allocationId}`), { success: "Imputation retirée", onSuccess: () => invalidateMoney(qc) });
  useHotkey("i", () => usable[0] && !impute.isPending && impute.mutate(usable[0]), { enabled: usable.length > 0 });
  if (relevant && loadFailed(q)) return <Card title={refund ? "Remboursement / imputation" : "Règlements"}><LoadError query={q} compact /></Card>;
  if (!relevant || !s) return null;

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
                <td className="w-[150px] px-4 text-right font-medium tnum">
                  {a.credit && canEdit && (
                    <button
                      className="mr-2 rounded p-0.5 align-middle text-fg-subtle hover:bg-hover hover:text-fg"
                      title="Retirer cette imputation"
                      onClick={async () => (await confirm({ title: "Retirer cette imputation ?", message: "L'avoir redevient disponible et la facture reste à régler d'autant.", confirmLabel: "Retirer" })) !== false && undo.mutate(a.id)}
                    >
                      <X size={12} />
                    </button>
                  )}
                  {formatAmount(a.amount)}
                </td>
              </tr>
            ))}
          </tbody>
          {s.allocations.filter((a) => a.active).length > 1 && (
            <tfoot>
              <tr className="border-t border-border bg-subtle/50">
                <td colSpan={3} className="px-4 py-1.5 text-fg-muted">Total</td>
                <td className="px-4 text-right font-semibold tnum">{formatAmount(s.allocations.reduce((t, a) => t + (a.active ? a.amount : 0), 0))}</td>
              </tr>
            </tfoot>
          )}
        </table>
      ) : (
        <div className="px-4 py-3 text-[12.5px] text-fg-subtle">{refund ? "Ni remboursé ni imputé." : "Aucun règlement."}</div>
      )}
      {usable.map((o, i) => (
        <div key={o.id} className="flex items-center gap-3 border-t border-border/70 px-4 py-1.5 text-[12.5px] text-fg-muted">
          <span>
            {refund ? "Facture à régler" : "Avoir disponible"} <Link to={`/${module}/${o.id}`} className="font-mono text-[12px] text-fg hover:underline">{o.number}</Link>
            <span className="ml-2 tnum">{formatDate(o.date)}</span>
          </span>
          <span className="ml-auto tnum">{formatAmount(o.remaining)}</span>
          <Button size="sm" variant="secondary" icon={<Link2 size={12} />} loading={impute.isPending} onClick={() => impute.mutate(o)} shortcut={i === 0 ? "i" : undefined}>
            {refund ? "Imputer dessus" : "Utiliser l'avoir"}
          </Button>
        </div>
      ))}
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
  if (loadFailed(q) && !(q.error instanceof ApiError && q.error.status === 403)) return <div className="mt-3"><LoadError query={q} compact /></div>;
  if (!s || (!s.balance && !s.pending && !s.unbilled && s.creditLimit == null)) return null;
  const after = s.exposure + (editable ? total : 0);
  const over = s.creditLimit != null && s.creditLimitMode !== "off" && after > s.creditLimit;
  return (
    <div className={cn("mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md px-2.5 py-1.5 text-[12px]", over ? "bg-danger/8 text-danger" : "bg-subtle text-fg-muted")}>
      {over && <AlertTriangle size={13} />}
      <span>Solde : <span className="tnum font-medium">{formatAmount(s.balance)}</span></span>
      {s.overdue > 0 && <span>dont échu : <span className="tnum font-medium text-danger">{formatAmount(s.overdue)}</span></span>}
      {s.pending > 0 && <span>Effets : <span className="tnum">{formatAmount(s.pending)}</span></span>}
      {s.unbilled > 0 && <span>BL non facturés : <span className="tnum">{formatAmount(s.unbilled)}</span></span>}
      {s.creditLimit != null && <span>Plafond : <span className="tnum">{formatAmount(s.creditLimit)}</span>{over && " — dépassé avec ce document"}</span>}
    </div>
  );
}
