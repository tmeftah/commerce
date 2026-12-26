import { useEffect, useRef, type ReactElement } from "react";
import { ContextMenu } from "radix-ui";
import type { LucideIcon } from "lucide-react";
import { useHotkey } from "@/lib/hotkeys";
import { cn } from "@/lib/utils";
import { Kbd } from "./ui/kbd";

export interface MenuEntry {
  id: string;
  label: string;
  icon: LucideIcon;
  run: () => void;
  /** Also works in the list, on the active row. */
  shortcut?: string;
  danger?: boolean;
  /** Why it can't be done now: shown under the label. */
  disabled?: string;
}

export interface RowMenuDef {
  /** Names what the menu is about when it isn't just the row (a selection). */
  title?: string;
  /** Separated by lines; empty ones are skipped. */
  groups: MenuEntry[][];
}

export const menuItemClass = ({ danger, disabled }: MenuEntry) =>
  cn("flex min-h-8 cursor-default items-center gap-2.5 rounded-md px-2 py-1 text-[13px] outline-none data-[highlighted]:bg-hover", danger && !disabled && "text-danger", disabled && "text-fg-subtle");

export function MenuItemContent({ entry: { icon: Icon, label, shortcut, danger, disabled } }: { entry: MenuEntry }) {
  return (
    <>
      <Icon size={14} className={cn("shrink-0", (!danger || disabled) && "text-fg-subtle")} />
      <span className="min-w-0 flex-1">
        <span className="block truncate">{label}</span>
        {disabled && <span className="block text-[11.5px] leading-snug">{disabled}</span>}
      </span>
      {shortcut && !disabled && <Kbd>{shortcut}</Kbd>}
    </>
  );
}

/** Right-click menu around the rows of a table. `menu`: the one of the row last pointed at. */
export function RowMenu({ menu, children }: { menu: RowMenuDef | null; children: ReactElement }) {
  const stop = useRef<(() => void) | null>(null);
  /** Chosen entry: run once the menu is gone, so that a dialog it opens keeps the focus. */
  const chosen = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);
  const groups = menu?.groups.filter((g) => g.length) ?? [];
  return (
    <ContextMenu.Root
      onOpenChange={(open) => {
        if (open && !stop.current) {
          // the page is inert while the menu is open: a right-click elsewhere moves the menu there
          const elsewhere = (e: MouseEvent) => {
            if (e.shiftKey) return;
            e.preventDefault();
            if (e.button !== 2) return;
            const { clientX, clientY } = e;
            setTimeout(() => {
              if (stop.current) return; // still open: the press was on the menu itself
              document.elementFromPoint(clientX, clientY)?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX, clientY }));
            }, 40);
          };
          document.addEventListener("contextmenu", elsewhere, true);
          stop.current = () => {
            document.removeEventListener("contextmenu", elsewhere, true);
            stop.current = null;
          };
        } else if (!open) setTimeout(() => stop.current?.(), 20); // after the event of the press that closed it
      }}
    >
      <ContextMenu.Trigger asChild>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content
          collisionPadding={8}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            const run = chosen.current;
            chosen.current = null;
            run?.();
          }}
          className="z-50 max-h-[var(--radix-context-menu-content-available-height)] w-[270px] overflow-y-auto rounded-lg border border-border bg-panel p-1 shadow-pop animate-pop"
        >
          {menu?.title && <ContextMenu.Label className="px-2 py-1.5 text-[12px] font-medium text-fg-muted">{menu.title}</ContextMenu.Label>}
          {groups.map((g, i) => (
            <ContextMenu.Group key={g[0].id}>
              {i > 0 && <ContextMenu.Separator className="mx-1 my-1 h-px bg-border" />}
              {g.map((e) => (
                <ContextMenu.Item key={e.id} onSelect={() => void (chosen.current = e.run)} disabled={!!e.disabled} className={menuItemClass(e)}>
                  <MenuItemContent entry={e} />
                </ContextMenu.Item>
              ))}
            </ContextMenu.Group>
          ))}
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}

/** Shortcuts of a row's menu, without opening it ("enter" is the table's own). */
export function RowHotkeys({ menu }: { menu: RowMenuDef }) {
  return menu.groups.flat().filter((e) => e.shortcut && e.shortcut !== "enter" && !e.disabled).map((e) => <RowHotkey key={e.id} combo={e.shortcut!} run={e.run} />);
}
function RowHotkey({ combo, run }: { combo: string; run: () => void }) {
  useHotkey(combo, run);
  return null;
}
