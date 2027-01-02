import { lazy, type ComponentType } from "react";

/** Files of the application not asked for yet. */
const waiting = new Set<() => Promise<unknown>>();

/**
 * A screen in a file of its own, so that the first page doesn't wait for all the others:
 * `const StockPage = page(() => import("./levels"), "StockPage")`.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function page<M extends Record<K, ComponentType<any>>, K extends string>(load: () => Promise<M>, name: K) {
  waiting.add(load);
  return lazy(async () => ({ default: (await load())[name] as M[K] }));
}

/**
 * Fetches the other screens while nothing else happens, one after the other. A tab left open while the application
 * is upgraded then has them all: their files are no longer on the server.
 */
export function fetchPages() {
  const [next] = waiting;
  if (!next) return;
  const go = () => {
    waiting.delete(next);
    // failed: asked again when the screen is opened, which then says what to do (see components/crash.tsx)
    next().then(fetchPages, () => {});
  };
  if ("requestIdleCallback" in window) requestIdleCallback(go, { timeout: 3000 });
  else setTimeout(go, 200);
}

/** The server no longer has this file (an upgrade), or can't be reached. */
export const isMissingFile = (e: unknown) => e instanceof Error && /dynamically imported module|module script failed|unable to preload/i.test(e.message);
