import { useMemo, type KeyboardEvent, type MouseEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, CopyPlus, Ellipsis, Hash, Trash2, X } from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { copyText } from "@/lib/clipboard";
import { hasUnsaved } from "@/lib/unsaved";
import { openAppMenuAt } from "./app-menu";
import { useArticleEntries } from "./article-menu";
import type { MenuEntry } from "./row-menu";

interface MenuLine { variantId: number | null; sku: string | null; label: string }

/** What can be changed on a line; nothing on a document that is only read. */
export interface LineEdit {
  /** Prices and discounts. */
  terms?: MenuEntry[];
  duplicate?: () => void;
  /** Absent on the first line. */
  up?: () => void;
  /** Absent on the last one. */
  down?: () => void;
  remove?: () => void;
}

/**
 * Right-click menu of the lines of a document. Most of a line is fields: over one of them, copy and
 * paste come first, then what concerns the line. Article links open in a new tab while the
 * document has unsaved changes, and in the same one otherwise, like everywhere else.
 */
export function useLineMenu({ variantIds, warehouseId }: { variantIds: (number | null)[]; warehouseId?: number | null }) {
  const { can } = useAuth();
  const articleEntries = useArticleEntries();
  const ids = useMemo(() => [...new Set(variantIds.filter((x): x is number => !!x))].sort((a, b) => a - b).join(","), [variantIds]);
  const refs = useQuery({
    queryKey: ["/products/variants/refs", ids],
    queryFn: async () => new Map((await api.get<{ variantId: number; productId: number; type: string }[]>("/products/variants/refs", { ids })).map((r) => [r.variantId, r])),
    enabled: !!ids && can("products.items.view"),
    placeholderData: (prev) => prev,
    staleTime: 300_000,
  });

  const groups = (l: MenuLine, edit: LineEdit): MenuEntry[][] => {
    const ref = l.variantId ? refs.data?.get(l.variantId) : undefined;
    const change: MenuEntry[] = [...(edit.terms ?? [])];
    if (edit.duplicate) change.push({ id: "line-duplicate", label: "Dupliquer la ligne", icon: CopyPlus, run: edit.duplicate });
    if (edit.up) change.push({ id: "line-up", label: "Monter la ligne", icon: ArrowUp, shortcut: "alt+arrowup", run: edit.up });
    if (edit.down) change.push({ id: "line-down", label: "Descendre la ligne", icon: ArrowDown, shortcut: "alt+arrowdown", run: edit.down });
    return [
      change,
      [
        // the shortcuts of the lists don't work while typing
        ...(ref ? articleEntries({ productId: ref.productId, name: l.label, variantId: l.variantId, stocked: ref.type === "stock", warehouseId }, { newTab: hasUnsaved() }) : [])
          .filter((e) => e.id !== "adjust")
          .map((e) => ({ ...e, shortcut: undefined })),
        ...(l.sku ? [{ id: "line-sku", label: "Copier la référence", icon: Hash, run: () => void copyText(l.sku!) }] : []),
      ],
      edit.remove ? [{ id: "line-remove", label: "Supprimer la ligne", icon: Trash2, shortcut: "mod+backspace", danger: true, run: edit.remove }] : [],
    ];
  };

  return {
    /** For the `onContextMenu` of the row. */
    onContextMenu: (e: MouseEvent, l: MenuLine, edit: LineEdit) => {
      const keyboard = e.button !== 2 && !e.ctrlKey;
      if (e.shiftKey && !keyboard) return; // the browser's own menu, on request
      e.preventDefault();
      if (keyboard) under(e.target as Element, groups(l, edit));
      else {
        const onSku = (e.target as Element).closest("td")?.textContent === l.sku; // copied by "Copier « … »" already
        openAppMenuAt(e.target as Element, e.clientX, e.clientY, groups(onSku ? { ...l, sku: null } : l, edit));
      }
    },
    /** For the `onKeyDown` of the row: Menu key or Shift+F10, on the field being typed in. */
    onKeyDown: (e: KeyboardEvent, l: MenuLine, edit: LineEdit) => {
      if (e.key !== "ContextMenu" && !(e.key === "F10" && e.shiftKey)) return;
      e.preventDefault();
      under(e.target as Element, groups(l, edit));
    },
    onDots: (button: Element, l: MenuLine, edit: LineEdit) => under(button, groups(l, edit)),
  };
}

function under(el: Element, groups: MenuEntry[][]) {
  const r = el.getBoundingClientRect();
  openAppMenuAt(el, r.left, r.bottom + 2, groups);
}

/** Last cell of a line: remove it, or open its menu. */
export function LineButtons({ onRemove, onMenu }: { onRemove?: () => void; onMenu: (button: Element) => void }) {
  const style = "rounded p-1 text-fg-subtle opacity-0 hover:bg-hover hover:text-fg group-hover:opacity-100 pointer-coarse:opacity-100";
  return (
    <span className="flex justify-end">
      <button type="button" tabIndex={-1} aria-label="Actions de la ligne" title="Actions (clic droit)" className={style} onClick={(e) => onMenu(e.currentTarget)}><Ellipsis size={13} /></button>
      {onRemove && <button type="button" tabIndex={-1} onClick={onRemove} className={style} title="Supprimer (Ctrl+⌫)"><X size={13} /></button>}
    </span>
  );
}
