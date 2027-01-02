import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, ChevronDown, Lock } from "lucide-react";
import type { RadarView } from "@app/shared";
import { EmptyState } from "@/components/ui/misc";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn, todayISO } from "@/lib/utils";
import { RADAR } from "@/modules/home/signals";
import { ChapterArt } from "./art";
import { Answer } from "./ask";
import { AssistantBox } from "./assistant";
import { Blocks } from "./blocks";
import { chapterUrl, pageUrl, useBook, type Page } from "./book";
import { caseForSignal, caseOf, valuesOf } from "./cases/content";
import type { Case } from "./cases/types";
import { CaseView } from "./cases/view";
import { SetupChecklist } from "./checklist";
import { article } from "./content";
import { assistant } from "./content/assistants";
import { MESSAGES } from "./content/messages";
import { RIGHTS } from "./content/rights";
import { Explanation } from "./explain";
import { NotesHere } from "./notes";
import { Picture } from "./picture";
import { viewUrl } from "./results";
import { RichText } from "./rich";
import { useHelpScope } from "./scope";
import { plain } from "./search";
import { HelpShell } from "./shell";
import { useHelpState } from "./state";
import { StillStuck } from "./support";
import type { Article } from "./types";

/** /help: the cover, or what a search found. */
export function CoverPage() {
  const q = (useSearchParams()[0].get("q") ?? "").trim();
  return q ? <FoundPage q={q} /> : <Cover />;
}

function FoundPage({ q }: { q: string }) {
  const navigate = useNavigate();
  return (
    <HelpShell q={q}>
      <h2 className="mb-6 text-[24px] font-semibold tracking-[-0.03em]">« {q} »</h2>
      <Answer key={q} q={q} open={(v, url) => navigate(url ?? viewUrl(v))} />
    </HelpShell>
  );
}

function Cover() {
  const { chapters, pages } = useBook();
  const { hasCase } = useHelpScope();
  const { isDone, done } = useHelpState();
  const { data } = useQuery({ queryKey: [RADAR, "help"], queryFn: () => api.get<RadarView>(RADAR), staleTime: 60_000 });
  const now = (data?.signals ?? []).flatMap((s) => {
    const c = s.level === "ok" ? undefined : caseForSignal(s, todayISO());
    return c && hasCase(c.id) ? [{ c, s }] : [];
  }).filter((x, i, all) => all.findIndex((y) => y.c.id === x.c.id) === i).slice(0, 3);
  const started = pages.some((p) => isDone(p.article));
  // after the last page that was read
  const next = pages[pages.findLastIndex((p) => p.article === [...done].reverse().find((id) => pages.some((x) => x.article === id))) + 1] ?? pages[0];
  return (
    <HelpShell width="max-w-[860px]">
      <h2 className="text-[34px] font-semibold leading-tight tracking-[-0.04em]">Le manuel</h2>
      <p className="mt-2 max-w-[560px] text-[16px] leading-relaxed text-fg-muted">De la première facture à la clôture de l'année, dans l'ordre du travail. Chaque page montre vos propres écrans, et raconte ce qui arrive dans la vraie vie.</p>
      <Link to={started ? pageUrl(next.article) : chapterUrl(chapters[0].id)} className="mb-10 mt-5 inline-flex h-9 items-center gap-2 rounded-md bg-accent px-4 text-[13.5px] font-medium text-accent-fg shadow-soft hover:opacity-90">
        {started ? `Reprendre : ${article(next.article)!.title}` : "Commencer la lecture"}<ArrowRight size={14} />
      </Link>
      <SetupChecklist />
      <ol className="grid gap-5 sm:grid-cols-2">
        {chapters.map((c) => (
          <li key={c.id}>
            <Link to={chapterUrl(c.id)} className="group flex h-full flex-col overflow-hidden rounded-xl border border-border bg-panel shadow-soft transition-[border-color,box-shadow] hover:border-border-strong hover:shadow-pop">
              <ChapterArt id={c.id} className="border-b border-border" />
              <span className="flex gap-3 px-4 py-3.5"><span className="text-[15px] text-fg-subtle tnum">{c.n}</span><span><span className="block text-[15px] font-semibold tracking-[-0.015em]">{c.label}</span><span className="block text-[13px] leading-snug text-fg-muted">{c.title}</span></span></span>
            </Link>
          </li>
        ))}
      </ol>
      {now.length > 0 && (
        <section className="mt-10">
          <h3 className="mb-2 text-[16px] font-semibold tracking-[-0.02em]">En ce moment chez vous</h3>
          <ul className="divide-y divide-border border-y border-border">
            {now.map(({ c, s }) => (
              <li key={c.id}><Link to={`/help/cas/${c.id}`} className="group flex items-center gap-3 py-2.5 text-[14px]"><span className={cn("size-1.5 shrink-0 rounded-full", s.level === "act" ? "bg-danger" : "bg-warn")} /><span className="min-w-0 flex-1 group-hover:underline">{s.title}</span><span className="flex shrink-0 items-center gap-1 text-[12.5px] text-fg-muted">Que faire ?<ArrowRight size={12} /></span></Link></li>
            ))}
          </ul>
        </section>
      )}
    </HelpShell>
  );
}

/** The opening of a chapter: what it is about, in which order things happen, and its pages. */
export function ChapterPage() {
  const { id = "" } = useParams();
  const c = useBook().chapterOf(id);
  if (!c) return <Missing />;
  return (
    <HelpShell chapter={c.id}>
      <ChapterArt id={c.id} className="mx-auto mb-7 rounded-xl px-[14%]" />
      <p className="text-[14px] text-fg-muted">Chapitre {c.n}</p>
      <h2 className="mt-1 text-[32px] font-semibold leading-tight tracking-[-0.04em]">{c.title}</h2>
      <div className="mt-4 flex flex-col gap-3 text-[16px] leading-[1.7]">{c.intro.map((x) => <p key={x}><RichText>{x}</RichText></p>)}</div>
      {c.flow.length > 1 && (
        <ol aria-label="Dans l'ordre" className="mt-7 flex flex-wrap items-center gap-x-2 gap-y-2">
          {c.flow.map((f, i) => <Fragment key={f.article}>{i > 0 && <ArrowRight aria-hidden size={14} className="text-fg-subtle" />}<li><Link to={pageUrl(f.article)} className="block rounded-lg border border-border-strong bg-panel px-3.5 py-2 text-[13.5px] font-medium shadow-soft hover:bg-hover">{f.label}</Link></li></Fragment>)}
        </ol>
      )}
      <h3 className="mb-1 mt-10 text-[16px] font-semibold tracking-[-0.02em]">Dans ce chapitre</h3>
      <ol className="divide-y divide-border">
        {c.pages.map((p) => {
          const a = article(p.article)!;
          return <li key={a.id}><Link to={pageUrl(a.id)} className="group block py-3"><span className="text-[14.5px] font-medium group-hover:underline">{a.title}</span><span className="mt-0.5 block text-[13px] leading-relaxed text-fg-muted">{plain(a.summary)}</span></Link></li>;
        })}
      </ol>
      <Turn at={chapterUrl(c.id)} />
    </HelpShell>
  );
}

/** One page of the book: the text, the real screen, and what happens in real life at that point. */
export function ArticlePage() {
  const { id = "" } = useParams();
  const { inScope } = useHelpScope();
  const page = useBook().at({ type: "article", id });
  const a = article(id);
  if (!a || !inScope(a) || !page) return <Missing />;
  return <HelpShell chapter={page.chapter.id} page={id}><ArticleBody key={id} a={a} page={page} /></HelpShell>;
}

function ArticleBody({ a, page }: { a: Article; page: Page }) {
  const { can } = useAuth();
  const { inScope } = useHelpScope();
  const body = useRef<HTMLElement>(null);
  useRead(a.id);
  const openArticle = useArticle();
  const allowed = !a.right || can(a.right);
  // an example to play is the picture of its page
  const played = a.blocks.some((b) => b.t === "demo");
  const shot = page.shot === undefined ? a.open?.to : page.shot;
  const label = a.open && shot === a.open.to ? a.open.label : "Ouvrir cet écran";
  // the first situation is told inside the text, before its second part when it has one
  const heads = a.blocks.flatMap((b, i) => (b.t === "h" && i > 0 ? [i] : []));
  const cut = heads[1] ?? heads[0] ?? a.blocks.length;
  const [first, ...others] = page.cases.map((x) => caseOf(x)!);
  const refusals = MESSAGES.filter((m) => m.article === a.id);
  const also = (a.related ?? []).map((x) => article(x)).filter((x): x is Article => !!x && inScope(x));
  return (
    <article ref={body}>
      <Crumb page={page} />
      <h2 className="mt-1 text-[30px] font-semibold leading-tight tracking-[-0.035em]">{a.title}</h2>
      <p className="mt-3 text-[17px] leading-relaxed text-fg-muted"><RichText>{a.summary}</RichText></p>
      {!allowed && <p className="mt-4 flex items-start gap-2 text-[13px] text-fg-muted"><Lock size={14} className="mt-0.5 shrink-0" /><span>Votre rôle ne le permet pas. Pour le faire vous-même, demandez à un administrateur le droit « {RIGHTS[a.right!]} ».</span></p>}
      {shot && allowed && !played ? <Picture article={a} to={shot} label={label} around={body} />
        : a.open && allowed && !a.open.to.startsWith("/help") && <Link to={a.open.to} className="mt-5 inline-flex h-8 items-center gap-2 rounded-md bg-accent px-3 text-[13px] font-medium text-accent-fg shadow-soft hover:opacity-90">{a.open.label}<ArrowRight size={13} /></Link>}
      <div className="mt-6"><Blocks blocks={a.blocks.slice(0, cut)} onArticle={openArticle} /></div>
      {first && <Happens c={first} />}
      {cut < a.blocks.length && <Blocks blocks={a.blocks.slice(cut)} onArticle={openArticle} />}
      {others.length > 0 && (
        <section className="mt-10">
          <h3 className="mb-1 text-[17px] font-semibold tracking-[-0.015em]">Cela arrive aussi</h3>
          <ul className="divide-y divide-border">{others.map((c) => <li key={c.id}><Link to={`/help/cas/${c.id}`} className="group block py-3"><span className="text-[14.5px] font-medium group-hover:underline">« {c.title} »</span><span className="mt-0.5 line-clamp-2 block text-[13px] leading-relaxed text-fg-muted">{plain(c.story)}</span></Link></li>)}</ul>
        </section>
      )}
      {refusals.length > 0 && <Refusals list={refusals} />}
      {also.length > 0 && <p className="mt-10 text-[13.5px] leading-relaxed text-fg-muted">Voir aussi : {also.map((x, i) => <Fragment key={x.id}>{i > 0 && ", "}<Link to={pageUrl(x.id)} className="text-fg underline decoration-border-strong underline-offset-[3px] hover:decoration-fg">{x.title}</Link></Fragment>)}.</p>}
      <NotesHere className="mt-8" place={`article:${a.id}`} about={a.title} />
      <Turn at={pageUrl(a.id)} />
    </article>
  );
}

/** A situation as the text meets it: what people say, and how it goes, day after day. */
function Happens({ c }: { c: Case }) {
  const moments = useMemo(() => c.play(valuesOf(c)), [c]);
  const shown = moments.slice(0, 4);
  return (
    <aside className="my-9">
      <Link to={`/help/cas/${c.id}`} className="group block rounded-xl bg-subtle px-6 py-5 transition-colors hover:bg-hover">
        <p className="text-[13px] text-fg-muted">Cela arrive</p>
        <p className="mt-0.5 text-[20px] font-semibold leading-snug tracking-[-0.025em]">« {c.title} »</p>
        <p className="mt-2 text-[14px] leading-relaxed text-fg-muted">{plain(c.story)}</p>
        <ol className="mt-5 grid" style={{ gridTemplateColumns: `repeat(${shown.length}, minmax(0, 1fr))` }}>
          {shown.map((m, i) => (
            <li key={i} className="relative pr-4 pt-5">
              {i < shown.length - 1 && <span aria-hidden className="absolute left-2 right-0 top-[5px] h-px bg-border-strong" />}
              <span aria-hidden className={cn("absolute left-0 top-0 size-[11px] rounded-full", m.tone === "warn" ? "bg-warn" : "bg-fg")} />
              <span className="block text-[11.5px] text-fg-muted">{m.when}</span>
              <span className="mt-0.5 block text-[13px] font-medium leading-snug">{m.title}</span>
            </li>
          ))}
        </ol>
        <p className="mt-4 flex items-center gap-1.5 text-[13px] font-medium group-hover:underline">Jouer cette situation<ArrowRight size={13} /></p>
      </Link>
    </aside>
  );
}

function Refusals({ list }: { list: typeof MESSAGES }) {
  const [all, setAll] = useState(false);
  const shown = all ? list : list.slice(0, 5);
  const openArticle = useArticle();
  return (
    <section className="mt-10">
      <h3 className="mb-2 text-[17px] font-semibold tracking-[-0.015em]">Si l'application vous arrête</h3>
      <div className="divide-y divide-border rounded-lg border border-border">
        {shown.map((m) => (
          <details key={m.id} className="group">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-3.5 py-2.5 text-[13px] font-medium hover:bg-hover [&::-webkit-details-marker]:hidden">{m.title}<ChevronDown size={14} className="shrink-0 text-fg-subtle transition-transform group-open:rotate-180" /></summary>
            <Explanation help={m} onArticle={openArticle} className="px-3.5 pb-3 text-fg-muted" />
          </details>
        ))}
      </div>
      {shown.length < list.length && <button type="button" onClick={() => setAll(true)} className="mt-2 text-[12.5px] font-medium text-fg-muted hover:text-fg hover:underline">Voir les {list.length - shown.length} autres messages</button>}
    </section>
  );
}

/** A situation played whole. It keeps its place in the book: what follows is the next one of the same page. */
export function CasePage() {
  const { id = "" } = useParams();
  const [params] = useSearchParams();
  const { hasCase } = useHelpScope();
  const page = useBook().at({ type: "case", id });
  const navigate = useNavigate();
  const openArticle = useArticle();
  const c = hasCase(id) ? caseOf(id)! : undefined;
  useRead(c?.id);
  // figures of a search, kept in the address: "?total=240000"
  const from = useMemo(() => Object.fromEntries((c?.inputs ?? []).flatMap((i) => { const n = Number(params.get(i.key)); return params.has(i.key) && Number.isFinite(n) ? [[i.key, Math.max(0, Math.round(n))]] : []; })), [c, params]);
  if (!c) return <Missing />;
  const following = page?.cases[page.cases.indexOf(id) + 1];
  return (
    <HelpShell chapter={page?.chapter.id} page={page?.article}>
      <article>
        {page && <Crumb page={page} inside />}
        <h2 className="mb-3 mt-1 text-[30px] font-semibold leading-tight tracking-[-0.035em]">« {c.title} »</h2>
        <CaseView key={c.id} case={c} from={from} onCase={(x) => navigate(`/help/cas/${x}`)} onArticle={openArticle} />
        <NotesHere className="mt-8" place={`case:${c.id}`} about={c.title} />
        {page && <Turn at={pageUrl(page.article)} back={{ to: pageUrl(page.article), title: article(page.article)!.title }} next={following ? { to: `/help/cas/${following}`, title: caseOf(following)!.title } : undefined} />}
      </article>
    </HelpShell>
  );
}

/** What a refusal means, at its own address: links of before, and "Ouvrir en grand" of the panel. */
export function MessagePage() {
  const { id = "" } = useParams();
  const page = useBook().at({ type: "message", id });
  const openArticle = useArticle();
  const m = MESSAGES.find((x) => x.id === id);
  if (!m) return <Missing />;
  return (
    <HelpShell chapter={page?.chapter.id} page={page?.article}>
      {page && <Crumb page={page} inside />}
      <h2 className="mb-4 mt-1 text-[24px] font-semibold leading-tight tracking-[-0.03em]">{m.title}</h2>
      <Explanation help={m} onArticle={openArticle} className="text-[15px]" />
      <div className="mt-10"><StillStuck /></div>
    </HelpShell>
  );
}
export function AssistantPage() {
  const { id = "" } = useParams();
  const page = useBook().at({ type: "assistant", id });
  const openArticle = useArticle();
  const s = assistant(id);
  if (!s) return <Missing />;
  return (
    <HelpShell chapter={page?.chapter.id} page={page?.article}>
      {page && <Crumb page={page} inside />}
      <h2 className="mb-4 mt-1 text-[24px] font-semibold leading-tight tracking-[-0.03em]">{s.title}</h2>
      <AssistantBox key={id} assistant={s} onArticle={openArticle} />
    </HelpShell>
  );
}

/* ─────────── pieces of a page ─────────── */

const useArticle = () => { const navigate = useNavigate(); return (id: string) => void navigate(pageUrl(id)); };
/** The cover takes the reading up again after the last page opened. */
function useRead(id: string | undefined) {
  const { isDone, setDone } = useHelpState();
  useEffect(() => { if (id) { if (isDone(id)) setDone(id, false); setDone(id); } }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
}

function Crumb({ page, inside }: { page: Page; inside?: boolean }) {
  const link = "hover:text-fg hover:underline";
  return <p className="text-[13px] text-fg-muted"><Link to={chapterUrl(page.chapter.id)} className={link}>{page.chapter.n}. {page.chapter.label}</Link>{inside && <><span aria-hidden className="mx-1.5 text-fg-subtle">/</span><Link to={pageUrl(page.article)} className={link}>{article(page.article)!.title}</Link></>}</p>;
}

/** The foot of the page: the one before, the one after. */
function Turn({ at, back, next }: { at: string; back?: { to: string; title: string }; next?: { to: string; title: string } }) {
  const { order } = useBook();
  const i = order.findIndex((p) => p.to === at);
  const before = back ?? order[i - 1], after = next ?? order[i + 1];
  const side = (p: { to: string; title: string }, label: ReactNode, right?: boolean) => (
    <Link to={p.to} className={cn("group min-w-0 rounded-lg border border-border bg-panel px-4 py-3 shadow-soft transition-colors hover:border-border-strong hover:bg-hover", right && "text-right")}>
      <span className={cn("flex items-center gap-1.5 text-[12px] text-fg-muted", right && "justify-end")}>{label}</span><span className="mt-0.5 block text-[14px] font-medium leading-snug">{p.title}</span>
    </Link>
  );
  return (
    <>
      <nav aria-label="Tourner la page" className="mt-12 grid grid-cols-2 gap-4">
        {before ? side(before, <><ArrowLeft size={12} />{back ? "Retour" : "Avant"}</>) : <span />}
        {after && side(after, <>Suite<ArrowRight size={12} /></>, true)}
      </nav>
      <div className="mt-6"><StillStuck /></div>
    </>
  );
}

const Missing = () => <HelpShell><EmptyState title="Page introuvable">Elle n'est plus dans le manuel, ou son module n'est pas activé. <Link to="/help" className="font-medium text-fg underline underline-offset-[3px]">Revenir au début</Link></EmptyState></HelpShell>;
