import { useCallback, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ApiError } from "./api";

export function useForm<T extends object | null>(initial: T) {
  const [values, setValues] = useState<T>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [dirty, setDirty] = useState(false);
  const set = useCallback(<K extends keyof T>(key: K, value: T[K]) => {
    setValues((v) => ({ ...(v as object), [key]: value }) as T);
    setErrors((e) => {
      if (!e[key as string]) return e;
      const { [key as string]: _, ...rest } = e;
      return rest;
    });
    setDirty(true);
  }, []);
  const reset = useCallback((v: T) => {
    setValues(v);
    setErrors({});
    setDirty(false);
  }, []);
  return { values, set, setValues: (fn: (v: T) => T) => { setValues(fn); setDirty(true); }, errors, setErrors, reset, dirty, setDirty };
}

/**
 * Mutation that shows a toast, maps 422 field errors into the form and invalidates queries.
 */
export function useSave<TInput, TOut>(
  fn: (input: TInput) => Promise<TOut>,
  opts: {
    setErrors?: (e: Record<string, string>) => void;
    invalidate?: string[][];
    success?: string | ((out: TOut) => string);
    onSuccess?: (out: TOut) => void;
  } = {},
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (out) => {
      opts.invalidate?.forEach((k) => qc.invalidateQueries({ queryKey: k }));
      const msg = typeof opts.success === "function" ? opts.success(out) : opts.success;
      if (msg) toast.success(msg);
      opts.onSuccess?.(out);
    },
    onError: (e) => {
      if (e instanceof ApiError) {
        const fieldMessages = Object.values(e.fields);
        if (fieldMessages.length && opts.setErrors) opts.setErrors(e.fields);
        // field errors on rows (e.g. lines.3.quantity) may not have a visible label: name the first one
        toast.error(e.message, fieldMessages.length ? { description: fieldMessages[0] } : undefined);
      } else {
        toast.error("Erreur réseau — vérifiez la connexion au serveur.");
      }
    },
  });
}
