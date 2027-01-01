import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import type { RadarView } from "@app/shared";
import { ArrowRight, ChevronDown, Lock, Play, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Kbd } from "@/components/ui/kbd";
import { EmptyState } from "@/components/ui/misc";
import { useAuth } from "@/lib/auth";
import { useHotkey } from "@/lib/hotkeys";
import { api } from "@/lib/api";
import { cn, todayISO, useDebounced } from "@/lib/utils";
import { RADAR } from "@/modules/home/signals";
import { Answer } from "./ask";
import { AssistantBox } from "./assistant";
import { Blocks, headingId } from "./blocks";
import { SetupChecklist, Tick } from "./checklist";
import { caseForSignal, caseOf } from "./cases/content";
import { article } from "./content";
import { ASSISTANTS, assistant } from "./content/assistants";
import { APP_VERSION, CHANGELOG } from "./content/changelog";
import { MESSAGES } from "./content/messages";
import { RIGHTS } from "./content/rights";
import { DEMOS, DemoPlayer } from "./demo";
import { Explanation } from "./explain";
import { LABS } from "./labs";
import { NotesHere } from "./notes";
import { hitUrl } from "./results";
import { RichText } from "./rich";
import { useHelpScope } from "./scope";
import { plain, searchHelp } from "./search";
import { HelpShell, SectionTitle } from "./shell";
import { useHelpState } from "./state";
import { StillStuck } from "./support";
import { DemoThumb } from "./thumb";
import { TOPICS, type ChangeKind, type DemoId, type LabId, type TopicId } from "./types";

/** One of each kind: a situation with its amount, the company's own figures, a gesture. */
const EXAMPLES = ["facture STEG 240 DT", "qui me doit de l'argent", "un client ne paie pas", "faire un avoir"];

/** Situations everyone meets, for who doesn't know what to ask. */
const FREQUENT = ["facture-steg", "client-ne-paie-pas", "cheque-impaye", "recu-sans-facture", "declaration-en-retard", "manque-de-tresorerie", "marchandise-cassee", "facture-oubliee"];

/* ─────────── home ─────────── */

/** What is going on in this company first (the alerts of the day), then what happens to everyone. */
function Happening() {
  const { hasCase } = useHelpScope();
  const { data } = useQuery({ queryKey: [RADAR, "help"], queryFn: () => api.get<RadarView>(RADAR), staleTime: 60_000 });
  const now = (data?.signals ?? []).flatMap((s) => {
    const c = s.level === "ok" ? undefined : caseForSignal(s, todayISO());
    return c && hasCase(c.id) ? [{ id: c.id, title: c.title, why: s.title }] : [];
  }).filter((x, i, all) => all.findIndex((y) => y.id === x.id) === i).slice(0, 4);
  const rows = [...now, ...FREQUENT.filter((id) => hasCase(id) && !now.some((n) => n.id === id)).map((id) => ({ id, title: caseOf(id)!.title, why: "" }))].slice(0, 8);
  return (
    <section className="mb-12">
      <SectionTitle note="Joué du début à la fin avec vos montants : quoi faire, et ce que cela change." action={<Link to="/help/cas" className="flex shrink-0 items-center gap-1 text-[13px] font-medium hover:underline">Toutes les situations<ArrowRight size={13} /></Link>}>Que faire quand…</SectionTitle>
      <div className="grid gap-x-10 sm:grid-cols-2">
        {rows.map((r) => (
          <Link key={r.id} to={`/help/cas/${r.id}`} className="group flex items-center justify-between gap-3 border-b border-border/70 py-2.5 text-[13.5px] font-medium hover:border-border-strong">
            <span>{r.title}{r.why && <span className="block text-[12px] font-normal text-fg-muted">En ce moment : {r.why}</span>}</span>
            <ArrowRight size={14} className="shrink-0 text-fg-subtle transition-transform group-hover:translate-x-0.5" />
          </Link>
        ))}
      </div>
    </section>
  );
}


export function HelpHome() {
  const navigate = useNavigate();
  const { inScope, topics, articles, hasTopic, hasCase } = useHelpScope();
  const { isDone, hasNews } = useHelpState();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState(params.get("q") ?? "");
  // a link to a question, from the palette for example
  const linked = params.get("q") ?? "";
  useEffect(() => setQ((now) => (linked && linked !== now ? linked : now)), [linked]);
  const asked = useDebounced(q.trim(), 250);
  const input = useRef<HTMLInputElement>(null);
  useHotkey("/", () => input.current?.focus());
  const search = (v: string) => {
    setQ(v);
    setParams(v ? { q: v } : {}, { replace: true });
  };
  const questions = ASSISTANTS.filter((a) => !a.module || hasTopic(a.module as TopicId));
  const latest = CHANGELOG[0];

  return (
    <HelpShell wide>
      <div className="mx-auto mb-10 max-w-[640px] pt-2">
        <h1 className="text-center text-[24px] font-semibold tracking-[-0.03em]">Que se passe-t-il ?</h1>
        <div className="relative mt-4">
          <Search size={17} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-fg-subtle" />
          <input ref={input} autoFocus value={q} onChange={(e) => search(e.target.value)} aria-label="Votre question" placeholder="Posez une question, racontez ce qui vous arrive, ou collez un message"
            onKeyDown={(e) => {
              if (e.key === "Escape" && q) {
                e.stopPropagation();
                search("");
              }
            }}
            className="h-11 w-full rounded-xl border border-border-strong bg-panel pl-10 pr-10 text-[15px] shadow-soft outline-none focus:border-fg" />
          <Kbd className="absolute right-3 top-1/2 -translate-y-1/2">/</Kbd>
        </div>
        {!q && (
          <p className="mt-2.5 text-center text-[12.5px] text-fg-subtle">
            Par exemple : {EXAMPLES.map((e, i) => <span key={e}>{i > 0 && " · "}<button type="button" onClick={() => { search(e); input.current?.focus(); }} className="text-fg-muted underline decoration-border-strong underline-offset-[3px] hover:text-fg">{e}</button></span>)}
          </p>
        )}
      </div>

      {q.trim() ? (
        <div className="mx-auto max-w-[920px]">
          {asked && <Answer q={asked} onHit={(h) => navigate(hitUrl(h))} onCase={(id) => navigate(`/help/cas/${id}`)} onArticle={(id) => navigate(`/help/a/${id}`)} />}
        </div>
      ) : (
        <>
          <SetupChecklist />
          <Happening />
          <div className="grid gap-10 lg:grid-cols-[1.5fr_1fr]">
            <JobPath />
            <div className="flex flex-col gap-8">
              {questions.length > 0 && (
                <section>
                  <SectionTitle note="Quelques questions, puis la marche à suivre.">Un problème ?</SectionTitle>
                  <div className="flex flex-col gap-1.5">
                    {questions.map((a) => (
                      <Link key={a.id} to={`/help/q/${a.id}`} className="group flex items-center justify-between gap-3 rounded-lg border border-border bg-panel px-3.5 py-2.5 text-[13.5px] font-medium shadow-soft transition-colors hover:border-border-strong hover:bg-hover">
                        {a.title}<ArrowRight size={14} className="shrink-0 text-fg-subtle transition-transform group-hover:translate-x-0.5" />
                      </Link>
                    ))}
                  </div>
                </section>
              )}
              <section>
                <SectionTitle>{hasNews ? "Du nouveau dans l'application" : `Version ${latest.version}`}</SectionTitle>
                <p className="text-[13.5px] leading-relaxed text-fg-muted">{latest.summary}</p>
                <Link to="/help/nouveautes" className="mt-2 inline-flex items-center gap-1 text-[13px] font-medium hover:underline">Voir ce qui a changé<ArrowRight size={13} /></Link>
              </section>
            </div>
          </div>

          <section className="mt-12">
            <SectionTitle note="Une copie de l'écran, des données fictives. Vous pouvez vous tromper."
              action={<Link to="/help/exemples" className="flex shrink-0 items-center gap-1 text-[13px] font-medium hover:underline">Tout voir<ArrowRight size={13} /></Link>}>S'entraîner sans risque</SectionTitle>
            <DemoGrid ids={(["facture", "cheque", "inventaire"] as DemoId[]).filter((id) => inScope(article(DEMOS[id].end.article)!))} />
          </section>

          <section className="mt-12">
            <SectionTitle>Tout le manuel</SectionTitle>
            <div className="gap-x-10 [column-width:280px]">
              {topics.map((t) => (
                <div key={t.id} className="mb-7 break-inside-avoid">
                  <h3 className="mb-1.5 border-b border-border pb-1.5 text-[13px] font-semibold">{t.label}</h3>
                  <ul>
                    {articles.filter((a) => a.topic === t.id).map((a) => (
                      <li key={a.id}><Link to={`/help/a/${a.id}`} className={cn("block py-1 text-[13.5px] hover:underline", isDone(a.id) ? "text-fg-muted" : "text-fg")}>{a.title}</Link></li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </section>
          <StillStuck />
        </>
      )}
    </HelpShell>
  );
}

/** What to learn first, for the user's job. */
function JobPath() {
  const { paths, guess } = useHelpScope();
  const { path, setPath, isDone } = useHelpState();
  const current = paths.find((p) => p.id === path) ?? paths.find((p) => p.id === guess) ?? paths[0];
  if (!current) return null;
  const done = current.articles.filter(isDone).length;
  const next = current.articles.find((id) => !isDone(id));
  return (
    <section>
      <SectionTitle note={`${current.summary}. ${done} sur ${current.articles.length} terminés.`}>L'essentiel pour votre métier</SectionTitle>
      <div className="mb-3 flex flex-wrap gap-1" role="tablist" aria-label="Votre métier">
        {paths.map((p) => (
          <button key={p.id} type="button" role="tab" aria-selected={p === current} onClick={() => setPath(p.id)}
            className={cn("h-7 rounded-md px-2.5 text-[12.5px] font-medium transition-colors", p === current ? "bg-accent text-accent-fg" : "text-fg-muted hover:bg-hover hover:text-fg")}>{p.label}</button>
        ))}
      </div>
      <ol className="overflow-hidden rounded-xl border border-border bg-panel shadow-soft">
        {current.articles.map((id, i) => {
          const a = article(id)!;
          return (
            <li key={id} className="border-b border-border/70 last:border-0">
              <Link to={`/help/a/${id}`} className="flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-hover">
                <Tick done={isDone(id)} n={i + 1} />
                <span className={cn("min-w-0 flex-1 truncate text-[13.5px]", isDone(id) ? "text-fg-muted" : "font-medium")}>{a.title}</span>
                {id === next && <span className="shrink-0 text-[12px] font-medium text-fg-muted">{done ? "Continuer" : "Commencer ici"}</span>}
                {a.blocks.some((b) => b.t === "demo") && <Play size={12} className="shrink-0 text-fg-subtle" aria-label="avec un exemple à jouer" />}
              </Link>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function DemoGrid({ ids }: { ids: DemoId[] }) {
  const [open, setOpen] = useState<DemoId | null>(null);
  const { isDone } = useHelpState();
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {ids.map((id) => (
          <button key={id} type="button" onClick={() => setOpen(id)} className="group overflow-hidden rounded-xl border border-border bg-panel text-left shadow-soft transition-[border-color,box-shadow] hover:border-border-strong hover:shadow-pop">
            <div className="relative border-b border-border">
              <DemoThumb id={id} at={Math.min(2, DEMOS[id].steps.length - 1)} />
              <span className="absolute inset-0 flex items-center justify-center bg-bg/30 transition-colors group-hover:bg-bg/10">
                <span className="flex size-10 items-center justify-center rounded-full bg-accent text-accent-fg shadow-pop transition-transform group-hover:scale-105"><Play size={15} className="ml-0.5" fill="currentColor" /></span>
              </span>
            </div>
            <div className="flex items-start gap-2 px-3.5 py-3">
              <div className="min-w-0 flex-1"><div className="text-[13.5px] font-medium">{DEMOS[id].title}</div><div className="mt-0.5 text-[12.5px] leading-snug text-fg-muted">{DEMOS[id].steps.length} étapes</div></div>
              {isDone(`demo:${id}`) && <Tick done />}
            </div>
          </button>
        ))}
      </div>
      <Dialog open={!!open} onOpenChange={(v) => !v && setOpen(null)} title={open ? DEMOS[open].title : ""} className="top-[5vh] max-h-[90vh] w-[min(980px,calc(100vw-32px))]">
        {open && <DemoPlayer demo={DEMOS[open]} onLeave={() => setOpen(null)} />}
      </Dialog>
    </>
  );
}

/* ─────────── one article ─────────── */

export function ArticlePage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { can } = useAuth();
  const { inScope, paths, guess } = useHelpScope();
  const { isDone, setDone, path } = useHelpState();
  const a = article(id);
  if (!a || !inScope(a)) return <HelpShell><EmptyState title="Page introuvable" action={<Button onClick={() => navigate("/help")}>Retour au manuel</Button>}>Cette page n'est pas dans le manuel.</EmptyState></HelpShell>;
  const go = (x: string) => navigate(`/help/a/${x}`);
  const headings = a.blocks.flatMap((b) => (b.t === "h" ? [b.x] : []));
  const job = paths.find((p) => p.id === (path ?? guess));
  const at = job?.articles.indexOf(a.id) ?? -1;
  const next = at >= 0 ? article(job!.articles[at + 1]) : undefined;
  const allowed = !a.right || can(a.right);
  const done = isDone(a.id);
  return (
    <HelpShell wide>
      <div className="grid gap-12 lg:grid-cols-[minmax(0,1fr)_220px]">
        <article className="min-w-0 max-w-[740px]">
          <nav className="text-[12.5px] text-fg-muted" aria-label="Fil d'Ariane"><Link to="/help" className="hover:underline">Manuel</Link> / {TOPICS.find((t) => t.id === a.topic)!.label}</nav>
          <h1 className="mt-2 text-[26px] font-semibold leading-tight tracking-[-0.03em]">{a.title}</h1>
          <p className="mt-2 text-[15px] leading-relaxed text-fg-muted"><RichText>{a.summary}</RichText></p>
          {!allowed ? (
            <p className="mt-4 flex items-start gap-2 rounded-lg bg-subtle px-3.5 py-2.5 text-[13px]"><Lock size={14} className="mt-0.5 shrink-0 text-fg-muted" /><span>Votre rôle ne le permet pas. Pour le faire vous-même, demandez à un administrateur le droit « {RIGHTS[a.right!]} ».</span></p>
          ) : a.open && (
            <Link to={a.open.to} className="mt-4 inline-flex h-8 items-center gap-2 rounded-md border border-border bg-panel px-3 font-medium shadow-soft hover:bg-hover">{a.open.label}<ArrowRight size={13} className="text-fg-subtle" /></Link>
          )}
          <div className="mt-7"><Blocks blocks={a.blocks} onArticle={go} /></div>

          <div className="mt-10 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5">
            <label className="flex cursor-pointer items-center gap-2 text-[13.5px]"><input type="checkbox" checked={done} onChange={(e) => setDone(a.id, e.target.checked)} className="size-4 accent-[var(--accent)]" />J'ai compris</label>
            {next && <Button variant="primary" onClick={() => { setDone(a.id); go(next.id); }}>Suite : {next.title}<ArrowRight size={13} /></Button>}
          </div>
          <NotesHere className="mt-6" place={`article:${a.id}`} about={a.title} />
          <div className="mt-6"><StillStuck /></div>
        </article>
        <aside className="hidden lg:block">
          <div className="sticky top-0 flex flex-col gap-6 text-[13px]">
            {headings.length > 1 && (
              <nav aria-label="Sur cette page"><h2 className="mb-1.5 text-[12px] font-medium text-fg-muted">Sur cette page</h2>
                <ul className="border-l border-border">{headings.map((h) => <li key={h}><button type="button" onClick={() => document.getElementById(headingId(h))?.scrollIntoView({ behavior: "smooth", block: "start" })} className="block w-full py-1 pl-3 text-left leading-snug text-fg-muted hover:text-fg">{h}</button></li>)}</ul>
              </nav>
            )}
            {!!a.related?.length && (
              <nav aria-label="Voir aussi"><h2 className="mb-1.5 text-[12px] font-medium text-fg-muted">Voir aussi</h2>
                <ul className="flex flex-col gap-1.5">{a.related.map(article).filter((x) => x && inScope(x)).map((x) => <li key={x!.id}><Link to={`/help/a/${x!.id}`} className="leading-snug hover:underline">{x!.title}</Link></li>)}</ul>
              </nav>
            )}
          </div>
        </aside>
      </div>
    </HelpShell>
  );
}

export function AssistantPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const a = assistant(id ?? "");
  return (
    <HelpShell>
      {a ? (
        <>
          <nav className="text-[12.5px] text-fg-muted"><Link to="/help" className="hover:underline">Manuel</Link> / Un problème ?</nav>
          <h1 className="mb-1 mt-2 text-[24px] font-semibold tracking-[-0.03em]">{a.title}</h1>
          <p className="mb-6 text-[14px] text-fg-muted">{a.summary}</p>
          <AssistantBox assistant={a} onArticle={(x) => navigate(`/help/a/${x}`)} />
          <div className="mt-8"><StillStuck /></div>
        </>
      ) : <EmptyState title="Page introuvable">Cette page n'est pas dans le manuel.</EmptyState>}
    </HelpShell>
  );
}

/* ─────────── practice ─────────── */

export function PracticePage() {
  const { inScope } = useHelpScope();
  const demos = (Object.keys(DEMOS) as DemoId[]).filter((id) => inScope(article(DEMOS[id].end.article)!));
  const labs = (Object.keys(LABS) as LabId[]).filter((id) => inScope(article(LABS[id].article)!));
  return (
    <HelpShell wide>
      <SectionTitle note="Regardez d'abord, puis refaites les gestes vous-même. Rien n'est enregistré.">Exemples à jouer</SectionTitle>
      <DemoGrid ids={demos} />
      <div className="mt-12"><SectionTitle note="Changez les chiffres : les calculs sont ceux de l'application.">Comprendre les calculs</SectionTitle></div>
      <div className="flex max-w-[780px] flex-col gap-5">
        {labs.map((id) => {
          const { Component, article: a } = LABS[id];
          return <div key={id}><Component /><Link to={`/help/a/${a}`} className="mt-1.5 inline-flex items-center gap-1 px-1 text-[12.5px] text-fg-muted hover:text-fg hover:underline">{article(a)!.title}<ArrowRight size={12} /></Link></div>;
        })}
      </div>
    </HelpShell>
  );
}

/* ─────────── messages ─────────── */

export function MessagesPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [q, setQ] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useHotkey("/", () => input.current?.focus());
  const list = useMemo(() => (q.trim() ? searchHelp(q, 60).flatMap((h) => (h.type === "message" ? [h.message] : [])) : [...MESSAGES].sort((a, b) => a.title.localeCompare(b.title, "fr"))), [q]);
  useEffect(() => {
    if (id) document.getElementById(`m-${id}`)?.scrollIntoView({ block: "center" });
  }, [id]);
  return (
    <HelpShell>
      <SectionTitle note="Pourquoi l'application refuse ou prévient, et ce qu'il faut faire.">Messages expliqués</SectionTitle>
      <div className="relative mb-4">
        <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-fg-subtle" />
        <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} aria-label="Chercher un message" placeholder="Collez le message, ou tapez un mot qu'il contient" className="h-9 w-full rounded-lg border border-border bg-panel pl-9 pr-3 text-[13.5px] shadow-soft outline-none focus:border-fg" />
      </div>
      {list.length ? (
        <div className="divide-y divide-border rounded-xl border border-border bg-panel shadow-soft">
          {list.map((m, i) => {
            const open = m.id === id || (!!q.trim() && i === 0);
            return (
              <details key={`${m.id}${open}`} id={`m-${m.id}`} open={open} className="group">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-2.5 text-[13.5px] font-medium hover:bg-hover [&::-webkit-details-marker]:hidden">{m.title}<ChevronDown size={14} className="shrink-0 text-fg-subtle transition-transform group-open:rotate-180" /></summary>
                <div className="px-4 pb-4 pt-1">
                  <Explanation help={m} onArticle={(a) => navigate(`/help/a/${a}`)} className="text-[13.5px]" />
                  {article(m.article) && <Link to={`/help/a/${m.article}`} className="mt-3 inline-flex items-center gap-1 text-[13px] font-medium hover:underline">{article(m.article)!.title}<ArrowRight size={13} /></Link>}
                </div>
              </details>
            );
          })}
        </div>
      ) : <EmptyState title="Message inconnu">Essayez avec un seul mot du message.</EmptyState>}
      <div className="mt-8"><StillStuck /></div>
    </HelpShell>
  );
}

/* ─────────── what changed ─────────── */

const KIND: Record<ChangeKind, string> = { new: "Nouveau", better: "Mieux", fixed: "Corrigé" };
const longDate = (d: string) => new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric" }).format(new Date(`${d}T00:00:00`));

export function NewsPage() {
  const { hasTopic, topics, inScope } = useHelpScope();
  const { seenVersion, markSeen } = useHelpState();
  const [topic, setTopic] = useState<TopicId | "">("");
  // what was new when the page opened stays marked while it is read
  const [before] = useState(seenVersion);
  useEffect(() => void markSeen(), []); // eslint-disable-line react-hooks/exhaustive-deps
  const seenAt = CHANGELOG.findIndex((r) => r.version === before);
  const isNew = (i: number) => (seenAt < 0 ? i === 0 : i < seenAt);
  const used = topics.filter((t) => CHANGELOG.some((r) => r.changes.some((c) => c.topic === t.id)));
  return (
    <HelpShell>
      <SectionTitle note={`Vous utilisez la version ${APP_VERSION}.`}>Ce qui a changé</SectionTitle>
      <div className="mb-8 flex flex-wrap gap-1" role="group" aria-label="Filtrer par sujet">
        {[{ id: "" as const, label: "Tout" }, ...used].map((t) => (
          <button key={t.id} type="button" aria-pressed={topic === t.id} onClick={() => setTopic(t.id)} className={cn("h-7 rounded-md px-2.5 text-[12.5px] font-medium transition-colors", topic === t.id ? "bg-accent text-accent-fg" : "text-fg-muted hover:bg-hover hover:text-fg")}>{t.label}</button>
        ))}
      </div>
      <div className="flex flex-col gap-10">
        {CHANGELOG.map((r, i) => {
          const changes = r.changes.filter((c) => hasTopic(c.topic) && (!topic || c.topic === topic));
          if (!changes.length) return null;
          return (
            <section key={r.version} aria-labelledby={`v${r.version}`}>
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <h3 id={`v${r.version}`} className="text-[18px] font-semibold tracking-[-0.02em]">{r.title}</h3>
                {isNew(i) && <span className="rounded-[5px] bg-promo/10 px-1.5 py-px text-[11.5px] font-medium text-promo">Nouveau pour vous</span>}
                <span className="ml-auto text-[12.5px] text-fg-muted tnum">{r.version} · {longDate(r.date)}</span>
              </div>
              <p className="mt-1 text-[13.5px] text-fg-muted">{r.summary}</p>
              <ul className="mt-3 border-t border-border">
                {(["new", "better", "fixed"] as const).flatMap((k) => changes.filter((c) => c.kind === k)).map((c) => (
                  <li key={c.text} className="flex gap-4 border-b border-border/70 py-2.5 text-[13.5px] leading-relaxed">
                    <span className={cn("w-[62px] shrink-0 pt-px text-[12px] font-medium", c.kind === "new" ? "text-promo" : c.kind === "better" ? "text-ok" : "text-fg-muted")}>{KIND[c.kind]}</span>
                    <span className="min-w-0 flex-1"><RichText>{c.text}</RichText></span>
                    {article(c.article) && inScope(article(c.article)!) && <Link to={`/help/a/${c.article}`} aria-label={`Comment faire : ${plain(article(c.article)!.title)}`} className="shrink-0 self-start text-[12.5px] font-medium text-fg-muted hover:text-fg hover:underline">Voir comment</Link>}
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </HelpShell>
  );
}
