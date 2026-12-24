import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useNavigationType } from "react-router";
import { isMac } from "./utils";

/** Same keys as the browser's own. */
export const BACK_KEYS = isMac ? "mod+arrowleft" : "alt+arrowleft";
export const FORWARD_KEYS = isMac ? "mod+arrowright" : "alt+arrowright";

/** Position of the current page among those opened in the app (kept by the router). */
const position = () => (window.history.state as { idx?: number } | null)?.idx ?? 0;

const STORE = "nav:last";
/** Furthest page reached: what "forward" can still go to. Kept across a reload. */
let last = Math.max(position(), Math.min(Number(sessionStorage.getItem(STORE)) || 0, window.history.length - 1));
let seen = "";

/** Back / forward through the pages visited, for the buttons of the sidebar. */
export function useHistoryNav() {
  const { key } = useLocation();
  const type = useNavigationType();
  const navigate = useNavigate();
  const at = position();
  if (key !== seen) {
    seen = key;
    last = type === "PUSH" ? at : Math.max(last, at); // opening a page drops the ones ahead
    sessionStorage.setItem(STORE, String(last));
  }
  return { canBack: at > 0, canForward: at < last, back: () => navigate(-1), forward: () => navigate(1) };
}

/** Leaves a screen for the one the user came from, or for `fallback` when it was opened directly. */
export function useBack(fallback: string) {
  const navigate = useNavigate();
  return () => (position() > 0 ? navigate(-1) : navigate(fallback, { replace: true }));
}

const visits = new Map<string, unknown>();

/** Like useState, but found again when coming back to this page with back / forward. */
export function useVisitState<T>(name: string, initial: T) {
  const place = `${useLocation().key}|${name}`;
  const [value, setValue] = useState<T>(() => (visits.has(place) ? (visits.get(place) as T) : initial));
  useEffect(() => void visits.set(place, value), [place, value]);
  return [value, setValue] as const;
}

/**
 * React key for an editor that serves both "new" and "existing" routes: it changes when a new
 * document is started (so that it doesn't open with the previous one's content), and stays the same
 * when a new document gets its id on its first save.
 */
export function useFreshKey(id: string | undefined, type: string | undefined) {
  const prev = useRef({ id, type, n: 0 });
  const { n } = prev.current;
  const fresh = !id && (!!prev.current.id || prev.current.type !== type);
  prev.current = { id, type, n: fresh ? n + 1 : n };
  return prev.current.n;
}
