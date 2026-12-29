import { useCallback, useRef, useState } from "react";
import type { PrintTemplate } from "@app/shared";

const STEPS = 200;

/** The sheet being edited, with everything that can be undone. */
export function useSheetHistory(onChange: () => void) {
  const [sheet, setSheet] = useState<PrintTemplate | null>(null);
  const [, setCount] = useState(0);
  const now = useRef<PrintTemplate | null>(null);
  const past = useRef<PrintTemplate[]>([]);
  const future = useRef<PrintTemplate[]>([]);
  /** Several small changes in a row of the same thing (a colour being chosen, a size going up) are undone together. */
  const last = useRef<{ key?: string; at: number }>({ at: 0 });
  const show = (t: PrintTemplate) => { now.current = t; setSheet(t); setCount((n) => n + 1); };

  const change = useCallback((fn: (t: PrintTemplate) => PrintTemplate, key?: string) => {
    const before = now.current;
    if (!before) return;
    const next = fn(before);
    if (next === before || JSON.stringify(next) === JSON.stringify(before)) return;
    const at = Date.now();
    if (!(key && last.current.key === key && at - last.current.at < 900)) past.current = [...past.current, before].slice(-STEPS);
    last.current = { key, at };
    future.current = [];
    show(next);
    onChange();
  }, [onChange]);
  const travel = (from: typeof past, to: typeof past) => {
    const t = from.current.at(-1);
    if (!t || !now.current) return;
    from.current = from.current.slice(0, -1);
    to.current = [...to.current, now.current];
    last.current = { at: 0 };
    show(t);
    onChange();
  };
  return {
    sheet, now, change,
    start: useCallback((t: PrintTemplate) => { past.current = []; future.current = []; last.current = { at: 0 }; show(t); }, []),
    undo: () => travel(past, future), redo: () => travel(future, past),
    canUndo: past.current.length > 0, canRedo: future.current.length > 0,
  };
}
