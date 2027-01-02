import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "react-router";
import { ArrowLeft, ExternalLink, Search, X } from "lucide-react";
import { useHotkey } from "@/lib/hotkeys";
import { useDebounced } from "@/lib/utils";
import { Answer, storyOf, StoryView, useAnswer } from "./ask";
import { casesAt } from "./cases/here";
import { articlesFor } from "./content";
import { ASSISTANTS } from "./content/assistants";
import { explain } from "./content/messages";
import { NotesHere } from "./notes";
import { onHelpOpen, windowOpen } from "./open";
import { distinct, Next, toView, viewUrl, type View } from "./results";
import { useHelpScope } from "./scope";
import { StillStuck } from "./support";
import { Shown } from "./views";

/** F1: help about the current screen, next to the work in progress. Under the page header, whose buttons stay in reach. */
export function HelpPanel() {
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [stack, setStack] = useState<View[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const { inScope, hasCase } = useHelpScope();
  const here = useMemo(() => articlesFor(pathname).filter(inScope), [pathname, inScope]);
  const inHandbook = pathname.startsWith("/help");
  const view = stack[stack.length - 1];

  const show = (v?: View) => {
    if (inHandbook) return;
    // a window is open over the page: the panel would be out of reach
    if (windowOpen()) return void window.open(v ? viewUrl(v) : "/help", "_blank");
    setStack(v ? [v] : []);
    setQ("");
    setOpen(true);
    setTimeout(() => (v ? body.current : input.current)?.focus({ preventScroll: true }), 30);
  };
  const request = useRef(show);
  request.current = show;
  useEffect(() => onHelpOpen((r) => {
    const m = explain(r.message);
    request.current(r.case ? { type: "case", id: r.case } : r.article ? { type: "article", id: r.article } : m ? { type: "message", id: m.id } : undefined);
  }), []);
  useHotkey("f1", () => (open && !windowOpen() ? setOpen(false) : show()), { inInputs: true, global: true });

  // another screen: its own articles, unless one is being read
  useEffect(() => {
    if (inHandbook) setOpen(false);
  }, [inHandbook]);
  const go = (v: View) => {
    setStack((s) => [...s, v]);
    setQ("");
    body.current?.scrollTo(0, 0);
    body.current?.focus({ preventScroll: true });
  };
  const asked = useDebounced(q.trim(), 250);
  const { hits } = useAnswer(asked);
  if (!open || inHandbook) return null;

  const story = storyOf(pathname);
  // what concerns this screen, whatever it is made of: one list, the most useful first
  const topics = new Set(here.map((x) => x.topic as string));
  const ideas = distinct([
    ...here.slice(0, 3).map((x) => ({ type: "article" as const, id: x.id })),
    ...casesAt(pathname).filter((x) => hasCase(x.id)).slice(0, 4).map((x) => ({ type: "case" as const, id: x.id })),
    ...ASSISTANTS.filter((x) => x.module && topics.has(x.module)).map((x) => ({ type: "assistant" as const, id: x.id })),
    ...here.slice(3).map((x) => ({ type: "article" as const, id: x.id })),
    ...(here.length ? [] : ["premiers-pas", "raccourcis", "obtenir-de-l-aide"].map((id) => ({ type: "article" as const, id }))),
  ]).slice(0, 9);
  const iconButton = "flex size-7 items-center justify-center rounded-md text-fg-subtle hover:bg-hover hover:text-fg";

  return (
    <aside
      role="complementary"
      aria-label="Aide de cet écran"
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.defaultPrevented) return;
        e.stopPropagation();
        if (q) setQ("");
        else setOpen(false);
      }}
      className="no-print fixed bottom-0 right-0 top-[57px] z-20 flex w-[392px] flex-col border-l border-t border-border bg-panel shadow-pop animate-in"
    >
      <div className="flex items-center gap-1 border-b border-border p-2">
        {view && <button type="button" className={iconButton} aria-label="Retour" title="Retour" onClick={() => { setStack(stack.slice(0, -1)); setQ(""); }}><ArrowLeft size={15} /></button>}
        <div className="relative min-w-0 flex-1">
          <Search size={13} className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-fg-subtle" />
          <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} aria-label="Chercher dans l'aide" placeholder="Rechercher dans l'aide"
            onKeyDown={(e) => { if (e.key === "Enter" && hits[0]) go(toView(hits[0])); }}
            className="h-7 w-full rounded-md bg-subtle pl-7 pr-2 text-[13px] outline-none focus-visible:outline-1" />
        </div>
        <a className={iconButton} href={view ? viewUrl(view) : q.trim() ? `/help?q=${encodeURIComponent(q.trim())}` : "/help"} target="_blank" rel="noreferrer" aria-label="Ouvrir en grand (nouvel onglet)" title="Ouvrir en grand (nouvel onglet)"><ExternalLink size={14} /></a>
        <button type="button" className={iconButton} aria-label="Fermer l'aide" title="Fermer (F1)" onClick={() => setOpen(false)}><X size={15} /></button>
      </div>
      <div ref={body} tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto p-4 outline-none">
        {q.trim() ? (
          asked && <Answer key={asked} narrow q={asked} open={(v) => go(v)} />
        ) : view ? <Shown key={viewUrl(view)} view={view} open={go} /> : (
          <>
            {story && <StoryView of={story} onCase={(id) => go({ type: "case", id })} onArticle={(id) => go({ type: "article", id })} />}
            <Next narrow title={story ? "On demande aussi" : "On demande souvent ici"} views={ideas} open={go} />
            <NotesHere className="mt-6" place={pathname} about="cette page" />
          </>
        )}
        {!q.trim() && <div className="mt-6"><StillStuck screen={pathname} /></div>}
      </div>
    </aside>
  );
}
