import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { parseQuestion } from "@app/shared";
import { Search } from "lucide-react";
import { useHotkey } from "@/lib/hotkeys";
import { cn, todayISO } from "@/lib/utils";
import { useBook } from "./book";
import { distinct, toView, viewTitle, viewUrl, type View } from "./results";
import { useHelpScope } from "./scope";
import { searchHelp, valuesFrom, type HelpHit } from "./search";

/** The page of a result. A situation opens with the figures that were typed: "facture steg 240 dt". */
export function hitLink(h: HelpHit, q: string): string {
  const url = viewUrl(toView(h));
  if (h.type !== "case") return url;
  const v = valuesFrom(h.case, parseQuestion(q, todayISO()));
  const set = new URLSearchParams((h.case.inputs ?? []).filter((i) => v[i.key] !== i.value).map((i) => [i.key, String(v[i.key])])).toString();
  return set ? `${url}?${set}` : url;
}
/** The chapter something is in. */
export function Where({ view, className }: { view: View; className?: string }) {
  const c = useBook().at(view)?.chapter;
  return c ? <span className={cn("text-[12px] text-fg-subtle", className)}>{c.n}. {c.label}</span> : null;
}

/** Search of the book, at the top of every page: pages are proposed while one types, Enter lists everything. */
export function SearchField({ q: asked = "" }: { q?: string }) {
  const navigate = useNavigate();
  const { hitInScope } = useHelpScope();
  const [q, setQ] = useState(asked);
  const [active, setActive] = useState(-1);
  const [open, setOpen] = useState(false);
  const own = useRef<HTMLInputElement>(null);
  useHotkey("/", () => own.current?.focus());
  useEffect(() => setQ(asked), [asked]);
  const ideas = useMemo(() => {
    const hits = open && q.trim().length > 1 ? searchHelp(q, 14).filter(hitInScope) : [];
    return distinct(hits.map(toView)).slice(0, 7).map((v) => ({ v, to: hitLink(hits.find((h) => viewUrl(toView(h)) === viewUrl(v))!, q) }));
  }, [q, open, hitInScope]);
  const shown = ideas.length > 0;
  const go = (to: string) => { setOpen(false); setActive(-1); own.current?.blur(); void navigate(to); };
  return (
    <form role="search" className="relative w-[360px]" onSubmit={(e) => { e.preventDefault(); const t = q.trim(); if (ideas[active]) go(ideas[active].to); else if (t) go(`/help?q=${encodeURIComponent(t)}`); }}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}>
      <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-fg-subtle" />
      <input ref={own} value={q} maxLength={300} placeholder="Rechercher dans le manuel" aria-label="Rechercher dans le manuel" autoComplete="off" role="combobox" aria-expanded={shown} aria-controls="help-found" aria-activedescendant={shown && active >= 0 ? `help-found-${active}` : undefined}
        onChange={(e) => { setQ(e.target.value); setActive(-1); setOpen(true); }}
        onKeyDown={(e) => {
          if (shown && (e.key === "ArrowDown" || e.key === "ArrowUp")) { e.preventDefault(); setActive((a) => Math.max(-1, Math.min(ideas.length - 1, a + (e.key === "ArrowDown" ? 1 : -1)))); }
          else if (e.key === "Escape") { e.stopPropagation(); if (shown) setOpen(false); else { setQ(""); own.current?.blur(); } }
        }}
        className="h-8 w-full rounded-md border border-border bg-bg pl-8 pr-3 text-[13px] outline-none focus:border-fg" />
      {shown && (
        <ul id="help-found" role="listbox" aria-label="Pages trouvées" className="absolute inset-x-0 top-[calc(100%+6px)] z-30 rounded-lg border border-border bg-panel p-1 shadow-pop">
          {ideas.map(({ v, to }, i) => (
            <li key={to} id={`help-found-${i}`} role="option" aria-selected={i === active} tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onClick={() => go(to)} onMouseMove={() => setActive(i)}
              className={cn("flex cursor-pointer items-baseline gap-3 rounded-md px-2.5 py-1.5 text-[13px]", i === active && "bg-hover")}><span className="min-w-0 flex-1 truncate">{viewTitle(v)}</span><Where view={v} className="shrink-0" /></li>
          ))}
        </ul>
      )}
    </form>
  );
}
