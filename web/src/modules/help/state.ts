import { useSyncExternalStore } from "react";
import { useAuth } from "@/lib/auth";
import { APP_VERSION } from "./content/changelog";

/** What each user has read, kept on this computer. Losing it has no consequence. */
interface HelpState {
  done: string[];
  seenVersion: string | null;
  path: string | null;
}
const EMPTY: HelpState = { done: [], seenVersion: null, path: null };
const cache = new Map<string, HelpState>();
const listeners = new Set<() => void>();

function read(key: string): HelpState {
  if (!cache.has(key)) {
    let saved: Partial<HelpState> = {};
    try { saved = JSON.parse(localStorage.getItem(key) ?? "{}"); } catch { /* private mode, or not ours: start afresh */ }
    cache.set(key, { ...EMPTY, ...saved });
  }
  return cache.get(key)!;
}
function write(key: string, change: Partial<HelpState>) {
  const next = { ...read(key), ...change };
  cache.set(key, next);
  try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* kept until the page is closed */ }
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

export function useHelpState() {
  const { me } = useAuth();
  const key = `help:${me?.user.id ?? 0}`;
  const state = useSyncExternalStore(subscribe, () => read(key));
  return {
    ...state,
    hasNews: state.seenVersion !== APP_VERSION,
    isDone: (id: string) => state.done.includes(id),
    setDone: (id: string, done = true) => write(key, { done: done ? [...new Set([...read(key).done, id])] : read(key).done.filter((x) => x !== id) }),
    markSeen: () => read(key).seenVersion !== APP_VERSION && write(key, { seenVersion: APP_VERSION }),
    setPath: (path: string) => write(key, { path }),
  };
}
