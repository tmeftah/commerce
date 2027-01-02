import { useEffect, useRef, useState, type MouseEvent as RowMouseEvent, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Ellipsis } from "lucide-react";
import { formatAmount } from "@app/shared";
import { arrange, moveColumn, nextSort } from "@/lib/columns";
import { useTableLayout } from "@/lib/table-layout";
import { cn } from "@/lib/utils";
import { isTyping, shortcutLabel, useHotkey } from "@/lib/hotkeys";
import { openAppMenu, wantsTextMenu } from "./app-menu";
import { ColumnsMenu } from "./columns-menu";
import { RowHotkeys, RowMenu, type RowMenuDef } from "./row-menu";
import { Spinner } from "./ui/button";

export interface Column<T> {
  key: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  className?: string;
  align?: "left" | "right" | "center";
  width?: string;
  /** Name in the columns menu, when the header is not a text. */
  label?: string;
  /** Value added up in the totals row, when the table holds all its rows. Else see `sums`. */
  sum?: (row: T) => number;
  /** How the total reads. Default: an amount. */
  formatSum?: (total: number) => ReactNode;
}

/** Tick box of a row, or of all of them. The whole cell takes the click: missing the box must not open the row. */
function SelectBox({ checked, partial = false, label, title, tabIndex, onChange }: { checked: boolean; partial?: boolean; label: string; title?: string; tabIndex?: number; onChange: (shift: boolean) => void }) {
  return (
    <>
      <span className="inline-block w-[14px]" />
      <label
        title={title}
        className="absolute inset-0 flex cursor-pointer items-center pl-6"
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.preventDefault()} // the keys stay with the list, and Shift selects no text
      >
        <input
          ref={(el) => { if (el) el.indeterminate = partial; }}
          type="checkbox"
          tabIndex={tabIndex}
          aria-label={label}
          className="size-[14px] cursor-pointer accent-[var(--accent)]"
          checked={checked}
          onChange={(e) => onChange(!!(e.nativeEvent as MouseEvent).shiftKey)}
        />
      </label>
    </>
  );
}

const totalCell = "h-9 whitespace-nowrap border-y border-border bg-subtle";

/**
 * Keyboard-first table: ↑/↓ or j/k move the cursor, Enter opens, Home/End jump.
 * The active row is kept in view and highlighted. `menu`: right-click, ⋯, or Shift+F10 on the active row.
 * `tableId`: each user may hide and move its columns; the name must not change afterwards.
 */
export function DataTable<T>({
  rows,
  columns,
  rowKey,
  onOpen,
  loading,
  empty,
  active: activeProp,
  onActiveChange,
  hotkeysEnabled = true,
  rowClassName,
  dense,
  selected,
  onSelect,
  clickSelects = false,
  menu,
  tableId,
  sums,
  sort,
  onSort,
  sorts,
  totalLabel = "Total",
}: {
  rows: T[];
  columns: Column<T>[];
  rowKey: (row: T) => string | number;
  onOpen?: (row: T) => void;
  loading?: boolean;
  empty?: ReactNode;
  active?: number;
  onActiveChange?: (i: number) => void;
  hotkeysEnabled?: boolean;
  rowClassName?: (row: T) => string | undefined;
  dense?: boolean;
  /** Multi-selection: x / space ticks the active row, Shift+click a run of rows, the title or Ctrl+A all of them. */
  selected?: Set<string | number>;
  onSelect?: (rows: T[], on: boolean) => void;
  /** The list is there to pick from: a click anywhere on a row ticks it, and only Enter opens it. */
  clickSelects?: boolean;
  menu?: (row: T) => RowMenuDef;
  tableId?: string;
  /** Totals by column key, from the server: the rows here are only one page. */
  sums?: Record<string, number>;
  /** Column the rows are sorted by: "total", or "-total" from the largest. */
  sort?: string;
  onSort?: (sort: string | undefined) => void;
  /** Columns whose title sorts the list when clicked. */
  sorts?: string[];
  totalLabel?: string;
}) {
  const [activeState, setActiveState] = useState(0);
  const active = activeProp ?? activeState;
  const setActive = (i: number) => {
    const n = Math.max(0, Math.min(rows.length - 1, i));
    setActiveState(n);
    onActiveChange?.(n);
  };
  const body = useRef<HTMLTableSectionElement>(null);

  useEffect(() => {
    if (active >= rows.length && rows.length) setActive(rows.length - 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows.length]);

  useEffect(() => {
    body.current?.children[active]?.scrollIntoView({ block: "nearest" });
    // rows.length: back on a list, its rows may arrive after the remembered position
  }, [active, rows.length > 0]);

  const enabled = hotkeysEnabled && rows.length > 0;
  useHotkey(["arrowdown", "j"], () => setActive(active + 1), { enabled });
  useHotkey(["arrowup", "k"], () => setActive(active - 1), { enabled });
  useHotkey("home", () => setActive(0), { enabled });
  useHotkey("end", () => setActive(rows.length - 1), { enabled });
  useHotkey("enter", () => rows[active] && onOpen?.(rows[active]), { enabled: enabled && !!onOpen });

  /* ─────────── selection ─────────── */

  /** Last row ticked or unticked: Shift+click goes from there. */
  const anchor = useRef<string | number | null>(null);
  const isSelected = (r: T) => selected?.has(rowKey(r)) ?? false;
  const toggle = (i: number, run = false) => {
    const row = rows[i];
    if (!row) return;
    const from = run ? rows.findIndex((r) => rowKey(r) === anchor.current) : -1;
    anchor.current = rowKey(row);
    onSelect?.(from < 0 ? [row] : rows.slice(Math.min(from, i), Math.max(from, i) + 1), !isSelected(row));
  };
  const count = onSelect ? rows.filter(isSelected).length : 0;
  const all = count > 0 && count === rows.length;
  const toggleAll = () => onSelect?.(rows, !all);
  useHotkey(["x", "space"], () => toggle(active), { enabled: enabled && !!onSelect });
  // in a field, Ctrl+A keeps selecting its text
  useHotkey("mod+a", (e) => {
    if (isTyping(e)) return;
    e.preventDefault();
    toggleAll();
  }, { enabled: enabled && !!onSelect, preventDefault: false });

  /* ─────────── menu of a row ─────────── */

  const [menuRow, setMenuRow] = useState<T | null>(null);
  /** Text was selected before the press (some systems select a word on right-click). */
  const hadSelection = useRef(false);
  const openMenu = (i: number, at?: DOMRect) => {
    const row = body.current?.children[i];
    if (!row) return;
    const r = row.getBoundingClientRect();
    hadSelection.current = false;
    row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: at ? at.right : r.left + 40, clientY: at ? at.bottom : r.bottom - 4 }));
  };
  const onRowMenu = (e: RowMouseEvent, i: number) => {
    if (e.shiftKey) return e.stopPropagation(); // the browser's own menu, on request
    // a field in the row, or text that was selected to be copied
    if (wantsTextMenu(e.target, e.clientX, e.clientY, hadSelection.current)) {
      e.preventDefault(); // keeps the menu of the row closed
      return openAppMenu(e.nativeEvent);
    }
    if (i !== active) setActive(i);
    setMenuRow(rows[i]);
  };
  useHotkey(["contextmenu", "shift+f10"], () => openMenu(active), { enabled: enabled && !!menu });

  /* ─────────── columns ─────────── */

  const { layout, setLayout } = useTableLayout(tableId);
  const { all: allColumns, shown } = arrange(columns, layout);
  /** Header being dragged, and where it would land. */
  const [drag, setDrag] = useState<{ key: string; over?: string; after?: boolean } | null>(null);
  const drop = () => {
    if (drag?.over && drag.over !== drag.key) setLayout(moveColumn(allColumns.map((c) => c.key), layout, drag.key, drag.over, !!drag.after));
    setDrag(null);
  };

  const cols: Column<T>[] = onSelect
    ? [
        {
          key: "__sel",
          header: rows.length > 0 && (
            <SelectBox
              checked={all}
              partial={count > 0 && !all}
              label={all ? "Désélectionner toute la page" : "Sélectionner toute la page"}
              title={`${all ? "Désélectionner" : "Sélectionner"} toute la page (${shortcutLabel("mod+a")})`}
              onChange={toggleAll}
            />
          ),
          width: "50px",
          cell: (r) => <SelectBox tabIndex={-1} checked={isSelected(r)} label="Sélectionner la ligne" onChange={(shift) => toggle(rows.indexOf(r), shift)} />,
        },
        ...shown,
      ]
    : shown;

  const totalOf = (c: Column<T>) => sums?.[c.key] ?? (c.sum && rows.reduce((s, r) => s + c.sum!(r), 0));
  const totals = rows.length ? cols.map(totalOf) : [];
  /** Columns before the first total: they hold the label. */
  const lead = totals.findIndex((t) => t !== undefined);

  const lines = (
    <tbody ref={body}>
      {rows.map((row, i) => (
        <tr
          key={rowKey(row)}
          data-row
          data-openable={(!menu && !!onOpen) || undefined}
          data-active={i === active || undefined}
          onMouseDown={(e) => {
            hadSelection.current = !!window.getSelection()?.toString();
            if (clickSelects && e.shiftKey && !(e.target as Element).closest("input")) e.preventDefault(); // a run of rows, not of text
          }}
          onContextMenu={menu && ((e) => onRowMenu(e, i))}
          onMouseMove={() => i !== active && setActive(i)}
          onClick={(e) => {
            if (i !== active) setActive(i);
            if (!clickSelects) onOpen?.(row);
            else if (!window.getSelection()?.toString()) toggle(i, e.shiftKey); // text was selected, to be copied
          }}
          data-selected={isSelected(row) || undefined}
          className={cn("group cursor-default scroll-mt-8 data-[selected]:bg-subtle", lead >= 0 && "scroll-mb-9", (onOpen || clickSelects) && "cursor-pointer", rowClassName?.(row))}
        >
          {cols.map((c, ci) => (
            <td
              key={c.key}
              className={cn(
                "border-b border-border/70 px-3 first:pl-6 last:pr-6 group-data-[active]:bg-hover",
                dense ? "h-8" : "h-10",
                c.align === "right" && "text-right tnum",
                c.align === "center" && "text-center",
                (ci === 0 || (menu && ci === cols.length - 1)) && "relative",
                c.className,
              )}
            >
              {ci === 0 && <span className="absolute inset-y-1 left-0 w-[2px] rounded-r bg-mark opacity-0 group-data-[active]:opacity-100" />}
              {c.cell(row)}
              {menu && ci === cols.length - 1 && (
                // in the margin of the row: takes no room from the columns
                <button
                  type="button"
                  tabIndex={-1}
                  aria-label="Actions"
                  title="Actions (clic droit)"
                  className="absolute inset-y-0 right-0 my-auto flex size-6 items-center justify-center rounded text-fg-muted opacity-0 hover:bg-muted hover:text-fg group-data-[active]:opacity-100 pointer-coarse:opacity-100"
                  onClick={(e) => {
                    e.stopPropagation();
                    openMenu(i, e.currentTarget.getBoundingClientRect());
                  }}
                >
                  <Ellipsis size={15} />
                </button>
              )}
            </td>
          ))}
        </tr>
      ))}
    </tbody>
  );

  return (
    <div className="relative">
      {menu && enabled && rows[active] && <RowHotkeys menu={menu(rows[active])} />}
      {tableId && allColumns.length > 1 && (
        // over the margin of the headers, above the ⋯ of the rows; not inside a header, which may move while the menu is open
        <div className="sticky top-0 z-20 h-0">
          <ColumnsMenu
            className="absolute right-0.5 top-1.5 bg-bg"
            columns={allColumns.map((c) => ({ key: c.key, label: c.label ?? (typeof c.header === "string" && c.header ? c.header : c.key) }))}
            shown={new Set(shown.map((c) => c.key))}
            layout={layout}
            onChange={setLayout}
          />
        </div>
      )}
      <table className="w-full border-separate border-spacing-0 text-[12.5px]">
        <thead className="sticky top-0 z-10">
          <tr>
            {cols.map((c) => {
              const sortable = !!onSort && !!sorts?.includes(c.key);
              const sorted = !sortable ? null : sort === c.key ? "ascending" : sort === `-${c.key}` ? "descending" : null;
              const Arrow = (sorted ?? (c.align === "right" ? "descending" : "ascending")) === "descending" ? ArrowDown : ArrowUp;
              return (
              <th
                key={c.key}
                aria-sort={sorted ?? undefined}
                onClick={sortable ? () => onSort!(nextSort(sort, c.key, c.align === "right")) : undefined}
                style={{ width: c.width }}
                draggable={(!!tableId && c.key !== "__sel" && allColumns.length > 1) || undefined}
                onDragStart={(e) => {
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/plain", c.key); // Firefox starts no drag without data
                  setDrag({ key: c.key });
                }}
                onDragOver={(e) => {
                  if (!drag || c.key === "__sel") return;
                  e.preventDefault();
                  const r = e.currentTarget.getBoundingClientRect();
                  const after = e.clientX > r.left + r.width / 2;
                  if (drag.over !== c.key || drag.after !== after) setDrag({ ...drag, over: c.key, after });
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  drop();
                }}
                onDragEnd={() => setDrag(null)}
                className={cn(
                  "relative h-8 whitespace-nowrap border-b border-border bg-bg/95 px-3 text-left text-[11px] font-medium uppercase tracking-[0.04em] text-fg-subtle backdrop-blur first:pl-6 last:pr-6",
                  c.align === "right" && "text-right",
                  c.align === "center" && "text-center",
                  sortable && "group/title cursor-pointer hover:text-fg",
                  sorted && "text-fg",
                  drag?.key === c.key && "opacity-50",
                  drag?.over === c.key && drag.key !== c.key && (drag.after ? "shadow-[inset_-2px_0_0_var(--fg)]" : "shadow-[inset_2px_0_0_var(--fg)]"),
                )}
              >
                {sortable ? (
                  // the arrow hangs in the margin: sorting moves no column
                  <span
                    role="button"
                    tabIndex={0}
                    title={sorted ? undefined : "Cliquez pour trier"}
                    className="relative"
                    onKeyDown={(e) => {
                      if (e.key !== "Enter" && e.key !== " ") return;
                      e.preventDefault(); // Enter also opens the row
                      e.currentTarget.click();
                    }}
                  >
                    {c.header}
                    <Arrow size={11} aria-hidden className={cn("absolute top-1/2 -translate-y-1/2", c.align === "right" ? "-left-3.5" : "-right-3.5", !sorted && "opacity-0 group-hover/title:opacity-50")} />
                  </span>
                ) : c.header}
              </th>
              );
            })}
          </tr>
        </thead>
        {menu ? <RowMenu menu={menuRow && menu(menuRow)}>{lines}</RowMenu> : lines}
        {lead >= 0 && (
          <tfoot className="sticky bottom-0 z-10">
            <tr>
              {lead > 0 && <td colSpan={lead} className={cn(totalCell, "pl-6 text-fg-muted")}>{totalLabel}</td>}
              {cols.map((c, ci) => ci >= lead && (
                <td key={c.key} data-total={c.key} className={cn(totalCell, "px-3 text-right font-semibold tnum first:pl-6 last:pr-6")}>
                  {ci === 0 && <span className="mr-2 font-normal text-fg-muted">{totalLabel}</span>}
                  {totals[ci] !== undefined && (c.formatSum ?? formatAmount)(totals[ci])}
                </td>
              ))}
            </tr>
          </tfoot>
        )}
      </table>
      {loading && !rows.length && (
        <div className="flex items-center justify-center py-16 text-fg-subtle">
          <Spinner />
        </div>
      )}
      {!loading && !rows.length && empty}
    </div>
  );
}
