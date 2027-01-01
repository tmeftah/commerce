import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "react-router";
import { ArrowLeft, ExternalLink, Search, X } from "lucide-react";
import { useHotkey } from "@/lib/hotkeys";
import { cn, useDebounced } from "@/lib/utils";
import { Answer, storyOf, StoryView, useAnswer } from "./ask";
import { AssistantBox } from "./assistant";
import { caseOf } from "./cases/content";
import { casesAt } from "./cases/here";
import { CaseView } from "./cases/view";
import { NotesHere } from "./notes";
import { Blocks } from "./blocks";
import { article, articlesFor } from "./content";
import { ASSISTANTS, assistant } from "./content/assistants";
import { explain, MESSAGES } from "./content/messages";
import { Explanation } from "./explain";
import { RichText } from "./rich";
import { useHelpScope } from "./scope";
import type { HelpHit } from "./search";
import { onHelpOpen, windowOpen } from "./open";
import { StillStuck } from "./support";

type View = { type: "article" | "message" | "assistant" | "case"; id: string };
const viewUrl = (v: View | undefined) => (!v ? "/help" : v.type === "case" ? `/help/cas/${v.id}` : v.type === "article" ? `/help/a/${v.id}` : v.type === "message" ? `/help/messages/${v.id}` : `/help/q/${v.id}`);
const toView = (h: HelpHit): View => (h.type === "case" ? { type: "case", id: h.case.id } : h.type === "article" ? { type: "article", id: h.article.id } : h.type === "message" ? { type: "message", id: h.message.id } : { type: "assistant", id: h.assistant.id });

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
    if (windowOpen()) return void window.open(viewUrl(v), "_blank");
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

  const a = view?.type === "article" ? article(view.id) : undefined;
  const m = view?.type === "message" ? MESSAGES.find((x) => x.id === view.id) : undefined;
  const c = view?.type === "case" && hasCase(view.id) ? caseOf(view.id) : undefined;
  const s = view?.type === "assistant" ? assistant(view.id) : undefined;
  const openArticle = (id: string) => go({ type: "article", id });
  const openCase = (id: string) => go({ type: "case", id });
  const story = storyOf(pathname);
  const near = casesAt(pathname).filter((x) => hasCase(x.id)).slice(0, 5);
  const topics = new Set(here.map((x) => x.topic as string));
  const questions = ASSISTANTS.filter((x) => x.module && topics.has(x.module));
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
          <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} aria-label="Chercher dans l'aide" placeholder="Posez une question"
            onKeyDown={(e) => { if (e.key === "Enter" && hits[0]) go(toView(hits[0])); }}
            className="h-7 w-full rounded-md bg-subtle pl-7 pr-2 text-[13px] outline-none focus-visible:outline-1" />
        </div>
        <a className={iconButton} href={viewUrl(view)} target="_blank" rel="noreferrer" aria-label="Ouvrir dans le manuel (nouvel onglet)" title="Ouvrir dans le manuel (nouvel onglet)"><ExternalLink size={14} /></a>
        <button type="button" className={iconButton} aria-label="Fermer l'aide" title="Fermer (F1)" onClick={() => setOpen(false)}><X size={15} /></button>
      </div>
      <div ref={body} tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto p-4 outline-none">
        {q.trim() ? (
          asked && <Answer narrow q={asked} onHit={(h) => go(toView(h))} onCase={openCase} onArticle={openArticle} />
        ) : a ? (
          <article>
            <h2 className="text-[16px] font-semibold leading-snug tracking-[-0.02em]">{a.title}</h2>
            <p className="mb-4 mt-1 text-[13px] leading-relaxed text-fg-muted"><RichText onArticle={openArticle}>{a.summary}</RichText></p>
            <Blocks narrow blocks={a.blocks} onArticle={openArticle} />
            {!!a.related?.length && <Links title="Voir aussi" ids={a.related.filter((id) => { const x = article(id); return !!x && inScope(x); })} onPick={openArticle} />}
          </article>
        ) : c ? (
          <article>
            <h2 className="mb-2 text-[16px] font-semibold leading-snug tracking-[-0.02em]">{c.title}</h2>
            <CaseView key={c.id} narrow case={c} onCase={openCase} onArticle={openArticle} />
            <NotesHere className="mt-6 border-t border-border pt-4" place={`case:${c.id}`} about={c.title} />
          </article>
        ) : m ? (
          <article>
            <h2 className="text-[15px] font-semibold leading-snug tracking-[-0.015em]">{m.title}</h2>
            <Explanation help={m} onArticle={openArticle} className="mt-3" />
            {m.article && <Links title="Pour comprendre" ids={[m.article]} onPick={openArticle} />}
          </article>
        ) : s ? (
          <><h2 className="mb-3 text-[15px] font-semibold tracking-[-0.015em]">{s.title}</h2><AssistantBox assistant={s} onArticle={openArticle} /></>
        ) : (
          <>
            {story && <StoryView of={story} onCase={openCase} onArticle={openArticle} />}
            {here.length > 0 && <Links first={!story} title="Sur cet écran" ids={here.map((x) => x.id)} onPick={openArticle} />}
            {questions.length > 0 && (
              <div className="mt-5">
                <h3 className="mb-1 text-[12px] font-medium text-fg-muted">Un problème ?</h3>
                <div className="-mx-2">{questions.map((x) => <button key={x.id} type="button" onClick={() => go({ type: "assistant", id: x.id })} className={linkRow}>{x.title}</button>)}</div>
              </div>
            )}
            {near.length > 0 && (
              <div className="mt-5">
                <h3 className="mb-1 text-[12px] font-medium text-fg-muted">Cela arrive souvent ici</h3>
                <div className="-mx-2">{near.map((x) => <button key={x.id} type="button" onClick={() => openCase(x.id)} className={linkRow}>{x.title}</button>)}</div>
              </div>
            )}
            <NotesHere className="mt-6 border-t border-border pt-4" place={pathname} about="cette page" />
            {!here.length && <Links first title="Pour commencer" ids={["premiers-pas", "raccourcis", "obtenir-de-l-aide"]} onPick={openArticle} />}
          </>
        )}
        {!q.trim() && <div className="mt-6"><StillStuck screen={pathname} /></div>}
      </div>
    </aside>
  );
}

const linkRow = "block w-full rounded-md px-2 py-2 text-left text-[13.5px] font-medium hover:bg-hover";
function Links({ title, ids, onPick, first }: { title: string; ids: string[]; onPick: (id: string) => void; first?: boolean }) {
  const list = ids.map(article).filter((x) => !!x);
  return (
    <div className={cn(!first && "mt-6 border-t border-border pt-4")}>
      <h3 className="mb-1 text-[12px] font-medium text-fg-muted">{title}</h3>
      <div className="-mx-2">
        {list.map((x) => (
          <button key={x.id} type="button" onClick={() => onPick(x.id)} className={linkRow}>
            {x.title}
            {first && <span className="mt-0.5 block text-[12.5px] font-normal leading-snug text-fg-muted"><RichText onArticle={onPick}>{plainMarks(x.summary)}</RichText></span>}
          </button>
        ))}
      </div>
    </div>
  );
}
/** No link inside a link. */
const plainMarks = (x: string) => x.replace(/\[([^\]]+)\]\([a-z0-9-]+\)/g, "$1");
