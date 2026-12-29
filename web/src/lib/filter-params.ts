// What a saved filter keeps of an address. No import: api/src/columns.test.ts runs it.

/** The filters, tab and sort of a page, always written the same way so that two can be compared. "": nothing is filtered. */
export function filterOf(address: URLSearchParams): string {
  // "q" only starts a search: once the page is open, the text typed isn't in the address
  const kept = [...address].filter(([k, v]) => k !== "q" && v !== "");
  return new URLSearchParams(kept.sort(([a, x], [b, y]) => (`${a}=${x}` < `${b}=${y}` ? -1 : 1))).toString();
}
