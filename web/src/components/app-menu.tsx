import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocation } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, ClipboardPaste, Copy, ExternalLink, FileText, Link2, Printer, RotateCw, Scissors, Search, TextSelect } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/lib/auth";
import { copyText, short } from "@/lib/clipboard";
import { BACK_KEYS, FORWARD_KEYS, useHistoryNav } from "@/lib/history";
import { formatDate } from "@/lib/utils";
import { openCommandPalette } from "./command-palette";
import { menuItemClass, MenuItemContent, type MenuEntry } from "./row-menu";

type Field = HTMLInputElement | HTMLTextAreaElement;
interface Open { x: number; y: number; groups: MenuEntry[][] }

const NOT_TEXT = ["checkbox", "radio", "button", "submit", "reset", "file", "range", "color", "image"];
const fieldOf = (t: Element | null): Field | null =>
  t instanceof HTMLTextAreaElement || (t instanceof HTMLInputElement && !NOT_TEXT.includes(t.type)) ? t : null;

/** The text selected on the page, when the pointer is on it. */
export function selectionAt(x: number, y: number) {
  const sel = window.getSelection();
  const text = sel?.toString().trim();
  if (!sel?.rangeCount || !text) return null;
  const on = [...sel.getRangeAt(0).getClientRects()].some((r) => x >= r.left - 2 && x <= r.right + 2 && y >= r.top - 2 && y <= r.bottom + 2);
  return on ? text : null;
}

/** Is this a place where the menu of a row gives way to the one of the text (field, selection)? */
export const wantsTextMenu = (target: EventTarget, x: number, y: number, selected: boolean) => !!fieldOf(target as Element) || (selected && !!selectionAt(x, y));

/** What is written under the pointer: a whole table cell, or the element that holds the text. */
function textAt(t: Element) {
  const list = t.closest<HTMLElement>("[data-select]");
  if (list) return list.innerText.trim() || null;
  if (t.closest("button, [role=button], [role=tab], th")) return null;
  const own = [...t.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim());
  const el = t.closest("td") ?? (own ? t : null);
  const text = el instanceof HTMLElement ? el.innerText.replace(/\s+/g, " ").trim() : "";
  return text && text.length <= 500 ? text : null;
}

/** Entries of a text field; empty when there is nothing to do in it. */
function fieldEntries(el: Field): MenuEntry[] {
  const { value } = el;
  if (["date", "month", "time", "datetime-local"].includes(el.type)) {
    const shown = el.type === "date" ? formatDate(value) : value;
    return value ? [{ id: "copy", label: `Copier « ${shown} »`, icon: Copy, run: () => void copyText(shown) }] : [];
  }
  const disabled = el.matches(":disabled");
  const editable = !disabled && !el.readOnly;
  const secret = el.type === "password";
  // e-mail and number fields don't tell their selection
  const from = el.selectionStart;
  const to = el.selectionEnd;
  const picked = !disabled && from != null && to != null ? value.slice(from, to) : "";
  const back = () => {
    el.focus();
    if (from != null) el.setSelectionRange(from, to);
  };
  const out: MenuEntry[] = [];
  if (editable && picked && !secret) {
    out.push({
      id: "cut", label: "Couper", icon: Scissors, shortcut: "mod+x",
      run: async () => {
        if (!(await copyText(picked))) return;
        back();
        document.execCommand("delete"); // as if typed: the form sees it, and Ctrl+Z works
      },
    });
  }
  if (value && !secret) out.push({ id: "copy", label: picked && picked !== value ? "Copier" : `Copier « ${short(value, 26)} »`, icon: Copy, shortcut: picked ? "mod+c" : undefined, run: () => void copyText(picked || value) });
  if (editable) {
    out.push({
      id: "paste", label: "Coller", icon: ClipboardPaste, shortcut: "mod+v",
      // reading the clipboard is only possible on https or localhost
      disabled: typeof navigator.clipboard?.readText === "function" ? undefined : "Utilisez Ctrl+V : le navigateur ne le permet pas depuis un menu à cette adresse.",
      run: async () => {
        const text = await navigator.clipboard.readText().catch(() => null);
        if (text === null) return void toast.error("Le navigateur a refusé l'accès au presse-papiers : utilisez Ctrl+V.");
        back();
        if (text) document.execCommand("insertText", false, el instanceof HTMLTextAreaElement ? text : text.replace(/\s*[\r\n]+\s*/g, " ").trim());
      },
    });
  }
  if (value && !disabled) out.push({ id: "all", label: "Tout sélectionner", icon: TextSelect, shortcut: "mod+a", run: () => { el.focus(); el.select(); } });
  return out;
}

let show: ((target: Element, x: number, y: number, own?: MenuEntry[][]) => void) | null = null;
/** Opens the menu of something that has entries of its own, along with those of the field or text pointed at. */
export const openAppMenuAt = (target: Element, x: number, y: number, own: MenuEntry[][]) => show?.(target, x, y, own);
/** Opens the general menu for this right-click, in place of the browser's. */
export function openAppMenu(e: MouseEvent) {
  e.preventDefault();
  if (e.target instanceof Element) show?.(e.target, e.clientX, e.clientY);
}

/**
 * The menu of everything that has none of its own (rows of the lists: see row-menu.tsx). It replaces the
 * browser's everywhere, which Shift + right-click still opens. It never takes the focus: a field keeps
 * its selection, and an open dialog stays open.
 */
export function AppMenu() {
  const { me } = useAuth();
  const { pathname } = useLocation();
  const qc = useQueryClient();
  const nav = useHistoryNav();
  const [menu, setMenu] = useState<Open | null>(null);

  const build = (target: Element, own?: MenuEntry[][]): MenuEntry[][] => {
    const field = fieldOf(target);
    const inField = field ? fieldEntries(field) : [];
    if (own) {
      const text = field ? null : textAt(target);
      return [text ? [{ id: "copy", label: `Copier « ${short(text, 26)} »`, icon: Copy, run: () => void copyText(text) }] : inField, ...own].filter((g) => g.length);
    }
    if (inField.length) return [inField];

    const groups: MenuEntry[][] = [];
    const link = target.closest<HTMLAnchorElement>("a[href]");
    const row = target.closest<HTMLElement>("tr[data-openable]");
    if (link) {
      const page = link.protocol.startsWith("http");
      groups.push([
        { id: "open", label: "Ouvrir", icon: FileText, run: () => link.click() },
        ...(page ? [{ id: "tab", label: "Ouvrir dans un nouvel onglet", icon: ExternalLink, run: () => void window.open(link.href, "_blank") }] : []),
        { id: "address", label: page ? "Copier l'adresse du lien" : `Copier « ${short(link.innerText.trim(), 26)} »`, icon: Link2, run: () => void copyText(page ? link.href : link.innerText.trim()) },
      ]);
    } else if (row) groups.push([{ id: "open", label: "Ouvrir", icon: FileText, shortcut: "enter", run: () => row.click() }]);

    const text = link ? null : textAt(target);
    if (text) groups.push([{ id: "copy", label: `Copier « ${short(text, 26)} »`, icon: Copy, run: () => void copyText(text) }]);

    // the page itself, unless a dialog is in front of it
    if (!document.querySelector('[role="dialog"][data-state="open"]')) {
      const print = pathname.endsWith("/print");
      groups.push([
        ...(nav.canBack ? [{ id: "back", label: "Précédent", icon: ArrowLeft, shortcut: BACK_KEYS, run: nav.back }] : []),
        ...(nav.canForward ? [{ id: "forward", label: "Suivant", icon: ArrowRight, shortcut: FORWARD_KEYS, run: nav.forward }] : []),
        // fresh data, without losing what is being typed
        { id: "refresh", label: "Actualiser", icon: RotateCw, run: () => (me && !print ? void qc.invalidateQueries() : window.location.reload()) },
        ...(me && !print && !me.user.mustChangePassword ? [{ id: "search", label: "Rechercher…", icon: Search, shortcut: "mod+k", run: openCommandPalette }] : []),
        ...(print ? [{ id: "print", label: "Imprimer", icon: Printer, shortcut: "mod+p", run: () => window.print() }] : []),
      ]);
    }
    return groups.length ? groups : [[{ id: "copy", label: "Copier", icon: Copy, disabled: "Pointez ou sélectionnez un texte.", run: () => {} }]];
  };

  const open = (target: Element, x: number, y: number, own?: MenuEntry[][]) => {
    if (target.closest("[data-app-menu], [role=menu], [role=listbox]")) return;
    const field = fieldOf(target);
    if (field && !field.matches(":disabled")) {
      if (document.activeElement !== field) field.focus();
    } else if (!field) {
      const selected = selectionAt(x, y);
      if (selected) return setMenu({ x, y, groups: [[{ id: "copy", label: "Copier", icon: Copy, shortcut: "mod+c", run: () => void copyText(selected) }]] });
    }
    setMenu({ x, y, groups: build(target, own) });
  };

  const latest = useRef(open);
  latest.current = open;
  useEffect(() => {
    show = (...a) => latest.current(...a);
    const onContextMenu = (e: MouseEvent) => {
      if (e.defaultPrevented || !(e.target instanceof Element)) return;
      const keyboard = e.button !== 2 && !e.ctrlKey;
      if (e.shiftKey && !keyboard) return;
      // a long press in a field is how text is selected on a touch screen
      if ((e as PointerEvent).pointerType === "touch" && fieldOf(e.target)) return;
      if (!keyboard) return openAppMenu(e);
      // Menu key: about what has the focus, or the active row
      e.preventDefault();
      const focused = document.activeElement;
      const at = focused && focused !== document.body ? focused : document.querySelector("tr[data-active][data-openable]");
      const r = at?.getBoundingClientRect();
      latest.current(at ?? e.target, r ? r.left + 12 : e.clientX, r ? r.bottom : e.clientY);
    };
    window.addEventListener("contextmenu", onContextMenu);
    return () => {
      show = null;
      window.removeEventListener("contextmenu", onContextMenu);
    };
  }, []);

  return menu && createPortal(<Panel key={`${menu.x},${menu.y}`} menu={menu} onClose={() => setMenu(null)} />, document.body);
}

function Panel({ menu, onClose }: { menu: Open; onClose: () => void }) {
  const backdrop = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<string | null>(null);
  const [pos, setPos] = useState({ left: menu.x, top: menu.y });
  const entries = menu.groups.flat();
  const choose = (e: MenuEntry) => {
    if (e.disabled) return;
    onClose();
    setTimeout(e.run); // once the menu is gone
  };

  useLayoutEffect(() => {
    const { offsetWidth: w, offsetHeight: h } = panel.current!;
    setPos({
      left: Math.max(8, Math.min(menu.x, window.innerWidth - w - 8)),
      top: menu.y + h + 8 <= window.innerHeight ? menu.y : Math.max(8, menu.y - h),
    });
  }, [menu]);

  const onKey = (e: KeyboardEvent) => {
    if (["Control", "Meta", "Shift", "Alt"].includes(e.key)) return;
    if ((e.ctrlKey || e.metaKey) && ["c", "v", "x", "a"].includes(e.key.toLowerCase())) return onClose(); // the keys shown in the menu
    e.preventDefault();
    e.stopImmediatePropagation(); // nothing reaches the page
    const usable = entries.filter((x) => !x.disabled);
    const i = usable.findIndex((x) => x.id === active);
    if (e.key === "Escape" || e.key === "Tab") onClose();
    else if (e.key === "ArrowDown") setActive(usable[(i + 1) % usable.length]?.id ?? null);
    else if (e.key === "ArrowUp") setActive(usable[(i <= 0 ? usable.length : i) - 1]?.id ?? null);
    else if ((e.key === "Enter" || e.key === " ") && usable[i]) choose(usable[i]);
  };
  const live = useRef({ onKey, onClose });
  live.current = { onKey, onClose };

  useEffect(() => {
    const el = backdrop.current!;
    const key = (e: KeyboardEvent) => live.current.onKey(e);
    const close = () => live.current.onClose();
    // a press here must neither take the focus nor count as a press outside an open dialog
    const press = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
    };
    const again = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (panel.current?.contains(e.target as Node)) return;
      // right-click elsewhere: the menu of what is there
      const { clientX, clientY } = e;
      el.style.display = "none";
      const under = document.elementFromPoint(clientX, clientY);
      close();
      setTimeout(() => under?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX, clientY })));
    };
    const wheel = (e: WheelEvent) => !panel.current?.contains(e.target as Node) && close();
    window.addEventListener("keydown", key, true);
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    el.addEventListener("pointerdown", press);
    el.addEventListener("mousedown", press);
    el.addEventListener("contextmenu", again);
    el.addEventListener("wheel", wheel, { passive: true });
    return () => {
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
    };
  }, []);

  return (
    <div ref={backdrop} data-app-menu className="pointer-events-auto fixed inset-0 z-[1000000000]" onClick={(e) => !panel.current?.contains(e.target as Node) && onClose()}>
      <div ref={panel} role="menu" style={pos} className="fixed max-h-[calc(100vh-16px)] w-[270px] overflow-y-auto rounded-lg border border-border bg-panel p-1 shadow-pop animate-pop">
        {menu.groups.filter((g) => g.length).map((g, i) => (
          <div key={g[0].id} role="group">
            {i > 0 && <div role="separator" className="mx-1 my-1 h-px bg-border" />}
            {g.map((e) => (
              <div
                key={e.id}
                role="menuitem"
                aria-disabled={!!e.disabled || undefined}
                data-highlighted={active === e.id || undefined}
                onMouseMove={() => active !== e.id && setActive(e.disabled ? null : e.id)}
                onMouseLeave={() => setActive(null)}
                onClick={() => choose(e)}
                className={menuItemClass(e)}
              >
                <MenuItemContent entry={e} />
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
