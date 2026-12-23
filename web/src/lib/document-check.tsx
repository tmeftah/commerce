import { useCallback } from "react";
import { toast } from "sonner";
import { api, ApiError } from "./api";
import { useConfirm } from "@/components/ui/dialog";

interface Issue {
  level: "warn" | "block";
  message: string;
}

/**
 * Confirmation before validating a document: asks the server what it would refuse or warn about
 * (loss, stock, credit limit, dates…) and shows it all at once. Resolves to true to go on.
 */
export function useValidationConfirm() {
  const confirm = useConfirm();
  return useCallback(
    async (path: string, opts: { title: string; message: string }): Promise<boolean> => {
      let issues: Issue[];
      try {
        issues = (await api.get<{ issues: Issue[] }>(`${path}/check`)).issues;
      } catch (e) {
        toast.error(e instanceof ApiError ? e.message : "Erreur réseau — vérifiez la connexion au serveur.");
        return false;
      }
      const blocks = issues.filter((i) => i.level === "block");
      const list = (items: Issue[]) => (
        <ul className="flex flex-col gap-1.5">
          {items.map((i, k) => <li key={k} className="rounded-md bg-danger/8 px-2.5 py-1.5 text-[12.5px] text-danger">{i.message}</li>)}
        </ul>
      );
      if (blocks.length) {
        await confirm({ title: "Validation impossible", message: list(blocks), alert: true });
        return false;
      }
      const ok = await confirm({
        title: opts.title,
        message: issues.length ? <div className="flex flex-col gap-3">{list(issues)}<p>{opts.message}</p></div> : opts.message,
        confirmLabel: issues.length ? "Valider quand même" : "Valider",
        danger: issues.length > 0,
      });
      return ok !== false;
    },
    [confirm],
  );
}
