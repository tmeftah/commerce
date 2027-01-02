import { useEffect, useRef } from "react";
import { isMac } from "./utils";

/**
 * Keyboard shortcuts.
 *   "mod+k"   → ⌘K on macOS, Ctrl+K elsewhere
 *   "g p"     → sequence: g (go to) or c (create), then p (within 1.5s)
 *   "shift+?" / "/" / "n" / "escape" / "mod+enter" / "mod+s"
 * Single-key shortcuts are ignored while typing in a field unless `inInputs` is set.
 */
export interface HotkeyOptions {
  enabled?: boolean;
  inInputs?: boolean;
  preventDefault?: boolean;
  /** "page" (default) shortcuts are muted while a dialog or popover is open. */
  global?: boolean;
}

const overlayOpen = () => !!document.querySelector('[role="dialog"][data-state="open"], [data-radix-popper-content-wrapper], [data-app-menu]');
const isInteractive = (e: KeyboardEvent) => {
  const t = e.target as HTMLElement | null;
  return !!t && (["BUTTON", "A", "SUMMARY"].includes(t.tagName) || t.getAttribute("role") === "option" || t.getAttribute("role") === "tab");
};

export const isTyping = (e: KeyboardEvent) => {
  const t = e.target;
  if (!(t instanceof HTMLElement)) return false; // the window or the document itself
  return t.isContentEditable || ["INPUT", "TEXTAREA"].includes(t.tagName) || t.hasAttribute("data-select"); // letters go to a choice of the list
};

function matchesCombo(combo: string, e: KeyboardEvent) {
  const parts = combo.toLowerCase().split("+");
  const key = parts.pop()!;
  const mod = parts.includes("mod");
  const want = {
    meta: parts.includes("meta") || (mod && isMac),
    ctrl: parts.includes("ctrl") || (mod && !isMac),
    alt: parts.includes("alt"),
    shift: parts.includes("shift"),
  };
  if (e.metaKey !== want.meta || e.ctrlKey !== want.ctrl || e.altKey !== want.alt) return false;
  // shift is implied for characters like "?"; only enforce when explicitly asked
  if (want.shift && !e.shiftKey) return false;
  // "mod+enter" is not "mod+shift+enter"
  if (!want.shift && e.shiftKey && mod && key.length > 1) return false;
  const k = e.key.toLowerCase();
  // digits by physical key too (AZERTY needs Shift for digits)
  if (/^\d$/.test(key) && e.code === `Digit${key}`) return true;
  return k === key || (key === "space" && k === " ") || (key === "esc" && k === "escape");
}

const PREFIXES = ["g", "c"];
/** Sequences some mounted component listens to, with how many do. */
const sequences = new Map<string, number>();
let pendingPrefix: { key: string; at: number } | null = null;
/** The key press that ended a sequence: it counts for that sequence only, not as a single key. */
let completed: { event: KeyboardEvent; sequence: string } | null = null;

export function useHotkey(keys: string | string[], handler: (e: KeyboardEvent) => void, opts: HotkeyOptions = {}) {
  const ref = useRef(handler);
  ref.current = handler;
  const list = Array.isArray(keys) ? keys : [keys];
  const { enabled = true, inInputs = false, preventDefault = true, global = false } = opts;

  useEffect(() => {
    if (!enabled) return;
    const own = list.filter((k) => k.includes(" "));
    own.forEach((k) => sequences.set(k, (sequences.get(k) ?? 0) + 1));
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented && !inInputs) return;
      if (!global && overlayOpen()) return;
      const typing = isTyping(e);
      const sequence = completed?.event === e ? completed.sequence : null;
      for (const k of list) {
        const isCombo = k.includes("+");
        if (typing && !inInputs && !isCombo) continue;
        if ((k === "enter" || k === "space") && isInteractive(e)) continue;
        if (sequence ? k === sequence : !k.includes(" ") && matchesCombo(k, e)) {
          if (preventDefault) e.preventDefault();
          ref.current(e);
          return;
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      own.forEach((k) => sequences.set(k, sequences.get(k)! - 1));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, inInputs, preventDefault, global, list.join("|")]);
}

/** Tracks sequence prefixes ("g", "c") globally, once. */
export function installSequenceTracker() {
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.repeat || e.key === "Shift") return;
      const prefix = pendingPrefix;
      pendingPrefix = completed = null;
      if (isTyping(e) || e.metaKey || e.ctrlKey || e.altKey || overlayOpen()) return;
      const key = e.key.toLowerCase();
      const sequence = `${prefix?.key} ${key}`;
      if (prefix && Date.now() - prefix.at < 1500 && sequences.get(sequence)) completed = { event: e, sequence };
      else if (PREFIXES.includes(key)) pendingPrefix = { key, at: Date.now() };
    },
    { capture: true },
  );
  // Esc leaves the field, so that single-key shortcuts and sequences work again (a second Esc leaves the page)
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !e.defaultPrevented && isTyping(e) && !overlayOpen()) (e.target as HTMLElement).blur();
  });
}

export const shortcutLabel = (combo: string) =>
  combo
    .split(" ")
    .map((part) =>
      part
        .split("+")
        .map((k) => ({ mod: isMac ? "⌘" : "Ctrl", shift: "⇧", alt: isMac ? "⌥" : "Alt", enter: "↵", escape: "Esc", backspace: "⌫", arrowup: "↑", arrowdown: "↓", arrowleft: "←", arrowright: "→", pagedown: "PgDn", pageup: "PgUp", space: "Espace", home: "Début", end: "Fin", delete: "Suppr" })[k.toLowerCase()] ?? k.toUpperCase())
        .join(isMac ? "" : "+"),
    );
