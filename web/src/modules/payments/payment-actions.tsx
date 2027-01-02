import { useState, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Ban, ExternalLink, FileText, Hash, Landmark, Printer, RotateCcw, ShieldCheck, SquareX, XCircle } from "lucide-react";
import { formatAmount, INSTRUMENT_METHODS } from "@app/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { copyText } from "@/lib/clipboard";
import { useSave } from "@/lib/form";
import { todayISO } from "@/lib/utils";
import { usePartyEntries } from "@/components/party-menu";
import type { MenuEntry, RowMenuDef } from "@/components/row-menu";
import { useConfirm } from "@/components/ui/dialog";
import { invalidateMoney, type PaymentRow } from "./api";
import { DepositDialog } from "./deposit-dialog";

type Subject = Pick<PaymentRow, "id" | "number" | "partyKind" | "direction" | "status" | "method" | "amount" | "withholding" | "instrumentStatus">;

/** What can be done with a payment, and the words for it: same on its page, in the lists and in their menu. */
export function paymentRights(p: Subject, can: (permission: string) => boolean) {
  const active = p.status === "validated";
  const effect = active && INSTRUMENT_METHODS.includes(p.method) && can("payments.instruments.manage");
  const state = p.instrumentStatus;
  return {
    cancel: active && can("payments.cancel"),
    /** On a bordereau: to be taken off it before it can be cancelled. */
    atBank: state === "deposited",
    deposit: effect && p.direction === "in" && state === "pending",
    paid: effect && (state === "pending" || state === "deposited") && (p.direction === "in" ? "Encaissé" : "Débité"),
    reject: effect && state !== "rejected",
    pending: effect && (state === "rejected" ? "Représenter" : state === "deposited" && "Retirer du bordereau"),
    print: p.withholding && p.partyKind === "supplier" ? "Certificat de retenue" : "Reçu",
  };
}

/** The actions themselves, with their questions. `dialog` has to be rendered by the screen. */
export function usePaymentActions(onDone?: () => void) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [deposit, setDeposit] = useState<Subject[] | null>(null);
  const act = useSave(({ path, body }: { path: string; body: unknown }) => api.post<{ freed?: { number: string; amount: number }[] }>(path, body), {
    once: true,
    success: "Enregistré",
    onSuccess: (r) => {
      invalidateMoney(qc);
      // presented again, but its invoices were paid some other way meanwhile
      for (const f of r.freed ?? []) toast.info(`${f.number} : ${formatAmount(f.amount)} DT restent en acompte`, { description: "Ce que cet effet réglait a été payé autrement entre-temps.", duration: 9000 });
      onDone?.();
    },
  });
  // refused: what is shown was out of date
  const run = (path: string, body: unknown) => void act.mutateAsync({ path, body }).catch(() => invalidateMoney(qc));
  const instruments = (list: Subject[], action: "paid" | "rejected" | "pending", extra = {}) =>
    run("/payments/instruments", { ids: list.map((p) => p.id), action, date: todayISO(), ...extra });

  const dialog: ReactNode = deposit && (
    <DepositDialog ids={deposit.map((p) => p.id)} total={deposit.reduce((s, p) => s + p.amount, 0)} onClose={() => setDeposit(null)} onSaved={onDone} />
  );
  return {
    dialog,
    busy: act.isPending,
    deposit: (list: Subject[]) => setDeposit(list),
    paid: (list: Subject[]) => instruments(list, "paid"),
    pending: (list: Subject[]) => instruments(list, "pending"),
    reject: async (list: Subject[]) => {
      const one = list.length === 1;
      const reason = await confirm({
        title: one ? "Déclarer cet effet impayé ?" : `Déclarer ${list.length} effets impayés ?`,
        message: one ? "Les documents qu'il réglait redeviennent dus." : "Les documents qu'ils réglaient redeviennent dus.",
        prompt: { label: "Motif (ex. sans provision)", required: true }, danger: true, confirmLabel: "Impayé",
      });
      if (reason) instruments(list, "rejected", { reason });
    },
    cancel: async (p: Subject) => {
      const reason = await confirm({
        title: `Annuler le règlement ${p.number} ?`, message: "Les documents qu'il réglait redeviennent dus. Le règlement reste dans l'historique.",
        prompt: { label: "Motif", required: true }, danger: true, confirmLabel: "Annuler le règlement",
      });
      if (reason) run(`/payments/payments/${p.id}/cancel`, { reason });
    },
  };
}
export type PaymentActions = ReturnType<typeof usePaymentActions>;

/** Right-click menu of a payment, cheque or traite. */
export function usePaymentMenu(actions: PaymentActions) {
  const navigate = useNavigate();
  const { can } = useAuth();
  const partyEntries = usePartyEntries();
  return (p: PaymentRow): RowMenuDef => {
    const url = `/payments/${p.id}`;
    const may = paymentRights(p, can);
    const entries = (list: (MenuEntry | false)[]) => list.filter((e): e is MenuEntry => !!e);
    return {
      groups: [
        [
          { id: "open", label: "Ouvrir", icon: FileText, shortcut: "enter", run: () => navigate(url) },
          { id: "tab", label: "Ouvrir dans un nouvel onglet", icon: ExternalLink, run: () => void window.open(url, "_blank") },
        ],
        entries([
          may.deposit && { id: "deposit", label: "Remettre en banque…", icon: Landmark, run: () => actions.deposit([p]) },
          !!may.paid && { id: "paid", label: `Marquer ${may.paid.toLowerCase()}`, icon: ShieldCheck, run: () => actions.paid([p]) },
          !!may.pending && { id: "pending", label: may.pending, icon: RotateCcw, run: () => actions.pending([p]) },
          { id: "print", label: `Imprimer le ${may.print.toLowerCase()}`, icon: Printer, shortcut: "mod+p", run: () => void window.open(`${url}/print`, "_blank") },
        ]),
        [
          ...partyEntries(p.partyKind, { id: p.partyId }, "party").filter((e) => e.id !== "invoices"),
          { id: "copy", label: "Copier le numéro", icon: Hash, run: () => void copyText(p.number) },
          ...(p.instrumentNumber ? [{ id: "copy-effect", label: `Copier le n° ${p.method === "check" ? "du chèque" : p.method === "draft" ? "de la traite" : "de la pièce"}`, icon: Hash, run: () => void copyText(p.instrumentNumber!) }] : []),
        ],
        entries([
          may.reject && { id: "reject", label: "Impayé…", icon: XCircle, danger: true, run: () => void actions.reject([p]) },
          may.cancel && { id: "cancel", label: "Annuler le règlement…", icon: Ban, danger: true, disabled: may.atBank ? "Remis en banque : retirez-le d'abord du bordereau." : undefined, run: () => void actions.cancel(p) },
        ]),
      ],
    };
  };
}

export interface BulkAction { id: string; label: string; icon: MenuEntry["icon"]; quiet?: boolean; danger?: boolean; run: () => void }

/** Menu of several ticked effects: what the buttons above the list do. */
export const effectsMenu = (count: number, actions: BulkAction[], clear: () => void): RowMenuDef => ({
  title: `${count} effets sélectionnés`,
  groups: [
    actions.filter((a) => !a.danger),
    actions.filter((a) => a.danger).map((a) => ({ ...a, label: `${a.label}…` })),
    [{ id: "clear", label: "Tout désélectionner", icon: SquareX, run: clear }],
  ],
});
