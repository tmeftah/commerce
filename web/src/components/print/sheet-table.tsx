import type { CSSProperties, HTMLAttributes, ReactNode } from "react";
import { placeCells, PRINT_FONTS, type Cell, type CellBorder, type CellText, type PrintTemplate, type RowRef, type Sheet } from "@app/shared";

export const MM = 96 / 25.4;
export const imageUrl = (id: number) => `/api/printing/images/${id}`;

const border = (b: CellBorder | undefined) => (b ? `${b.s === "double" ? b.w * 0.75 + 1.5 : b.w * 0.75}pt ${b.s} ${b.c}` : undefined);

/** Style of a cell on paper. `k`: zoom of the editor. */
export function cellCss(t: PrintTemplate, cell: Cell | null, numeric: boolean, k = 1): CSSProperties {
  const s = cell?.s ?? {};
  return {
    fontFamily: s.font ? PRINT_FONTS[s.font].css : undefined,
    fontSize: `${(s.size ?? t.size) * k}pt`,
    fontWeight: s.b ? 700 : undefined, fontStyle: s.i ? "italic" : undefined, textDecoration: s.u ? "underline" : undefined, textTransform: s.up ? "uppercase" : undefined,
    color: s.color, background: s.fill,
    textAlign: s.align ?? (numeric ? "right" : "left"), verticalAlign: s.valign ?? "middle",
    whiteSpace: s.nowrap ? "pre" : "pre-wrap", overflowWrap: "break-word",
    borderTop: border(s.bt), borderRight: border(s.br), borderBottom: border(s.bb), borderLeft: border(s.bl),
    padding: `${0.35 * k}mm ${0.9 * k}mm`, position: "relative",
  };
}

export const sheetCss = (t: PrintTemplate, width: number, k = 1): CSSProperties => ({
  width: `${width * k}mm`, tableLayout: "fixed", borderCollapse: "collapse", borderSpacing: 0, lineHeight: 1.3, fontFamily: PRINT_FONTS[t.font].css, fontVariantNumeric: "tabular-nums", fontFeatureSettings: "normal",
});

export function CellImage({ cell }: { cell: Cell }) {
  const { align = "left", valign = "middle" } = cell.s ?? {};
  // out of the flow: an image takes the room it is given, it never makes the row grow
  return (
    <img
      src={imageUrl(cell.img!)} alt="" draggable={false}
      style={{ position: "absolute", left: "0.5mm", top: "0.5mm", width: "calc(100% - 1mm)", height: "calc(100% - 1mm)", maxWidth: "none", objectFit: "contain", objectPosition: `${align === "justify" ? "left" : align} ${valign === "middle" ? "center" : valign}` }}
    />
  );
}

export function Columns({ widths, k = 1 }: { widths: number[]; k?: number }) {
  return <colgroup>{widths.map((w, i) => <col key={i} style={{ width: `${w * k}mm` }} />)}</colgroup>;
}

/** Rows of a sheet, as they are printed. */
export function SheetRows({ sheet, rows, k = 1, render, attrs }: {
  sheet: Sheet;
  rows: RowRef[];
  k?: number;
  /** What is in a cell, when it is not just its text. */
  render?: (text: CellText, r: number, c: number) => ReactNode;
  attrs?: (r: number, c: number) => HTMLAttributes<HTMLTableCellElement>;
}) {
  const t = sheet.template;
  return placeCells(t, rows).map((cells, y) => (
    <tr key={y} style={{ height: `${t.rows[rows[y].r].h * k}mm` }}>
      {cells.map(({ r, c, cell, cs, rs }) => {
        const text = sheet.text(r, c, rows[y].item);
        return (
          <td key={c} colSpan={cs} rowSpan={rs} dir="auto" style={cellCss(t, cell, text.numeric, k)} {...attrs?.(r, c)}>
            {cell?.img ? <CellImage cell={cell} /> : render ? render(text, r, c) : text.text}
          </td>
        );
      })}
    </tr>
  ));
}
