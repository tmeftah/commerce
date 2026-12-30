import { useEffect, useRef } from "react";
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

/**
 * Applies the default filter of a list opened without any. True until it is in the address: the list
 * must wait, or it would be asked twice, first without the filter.
 */
export function useOpeningFilter(listId: string | undefined): boolean {
  const { me } = useAuth();
  const { key, search } = useLocation();
  const opened = useNavigationType() === "PUSH";
  const [, setAddress] = useSearchParams();
  // decided once, on arrival: a tag taken off, "back", a reload or a star just clicked must not bring the filter back
  const arrival = useRef<{ place: string; params?: string }>({ place: "" });
  const place = `${key}|${listId}`;
  if (arrival.current.place !== place) {
    const start = listId && opened && !search ? me?.listFilters.find((f) => f.listId === listId && f.isDefault) : undefined;
    arrival.current = { place, params: start?.params || undefined };
  }
  const { params } = arrival.current;
  useEffect(() => {
    if (params) setAddress(new URLSearchParams(params), { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [place]);
  return !!params;
}

/** Filters the signed-in user saved for a list. Kept on the server: the same on every computer. */
export function useListFilters(listId: string) {
  const { me } = useAuth();
  const qc = useQueryClient();
  const [address, setAddress] = useSearchParams();
  const filters = (me?.listFilters ?? []).filter((f) => f.listId === listId);
  const current = filterOf(address);

  const apply = (params: string) => setAddress(new URLSearchParams(params), { replace: true });

  const store = (listFilters: ListFilter[]) => {
    void qc.cancelQueries({ queryKey: ["me"] }); // an answer on its way would bring the old ones back
    qc.setQueryData<Me | null>(["me"], (old) => old && { ...old, listFilters });
  };
  const options = { scope: { id: "list-filters" }, onSuccess: store, onError: (e: Error) => void toast.error(errorMessage(e)) };
  const save = useMutation({ ...options, mutationFn: (f: Pick<ListFilter, "name" | "params" | "isDefault">) => api.put<ListFilter[]>(`/core/list-filters/${listId}`, f) });
  const remove = useMutation({ ...options, mutationFn: (f: ListFilter) => api.del<ListFilter[]>(`/core/list-filters/${f.id}`) });
  return { filters, current, active: current ? filters.find((f) => f.params === current) : undefined, apply, save, remove };
}
