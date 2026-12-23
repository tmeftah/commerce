import { useEffect, useRef } from "react";
import { isMac } from "./utils";

/**
 * Keyboard shortcuts.
 *   "mod+k"   → ⌘K on macOS, Ctrl+K elsewhere
 *   "g p"     → sequence: g then p (within 1s)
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

const overlayOpen = () => !!document.querySelector('[role="dialog"][data-state="open"], [data-radix-popper-content-wrapper]');
const isInteractive = (e: KeyboardEvent) => {
  const t = e.target as HTMLElement | null;
  return !!t && (["BUTTON", "A", "SUMMARY"].includes(t.tagName) || t.getAttribute("role") === "option" || t.getAttribute("role") === "tab");
};

const isTyping = (e: KeyboardEvent) => {
  const t = e.target as HTMLElement | null;
  if (!t) return false;
  return t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName);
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
  const k = e.key.toLowerCase();
  // digits by physical key too (AZERTY needs Shift for digits)
  if (/^\d$/.test(key) && e.code === `Digit${key}`) return true;
  return k === key || (key === "space" && k === " ") || (key === "esc" && k === "escape");
}

let pendingPrefix: { key: string; at: number } | null = null;

export function useHotkey(keys: string | string[], handler: (e: KeyboardEvent) => void, opts: HotkeyOptions = {}) {
  const ref = useRef(handler);
  ref.current = handler;
  const list = Array.isArray(keys) ? keys : [keys];
  const { enabled = true, inInputs = false, preventDefault = true, global = false } = opts;

  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented && !inInputs) return;
      if (!global && overlayOpen()) return;
      const typing = isTyping(e);
      for (const k of list) {
        const isCombo = k.includes("+");
        if (typing && !inInputs && !isCombo) continue;
        if ((k === "enter" || k === "space") && isInteractive(e)) continue;
        if (k.includes(" ")) {
          const [first, second] = k.split(" ");
          if (pendingPrefix && pendingPrefix.key === first && Date.now() - pendingPrefix.at < 1000 && e.key.toLowerCase() === second && !e.metaKey && !e.ctrlKey) {
            pendingPrefix = null;
            if (preventDefault) e.preventDefault();
            ref.current(e);
            return;
          }
          continue;
        }
        if (matchesCombo(k, e)) {
          if (preventDefault) e.preventDefault();
          ref.current(e);
          return;
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, inInputs, preventDefault, global, list.join("|")]);
}

/** Tracks sequence prefixes ("g") globally, once. */
export function installSequenceTracker() {
  window.addEventListener(
    "keydown",
    (e) => {
      if (isTyping(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "g") pendingPrefix = { key: "g", at: Date.now() };
    },
    { capture: true },
  );
}

export const shortcutLabel = (combo: string) =>
  combo
    .split(" ")
    .map((part) =>
      part
        .split("+")
        .map((k) => ({ mod: isMac ? "⌘" : "Ctrl", shift: "⇧", alt: isMac ? "⌥" : "Alt", enter: "↵", escape: "Esc", backspace: "⌫", arrowup: "↑", arrowdown: "↓", pagedown: "PgDn", pageup: "PgUp", space: "Espace", home: "Début", end: "Fin" })[k.toLowerCase()] ?? k.toUpperCase())
        .join(isMac ? "" : "+"),
    );
