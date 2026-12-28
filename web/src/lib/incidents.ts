/** The last requests that failed, kept until the page is closed: they go in the message prepared for the support. */
export interface Incident {
  at: Date;
  status: number;
  message: string;
  /** "POST /sales/documents/12/validate" */
  request: string;
  /** Screen where it happened. */
  screen: string;
}
const MAX = 8;
const list: Incident[] = [];

export function recordIncident(i: Omit<Incident, "at" | "screen">) {
  list.unshift({ ...i, at: new Date(), screen: window.location.pathname });
  list.length = Math.min(list.length, MAX);
}
export const incidents = (): readonly Incident[] => list;
