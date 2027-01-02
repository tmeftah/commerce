import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router";
import { Ban, CheckCircle2, Copy, ExternalLink, FileText, Hash, PackageCheck, PackageOpen, Printer, Shuffle, SquareX, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { DOCUMENT_FLOW, PURCHASE_FLOW, type DocumentStatus, type DocumentType, type PurchaseType } from "@app/shared";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { copyText } from "@/lib/clipboard";
import { documentName, runDocumentAction, useDocumentQuestions, type DocModule, type DocumentAction } from "@/lib/document-actions";
import { toastRefusal, useSave } from "@/lib/form";
import { todayISO } from "@/lib/utils";
import { activeModules } from "@/modules/registry";
import type { MenuEntry, RowMenuDef } from "./row-menu";

/** A row of the sales or purchase lists. */
export interface MenuDocument {
  id: number;
  type: string;
  status: DocumentStatus;
  number: string | null;
  partyId: number;
  derivedCount: number;
  closed: boolean;
  /** Purchase invoices can't be validated without it. */
  supplierReference?: string | null;
  /** Added by the payments module. */
  payment?: unknown;
}

interface Saved { id?: number; number?: string | null; pricesUpdated?: number }

const typeName = (module: DocModule, type: string) => {
  const l: { one: string; short?: string } = documentName(module, type);
  return (l.short ?? l.one).toLowerCase();
};
const targetsOf = (module: DocModule, type: string): string[] => (module === "sales" ? DOCUMENT_FLOW[type as DocumentType] : PURCHASE_FLOW[type as PurchaseType]).targets;

/**
 * Right-click menu of the sales and purchase lists. Same rights, questions and requests as the
 * document's own page (lib/document-actions.ts). `selection`: when the row is one of several ticked.
 */
export function useDocumentMenu(module: DocModule) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { me, can } = useAuth();
  const ask = useDocumentQuestions(module);
  const refresh = () => {
    for (const k of [`/${module}/documents`, "/products/lookup", "/products/costs", "/stock/levels", "/payments/parties", "/payments/documents"]) void qc.invalidateQueries({ queryKey: [k] });
  };
  const action = useSave(({ id, ...a }: DocumentAction & { id: number }) => runDocumentAction<Saved>(module, id, a), { once: true, onStale: refresh });

  const act = async (d: MenuDocument, a: DocumentAction, done?: (r: Saved) => string) => {
    const r = await action.mutateAsync({ id: d.id, ...a }).catch(() => null);
    refresh(); // also after a refusal: the row was out of date
    if (!r) return;
    if (done) toast.success(done(r));
    else if (r.id) navigate(`/${module}/${r.id}`);
  };
  const convert = (d: MenuDocument, type: string) => act(d, { kind: "convert", body: { type, sourceIds: [d.id], date: todayISO() } });

  const validate = async (d: MenuDocument) => {
    // the version that is checked is the one validated: refused if someone changes it in between
    const doc = await qc.fetchQuery({ queryKey: [`/${module}/documents`, d.id], queryFn: () => api.get<{ updatedAt: string }>(`/${module}/documents/${d.id}`), staleTime: 0 }).catch((e) => void toastRefusal(errorMessage(e)));
    if (!doc) return;
    if (!(await ask.validate(d.id, d.type))) return;
    await act(d, { kind: "validate", body: { updatedAt: doc.updatedAt } }, (r) => `${r.number} validé${r.pricesUpdated ? ` · ${r.pricesUpdated} prix fournisseur mis à jour` : ""}`);
  };
  const cancel = async (d: MenuDocument) => {
    const canAvoir = can("sales.credit_note.edit");
    const answer = await ask.cancel(d.type, canAvoir);
    if (answer === "received") {
      if (canAvoir) await convert(d, "credit_note");
      else toast.info("Il faut un avoir : demandez-le à une personne qui a ce droit.");
    } else if (answer) await act(d, { kind: "cancel", body: answer }, () => `${d.number} annulé`);
  };

  return (d: MenuDocument): RowMenuDef => {
    const url = `/${module}/${d.id}`;
    const may = (type: string, right: "edit" | "validate") => can(`${module}.${type}.${right}`);
    const validated = d.status === "validated";
    const draft = d.status === "draft";
    // what other modules add (payment, account, supplier's card)
    const extra = activeModules(me).flatMap((m) => m.documentMenu?.({ module, doc: d, can }) ?? []);
    const added = (group: "action" | "party") => extra.filter((e) => e.group === group).sort((a, b) => Number(b.id === "card") - Number(a.id === "card")).map(({ to, group: _g, ...e }): MenuEntry => ({ ...e, run: () => navigate(to) }));
    const entries = (list: (MenuEntry | false)[]) => list.filter((e): e is MenuEntry => !!e);

    return {
      groups: [
        [
          { id: "open", label: "Ouvrir", icon: FileText, shortcut: "enter", run: () => navigate(url) },
          { id: "tab", label: "Ouvrir dans un nouvel onglet", icon: ExternalLink, run: () => void window.open(url, "_blank") },
        ],
        entries([
          draft && may(d.type, "edit") && may(d.type, "validate") && {
            id: "validate", label: "Valider…", icon: CheckCircle2, run: () => void validate(d),
            disabled: module === "purchases" && d.type === "invoice" && !d.supplierReference ? "Ouvrez-la pour saisir le n° de la facture du fournisseur." : undefined,
          },
          ...added("action"),
          { id: "print", label: "Imprimer", icon: Printer, shortcut: "mod+p", run: () => void window.open(`${url}/print`, "_blank") },
          ...(validated ? targetsOf(module, d.type) : []).filter((t) => may(t, "edit")).map((t): MenuEntry => ({
            id: `to-${t}`, label: `Transformer en ${typeName(module, t)}`, icon: Shuffle, run: () => void convert(d, t),
            disabled: d.closed ? "La commande est soldée : rouvrez-la d'abord." : undefined,
          })),
          may(d.type, "edit") && { id: "duplicate", label: "Dupliquer", icon: Copy, run: () => void act(d, { kind: "duplicate" }) },
          validated && d.type === "order" && may(d.type, "validate") && (d.closed
            ? { id: "reopen", label: "Rouvrir la commande", icon: PackageOpen, run: () => void act(d, { kind: "reopen" }, () => `${d.number} rouverte`) }
            : {
                id: "close", label: "Solder le reste…", icon: PackageCheck,
                run: async () => {
                  const reason = await ask.close();
                  if (reason) await act(d, { kind: "close", body: { reason } }, () => `${d.number} soldée`);
                },
              }),
        ]),
        entries([
          ...added("party"),
          !!d.number && { id: "copy", label: "Copier le numéro", icon: Hash, run: () => void copyText(d.number!) },
        ]),
        entries([
          validated && can(`${module}.documents.cancel`) && {
            id: "cancel", label: "Annuler le document…", icon: Ban, danger: true, run: () => void cancel(d),
            disabled: d.derivedCount > 0 ? "D'autres documents en sont issus : annulez-les d'abord." : undefined,
          },
          draft && may(d.type, "edit") && {
            id: "delete", label: "Supprimer le brouillon…", icon: Trash2, danger: true,
            run: async () => {
              if (await ask.remove()) await act(d, { kind: "delete" }, () => "Brouillon supprimé");
            },
          },
        ]),
      ],
    };
  };
}

/** Deletes the drafts among the ticked rows; the other documents are left alone. */
export function useDraftRemoval(module: DocModule, selection: { rows: { id: number; status: DocumentStatus }[]; clear: () => void }) {
  const ask = useDocumentQuestions(module);
  const drafts = selection.rows.filter((r) => r.status === "draft");
  const n = drafts.length;
  const remove = useSave((ids: number[]) => api.post<{ deleted: number }>(`/${module}/documents/delete`, { ids }), {
    once: true,
    success: (r) => (r.deleted > 1 ? `${r.deleted} brouillons supprimés` : "Brouillon supprimé"),
    onSuccess: selection.clear,
  });
  const qc = useQueryClient();
  return {
    count: n,
    /** Nothing else is ticked: grouping them makes no sense. */
    only: n > 0 && n === selection.rows.length,
    label: n > 1 ? `Supprimer les ${n} brouillons` : "Supprimer le brouillon",
    pending: remove.isPending,
    run: async () => {
      if (!(await ask.removeDrafts(n, selection.rows.length - n))) return;
      await remove.mutateAsync(drafts.map((d) => d.id)).catch(() => null);
      // also after a refusal: the list was out of date
      for (const k of [`/${module}/documents`, "/purchases/needs"]) void qc.invalidateQueries({ queryKey: [k] });
    },
  };
}

/** Menu of several ticked rows: what the buttons above the list do. */
export function selectionMenu(module: DocModule, o: { count: number; targets: string[]; blocked?: string; convert: (type: string) => void; drafts?: ReturnType<typeof useDraftRemoval>; clear: () => void }): RowMenuDef {
  return {
    title: `${o.count} documents sélectionnés`,
    groups: [
      (o.drafts?.only ? [] : o.targets).map((t) => ({ id: `to-${t}`, label: `Regrouper en ${typeName(module, t)}`, icon: Shuffle, disabled: o.blocked, run: () => o.convert(t) })),
      [{ id: "clear", label: "Tout désélectionner", icon: SquareX, run: o.clear }],
      o.drafts?.count ? [{ id: "delete", label: `${o.drafts.label}…`, icon: Trash2, danger: true, run: () => void o.drafts!.run() }] : [],
    ],
  };
}
