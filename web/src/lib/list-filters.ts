import { useEffect } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocation, useNavigationType, useSearchParams } from "react-router";
import { toast } from "sonner";
import { api, errorMessage } from "./api";
import { useAuth, type Me } from "./auth";
import { filterOf } from "./filter-params";

export interface ListFilter {
  id: number;
  listId: string;
  name: string;
  /** Query string of the page. */
  params: string;
  /** Applied when the list is opened. */
  isDefault: boolean;
}

/** Filters the signed-in user saved for a list. Kept on the server: the same on every computer. */
export function useListFilters(listId: string) {
  const { me } = useAuth();
  const qc = useQueryClient();
  const location = useLocation();
  const opened = useNavigationType() === "PUSH";
  const [address, setAddress] = useSearchParams();
  const filters = (me?.listFilters ?? []).filter((f) => f.listId === listId);
  const current = filterOf(address);
  const start = filters.find((f) => f.isDefault);

  const apply = (params: string) => setAddress(new URLSearchParams(params), { replace: true });
  // only on arrival: a tag taken off, "back" or a reload must not bring the filter back
  useEffect(() => {
    if (opened && !location.search && start) apply(start.params);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.key]);

  const store = (listFilters: ListFilter[]) => {
    void qc.cancelQueries({ queryKey: ["me"] }); // an answer on its way would bring the old ones back
    qc.setQueryData<Me | null>(["me"], (old) => old && { ...old, listFilters });
  };
  const options = { scope: { id: "list-filters" }, onSuccess: store, onError: (e: Error) => void toast.error(errorMessage(e)) };
  const save = useMutation({ ...options, mutationFn: (f: Pick<ListFilter, "name" | "params" | "isDefault">) => api.put<ListFilter[]>(`/core/list-filters/${listId}`, f) });
  const remove = useMutation({ ...options, mutationFn: (f: ListFilter) => api.del<ListFilter[]>(`/core/list-filters/${f.id}`) });
  return { filters, current, active: current ? filters.find((f) => f.params === current) : undefined, apply, save, remove };
}
