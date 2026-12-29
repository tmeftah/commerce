import { mapRefs, type CellRef } from "./formula";
import { contentWidth, coveredBy, LIMITS, sheetWidth, type Cell, type CellBorder, type CellStyle, type PrintTemplate, type Range, type TemplateRow } from "./types";

/** Changes to a sheet. Each one gives a new template and leaves the previous one as it was, for « Annuler ». */

const copyRow = (row: TemplateRow): TemplateRow => ({ ...row, cells: [...row.cells] });
const draft = (t: PrintTemplate): PrintTemplate => ({ ...t, cols: [...t.cols], rows: t.rows.map(copyRow) });
const clean = (cell: Cell): Cell | null => {
  const s = cell.s && Object.fromEntries(Object.entries(cell.s).filter(([, v]) => v !== undefined && v !== false));
  const out: Cell = {
    ...(cell.t ? { t: cell.t } : {}), ...(s && Object.keys(s).length ? { s } : {}),
    ...((cell.cs ?? 1) > 1 ? { cs: cell.cs } : {}), ...((cell.rs ?? 1) > 1 ? { rs: cell.rs } : {}), ...(cell.img ? { img: cell.img } : {}),
  };
  return Object.keys(out).length ? out : null;
};

/** The range, made larger so that it cuts no merged cell. */
export function wholeRange(t: PrintTemplate, range: Range): Range {
  const x = { ...range };
  for (let again = true; again; ) {
    again = false;
    t.rows.forEach((row, r) => row.cells.forEach((cell, c) => {
      const [r2, c2] = [r + (cell?.rs ?? 1) - 1, c + (cell?.cs ?? 1) - 1];
      if (r2 === r && c2 === c) return;
      if (r > x.r2 || r2 < x.r1 || c > x.c2 || c2 < x.c1) return;
      if (r < x.r1 || r2 > x.r2 || c < x.c1 || c2 > x.c2) {
        Object.assign(x, { r1: Math.min(r, x.r1), r2: Math.max(r2, x.r2), c1: Math.min(c, x.c1), c2: Math.max(c2, x.c2) });
        again = true;
      }
    }));
  }
  return x;
}

/** Changes every cell of a range, except those covered by a merge. */
export function editCells(t: PrintTemplate, range: Range, fn: (cell: Cell, r: number, c: number) => Cell): PrintTemplate {
  const covered = coveredBy(t);
  const out = draft(t);
  for (let r = range.r1; r <= Math.min(range.r2, t.rows.length - 1); r++) for (let c = range.c1; c <= Math.min(range.c2, t.cols.length - 1); c++) {
    if (!covered.has(`${r}:${c}`)) out.rows[r].cells[c] = clean(fn(t.rows[r].cells[c] ?? {}, r, c));
  }
  return out;
}
const whole = (r: number, c: number): Range => ({ r1: r, r2: r, c1: c, c2: c });
export const setText = (t: PrintTemplate, r: number, c: number, text: string) => editCells(t, whole(r, c), (cell) => ({ ...cell, t: text.slice(0, LIMITS.text) }));
export const setImage = (t: PrintTemplate, r: number, c: number, img: number | undefined) => editCells(t, whole(r, c), (cell) => ({ ...cell, img, t: img ? undefined : cell.t }));
export const setStyle = (t: PrintTemplate, range: Range, s: Partial<CellStyle>) => editCells(t, range, (cell) => ({ ...cell, s: { ...cell.s, ...s } }));
export const clearContents = (t: PrintTemplate, range: Range) => editCells(t, range, (cell) => ({ ...cell, t: undefined, img: undefined }));
export const clearStyles = (t: PrintTemplate, range: Range) => editCells(t, range, (cell) => ({ ...cell, s: undefined }));

/* ───────────────────────────── borders ───────────────────────────── */

export const BORDER_PRESETS = { all: "Toutes", outside: "Contour", inside: "Intérieur", top: "Haut", bottom: "Bas", left: "Gauche", right: "Droite", none: "Aucune" } as const;
export type BorderPreset = keyof typeof BORDER_PRESETS;

/** Both cells on each side of an edge know about it, so that removing it from either removes it. */
export function setBorders(t: PrintTemplate, range: Range, preset: BorderPreset, border: CellBorder): PrintTemplate {
  const x = wholeRange(t, range);
  const edge = (on: boolean, now: CellBorder | undefined) => (preset === "none" ? undefined : on ? border : now);
  const has = (...p: BorderPreset[]) => p.includes(preset);
  let out = editCells(t, x, (cell, r, c) => {
    const [r2, c2] = [r + (cell.rs ?? 1) - 1, c + (cell.cs ?? 1) - 1];
    const side = (outer: boolean, own: BorderPreset) => has("all") || (outer ? has("outside", own) : has("inside"));
    return { ...cell, s: {
      ...cell.s,
      bt: edge(side(r === x.r1, "top"), cell.s?.bt), bb: edge(side(r2 === x.r2, "bottom"), cell.s?.bb),
      bl: edge(side(c === x.c1, "left"), cell.s?.bl), br: edge(side(c2 === x.c2, "right"), cell.s?.br),
    } };
  });
  // the neighbours give up their own border on an edge that was just set or removed
  const beside: [boolean, Range, keyof CellStyle][] = [
    [has("all", "outside", "none", "top") && x.r1 > 0, { r1: x.r1 - 1, r2: x.r1 - 1, c1: x.c1, c2: x.c2 }, "bb"],
    [has("all", "outside", "none", "bottom") && x.r2 < t.rows.length - 1, { r1: x.r2 + 1, r2: x.r2 + 1, c1: x.c1, c2: x.c2 }, "bt"],
    [has("all", "outside", "none", "left") && x.c1 > 0, { r1: x.r1, r2: x.r2, c1: x.c1 - 1, c2: x.c1 - 1 }, "br"],
    [has("all", "outside", "none", "right") && x.c2 < t.cols.length - 1, { r1: x.r1, r2: x.r2, c1: x.c2 + 1, c2: x.c2 + 1 }, "bl"],
  ];
  const covered = coveredBy(t);
  for (const [on, line, key] of beside) {
    if (!on) continue;
    for (let r = line.r1; r <= line.r2; r++) for (let c = line.c1; c <= line.c2; c++) {
      const holder = covered.get(`${r}:${c}`) ?? { r, c };
      out = editCells(out, whole(holder.r, holder.c), (cell) => ({ ...cell, s: { ...cell.s, [key]: undefined } }));
    }
  }
  return out;
}

/* ───────────────────────────── merged cells ───────────────────────────── */

export function unmerge(t: PrintTemplate, range: Range): PrintTemplate {
  return editCells(t, wholeRange(t, range), (cell) => ({ ...cell, cs: undefined, rs: undefined }));
}
/** Joins the cells. The first text found is kept, as a spreadsheet does. */
export function merge(t: PrintTemplate, range: Range): PrintTemplate {
  const x = wholeRange(t, range);
  const free = unmerge(t, x);
  const first = free.rows[x.r1].cells[x.c1] ?? {};
  const corner = free.rows[x.r2].cells[x.c2]?.s;
  let filled: Cell | null = null;
  for (let r = x.r1; r <= x.r2 && !filled; r++) for (let c = x.c1; c <= x.c2 && !filled; c++) if (free.rows[r].cells[c]?.t || free.rows[r].cells[c]?.img) filled = free.rows[r].cells[c];
  const out = draft(free);
  for (let r = x.r1; r <= x.r2; r++) for (let c = x.c1; c <= x.c2; c++) out.rows[r].cells[c] = null;
  out.rows[x.r1].cells[x.c1] = clean({
    ...first, t: filled?.t, img: filled?.img, s: { ...(filled?.s ?? first.s), bt: first.s?.bt, bl: first.s?.bl, bb: corner?.bb, br: corner?.br },
    cs: x.c2 - x.c1 + 1, rs: x.r2 - x.r1 + 1,
  });
  return out;
}
/** Why these cells can't be joined, or null. */
export function mergeRefusal(t: PrintTemplate, range: Range): string | null {
  const x = wholeRange(t, range);
  const bands = new Set(t.rows.slice(x.r1, x.r2 + 1).map((r) => `${r.band}${r.on ?? ""}`));
  return bands.size > 1 ? "Ces lignes ne s'impriment pas au même endroit : une cellule fusionnée doit rester dans des lignes du même type." : null;
}

/* ───────────────────────────── rows and columns ───────────────────────────── */

/** Follows the cells that move, in every formula of the sheet. */
function shiftRefs(t: PrintTemplate, axis: "r" | "c", at: number, n: number): PrintTemplate {
  const move = (text: string) => mapRefs(text, (from, to) => {
    if (n > 0) {
      const next = (x: CellRef) => (x[axis] >= at ? { ...x, [axis]: x[axis] + n } : x);
      return to ? [next(from), next(to)] : [next(from)];
    }
    const end = at - n; // first one that stays
    const gone = (x: CellRef) => x[axis] >= at && x[axis] < end;
    const next = (x: CellRef) => (x[axis] >= end ? { ...x, [axis]: x[axis] + n } : x);
    if (!to) return gone(from) ? null : [next(from)];
    if (gone(from) && gone(to)) return null;
    return [gone(from) ? { ...from, [axis]: at } : next(from), gone(to) ? { ...to, [axis]: at - 1 } : next(to)];
  });
  const condition = (row: TemplateRow) => (row.if ? { if: move(`=${row.if.replace(/^=/, "")}`).slice(1) } : {});
  return { ...t, rows: t.rows.map((row) => ({ ...row, ...condition(row), cells: row.cells.map((cell) => (cell?.t ? { ...cell, t: move(cell.t) } : cell)) })) };
}

const styleOnly = (cell: Cell | null): Cell | null => (cell?.s ? { s: cell.s } : null);

/** Adds rows before `at`, dressed like the row `like`. */
export function insertRows(t: PrintTemplate, at: number, n = 1, like = Math.max(0, at - 1)): PrintTemplate {
  const count = Math.min(n, LIMITS.rows - t.rows.length);
  if (count <= 0) return t;
  const covered = coveredBy(t);
  const out = draft(t);
  // merged cells that cross the place grow with it
  const crossed = new Set<number>();
  t.rows.forEach((row, r) => row.cells.forEach((cell, c) => {
    if (cell && r < at && r + (cell.rs ?? 1) > at) {
      out.rows[r].cells[c] = { ...cell, rs: cell.rs! + count };
      for (let k = 0; k < (cell.cs ?? 1); k++) crossed.add(c + k);
    }
  }));
  const model = t.rows[like];
  const fresh = (): TemplateRow => ({ ...model, if: undefined, cells: t.cols.map((_, c) => (crossed.has(c) || covered.has(`${like}:${c}`) ? null : styleOnly(model.cells[c]))) });
  out.rows.splice(at, 0, ...Array.from({ length: count }, fresh));
  return shiftRefs(out, "r", at, count);
}

export function insertCols(t: PrintTemplate, at: number, n = 1): PrintTemplate {
  const count = Math.min(n, LIMITS.cols - t.cols.length);
  if (count <= 0) return t;
  const covered = coveredBy(t);
  const out = draft(t);
  const like = Math.max(0, at - 1);
  out.cols.splice(at, 0, ...Array<number>(count).fill(t.cols[like]));
  out.rows.forEach((row, r) => {
    const holder = covered.get(`${r}:${at}`);
    const crossing = !!holder && holder.c < at;
    if (crossing && holder.r === r) row.cells[holder.c] = { ...row.cells[holder.c]!, cs: row.cells[holder.c]!.cs! + count };
    row.cells.splice(at, 0, ...Array.from({ length: count }, () => (crossing || covered.has(`${r}:${like}`) ? null : styleOnly(t.rows[r].cells[like]))));
  });
  return shiftRefs(out, "c", at, count);
}

export function deleteRows(t: PrintTemplate, at: number, n = 1): PrintTemplate {
  const count = Math.min(n, t.rows.length - at);
  if (count >= t.rows.length) return t;
  const out = draft(t);
  t.rows.forEach((row, r) => row.cells.forEach((cell, c) => {
    const rs = cell?.rs ?? 1;
    if (rs < 2) return;
    const lost = Math.max(0, Math.min(r + rs, at + count) - Math.max(r, at));
    if (!lost || lost === rs) return;
    const kept = { ...cell!, rs: rs - lost };
    if (r >= at) out.rows[at + count].cells[c] = clean(kept); // its first row goes: the next one takes over
    else out.rows[r].cells[c] = clean(kept);
  }));
  out.rows.splice(at, count);
  return shiftRefs(out, "r", at, -count);
}

export function deleteCols(t: PrintTemplate, at: number, n = 1): PrintTemplate {
  const count = Math.min(n, t.cols.length - at);
  if (count >= t.cols.length) return t;
  const out = draft(t);
  t.rows.forEach((row, r) => row.cells.forEach((cell, c) => {
    const cs = cell?.cs ?? 1;
    if (cs < 2) return;
    const lost = Math.max(0, Math.min(c + cs, at + count) - Math.max(c, at));
    if (!lost || lost === cs) return;
    const kept = { ...cell!, cs: cs - lost };
    out.rows[r].cells[c >= at ? at + count : c] = clean(kept);
  }));
  out.cols.splice(at, count);
  out.rows.forEach((row) => row.cells.splice(at, count));
  return shiftRefs(out, "c", at, -count);
}

export const setRows = (t: PrintTemplate, r1: number, r2: number, change: Partial<Omit<TemplateRow, "cells">>): PrintTemplate =>
  ({ ...t, rows: t.rows.map((row, r) => (r >= r1 && r <= r2 ? { ...row, ...change } : row)) });
export const setColWidth = (t: PrintTemplate, c1: number, c2: number, w: number): PrintTemplate =>
  ({ ...t, cols: t.cols.map((x, c) => (c >= c1 && c <= c2 ? Math.round(Math.max(2, Math.min(400, w)) * 10) / 10 : x)) });

/** Widens or narrows every column alike so that the sheet is exactly as wide as the paper. */
export function fitCols(t: PrintTemplate): PrintTemplate {
  const k = contentWidth(t) / sheetWidth(t);
  return { ...t, cols: t.cols.map((w) => Math.max(1, Math.floor(w * k * 100) / 100)) };
}

/* ───────────────────────────── copy and paste ───────────────────────────── */

export interface Clip { cells: (Cell | null)[][]; from: { r: number; c: number } }

export function copyCells(t: PrintTemplate, range: Range): Clip {
  const x = wholeRange(t, range);
  return { from: { r: x.r1, c: x.c1 }, cells: t.rows.slice(x.r1, x.r2 + 1).map((row) => row.cells.slice(x.c1, x.c2 + 1)) };
}

/** Pastes at a cell, adding rows or columns when the sheet is too small. References follow, except those with a $. */
export function pasteCells(t: PrintTemplate, at: { r: number; c: number }, clip: Clip, only?: "text" | "style"): PrintTemplate {
  const [h, w] = [clip.cells.length, Math.max(...clip.cells.map((x) => x.length))];
  let out = t;
  if (at.r + h > out.rows.length) out = insertRows(out, out.rows.length, at.r + h - out.rows.length);
  if (at.c + w > out.cols.length) out = insertCols(out, out.cols.length, at.c + w - out.cols.length);
  const target: Range = { r1: at.r, c1: at.c, r2: Math.min(at.r + h, out.rows.length) - 1, c2: Math.min(at.c + w, out.cols.length) - 1 };
  const [dr, dc] = [at.r - clip.from.r, at.c - clip.from.c];
  const follow = (text: string) => mapRefs(text, (from, to) => {
    const next = (x: CellRef) => ({ ...x, r: x.absR ? x.r : x.r + dr, c: x.absC ? x.c : x.c + dc });
    const refs = to ? ([next(from), next(to)] as [CellRef, CellRef]) : ([next(from)] as [CellRef]);
    return refs.some((x) => x && (x.r < 0 || x.c < 0)) ? null : refs;
  });
  const source = (r: number, c: number) => clip.cells[r - at.r]?.[c - at.c] ?? null;
  if (only) return editCells(out, target, (cell, r, c) => (only === "style" ? { ...cell, s: source(r, c)?.s } : { ...cell, t: source(r, c)?.t && follow(source(r, c)!.t!) }));
  out = draft(unmerge(out, target));
  for (let r = target.r1; r <= target.r2; r++) for (let c = target.c1; c <= target.c2; c++) {
    const cell = source(r, c);
    out.rows[r].cells[c] = cell && clean({ ...cell, t: cell.t && follow(cell.t), cs: Math.min(cell.cs ?? 1, target.c2 - c + 1), rs: Math.min(cell.rs ?? 1, target.r2 - r + 1) });
  }
  return out;
}

/** Repeats the cells of a clip over a larger range, as a spreadsheet does with a single copied cell. */
export function pasteOver(t: PrintTemplate, range: Range, clip: Clip, only?: "text" | "style"): PrintTemplate {
  const [h, w] = [clip.cells.length, Math.max(...clip.cells.map((x) => x.length))];
  const [rows, cols] = [range.r2 - range.r1 + 1, range.c2 - range.c1 + 1];
  if (rows % h || cols % w) return pasteCells(t, { r: range.r1, c: range.c1 }, clip, only);
  let out = t;
  for (let r = range.r1; r <= range.r2; r += h) for (let c = range.c1; c <= range.c2; c += w) out = pasteCells(out, { r, c }, clip, only);
  return out;
}

/* ───────────────────────────── other kinds of document ───────────────────────────── */

const PREFIX: Record<string, string> = { sales: "Client", purchases: "Fournisseur", payments: "Tiers" };
/** Prepares a copy for another kind of document: the customer of one is the supplier of the other. */
export function retarget(t: PrintTemplate, from: string, to: string): PrintTemplate {
  const [a, b] = [PREFIX[from.split(".")[0]], PREFIX[to.split(".")[0]]];
  if (a === b) return t;
  const change = (text: string) => text.replace(new RegExp(`\\b${a}\\.`, "g"), `${b}.`);
  return { ...t, rows: t.rows.map((row) => ({ ...row, ...(row.if ? { if: change(row.if) } : {}), cells: row.cells.map((cell) => (cell?.t ? { ...cell, t: change(cell.t) } : cell)) })) };
}
