import { LIMITS, type Cell, type CellBorder, type CellStyle, type Clip, type PrintFont } from "@app/shared";
import { MM } from "@/components/print/sheet-table";

/** Cells copied from a template, with their formulas and layout. Other programs get the text and a table. */
export const CELLS_TYPE = "application/x-print-cells";

export interface Pasted extends Clip {
  /** In mm, when the source knows them. */
  widths?: number[];
  heights?: number[];
}

/** Cells separated by tabs, as every spreadsheet writes them: a cell with tabs, line breaks or quotes is quoted. */
export function parseTsv(text: string): Pasted {
  const rows: string[][] = [[""]];
  const s = text.replace(/\r\n?/g, "\n").replace(/\n$/, "");
  for (let i = 0; i < s.length; i++) {
    const row = rows[rows.length - 1];
    if (s[i] === '"' && row[row.length - 1] === "" && (i === 0 || s[i - 1] === "\t" || s[i - 1] === "\n")) {
      let cell = "", end = i + 1;
      for (; end < s.length; end++) {
        if (s[end] !== '"') cell += s[end];
        else if (s[end + 1] === '"') { cell += '"'; end++; } else break;
      }
      const after = s[end + 1];
      if (end < s.length && (after === undefined || after === "\t" || after === "\n")) { row[row.length - 1] = cell; i = end; continue; }
    }
    if (s[i] === "\t") row.push("");
    else if (s[i] === "\n") rows.push([""]);
    else row[row.length - 1] += s[i];
  }
  const cols = Math.min(LIMITS.cols, Math.max(...rows.map((r) => r.length)));
  return { from: { r: 0, c: 0 }, cells: rows.slice(0, LIMITS.rows).map((r) => Array.from({ length: cols }, (_, c) => (r[c] ? { t: r[c].slice(0, LIMITS.text) } : null))) };
}
export const toTsv = (rows: string[][]) => rows.map((r) => r.map((x) => (/[\t\n"]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x)).join("\t")).join("\n");

const hex = (css: string): string | undefined => {
  const m = /^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/.exec(css);
  if (!m || (m[4] !== undefined && Number(m[4]) === 0)) return undefined;
  return `#${[m[1], m[2], m[3]].map((x) => Number(x).toString(16).padStart(2, "0")).join("")}`;
};
const FONTS: [RegExp, PrintFont][] = [[/calibri|carlito|aptos|segoe/i, "calibri"], [/arial|helvetica|liberation sans/i, "arial"], [/verdana|tahoma/i, "verdana"], [/georgia|cambria/i, "georgia"], [/times|liberation serif/i, "times"], [/courier|consolas|mono/i, "courier"]];
const side = (width: string, style: string, color: string): CellBorder | undefined => {
  const px = parseFloat(width);
  if (!px || style === "none" || style === "hidden") return undefined;
  return { w: px >= 2.6 ? 3 : px >= 1.6 ? 2 : 1, s: style === "dashed" || style === "dotted" || style === "double" ? style : "solid", c: hex(color) ?? "#000000" };
};

/** A table copied from Excel, LibreOffice or a web page: texts, merged cells, fonts, colours, borders and sizes. */
export function parseHtml(html: string): Pasted | null {
  const source = new DOMParser().parseFromString(html, "text/html");
  const table = source.querySelector("table");
  if (!table) return null;
  // only a real page tells what the styles of the source come to: one that can run and load nothing
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-same-origin");
  frame.style.cssText = "position:fixed;left:-9999px;top:0;width:2400px;height:1200px;visibility:hidden";
  document.body.append(frame);
  try {
    const doc = frame.contentDocument!;
    const styles = [...source.querySelectorAll("style")].map((s) => s.outerHTML).join("");
    doc.open();
    doc.write(`<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">${styles}<body>${table.outerHTML}`);
    doc.close();
    const copy = doc.querySelector("table")!;
    const view = frame.contentWindow!;
    const trs = [...copy.rows].slice(0, LIMITS.rows);
    const cells: (Cell | null)[][] = trs.map(() => []);
    const taken = new Set<string>();
    const widths: number[] = [];
    trs.forEach((tr, r) => {
      let c = 0;
      for (const td of tr.cells) {
        while (taken.has(`${r}:${c}`)) c++;
        if (c >= LIMITS.cols) break;
        const [cs, rs] = [Math.min(td.colSpan, LIMITS.cols - c), Math.min(td.rowSpan || 1, trs.length - r)];
        for (let y = r; y < r + rs; y++) for (let x = c; x < c + cs; x++) taken.add(`${y}:${x}`);
        const css = view.getComputedStyle(td.querySelector("font, span, b") ?? td);
        const box = view.getComputedStyle(td);
        const s: CellStyle = {};
        const size = Math.round(parseFloat(css.fontSize) * 0.75 * 2) / 2;
        if (size >= 3 && size <= 96) s.size = size;
        s.font = FONTS.find(([re]) => re.test(css.fontFamily))?.[1];
        if (Number(css.fontWeight) >= 600) s.b = true;
        if (css.fontStyle === "italic") s.i = true;
        if (css.textDecorationLine.includes("underline")) s.u = true;
        const color = hex(css.color);
        if (color && color !== "#000000") s.color = color;
        const fill = hex(box.backgroundColor);
        if (fill && fill !== "#ffffff") s.fill = fill;
        if (["left", "center", "right", "justify"].includes(box.textAlign)) s.align = box.textAlign as CellStyle["align"];
        if (["top", "middle", "bottom"].includes(box.verticalAlign)) s.valign = box.verticalAlign as CellStyle["valign"];
        s.bt = side(box.borderTopWidth, box.borderTopStyle, box.borderTopColor);
        s.br = side(box.borderRightWidth, box.borderRightStyle, box.borderRightColor);
        s.bb = side(box.borderBottomWidth, box.borderBottomStyle, box.borderBottomColor);
        s.bl = side(box.borderLeftWidth, box.borderLeftStyle, box.borderLeftColor);
        for (const br of td.querySelectorAll("br")) br.replaceWith("\n");
        const text = (td.textContent ?? "").replace(/\u00a0/g, " ").replace(/[ \t]*\r?\n[ \t]*/g, "\n").trim().slice(0, LIMITS.text);
        cells[r][c] = { ...(text ? { t: text } : {}), s, ...(cs > 1 ? { cs } : {}), ...(rs > 1 ? { rs } : {}) };
        if (cs === 1) widths[c] ??= td.getBoundingClientRect().width / MM;
        c += cs;
      }
    });
    const cols = Math.max(...[...taken].map((k) => Number(k.split(":")[1]) + 1), 0);
    if (!cols) return null;
    const col = [...copy.querySelectorAll("col")].flatMap((x) => Array<number>(x.span || 1).fill(x.getBoundingClientRect().width / MM));
    return {
      from: { r: 0, c: 0 },
      cells: cells.map((row) => Array.from({ length: cols }, (_, c) => row[c] ?? null)),
      widths: Array.from({ length: cols }, (_, c) => Math.max(2, Math.round((widths[c] ?? col[c] ?? 17) * 10) / 10)),
      heights: trs.map((tr) => Math.max(1, Math.round((tr.getBoundingClientRect().height / MM) * 10) / 10)),
    };
  } finally {
    frame.remove();
  }
}
