import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { LoadError, loadFailed } from "@/components/load-error";
import { api } from "@/lib/api";
import { useSave } from "@/lib/form";
import { clearUnsaved, markUnsaved } from "@/lib/unsaved";

/** Where a group of settings is read and saved. The type is that of the whole record. */
export interface SettingsSource<T> {
  path: string;
  /** What else shows these settings, once saved. */
  invalidate?: string[][];
  /** Type only, never set. */
  readonly record?: T;
}

type Draft = Record<string, unknown>;
type Drafts = Record<string, Draft>;
type Errors = Record<string, Record<string, string>>;

interface FormCtx {
  drafts: Drafts;
  errors: Errors;
  change: (source: SettingsSource<unknown>, key: string, value: unknown, saved: unknown) => void;
  dirty: boolean;
  /** How many settings were changed. */
  count: number;
  saving: boolean;
  /** Resolves to true when everything is saved. */
  save: () => Promise<boolean>;
  discard: () => void;
}
const Ctx = createContext<FormCtx | null>(null);

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
const without = <T,>(o: Record<string, T>, key: string) => Object.fromEntries(Object.entries(o).filter(([k]) => k !== key));

/**
 * One form for a whole page, whatever the modules its settings belong to. Only what was changed is kept, and it is
 * put over the latest saved record: two people on two pages of the same module don't undo each other's work.
 */
export function SettingsForm({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [drafts, setDrafts] = useState<Drafts>({});
  const [errors, setErrors] = useState<Errors>({});
  const latest = useRef(drafts);
  latest.current = drafts;
  const sources = useRef(new Map<string, SettingsSource<unknown>>());
  const failing = useRef("");

  const change = useCallback((source: SettingsSource<unknown>, key: string, value: unknown, saved: unknown) => {
    sources.current.set(source.path, source);
    setDrafts((all) => {
      const draft = same(value, saved) ? without(all[source.path] ?? {}, key) : { ...all[source.path], [key]: value };
      return Object.keys(draft).length ? { ...all, [source.path]: draft } : without(all, source.path);
    });
    // the errors of a list are keyed by row: "banks.2"
    setErrors((all) => ({ ...all, [source.path]: Object.fromEntries(Object.entries(all[source.path] ?? {}).filter(([k]) => k !== key && !k.startsWith(`${key}.`))) }));
  }, []);

  const count = Object.values(drafts).reduce((n, d) => n + Object.keys(d).length, 0);
  const dirty = count > 0;
  const token = useRef({}).current;
  // after every render: a save clears it, and something may have been typed meanwhile
  useEffect(() => (dirty ? markUnsaved(token) : clearUnsaved(token)));
  useEffect(() => () => clearUnsaved(token), [token]);

  const send = useSave(async () => {
    for (const [path, draft] of Object.entries(latest.current)) {
      failing.current = path;
      const now = await api.get<Draft>(path);
      const out = await api.put<Draft>(path, { ...now, ...draft });
      qc.setQueryData([path], out);
      for (const queryKey of sources.current.get(path)?.invalidate ?? []) void qc.invalidateQueries({ queryKey });
      // what was typed during the save stays to be saved
      setDrafts((all) => {
        const left = Object.fromEntries(Object.entries(all[path] ?? {}).filter(([k, v]) => !same(v, draft[k])));
        return Object.keys(left).length ? { ...all, [path]: left } : without(all, path);
      });
      setErrors((all) => without(all, path));
    }
  }, {
    form: { setErrors: (e) => setErrors((all) => ({ ...all, [failing.current]: e })), release: () => clearUnsaved(token) },
    success: "Paramètres enregistrés",
  });

  const { mutateAsync, isPending } = send;
  const value = useMemo<FormCtx>(() => ({
    drafts, errors, change, dirty, count, saving: isPending,
    save: () => mutateAsync(undefined).then(() => true, () => false),
    discard: () => { setDrafts({}); setErrors({}); clearUnsaved(token); },
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [drafts, errors, change, dirty, count, isPending]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSettingsForm() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useSettingsForm outside SettingsForm");
  return c;
}

export interface SettingsValues<T> {
  v: T;
  set: <K extends keyof T & string>(key: K, value: T[K]) => void;
  errors: Record<string, string>;
  changed: (key: keyof T & string) => boolean;
}

/** The settings of one source with the changes of this page over them. `values` is null until they are loaded. */
export function useSettings<T extends object>(source: SettingsSource<T>, enabled = true): { query: ReturnType<typeof useQuery<T>>; values: SettingsValues<T> | null } {
  const { drafts, errors, change } = useSettingsForm();
  const query = useQuery<T>({ queryKey: [source.path], queryFn: () => api.get<T>(source.path), enabled });
  const saved = query.data;
  if (!saved) return { query, values: null };
  const draft = drafts[source.path];
  return {
    query,
    values: {
      v: draft ? ({ ...saved, ...draft } as T) : saved,
      set: (key, value) => change(source as SettingsSource<unknown>, key, value, saved[key]),
      errors: errors[source.path] ?? {},
      changed: (key) => !!draft && key in draft,
    },
  };
}

/** Rows of a section, once its settings are loaded. */
export function WithSettings<T extends object>({ source, children }: { source: SettingsSource<T>; children: (s: SettingsValues<T>) => ReactNode }) {
  const { query, values } = useSettings(source);
  if (loadFailed(query)) return <div className="p-4"><LoadError query={query} compact /></div>;
  return values ? <>{children(values)}</> : <div className="h-24" aria-busy />;
}
