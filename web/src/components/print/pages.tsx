import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { contentWidth, layoutOf, paginate, paperOf, Sheet, sheetWidth, type PageCut, type PrintData, type PrintKind, type PrintTemplate, type RowRef } from "@app/shared";
import { cellCss, Columns, MM, sheetCss, SheetRows } from "./sheet-table";

/** Cuts a document into pages from the real height of its rows, then shows them. The same in a preview and on paper. */
export function PrintPages({ kind, template: t, data, onReady, only }: {
  kind: PrintKind;
  template: PrintTemplate;
  data: PrintData;
  /** The pages are there, images included. */
  onReady?: (pages: number) => void;
  /** Just the first pages, for a miniature. */
  only?: number;
}) {
  const sheet = useMemo(() => new Sheet(kind, t, data), [kind, t, data]);
  const layout = useMemo(() => layoutOf(sheet), [sheet]);
  const paper = paperOf(t.page);
  const [top, right, bottom, left] = t.page.margins;
  const room = contentWidth(t);
  // columns that are too wide are squeezed, so that nothing is lost at the edge of the paper
  const squeeze = Math.min(1, room / sheetWidth(t));
  const widths = t.cols.map((w) => w * squeeze);
  const width = sheetWidth(t) * squeeze;

  const measured = useRef<HTMLTableElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const [result, setResult] = useState<{ sheet: Sheet; cuts: PageCut[] } | null>(null);
  const [fonts, setFonts] = useState(0);
  useEffect(() => {
    let on = true;
    void Promise.all([document.fonts.load('12px "Inter Variable"'), document.fonts.load('bold 12px "Inter Variable"')]).then(() => document.fonts.ready).then(() => on && setFonts((n) => n + 1)).catch(() => {});
    return () => void (on = false);
  }, []);

  // the rows at the top and bottom depend on the page: each case is measured
  const edges = [1, 2].flatMap((page) => [false, true].map((last) => ({ page, last, top: layout.top(page, last), bottom: layout.bottom(page, last) })));
  const titles = [...layout.titles];

  useLayoutEffect(() => {
    const el = measured.current;
    if (!el) return;
    // a miniature is shown smaller than it is
    const scale = el.getBoundingClientRect().width / (width * MM) || 1;
    const heights = new Map([...el.tBodies].map((b) => [b.dataset.part!, b.rows.length ? b.getBoundingClientRect().height / scale / MM : 0]));
    const edge = (name: string) => (page: number, last: boolean) => heights.get(`${name}${Math.min(page, 2)}${last}`) ?? 0;
    const cuts = paginate(layout.blocks, {
      page: paper.h === null ? null : paper.h - top - bottom,
      block: (i) => heights.get(`b${i}`) ?? 0, titles: (x) => heights.get(`t${x}`) ?? 0, top: edge("top"), bottom: edge("bottom"),
    });
    setResult({ sheet, cuts });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sheet, layout, fonts]);

  const ready = result?.sheet === sheet && fonts > 0;
  const notify = useRef(onReady);
  notify.current = onReady;
  useEffect(() => {
    if (!ready) return;
    let on = true;
    // an image that can't be loaded must not hold everything back
    void Promise.all([...root.current!.querySelectorAll("img")].map((img) => img.decode().catch(() => {}))).then(() => on && notify.current?.(result!.cuts.length));
    return () => void (on = false);
  }, [ready, result]);

  const copies = t.copies.length ? t.copies : [undefined];
  const cuts = result?.sheet === sheet ? result.cuts : [];
  const lineAt = (i: number) => layout.blocks.slice(0, i).reduce((n, b) => (b.item !== undefined ? Math.max(n, b.item + 1) : n), 0);

  return (
    <div ref={root} className="print-pages">
      <div aria-hidden style={{ position: "absolute", visibility: "hidden", height: 0, overflow: "hidden" }} className="no-print">
        <table ref={measured} style={sheetCss(t, width)}>
          <Columns widths={widths} />
          {layout.blocks.map((b, i) => <tbody key={`b${i}`} data-part={`b${i}`}><SheetRows sheet={sheet} rows={b.rows} /></tbody>)}
          {titles.map(([x, rows]) => <tbody key={`t${x}`} data-part={`t${x}`}><SheetRows sheet={sheet} rows={rows} /></tbody>)}
          {edges.map((e) => (
            <Fragment key={`${e.page}${e.last}`}>
              <tbody data-part={`top${e.page}${e.last}`}><SheetRows sheet={sheet} rows={e.top} /></tbody>
              <tbody data-part={`bottom${e.page}${e.last}`}><SheetRows sheet={sheet} rows={e.bottom} /></tbody>
            </Fragment>
          ))}
        </table>
      </div>
      {copies.flatMap((copy, n) => cuts.slice(0, only).map((cut, i) => {
        const last = i === cuts.length - 1;
        const here = sheet.at({ page: i + 1, pages: cuts.length, before: lineAt(cut.from), upTo: lineAt(cut.to), copy });
        const blocks = layout.blocks.slice(cut.from, cut.to);
        const lastLine = blocks.findLastIndex((b) => b.item !== undefined);
        const before: RowRef[] = [...layout.top(i + 1, last), ...(cut.resumes === undefined ? [] : layout.titles.get(cut.resumes) ?? [])];
        const foot = layout.bottom(i + 1, last);
        const stretch = t.fill && lastLine >= 0 && cut.left > 0.5 && paper.h !== null;
        const main = stretch ? blocks.slice(0, lastLine + 1) : blocks;
        return (
          <div key={`${n}-${i}`} className="print-page" style={{ width: `${paper.w}mm`, height: paper.h === null ? undefined : `${paper.h}mm`, padding: `${top}mm ${right}mm ${bottom}mm ${left}mm` }}>
            <table style={sheetCss(t, width)}>
              <Columns widths={widths} />
              <tbody>
                <SheetRows sheet={here} rows={before} />
              </tbody>
              <tbody>{main.map((b, j) => <SheetRows key={j} sheet={here} rows={b.rows} />)}</tbody>
              {stretch && (
                <>
                  <tbody><Filler sheet={here} of={blocks[lastLine].rows[0]} height={cut.left} /></tbody>
                  <tbody>{blocks.slice(lastLine + 1).map((b, j) => <SheetRows key={j} sheet={here} rows={b.rows} />)}</tbody>
                </>
              )}
            </table>
            {foot.length > 0 && (
              <table style={{ ...sheetCss(t, width), ...(paper.h === null ? {} : { position: "absolute", bottom: `${bottom}mm`, left: `${left}mm` }) }}>
                <Columns widths={widths} />
                <tbody><SheetRows sheet={here} rows={foot} /></tbody>
              </table>
            )}
            {data.watermark && <div className="print-watermark" style={{ fontSize: `${Math.min(paper.w / 8, 26)}mm` }}><span>{data.watermark}</span></div>}
          </div>
        );
      }))}
    </div>
  );
}

/** Empty row that takes the vertical lines of the table down to the bottom of the page. */
function Filler({ sheet, of, height }: { sheet: Sheet; of: RowRef; height: number }) {
  const { template: t } = sheet;
  const cells = t.rows[of.r].cells;
  const out = [];
  for (let c = 0; c < t.cols.length; c += cells[c]?.cs ?? 1) {
    const cell = cells[c];
    out.push(<td key={c} colSpan={cell?.cs ?? 1} style={{ ...cellCss(t, cell && { s: { bl: cell.s?.bl, br: cell.s?.br, fill: cell.s?.fill } }, false), padding: 0 }} />);
  }
  return <tr style={{ height: `${height}mm` }}>{out}</tr>;
}
