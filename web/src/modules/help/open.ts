// Opening the help panel and the guided tours, from anywhere.

export interface HelpRequest { case?: string; article?: string; message?: string }
const OPEN = "help:open";
const TOUR = "help:tour";
export const openHelp = (request: HelpRequest = {}) => void window.dispatchEvent(new CustomEvent(OPEN, { detail: request }));
export const startTour = (id: string) => void window.dispatchEvent(new CustomEvent(TOUR, { detail: id }));
export function onHelpOpen(fn: (r: HelpRequest) => void) {
  const l = (e: Event) => fn((e as CustomEvent<HelpRequest>).detail);
  window.addEventListener(OPEN, l);
  return () => window.removeEventListener(OPEN, l);
}
export function onTourStart(fn: (id: string) => void) {
  const l = (e: Event) => fn((e as CustomEvent<string>).detail);
  window.addEventListener(TOUR, l);
  return () => window.removeEventListener(TOUR, l);
}

/** A window covers the page. The list under a field is also a "dialog" for the browser, but covers nothing. */
export const windowOpen = () => [...document.querySelectorAll('[role="dialog"][data-state="open"]')].some((d) => !d.closest("[data-radix-popper-content-wrapper]"));
