import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { fieldId, fieldsOf, FUNCTIONS, normalizeSearch, type PrintKind } from "@app/shared";
import { cn } from "@/lib/utils";

export interface Suggestion { insert: string; label: string; hint: string; fn: boolean }

export const suggestionsOf = (kind: PrintKind): Suggestion[] => [
  ...fieldsOf(kind).map((f) => ({ insert: f.key, label: f.label, hint: f.group, fn: false })),
  ...Object.entries(FUNCTIONS).map(([name, f]) => ({ insert: name, label: f.help, hint: "Fonction", fn: true })),
];

/** The name being typed at the cursor, when it is in a formula or between braces. */
function wordAt(el: HTMLTextAreaElement): { word: string; braces: boolean } | null {
  if (el.selectionStart !== el.selectionEnd) return null;
  const before = el.value.slice(0, el.selectionStart);
  const formula = el.value.startsWith("=");
  const open = before.lastIndexOf("{");
  if (!formula && open <= before.lastIndexOf("}")) return null;
  const inside = formula ? before.slice(1) : before.slice(open + 1);
  if ((inside.match(/"/g)?.length ?? 0) % 2) return null; // in a text between quotes
  const word = /[\p{L}_][\p{L}\d_.]*$/u.exec(inside)?.[0] ?? "";
  if (!word && (formula || inside.trim())) return null;
  if (/^[a-z]{1,2}\d+$/i.test(word)) return null; // a cell
  return { word, braces: !formula };
}

/** Names of fields and functions proposed under the text being typed. */
export function Suggest({ kind, text, field }: { kind: PrintKind; text: string; field: () => HTMLTextAreaElement | null }) {
  const all = useMemo(() => suggestionsOf(kind).map((s) => ({ ...s, hay: normalizeSearch(`${s.insert} ${s.insert.replace(".", " ")} ${s.label}`) })), [kind]);
  const [at, setAt] = useState<{ word: string; braces: boolean } | null>(null);
  const [active, setActive] = useState(0);
  const [place, setPlace] = useState({ left: 0, top: 0 });
  const [closed, setClosed] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = field();
    setAt(el ? wordAt(el) : null);
    setActive(0);
    if (el) {
      const r = el.getBoundingClientRect();
      setPlace({ left: Math.min(r.left, window.innerWidth - 460), top: r.bottom + 4 + 260 > window.innerHeight ? Math.max(8, r.top - 264) : r.bottom + 4 });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);

  const found = useMemo(() => {
    if (!at) return [];
    const id = fieldId(at.word);
    const words = normalizeSearch(at.word).split(/[ .]+/).filter(Boolean);
    // between braces goes a field: the functions are for formulas
    const hits = all.filter((s) => !(at.braces && s.fn) && words.every((w) => s.hay.includes(w)));
    if (hits.some((s) => fieldId(s.insert) === id)) return [];
    const starts = (s: Suggestion) => (fieldId(s.insert).startsWith(id) ? 0 : fieldId(s.insert).split(".").some((x) => x.startsWith(id)) ? 1 : 2);
    return [...hits].sort((a, b) => starts(a) - starts(b)).slice(0, 40);
  }, [at, all]);
  const open = found.length > 0 && closed !== text;

  const accept = (s: Suggestion) => {
    const el = field();
    if (!el || !at) return;
    el.focus({ preventScroll: true });
    const caret = el.selectionStart;
    el.setSelectionRange(caret - at.word.length, caret);
    const after = el.value[caret];
    document.execCommand("insertText", false, s.fn ? `${s.insert}(` : at.braces && after !== "}" ? `${s.insert}}` : s.insert);
  };
  const live = useRef({ open, found, active, accept, text });
  live.current = { open, found, active, accept, text };
  useEffect(() => {
    // before the sheet, which would otherwise take these keys for itself
    const onKey = (e: KeyboardEvent) => {
      const x = live.current;
      if (!x.open || e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === "ArrowDown") setActive((x.active + 1) % x.found.length);
      else if (e.key === "ArrowUp") setActive((x.active + x.found.length - 1) % x.found.length);
      else if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey) x.accept(x.found[x.active]);
      else if (e.key === "Escape") setClosed(x.text);
      else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  useEffect(() => { list.current?.children[active]?.scrollIntoView({ block: "nearest" }); }, [active]);

  if (!open) return null;
  return createPortal(
    <div ref={list} role="listbox" aria-label="Champs et fonctions" style={{ ...place, width: 450 }} className="fixed z-50 max-h-[260px] overflow-y-auto rounded-lg border border-border bg-panel p-1 shadow-pop">
      {found.map((s, i) => (
        <div key={s.insert} role="option" aria-selected={i === active} onMouseDown={(e) => { e.preventDefault(); accept(s); }} onMouseMove={() => i !== active && setActive(i)} className={cn("flex h-7 cursor-default items-center gap-2 rounded-md px-2 text-[12.5px]", i === active && "bg-hover")}>
          <span className="max-w-[280px] shrink-0 truncate font-medium">{s.fn ? `${s.insert}()` : s.label}</span>
          <span className="min-w-0 flex-1 truncate text-right text-[11.5px] text-fg-subtle">{s.fn ? s.label : s.insert}</span>
        </div>
      ))}
    </div>,
    document.body,
  );
}
