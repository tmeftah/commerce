// Order and visibility of the columns of a list. No import: api/src/columns.test.ts runs it.

/** What a user changed in a list: the order of its columns and those they hid, by key. */
export interface TableLayout {
  order: string[];
  hidden: string[];
}

/** `order`, plus the keys only `reference` has, each put back after the one it follows there. */
export function mergeOrder(order: string[], reference: string[]): string[] {
  const out = [...order];
  reference.forEach((key, i) => {
    if (!out.includes(key)) out.splice(i ? out.indexOf(reference[i - 1]) + 1 : 0, 0, key);
  });
  return out;
}

/** The columns as the user arranged them. One the layout doesn't know (new in the app) shows at its usual place. */
export function arrange<C extends { key: string }>(columns: C[], layout?: TableLayout): { all: C[]; shown: C[] } {
  if (!layout) return { all: columns, shown: columns };
  const byKey = new Map(columns.map((c) => [c.key, c]));
  const all = mergeOrder(layout.order, columns.map((c) => c.key)).flatMap((k) => byKey.get(k) ?? []);
  const shown = all.filter((c) => !layout.hidden.includes(c.key));
  // those left visible may all be missing here (columns that depend on the filter or on a right)
  return { all, shown: shown.length ? shown : all };
}

/** Puts `key` before or after `target`. Columns that are not on screen now keep their place too. */
export function moveColumn(present: string[], layout: TableLayout | undefined, key: string, target: string, after: boolean): TableLayout {
  const order = present.filter((k) => k !== key);
  if (key !== target) order.splice(order.indexOf(target) + (after ? 1 : 0), 0, key);
  return { order: mergeOrder(key === target ? present : order, layout?.order ?? []), hidden: layout?.hidden ?? [] };
}

export function toggleColumn(present: string[], layout: TableLayout | undefined, key: string): TableLayout {
  const hidden = layout?.hidden ?? [];
  return {
    order: mergeOrder(present, layout?.order ?? []),
    hidden: hidden.includes(key) ? hidden.filter((k) => k !== key) : [...hidden, key],
  };
}

/**
 * Clicking the title of a column: sorts by it, then the other way round, then back to the usual order.
 * `numbers`: the largest first. "total" sorts up, "-total" down.
 */
export function nextSort(sort: string | undefined, key: string, numbers: boolean): string | undefined {
  const [first, second] = numbers ? [`-${key}`, key] : [key, `-${key}`];
  return sort === first ? second : sort === second ? undefined : first;
}
