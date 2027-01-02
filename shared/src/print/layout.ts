import type { RowRef, Sheet } from "./sheet";
import { coveredBy, type Cell, type PrintTemplate } from "./types";

/** Rows that can't be separated: one line of the document, or rows joined by a merged cell. */
export interface Block {
  rows: RowRef[];
  /** Table this line of the document belongs to: its titles come back on each page. */
  table?: number;
  /** Position of the line in the document. */
  item?: number;
  /** On the same page as the next block. */
  keep: boolean;
}
export interface SheetLayout {
  blocks: Block[];
  /** Titles of each table. */
  titles: Map<number, RowRef[]>;
  /** Rows at the top and the bottom of a page. */
  top: (page: number, last: boolean) => RowRef[];
  bottom: (page: number, last: boolean) => RowRef[];
}

/** Last row joined to `r` by merged cells. */
function joinedTo(t: PrintTemplate, r: number): number {
  let end = r;
  for (let y = r; y <= end && y < t.rows.length; y++) for (const cell of t.rows[y].cells) end = Math.max(end, y + (cell?.rs ?? 1) - 1);
  return Math.min(end, t.rows.length - 1);
}

/** What is to be printed, in order, before knowing the pages. */
export function layoutOf(sheet: Sheet): SheetLayout {
  const { template: t, data } = sheet;
  const blocks: Block[] = [];
  const titles = new Map<number, RowRef[]>();
  const shown = (rows: number[], item: number | null) => rows.filter((r) => sheet.isShown(r, item)).map((r) => ({ r, item }));
  let pending: RowRef[] = [];

  for (let r = 0; r < t.rows.length; ) {
    const { band } = t.rows[r];
    if (band === "line") {
      let end = r;
      while (end + 1 < t.rows.length && t.rows[end + 1].band === "line") end++;
      const own = Array.from({ length: end - r + 1 }, (_, i) => r + i);
      titles.set(r, pending);
      data.lines.forEach((_, item) => {
        const rows = shown(own, item);
        if (rows.length) blocks.push({ rows, table: r, item, keep: false });
      });
      pending = [];
      r = end + 1;
      continue;
    }
    if (band === "header" || band === "footer") { r++; continue; }
    const end = joinedTo(t, r);
    const rows = shown(Array.from({ length: end - r + 1 }, (_, i) => r + i), null);
    if (band === "columns") pending.push(...rows);
    if (rows.length) blocks.push({ rows, keep: band === "columns" || !!t.rows[end].keep });
    r = end + 1;
  }

  const edge = (band: "header" | "footer") => (page: number, last: boolean) => {
    // « Page 1 / 2 » is empty on a single page: the row is there or not depending on the page
    const here = sheet.at({ page, pages: last ? page : page + 1, before: 0, upTo: Infinity });
    return t.rows.flatMap((row, r) => {
      if (row.band !== band) return [];
      const on = row.on ?? "all";
      const printed = on === "all" || (on === "first" && page === 1) || (on === "next" && page > 1) || (on === "last" && last) || (on === "notLast" && !last);
      return printed && here.isShown(r, null) ? [{ r, item: null }] : [];
    });
  };
  return { blocks, titles, top: edge("header"), bottom: edge("footer") };
}

/** One page: blocks `from` (included) to `to` (excluded). */
export interface PageCut {
  from: number;
  to: number;
  /** Table that goes on from the previous page: its titles are printed again. */
  resumes?: number;
  /** Height left on the page. */
  left: number;
}

export interface Heights {
  /** Height between the margins. Null for a roll: everything is on one page. */
  page: number | null;
  block: (i: number) => number;
  titles: (table: number) => number;
  top: (page: number, last: boolean) => number;
  bottom: (page: number, last: boolean) => number;
}

/** Shares the blocks between pages. */
export function paginate(blocks: Pick<Block, "table" | "keep">[], h: Heights): PageCut[] {
  const n = blocks.length;
  if (h.page === null) return [{ from: 0, to: n, left: 0 }];
  const pages: PageCut[] = [];
  let from = 0;
  for (;;) {
    const page = pages.length + 1;
    const table = blocks[from]?.table;
    const resumes = table !== undefined && from > 0 && blocks[from - 1].table === table ? table : undefined;
    const room = (last: boolean) => h.page! - h.top(page, last) - h.bottom(page, last) - (resumes === undefined ? 0 : h.titles(resumes));

    let used = 0, to = from;
    while (to < n && used + h.block(to) <= room(true) + 0.1) used += h.block(to++);
    if (to === n) {
      pages.push({ from, to, resumes, left: Math.max(0, room(true) - used) });
      return pages;
    }
    // not the last page
    used = 0;
    to = from;
    while (to < n && used + h.block(to) <= room(false) + 0.1) used += h.block(to++);
    if (to === n && to - from > 1) to--; // all fits, but not with the bottom of the last page: something goes there
    let cut = to;
    while (cut > from && blocks[cut - 1].keep) cut--;
    if (cut > from) to = cut;
    // the totals never go alone to the next page: the last line goes with them, under its titles
    if (to - 1 > from && blocks[to]?.table === undefined && blocks[to - 1].table !== undefined && !blocks[to - 2].keep) to--;
    const over = to === from; // taller than a page: it runs over rather than being lost
    if (over) to++;
    used = 0;
    for (let i = from; i < to; i++) used += h.block(i);
    pages.push({ from, to, resumes, left: Math.max(0, room(false) - used) });
    if (over && to === n) return pages;
    from = to;
  }
}

/* ───────────────────────────── table cells ───────────────────────────── */

export interface PlacedCell {
  /** Where the cell is in the template. */
  r: number;
  c: number;
  cell: Cell | null;
  cs: number;
  rs: number;
}

/** The cells of each row, once the hidden rows are out of the merged cells. */
export function placeCells(t: PrintTemplate, rows: RowRef[]): PlacedCell[][] {
  const covered = coveredBy(t);
  const taken = new Set<string>();
  return rows.map(({ r, item }, y) => {
    const out: PlacedCell[] = [];
    for (let c = 0; c < t.cols.length; c++) {
      if (taken.has(`${y}:${c}`)) continue;
      // when the first row of a merge is not printed, what it holds moves to the first one that is
      const from = covered.get(`${r}:${c}`)?.r ?? r;
      const cell = t.rows[from].cells[c] ?? null;
      const cs = Math.min(cell?.cs ?? 1, t.cols.length - c);
      const last = from + (cell?.rs ?? 1) - 1;
      let rs = 1;
      for (let next = rows[y + 1]; next && next.item === item && next.r > rows[y + rs - 1].r && next.r <= last; next = rows[y + rs]) rs++;
      for (let i = 0; i < rs; i++) for (let j = 0; j < cs; j++) taken.add(`${y + i}:${c + j}`);
      out.push({ r: from, c, cell, cs, rs });
    }
    return out;
  });
}
