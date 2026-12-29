import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Popover } from "radix-ui";
import { Columns3, GripVertical } from "lucide-react";
import { cn } from "@/lib/utils";
import { moveColumn, toggleColumn, type TableLayout } from "@/lib/columns";
import { Button } from "./ui/button";

/** Height of a row of the menu (h-8). */
const ROW = 32;

/** Which columns a list shows, and in which order. */
export function ColumnsMenu({ columns, shown, layout, onChange, className }: {
  /** All of them, in the user's order. */
  columns: { key: string; label: string }[];
  shown: Set<string>;
  layout?: TableLayout;
  /** null: back to the usual columns. */
  onChange: (layout: TableLayout | null) => void;
  className?: string;
}) {
  const list = useRef<HTMLUListElement>(null);
  const keys = columns.map((c) => c.key);
  /** Row held by the mouse: where it started, where it would land, how far it is from its place. */
  const [drag, setDrag] = useState<{ from: number; to: number; dy: number; dropped?: boolean } | null>(null);
  const start = useRef(0);
  const order = keys.join("|");
  // the row stays where it was dropped until the new order arrives, else it would jump back for an instant
  useLayoutEffect(() => setDrag(null), [order]);

  /** Position in the list, its scroll included. */
  const at = (clientY: number) => clientY - list.current!.getBoundingClientRect().top + list.current!.scrollTop;
  const hold = (e: PointerEvent<HTMLButtonElement>, i: number) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    start.current = at(e.clientY);
    setDrag({ from: i, to: i, dy: 0 });
  };
  const follow = (e: PointerEvent) => {
    if (!drag || drag.dropped) return;
    const box = list.current!.getBoundingClientRect();
    if (e.clientY < box.top + 16) list.current!.scrollTop -= 8;
    else if (e.clientY > box.bottom - 16) list.current!.scrollTop += 8;
    const dy = Math.max(-drag.from * ROW, Math.min((keys.length - 1 - drag.from) * ROW, at(e.clientY) - start.current));
    setDrag({ ...drag, dy, to: drag.from + Math.round(dy / ROW) });
  };
  const drop = () => {
    if (!drag || drag.dropped) return;
    const { from, to } = drag;
    if (from === to) return setDrag(null);
    setDrag({ from, to, dy: (to - from) * ROW, dropped: true });
    onChange(moveColumn(keys, layout, keys[from], keys[to], to > from));
  };
  const step = (e: KeyboardEvent, i: number) => {
    const by = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (!by) return;
    e.preventDefault();
    if (drag || !keys[i + by]) return;
    onChange(moveColumn(keys, layout, keys[i], keys[i + by], by > 0));
    // the row moved in the page: the focus follows it, to press again
    setTimeout(() => list.current?.querySelector<HTMLElement>(`[data-grip="${keys[i]}"]`)?.focus());
  };
  const offset = (i: number) => {
    if (!drag) return 0;
    if (i === drag.from) return drag.dy;
    if (i > drag.from && i <= drag.to) return -ROW;
    return i < drag.from && i >= drag.to ? ROW : 0;
  };
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button type="button" title="Colonnes" aria-label="Colonnes" className={cn("flex size-5 items-center justify-center rounded text-fg-subtle hover:bg-muted hover:text-fg data-[state=open]:bg-muted data-[state=open]:text-fg", className)}>
          <Columns3 size={13} />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          onEscapeKeyDown={(e) => {
            if (!drag) return;
            e.preventDefault(); // gives up the move, keeps the menu
            setDrag(null);
          }}
          align="end" sideOffset={6} collisionPadding={8} aria-label="Colonnes" className="z-50 flex max-h-[var(--radix-popover-content-available-height)] w-[270px] flex-col rounded-lg border border-border bg-panel text-[13px] shadow-pop outline-none animate-pop">
          <div className="px-3 pb-1 pt-2.5">
            <div className="font-medium">Colonnes</div>
            <div className="text-[11.5px] text-fg-subtle">Pour vous seul. Un titre se déplace aussi à la souris.</div>
          </div>
          <ul ref={list} className="min-h-0 flex-1 overflow-y-auto p-1">
            {columns.map((c, i) => {
              const visible = shown.has(c.key);
              const last = visible && shown.size === 1;
              const held = drag?.from === i;
              return (
                <li
                  key={c.key}
                  style={drag ? { transform: `translateY(${offset(i)}px)` } : undefined}
                  className={cn(
                    "flex h-8 items-center gap-0.5 rounded-md pl-2 pr-1",
                    !drag && "hover:bg-hover",
                    drag && !held && "transition-transform duration-150",
                    held && "relative z-10 bg-panel shadow-pop",
                  )}
                >
                  <label className={cn("flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2.5", last && "cursor-default")} title={last ? "Il faut garder au moins une colonne" : undefined}>
                    <input type="checkbox" className="size-[14px] accent-[var(--accent)]" checked={visible} disabled={last} onChange={() => onChange(toggleColumn(keys, layout, c.key))} />
                    <span className={cn("truncate", !visible && "text-fg-subtle")}>{c.label}</span>
                  </label>
                  <button
                    type="button"
                    data-grip={c.key}
                    aria-label={`Déplacer ${c.label}`}
                    title="Glisser pour déplacer (ou ↑ ↓)"
                    className={cn("flex size-7 touch-none items-center justify-center rounded text-fg-subtle hover:text-fg", held ? "cursor-grabbing text-fg" : "cursor-grab")}
                    onPointerDown={(e) => hold(e, i)}
                    onPointerMove={follow}
                    onPointerUp={drop}
                    onPointerCancel={() => setDrag(null)}
                    onKeyDown={(e) => step(e, i)}
                  >
                    <GripVertical size={14} />
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="border-t border-border p-1.5">
            <Button size="sm" variant="ghost" className="w-full justify-center" disabled={!layout} onClick={() => onChange(null)}>Rétablir les colonnes d'origine</Button>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
