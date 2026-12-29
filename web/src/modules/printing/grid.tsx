import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent, type MouseEvent } from "react";
import { BANDS, cellName, colName, contentWidth, coveredBy, fieldOf, rangeOf, splitText, wholeRange, type PrintKind, type PrintTemplate, type Range, type Sheet } from "@app/shared";
import { EyeOff } from "lucide-react";
import { cn, isMac } from "@/lib/utils";
import { cellCss, Columns, MM, sheetCss, SheetRows } from "@/components/print/sheet-table";

export interface Pos { r: number; c: number }
export interface Selection { at: Pos; to: Pos }
/** Text being typed. `bar`: in the formula bar rather than in the cell. */
export interface Typing { text: string; bar: boolean }
export interface GridHandle { focus: () => void; insert: (text: string) => void; field: () => HTMLTextAreaElement | null }

/** A size chosen by the user, or the best one for the room there is. */
export type Zoom = number | "auto";
export const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2];

const HEAD_W = 74;
const HEAD_H = 22;
const BAND_TONE: Record<string, string> = { body: "bg-transparent", header: "bg-[#7c9cc4]", columns: "bg-[#c4a35c]", line: "bg-[#5fa37d]", footer: "bg-[#7c9cc4]" };
const BAND_SHORT = { body: "", header: "Haut", columns: "Titres", line: "Lignes", footer: "Bas" } as const;

/** In a formula, after one of these the next thing is a value: a click on a cell writes its address. */
const wantsRef = (el: HTMLTextAreaElement) => {
  const before = el.value.slice(0, el.selectionStart);
  const inside = el.value.startsWith("=") || before.lastIndexOf("{") > before.lastIndexOf("}");
  return inside && /[=(;+\-*/&<>{:^]\s*$/.test(before);
};

/** What an empty cell will hold, in words: "‹Référence du client›" rather than its code. */
const hint = (kind: PrintKind, source: string) =>
  source.startsWith("=") ? "‹formule›" : splitText(source).map((p) => (p.expr === undefined ? p.text : `‹${fieldOf(kind, p.expr)?.label ?? "formule"}›`)).join("");

/** The sheet: cells, selection, typing in place, and the edges that change the sizes. */
export const Grid = forwardRef<GridHandle, {
  sheet: Sheet;
  zoom: Zoom;
  /** Another size asked for with the wheel. */
  onZoom: (z: number) => void;
  /** The size really used. */
  onShown: (z: number) => void;
  selection: Selection;
  onSelect: (s: Selection) => void;
  typing: Typing | null;
  onTyping: (t: Typing | null) => void;
  /** Ends typing; `move`: where to go next. */
  onCommit: (move?: Pos) => void;
  onKey: (e: KeyboardEvent) => boolean;
  onCopy: (e: ClipboardEvent, cut: boolean) => void;
  onPaste: (e: ClipboardEvent) => void;
  onColWidth: (c1: number, c2: number, mm: number, done: boolean) => void;
  onRowHeight: (r1: number, r2: number, mm: number, done: boolean) => void;
  onMenu: (e: MouseEvent, on: "cell" | "row" | "col") => void;
  /** Something dragged from the panel onto a cell. */
  onDrop: (p: Pos, data: DataTransfer) => void;
  /** Cells copied, outlined until something else happens. */
  copied: Range | null;
}>(function Grid({ sheet, zoom, onZoom, onShown, selection, onSelect, typing, onTyping, onCommit, onKey, onCopy, onPaste, onColWidth, onRowHeight, onMenu, onDrop, copied }, ref) {
  const t = sheet.template;
  const [best, setBest] = useState(1);
  const k = zoom === "auto" ? best : zoom;
  const px = MM * k;
  const body = useRef<HTMLTableSectionElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const [tops, setTops] = useState<number[]>([]);
  const lefts = useMemo(() => t.cols.reduce<number[]>((out, w) => [...out, out[out.length - 1] + w * px], [0]), [t.cols, px]);
  const covered = useMemo(() => coveredBy(t), [t]);
  const holder = useCallback((p: Pos): Pos => covered.get(`${p.r}:${p.c}`) ?? p, [covered]);
  const rows = useMemo(() => t.rows.map((row, r) => ({ r, item: row.band === "line" && sheet.data.lines.length ? 0 : null })), [t.rows, sheet.data]);
  const range = useMemo(() => wholeRange(t, rangeOf(selection.at, selection.to)), [t, selection]);
  const active = holder(selection.at);
  const activeCell = t.rows[active.r]?.cells[active.c] ?? null;

  // the rows are as high as what they hold: only the browser knows
  useLayoutEffect(() => {
    const trs = body.current ? [...body.current.rows] : [];
    const next = trs.map((x) => x.offsetTop);
    if (trs.length) next.push(trs[trs.length - 1].offsetTop + trs[trs.length - 1].offsetHeight);
    setTops((now) => (now.length === next.length && now.every((x, i) => x === next[i]) ? now : next));
  });
  // as wide as there is room for, but no taller than the window: the least to scroll through, and never too small to read.
  // Only when the room or the paper changes: the sheet must not move while it is being written.
  const [room, setRoom] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = scroller.current!;
    const measure = () => setRoom({ w: el.offsetWidth, h: el.offsetHeight });
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  const across = contentWidth(t) * MM, measured = tops.length > 0;
  useLayoutEffect(() => {
    if (!room.w || !measured) return;
    const wide = (room.w - HEAD_W - 28) / across, high = (room.h - HEAD_H - 28) / ((tops[tops.length - 1] || 1) / k);
    setBest(Math.floor(Math.max(0.6, Math.min(wide, Math.max(1, high), 1.6)) * 100) / 100);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room, across, measured]);
  useEffect(() => onShown(k), [k, onShown]);
  const wheel = useRef<(e: WheelEvent) => void>(() => {});
  wheel.current = (e) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault(); // else the browser zooms the whole application
    const next = e.deltaY < 0 ? ZOOMS.find((z) => z > k + 0.01) : ZOOMS.findLast((z) => z < k - 0.01);
    if (next) onZoom(next);
  };
  useEffect(() => {
    const el = scroller.current!, on = (e: WheelEvent) => wheel.current(e);
    el.addEventListener("wheel", on, { passive: false });
    return () => el.removeEventListener("wheel", on);
  }, []);
  const box = (x: Range) => ({ left: lefts[x.c1], top: tops[x.r1] ?? 0, width: (lefts[x.c2 + 1] ?? lefts[lefts.length - 1]) - lefts[x.c1], height: (tops[x.r2 + 1] ?? tops[tops.length - 1] ?? 0) - (tops[x.r1] ?? 0) });

  const focus = useCallback(() => field.current?.focus({ preventScroll: true }), []);
  const insert = useCallback((text: string) => {
    const el = document.activeElement instanceof HTMLTextAreaElement && document.activeElement.dataset.cellText !== undefined ? document.activeElement : field.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    // as if typed, so that the browser's own « Annuler » of the field works
    document.execCommand("insertText", false, text);
  }, []);
  useImperativeHandle(ref, () => ({ focus, insert, field: () => field.current }), [focus, insert]);

  // keep the active cell in sight
  const end = holder(selection.to);
  useEffect(() => {
    const el = scroller.current;
    if (!el || !tops.length) return;
    const b = box({ r1: end.r, r2: end.r, c1: end.c, c2: end.c });
    const [x, y] = [b.left + HEAD_W, b.top + HEAD_H];
    if (y - HEAD_H < el.scrollTop) el.scrollTop = Math.max(0, y - HEAD_H - 4);
    else if (y + b.height > el.scrollTop + el.clientHeight) el.scrollTop = y + b.height - el.clientHeight + 12;
    if (x - HEAD_W < el.scrollLeft) el.scrollLeft = Math.max(0, x - HEAD_W - 4);
    else if (x + b.width > el.scrollLeft + el.clientWidth) el.scrollLeft = x + b.width - el.clientWidth + 12;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [end.r, end.c]);

  /* ─────────── mouse ─────────── */

  const drag = useRef<((p: Pos) => void) | null>(null);
  useEffect(() => {
    const up = () => void (drag.current = null);
    window.addEventListener("mouseup", up);
    return () => window.removeEventListener("mouseup", up);
  }, []);
  const posOf = (e: MouseEvent): Pos | null => {
    const td = (e.target as Element).closest<HTMLElement>("td[data-r]");
    if (!td) return null;
    // in a merged cell too, the drag goes by what is under the pointer
    return { r: Number(td.dataset.r), c: Number(td.dataset.c) };
  };
  const typingField = () => (document.activeElement instanceof HTMLTextAreaElement && document.activeElement.dataset.cellText !== undefined ? document.activeElement : null);

  const onCellDown = (e: MouseEvent) => {
    if (e.button === 1) return;
    const p = posOf(e);
    if (!p) return;
    e.preventDefault(); // the focus stays in the field
    if (typing) {
      const el = typingField();
      if (e.button === 0 && el && wantsRef(el) && (p.r !== active.r || p.c !== active.c)) return insert(cellName(p.r, p.c));
      onCommit();
    }
    const inside = p.r >= range.r1 && p.r <= range.r2 && p.c >= range.c1 && p.c <= range.c2;
    if (e.button === 2) {
      if (!inside) onSelect({ at: p, to: p });
      return focus();
    }
    const at = e.shiftKey ? selection.at : p;
    onSelect({ at, to: p });
    drag.current = (to) => onSelect({ at, to });
    focus();
  };
  /** A whole row or column, or several by dragging or with Shift. */
  const onHeadDown = (axis: "r" | "c", i: number, e: MouseEvent) => {
    e.preventDefault();
    if (typing) onCommit();
    const line = (a: number, b: number): Selection => (axis === "r" ? { at: { r: a, c: 0 }, to: { r: b, c: t.cols.length - 1 } } : { at: { r: 0, c: a }, to: { r: t.rows.length - 1, c: b } });
    const [a, b] = axis === "r" ? [range.r1, range.r2] : [range.c1, range.c2];
    const full = axis === "r" ? range.c1 === 0 && range.c2 === t.cols.length - 1 : range.r1 === 0 && range.r2 === t.rows.length - 1;
    if (e.button === 2 && full && i >= a && i <= b) return focus();
    const from = e.shiftKey ? selection.at[axis] : i;
    onSelect(line(from, i));
    if (e.button === 0) drag.current = (p) => onSelect(line(from, p[axis]));
    focus();
  };
  /** Dragging an edge: the size of what is selected when it is part of it, else of that row or column. */
  const resize = (axis: "r" | "c", i: number, e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const start = axis === "c" ? e.clientX : e.clientY;
    const first = axis === "c" ? t.cols[i] : t.rows[i].h;
    const [a, b] = axis === "c" ? [range.c1, range.c2] : [range.r1, range.r2];
    const full = axis === "c" ? range.r1 === 0 && range.r2 === t.rows.length - 1 : range.c1 === 0 && range.c2 === t.cols.length - 1;
    const [from, to] = full && i >= a && i <= b ? [a, b] : [i, i];
    const change = axis === "c" ? onColWidth : onRowHeight;
    let size = first;
    const move = (x: globalThis.MouseEvent) => {
      size = Math.round(Math.max(axis === "c" ? 2 : 1, first + ((axis === "c" ? x.clientX : x.clientY) - start) / px) * 2) / 2;
      change(from, to, size, false);
    };
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      if (size !== first) change(from, to, size, true);
      focus();
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  /* ─────────── keyboard ─────────── */

  /** The cell next to a position: over a merged cell in one step. */
  const step = (from: Pos, dr: number, dc: number): Pos => {
    const h = holder(from);
    const cell = t.rows[h.r].cells[h.c];
    const r = dr > 0 ? h.r + (cell?.rs ?? 1) : dr < 0 ? h.r - 1 : from.r;
    const c = dc > 0 ? h.c + (cell?.cs ?? 1) : dc < 0 ? h.c - 1 : from.c;
    return r < 0 || c < 0 || r >= t.rows.length || c >= t.cols.length ? from : { r, c };
  };
  const go = (p: Pos, extend = false) => onSelect(extend ? { at: selection.at, to: p } : { at: p, to: p });

  const keyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    const mod = isMac ? e.metaKey : e.ctrlKey;
    const stop = () => { e.preventDefault(); e.stopPropagation(); };
    if (typing) {
      if (e.key === "Escape") { stop(); e.nativeEvent.stopImmediatePropagation(); onTyping(null); focus(); }
      else if (e.key === "Enter" && (e.altKey || (e.shiftKey && !mod))) { stop(); insert("\n"); }
      else if (e.key === "Enter" && !mod) { stop(); onCommit(step(selection.at, 1, 0)); }
      else if (e.key === "Tab") { stop(); onCommit(step(selection.at, 0, e.shiftKey ? -1 : 1)); }
      return;
    }
    if (onKey(e)) return stop();
    const arrows: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    const last = { r: t.rows.length - 1, c: t.cols.length - 1 };
    if (arrows[e.key] && !e.altKey) {
      stop();
      const from = e.shiftKey ? selection.to : selection.at;
      const [dr, dc] = arrows[e.key];
      go(mod ? { r: dr < 0 ? 0 : dr > 0 ? last.r : from.r, c: dc < 0 ? 0 : dc > 0 ? last.c : from.c } : step(from, dr, dc), e.shiftKey);
    } else if (e.key === "Enter" && !mod) { stop(); go(step(selection.at, e.shiftKey ? -1 : 1, 0)); }
    else if (e.key === "Tab") { stop(); go(step(selection.at, 0, e.shiftKey ? -1 : 1)); }
    else if (e.key === "Home") { stop(); go({ r: mod ? 0 : selection.to.r, c: 0 }, e.shiftKey); }
    else if (e.key === "End") { stop(); go({ r: mod ? last.r : selection.to.r, c: last.c }, e.shiftKey); }
    else if (e.key === "PageDown" || e.key === "PageUp") { stop(); go({ r: Math.max(0, Math.min(last.r, selection.to.r + (e.key === "PageDown" ? 15 : -15))), c: selection.to.c }, e.shiftKey); }
    else if (e.key === "F2") { stop(); onTyping({ text: activeCell?.t ?? "", bar: false }); }
    else if (mod && e.key.toLowerCase() === "a") { stop(); onSelect({ at: { r: 0, c: 0 }, to: last }); }
  };

  const inCell = !!typing && !typing.bar;
  const at = box({ r1: active.r, c1: active.c, r2: active.r + (activeCell?.rs ?? 1) - 1, c2: active.c + (activeCell?.cs ?? 1) - 1 });
  // the text put in the field when typing starts there goes in with the cursor at its end
  useLayoutEffect(() => {
    if (!inCell || !field.current) return;
    field.current.focus({ preventScroll: true });
    field.current.setSelectionRange(field.current.value.length, field.current.value.length);
  }, [inCell]);

  const width = lefts[lefts.length - 1];
  const paper = contentWidth(t) * px;
  const height = tops[tops.length - 1] ?? 0;
  const head = "flex shrink-0 select-none items-center justify-center border-border bg-subtle text-[11px] text-fg-muted";

  return (
    <div ref={scroller} className="relative min-h-0 min-w-0 flex-1 overflow-auto bg-muted" data-print-grid>
      <div style={{ width: Math.max(width, paper) + HEAD_W + 12, height: height + HEAD_H + 12 }} className="relative">
        {/* column letters */}
        <div className="sticky top-0 z-20 flex" style={{ height: HEAD_H, width: width + HEAD_W }}>
          <button type="button" tabIndex={-1} aria-label="Tout sélectionner" className={cn(head, "sticky left-0 z-10 border-b border-r")} style={{ width: HEAD_W }} onMouseDown={(e) => { e.preventDefault(); if (typing) onCommit(); onSelect({ at: { r: 0, c: 0 }, to: { r: t.rows.length - 1, c: t.cols.length - 1 } }); focus(); }} />
          {t.cols.map((w, c) => (
            <div
              key={c} title={`${colName(c)} : ${w} mm`} style={{ width: w * px }}
              className={cn(head, "relative border-b border-r", c >= range.c1 && c <= range.c2 && "bg-muted font-semibold text-fg")}
              onMouseDown={(e) => onHeadDown("c", c, e)}
              onMouseEnter={() => drag.current?.({ r: selection.to.r, c })}
              onContextMenu={(e) => onMenu(e, "col")}
            >
              {colName(c)}
              <span className="absolute -right-1 top-0 z-10 h-full w-2 cursor-col-resize" data-resize={`c${c}`} onMouseDown={(e) => resize("c", c, e)} />
            </div>
          ))}
        </div>
        <div className="flex">
          {/* row numbers, with what each row is for */}
          <div className="sticky left-0 z-10 shrink-0" style={{ width: HEAD_W, height }}>
            {t.rows.map((row, r) => (
              <div
                key={r} style={{ top: tops[r] ?? 0, height: (tops[r + 1] ?? 0) - (tops[r] ?? 0), width: HEAD_W }}
                title={`Ligne ${r + 1} : ${row.h} mm au moins · ${BANDS[row.band].label}${row.hideEmpty ? " · masquée si vide" : ""}${row.if ? ` · si ${row.if}` : ""}`}
                className={cn(head, "absolute justify-end gap-1.5 overflow-hidden border-b border-r pr-1.5", r >= range.r1 && r <= range.r2 && "bg-muted font-semibold text-fg")}
                onMouseDown={(e) => onHeadDown("r", r, e)}
                onMouseEnter={() => drag.current?.({ r, c: selection.to.c })}
                onContextMenu={(e) => onMenu(e, "row")}
              >
                <span className={cn("absolute left-0 top-0 h-full w-1", BAND_TONE[row.band])} />
                <span className="mr-auto pl-2.5 text-[9.5px] font-medium text-fg-muted">{BAND_SHORT[row.band]}{(row.if || row.hideEmpty) && <EyeOff size={11} className={cn("inline text-fg-subtle", BAND_SHORT[row.band] && "ml-1")} aria-label="Pas toujours imprimée" />}</span>
                {r + 1}
                <span className="absolute bottom-0 left-0 z-10 h-1.5 w-full cursor-row-resize" data-resize={`r${r}`} onMouseDown={(e) => resize("r", r, e)} />
              </div>
            ))}
          </div>
          {/* cells */}
          <div
            className="relative bg-white text-black"
            style={{ width, height: height || undefined }}
            onMouseDown={onCellDown}
            onMouseOver={(e) => { const p = drag.current && posOf(e); if (p) drag.current!(p); }}
            onDoubleClick={() => !typing && onTyping({ text: activeCell?.t ?? "", bar: false })}
            onContextMenu={(e) => onMenu(e, "cell")}
            onDragOver={(e) => { const p = posOf(e); if (!p) return; e.preventDefault(); e.dataTransfer.dropEffect = "copy"; if (p.r !== selection.at.r || p.c !== selection.at.c) onSelect({ at: p, to: p }); }}
            onDrop={(e) => { const p = posOf(e); if (!p) return; e.preventDefault(); onDrop(holder(p), e.dataTransfer); focus(); }}
          >
            <table style={{ ...sheetCss(t, t.cols.reduce((s, w) => s + w, 0), k), cursor: "cell" }} className="print-grid select-none">
              <Columns widths={t.cols} k={k} />
              <tbody ref={body}>
                <SheetRows
                  sheet={sheet} rows={rows} k={k}
                  attrs={(r, c) => ({ "data-r": r, "data-c": c } as object)}
                  render={(x, r, c) => {
                    if (x.error) return <span className="text-[#c2410c]" title={x.detail}>{x.text}</span>;
                    // an empty field still has to be found on the sheet
                    if (x.text === "") { const source = t.rows[r].cells[c]?.t; return source ? <span className="font-normal normal-case not-italic opacity-45" title={source}>{hint(sheet.kind, source)}</span> : null; }
                    return x.text;
                  }}
                />
              </tbody>
            </table>
            {width > paper + 1 && <div className="pointer-events-none absolute top-0 border-l border-dashed border-[#c2410c]" style={{ left: paper, height }} title="Bord du papier" />}
            {copied && <div className="pointer-events-none absolute border-2 border-dashed border-[#5fa37d]" style={box(copied)} />}
            <div className="pointer-events-none absolute border-2 border-[#1f7a4d] bg-[#1f7a4d]/[0.06]" style={box(range)} data-selection={`${cellName(range.r1, range.c1)}:${cellName(range.r2, range.c2)}`} />
            {(range.r1 !== range.r2 || range.c1 !== range.c2) && <div className="pointer-events-none absolute border border-[#1f7a4d]" style={at} />}
            {/* always there, and always with the focus: accents, scanners and the clipboard work as in any field */}
            <textarea
              ref={field} data-cell-text="" aria-label={`Cellule ${cellName(active.r, active.c)}`} spellCheck={false} rows={1}
              value={inCell ? typing.text : ""}
              onChange={(e) => onTyping({ text: e.target.value, bar: false })}
              onKeyDown={keyDown}
              onCopy={(e) => { if (!typing) onCopy(e, false); }}
              onCut={(e) => { if (!typing) onCopy(e, true); }}
              onPaste={(e) => { if (!typing) onPaste(e); }}
              onMouseDown={(e) => e.stopPropagation()}
              className={cn("absolute z-10 resize-none overflow-hidden outline-none", inCell ? "bg-white shadow-pop" : "pointer-events-none opacity-0")}
              style={{ ...cellCss(t, activeCell, false, k), position: "absolute", textTransform: "none", borderTop: "none", borderRight: "none", borderBottom: "none", borderLeft: "none", left: at.left + 1, top: at.top + 1, width: inCell ? Math.max(at.width - 2, 160) : at.width, height: Math.max(at.height - 2, inCell ? (typing.text.split("\n").length * 1.35 + 0.6) * (activeCell?.s?.size ?? t.size) * k * 1.333 : 0) }}
            />
          </div>
        </div>
      </div>
    </div>
  );
});
