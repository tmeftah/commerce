import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { useVisitState } from "./history";

type Key = string | number;
interface Listed<T> { rows: T[]; view: string; settled: boolean }

export interface Selection<T> {
  keys: Set<Key>;
  /** The ticked rows, those of other pages included. */
  rows: T[];
  /** How many of them are not on the page shown. */
  elsewhere: number;
  set: (rows: T[], on: boolean) => void;
  clear: () => void;
}

/**
 * Ticked rows of a list. They stay ticked on another page or search, and are forgotten when `scope`
 * (tab, filters) changes. `max`: how many the server accepts at once. `keep`: found again when coming back to the list.
 */
export function useSelection<T extends { id: number }>(list: Listed<T>, scope: string, max: number, keep = false): Selection<T> {
  const [picked, setPicked] = useVisitState<Map<Key, T>>("selection", new Map());
  const clear = () => setPicked((m) => (m.size ? new Map() : m));
  const cleared = useRef(keep ? scope : null);
  useEffect(() => {
    if (cleared.current !== scope) clear();
    cleared.current = scope;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope]);

  // a row that leaves the page while the same page is shown was deleted, or changed state: no longer ticked
  const shown = useRef({ view: "", ids: [] as Key[] });
  const ids = list.rows.map((r) => r.id);
  useEffect(() => {
    if (!list.settled) return;
    const gone = shown.current.view === list.view ? shown.current.ids.filter((id) => !ids.includes(id as number)) : [];
    shown.current = { view: list.view, ids };
    if (gone.length) setPicked((m) => (gone.some((id) => m.has(id)) ? new Map([...m].filter(([id]) => !gone.includes(id))) : m));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list.settled, list.view, ids.join()]);

  const fresh = new Map<Key, T>(list.rows.map((r) => [r.id, r]));
  const set = (rows: T[], on: boolean) => {
    const next = new Map(picked);
    let left = 0;
    for (const r of rows) {
      if (!on) next.delete(r.id);
      else if (next.has(r.id) || next.size < max) next.set(r.id, r);
      else left++;
    }
    if (left) toast.info(`${max} lignes au plus à la fois.`);
    setPicked(next);
  };
  return {
    keys: new Set(picked.keys()),
    rows: [...picked].map(([id, r]) => fresh.get(id) ?? r),
    elsewhere: [...picked.keys()].filter((id) => !fresh.has(id)).length,
    set,
    clear,
  };
}
