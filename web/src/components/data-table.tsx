import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { useHotkey } from "@/lib/hotkeys";
import { Spinner } from "./ui/button";

export interface Column<T> {
  key: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  className?: string;
  align?: "left" | "right" | "center";
  width?: string;
}

/**
 * Keyboard-first table: ↑/↓ or j/k move the cursor, Enter opens, Home/End jump.
 * The active row is kept in view and highlighted.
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
  onToggleSelect,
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
  /** Multi-selection (x / space toggles the active row). */
  selected?: Set<string | number>;
  onToggleSelect?: (row: T) => void;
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
  useHotkey(["x", "space"], () => rows[active] && onToggleSelect?.(rows[active]), { enabled: enabled && !!onToggleSelect });
  const cols: Column<T>[] = onToggleSelect
    ? [
        {
          key: "__sel",
          header: "",
          width: "36px",
          cell: (r) => (
            <input
              type="checkbox"
              tabIndex={-1}
              className="size-[14px] align-middle accent-[var(--accent)]"
              checked={selected?.has(rowKey(r)) ?? false}
              onClick={(e) => e.stopPropagation()}
              onChange={() => onToggleSelect(r)}
            />
          ),
        },
        ...columns,
      ]
    : columns;

  return (
    <div className="relative">
      <table className="w-full border-separate border-spacing-0 text-[12.5px]">
        <thead className="sticky top-0 z-10">
          <tr>
            {cols.map((c) => (
              <th
                key={c.key}
                style={{ width: c.width }}
                className={cn(
                  "h-8 whitespace-nowrap border-b border-border bg-bg/95 px-3 text-left text-[11px] font-medium uppercase tracking-[0.04em] text-fg-subtle backdrop-blur first:pl-6 last:pr-6",
                  c.align === "right" && "text-right",
                  c.align === "center" && "text-center",
                )}
              >
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody ref={body}>
          {rows.map((row, i) => (
            <tr
              key={rowKey(row)}
              data-active={i === active || undefined}
              onMouseMove={() => i !== active && setActive(i)}
              onClick={() => {
                if (i !== active) setActive(i);
                onOpen?.(row);
              }}
              data-selected={selected?.has(rowKey(row)) || undefined}
              className={cn("group cursor-default data-[selected]:bg-subtle", onOpen && "cursor-pointer", rowClassName?.(row))}
            >
              {cols.map((c, ci) => (
                <td
                  key={c.key}
                  className={cn(
                    "border-b border-border/70 px-3 first:pl-6 last:pr-6 group-data-[active]:bg-hover",
                    dense ? "h-8" : "h-10",
                    c.align === "right" && "text-right tnum",
                    c.align === "center" && "text-center",
                    ci === 0 && "relative",
                    c.className,
                  )}
                >
                  {ci === 0 && <span className="absolute inset-y-1 left-0 w-[2px] rounded-r bg-fg opacity-0 group-data-[active]:opacity-100" />}
                  {c.cell(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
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
