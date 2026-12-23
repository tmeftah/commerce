import { useEffect } from "react";
import { useBlocker } from "react-router";
import { hasUnsaved } from "@/lib/unsaved";
import { useConfirm } from "./ui/dialog";

/** Asks before any in-app navigation (menu, Ctrl+K, "g" shortcuts, browser back) that would lose changes. */
export function UnsavedGuard({ onDiscard }: { onDiscard: () => void }) {
  const confirm = useConfirm();
  const blocker = useBlocker(({ currentLocation, nextLocation }) => hasUnsaved() && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    if (blocker.state !== "blocked") return;
    void confirm({ title: "Quitter sans enregistrer ?", message: "Les modifications seront perdues.", danger: true, confirmLabel: "Quitter" }).then((ok) => {
      if (!ok) return blocker.reset();
      onDiscard();
      blocker.proceed();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blocker.state]);
  return null;
}
