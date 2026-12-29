import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, errorMessage } from "./api";
import { useAuth, type Me } from "./auth";
import type { TableLayout } from "./columns";

/** Columns of a list as the signed-in user arranged them. Kept on the server: the same on every computer. */
export function useTableLayout(tableId: string | undefined) {
  const { me } = useAuth();
  const qc = useQueryClient();
  const save = useMutation({
    scope: { id: "table-layouts" }, // one after the other: the last change is the one that stays
    mutationFn: ({ id, layout }: { id: string; layout: TableLayout | null }) =>
      layout ? api.put(`/core/table-layouts/${id}`, layout) : api.del(`/core/table-layouts/${id}`),
    onError: (e) => {
      toast.error(errorMessage(e));
      void qc.invalidateQueries({ queryKey: ["me"] });
    },
  });
  const setLayout = (layout: TableLayout | null) => {
    if (!tableId) return;
    void qc.cancelQueries({ queryKey: ["me"] }); // an answer on its way would bring the old columns back
    qc.setQueryData<Me | null>(["me"], (old) => {
      if (!old) return old;
      const { [tableId]: _, ...others } = old.tableLayouts;
      return { ...old, tableLayouts: layout ? { ...others, [tableId]: layout } : others };
    });
    save.mutate({ id: tableId, layout });
  };
  return { layout: tableId ? me?.tableLayouts[tableId] : undefined, setLayout };
}
