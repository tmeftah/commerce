import { useLayoutEffect, useSyncExternalStore } from "react";

/** Menu entry of the page on screen, when its address doesn't tell ("/payments/348": in or out?). */
let section: string | null = null;
const listeners = new Set<() => void>();

const set = (to: string | null) => {
  section = to;
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/** Highlights the menu entry `to` as long as this page is open; null while it isn't known yet. */
export function useNavSection(to: string | null) {
  useLayoutEffect(() => {
    set(to);
    return () => set(null);
  }, [to]);
}

export const useCurrentSection = () => useSyncExternalStore(subscribe, () => section);
