import { useCallback } from "react";
import { api, errorMessage } from "./api";
import { toastRefusal } from "./form";
import { useConfirm } from "@/components/ui/dialog";
import { WhatToDo } from "@/modules/help/explain";

interface Issue {
  level: "warn" | "block";
  message: string;
}

/**
 * Confirmation before validating a document: asks the server what it would refuse or warn about
 * (loss, stock, credit limit, dates…) and shows it all at once. Resolves to false to stop, else to
 * the text typed in `prompt`. `body`: what to check when it is not saved yet (sent to POST …/check).
 */
export function useValidationConfirm() {
  const confirm = useConfirm();
  return useCallback(
    async (path: string, opts: { title: string; message: string; body?: unknown; confirmLabel?: string; prompt?: { label: string; required?: boolean } }): Promise<string | false> => {
      let issues: Issue[];
      try {
        issues = (await (opts.body ? api.post<{ issues: Issue[] }>(`${path}/check`, opts.body) : api.get<{ issues: Issue[] }>(`${path}/check`))).issues;
      } catch (e) {
        toastRefusal(errorMessage(e));
        return false;
      }
      const blocks = issues.filter((i) => i.level === "block");
      const list = (items: Issue[]) => (
        <ul className="flex flex-col gap-1.5">
          {items.map((i, k) => <li key={k} className="rounded-md bg-danger/8 px-2.5 py-1.5 text-[12.5px] text-danger">{i.message}<WhatToDo message={i.message} /></li>)}
        </ul>
      );
      if (blocks.length) {
        await confirm({ title: opts.body ? "Correction impossible" : "Validation impossible", message: list(blocks), alert: true });
        return false;
      }
      return confirm({
        title: opts.title,
        message: issues.length ? <div className="flex flex-col gap-3">{list(issues)}<p>{opts.message}</p></div> : opts.message,
        confirmLabel: opts.confirmLabel ?? (issues.length ? "Valider quand même" : "Valider"),
        prompt: opts.prompt,
        danger: issues.length > 0,
      });
    },
    [confirm],
  );
}
