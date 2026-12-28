import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ApiError, errorMessage } from "./api";
import { helpAction } from "@/modules/help/explain";
import { clearUnsaved, isUnsaved, markUnsaved } from "./unsaved";

export function useForm<T extends object | null>(initial: T) {
  const [values, setValues] = useState<T>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [dirty, setDirtyState] = useState(false);
  // leaving the page while the form is dirty asks for confirmation (see unsaved.ts)
  const token = useRef({}).current;
  const edits = useRef(0);
  const setDirty = useCallback((d: boolean) => {
    setDirtyState(d);
    if (d) edits.current++;
    if (d) markUnsaved(token);
    else clearUnsaved(token);
  }, [token]);
  /** The changes are saved (or given up): navigating away is fine, even before the next render. */
  const release = useCallback(() => clearUnsaved(token), [token]);
  useEffect(() => release, [release]);
  /** Starts watching for changes: the function returned tells whether any was made since. */
  const track = useCallback(() => {
    const from = edits.current;
    return () => edits.current !== from;
  }, []);
  /** Up-to-date version of `dirty`, for code that waited for a save. */
  const unsaved = useCallback(() => isUnsaved(token), [token]);
  const set = useCallback(<K extends keyof T>(key: K, value: T[K]) => {
    setValues((v) => ({ ...(v as object), [key]: value }) as T);
    setErrors((e) => {
      if (!e[key as string]) return e;
      const { [key as string]: _, ...rest } = e;
      return rest;
    });
    setDirty(true);
  }, [setDirty]);
  const reset = useCallback((v: T) => {
    setValues(v);
    setErrors({});
    setDirty(false);
  }, [setDirty]);
  return { values, set, setValues: (fn: (v: T) => T) => { setValues(fn); setDirty(true); }, errors, setErrors, reset, dirty, setDirty, release, track, unsaved };
}

/** A refusal, with "Que faire ?" when the handbook explains it: then it stays long enough to be reached. */
export function toastRefusal(message: string, description?: string) {
  const action = helpAction(description, message);
  toast.error(message, { description, action, ...(action && { duration: 9000 }) });
}

/**
 * Mutation that shows a toast, maps 422 field errors into the form and invalidates queries.
 * A form is sent once: pressing Ctrl+S again while it is being saved does not create a second document.
 */
export function useSave<TInput, TOut>(
  fn: (input: TInput) => Promise<TOut>,
  opts: {
    /** The form being saved: receives field errors, and counts as saved on success. */
    form?: { setErrors: (e: Record<string, string>) => void; release?: () => void; track?: () => () => boolean };
    /** For an editor that stays open: saves again when asked to during a save, if something was typed meanwhile. */
    stays?: boolean;
    /** Without a form: also ignore a second call while the first one runs. */
    once?: boolean;
    /** Adds a "Recharger" button when someone else saved in the meantime. */
    onStale?: () => void;
    invalidate?: string[][];
    success?: string | ((out: TOut) => string);
    /** `edited`: something was typed while it was being saved, and is not in `out`. */
    onSuccess?: (out: TOut, edited: boolean) => void;
  } = {},
) {
  const qc = useQueryClient();
  const running = useRef<Promise<TOut> | null>(null);
  const edited = useRef<() => boolean>(() => false);
  const again = useRef(false);
  const mutation = useMutation({
    mutationFn: fn,
    onSuccess: (out) => {
      opts.invalidate?.forEach((k) => qc.invalidateQueries({ queryKey: k }));
      const msg = typeof opts.success === "function" ? opts.success(out) : opts.success;
      if (msg) toast.success(msg);
      const more = edited.current();
      opts.form?.release?.();
      opts.onSuccess?.(out, more);
    },
    onError: (e) => {
      if (e instanceof ApiError) {
        const fieldMessages = Object.values(e.fields);
        if (fieldMessages.length) opts.form?.setErrors(e.fields);
        if (e.code === "stale" && opts.onStale) {
          toast.error(e.message, { duration: 15_000, action: { label: "Recharger", onClick: opts.onStale } });
          return;
        }
        // field errors on rows (e.g. lines.3.quantity) may not have a visible label: name the first one
        const description = fieldMessages.length && fieldMessages[0] !== e.message ? fieldMessages[0] : undefined;
        toastRefusal(e.message, description);
      } else {
        toastRefusal(errorMessage(e));
      }
    },
  });

  type Options = Parameters<typeof mutation.mutateAsync>[1];
  const mutateAsync = (input: TInput, options?: Options): Promise<TOut> => {
    if (running.current && (opts.form || opts.once)) {
      if (opts.stays && edited.current()) again.current = true;
      return running.current;
    }
    edited.current = opts.form?.track?.() ?? (() => false);
    again.current = false;
    const p = mutation.mutateAsync(input, options);
    running.current = p;
    const done = (saved: boolean) => {
      if (running.current === p) running.current = null;
      // once the screen has caught up with the first save (id, version)
      if (saved && again.current) setTimeout(() => void latest.current?.(), 50);
    };
    p.then(() => done(true), () => done(false));
    return p;
  };
  const mutate = (input: TInput, options?: Options) => void mutateAsync(input, options).catch(() => {});
  // saving again takes what is on screen by then, hence only for editors whose save has no input
  const latest = useRef<(() => void) | null>(null);
  useEffect(() => {
    latest.current = () => mutate(undefined as TInput);
    return () => void (latest.current = null);
  });
  return { ...mutation, mutate, mutateAsync };
}
