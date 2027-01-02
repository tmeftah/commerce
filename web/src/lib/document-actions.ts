import { DOCUMENT_LABELS, PURCHASE_LABELS, type DocumentType, type PurchaseType } from "@app/shared";
import { useConfirm } from "@/components/ui/dialog";
import { api } from "./api";
import { useValidationConfirm } from "./document-check";

// What can be done to a saved sales or purchase document, with the questions asked first. Shared by
// the document's page and the menu of the lists, so that both ask, warn and send the same things.

export type DocModule = "sales" | "purchases";

export interface DocumentAction {
  kind: "validate" | "cancel" | "duplicate" | "delete" | "convert" | "close" | "reopen" | "link";
  body?: unknown;
}

export function runDocumentAction<T>(module: DocModule, id: number | null, { kind, body }: DocumentAction): Promise<T> {
  const path = `/${module}/documents`;
  if (kind === "delete") return api.del<T>(`${path}/${id}`);
  if (kind === "convert") return api.post<T>(`${path}/convert`, body);
  return api.post<T>(`${path}/${id}/${kind}`, body ?? {});
}

export const documentName = (module: DocModule, type: string) =>
  module === "sales" ? DOCUMENT_LABELS[type as DocumentType] : PURCHASE_LABELS[type as PurchaseType];

export function useDocumentQuestions(module: DocModule) {
  const confirm = useConfirm();
  const confirmValidation = useValidationConfirm();
  const sales = module === "sales";

  /** "no": the customer never got the invoice. If they did, only an avoir can change it. */
  const received = async (verb: string, canAvoir: boolean): Promise<"no" | "yes" | false> => {
    const answer = await confirm({
      title: "Le client a-t-il déjà reçu cette facture ?",
      message: `Sur papier, par e-mail ou en photo. S'il l'a reçue, faites un avoir : elle ne peut plus être ${verb}.`,
      confirmLabel: "Non, pas encore",
      other: { label: canAvoir ? "Oui : faire un avoir" : "Oui" },
    });
    return answer === "other" ? "yes" : answer === "ok" ? "no" : false;
  };

  return {
    received,
    /** Shows what the server would refuse or warn about. The document must be saved. */
    validate: async (id: number, type: string) => {
      const moves = !sales && type !== "order";
      return (await confirmValidation(`/${module}/documents/${id}`, {
        title: `Valider ${documentName(module, type).the} ?`,
        message: `Un numéro définitif lui sera attribué et le document ne pourra plus être modifié.${moves ? " Le stock et le coût moyen seront mis à jour." : ""}`,
      })) !== false;
    },
    remove: async () => (await confirm({ title: "Supprimer ce brouillon ?", danger: true, confirmLabel: "Supprimer" })) !== false,
    /** Several at once. `kept`: how many of the ticked documents are not drafts, and stay. */
    removeDrafts: async (n: number, kept: number) =>
      (await confirm({
        title: n > 1 ? `Supprimer ces ${n} brouillons ?` : "Supprimer ce brouillon ?",
        message: `${n > 1 ? "Ils ne pourront pas être récupérés." : "Il ne pourra pas être récupéré."}${kept ? ` ${kept > 1 ? `Les ${kept} autres documents cochés ne sont pas des brouillons : ils restent.` : "L'autre document coché n'est pas un brouillon : il reste."}` : ""}`,
        danger: true, confirmLabel: "Supprimer",
      })) !== false,
    /** The reason, or false. */
    close: () =>
      confirm({
        title: "Solder cette commande ?",
        message: sales
          ? "Le reste ne sera plus livré : la marchandise n'est plus réservée. Ce qui est déjà livré ou facturé ne change pas. Vous pourrez rouvrir la commande."
          : "Le reste n'est plus attendu : le réapprovisionnement pourra le redemander. Ce qui est déjà reçu ou facturé ne change pas. Vous pourrez rouvrir la commande.",
        prompt: { label: "Motif", required: true }, confirmLabel: "Solder",
      }),
    /** What to send to cancel, "received" when an avoir is needed instead, or null. */
    cancel: async (type: string, canAvoir: boolean): Promise<{ reason: string; received?: boolean } | "received" | null> => {
      const invoice = sales && type === "invoice";
      if (invoice) {
        const answer = await received("annulée", canAvoir);
        if (answer !== "no") return answer ? "received" : null;
      }
      const reason = await confirm({
        title: "Annuler ce document ?",
        message: `Le document reste dans l'historique avec le statut « Annulé ». ${sales ? "Sa numérotation est conservée." : "Les mouvements de stock sont contre-passés."}`,
        prompt: { label: "Motif d'annulation", required: true }, danger: true, confirmLabel: "Annuler le document",
      });
      return reason ? { reason, ...(invoice ? { received: false } : {}) } : null;
    },
  };
}
