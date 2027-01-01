import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowUp, CornerDownRight, Play } from "lucide-react";
import { followUp, formatAmount, parseQuestion, type RadarView } from "@app/shared";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/misc";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useHotkey } from "@/lib/hotkeys";
import { cn, todayISO } from "@/lib/utils";
import { RADAR } from "@/modules/home/signals";
import { Answer } from "./ask";
import { caseForSignal, caseOf } from "./cases/content";
import type { Case, CaseValues } from "./cases/types";
import { SetupChecklist } from "./checklist";
import { article } from "./content";
import { DEMOS, DemoPlayer } from "./demo";
import { Chip, distinct, toView, viewTitle, viewUrl, type View } from "./results";
import { RichText } from "./rich";
import { useHelpScope } from "./scope";
import { plain, searchHelp, valuesFrom } from "./search";
import { HelpShell } from "./shell";
import { useHelpState } from "./state";
import { StillStuck } from "./support";
import { DemoThumb } from "./thumb";
import { Shown } from "./views";
import type { Article, DemoId } from "./types";

/* ─────────── the conversation: each answer has its address, this remembers the way ─────────── */

interface Step { url: string; label: string }
const KEEP = 12;
/** For the time of the session, per user: coming back to the help finds it where it was. */
function useTrail() {
  const { me } = useAuth();
  const key = `help-trail:${me?.user.id ?? 0}`;
  const [steps, setSteps] = useState<Step[]>(() => { try { return JSON.parse(sessionStorage.getItem(key) ?? "[]"); } catch { return []; } });
  const save = (next: Step[]) => {
    setSteps(next);
    try { sessionStorage.setItem(key, JSON.stringify(next.slice(-KEEP))); } catch { /* kept until the page is closed */ }
  };
  return { steps, save };
}

const KIND: Record<string, View["type"]> = { a: "article", cas: "case", messages: "message", q: "assistant" };
const askUrl = (q: string) => `/help?q=${encodeURIComponent(q)}`;
const figures = (c: Case, v: CaseValues) => new URLSearchParams((c.inputs ?? []).filter((i) => v[i.key] !== i.value).map((i) => [i.key, String(v[i.key])])).toString();

export function HelpPage() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const { inScope, hasCase } = useHelpScope();
  const { steps, save } = useTrail();
  const [, , part, id] = pathname.split("/");
  const q = (params.get("q") ?? "").trim();
  const view = useMemo((): View | null => (KIND[part] && id ? { type: KIND[part], id } : null), [part, id]);
  const c = view?.type === "case" ? caseOf(view.id) : undefined;
  // figures of a question, kept in the address: "?total=240000"
  const from = useMemo(() => Object.fromEntries((c?.inputs ?? []).flatMap((i) => { const n = Number(params.get(i.key)); return params.has(i.key) && Number.isFinite(n) ? [[i.key, Math.max(0, Math.round(n))]] : []; })), [c, params]);
  const known = !view || (!!viewTitle(view) && (view.type !== "article" || inScope(article(view.id)!)) && (view.type !== "case" || hasCase(view.id)));

  const url = `${pathname}${params.size ? `?${params}` : ""}`;
  const home = !view && !q;
  const amount = c?.inputs?.find((i) => i.fill === "amount" && from[i.key] != null);
  const label = view ? `${viewTitle(view)}${amount ? `, ${formatAmount(from[amount.key])} DT` : ""}` : q;
  const at = steps.findIndex((s) => s.url === url);
  useEffect(() => {
    if (!home && known && at < 0) save([...steps, { url, label }]);
  }, [url]); // eslint-disable-line react-hooks/exhaustive-deps

  const ask = (text: string) => {
    const t = text.trim();
    if (!t) return;
    if (home) save([]); // a new subject
    // "et avec 500 DT ?" on a situation opened by its title: the same one, with that amount
    if (c) {
      const next = followUp(c.title, t, todayISO()) ? valuesFrom(c, parseQuestion(t, todayISO())) : null;
      const set = next && figures(c, next);
      if (set) return void navigate(`/help/cas/${c.id}?${set}`);
    }
    void navigate(askUrl((q && followUp(q, t, todayISO())) || t));
  };
  const open = (v: View) => { if (home) save([]); void navigate(viewUrl(v)); };

  if (home) return <Home ask={ask} open={open} last={steps[steps.length - 1]} />;
  const before = (at < 0 ? steps : steps.slice(0, at)).slice(-4);
  return (
    <HelpShell foot={<Composer docked onAsk={ask} onOpen={open} />}>
      {before.length > 0 && (
        <ol aria-label="Vos questions d'avant" className="mb-8 flex flex-col gap-0.5">
          {before.map((s) => <li key={s.url}><button type="button" onClick={() => navigate(s.url)} className="-ml-2 flex max-w-full items-center gap-2 rounded-md px-2 py-1 text-left text-[13px] text-fg-subtle hover:bg-hover hover:text-fg"><CornerDownRight size={13} className="shrink-0" /><span className="truncate">{s.label}</span></button></li>)}
        </ol>
      )}
      <div className="animate-in">
        {view ? (known ? <Shown view={view} from={from} open={open} /> : <EmptyState title="Réponse introuvable">Elle n'est plus dans l'aide, ou son module n'est pas activé. Posez votre question ci-dessous.</EmptyState>) : (
          <>
            <p className="mb-7 ml-auto w-fit max-w-[80%] rounded-2xl rounded-br-md bg-subtle px-4 py-2.5 text-[15px]">{q}</p>
            <Answer key={q} q={q} open={open} />
          </>
        )}
      </div>
      <div className="mt-8"><StillStuck /></div>
    </HelpShell>
  );
}

/** The only field of the help. It proposes while one types; Enter asks. */
function Composer({ docked, onAsk, onOpen }: { docked?: boolean; onAsk: (q: string) => void; onOpen: (v: View) => void }) {
  const { hitInScope } = useHelpScope();
  const [q, setQ] = useState("");
  const [active, setActive] = useState(-1);
  const [shut, setShut] = useState(false);
  const own = useRef<HTMLInputElement>(null);
  useHotkey("/", () => own.current?.focus());
  const ideas = useMemo(() => (q.trim().length > 1 ? distinct(searchHelp(q, 12).filter(hitInScope).map(toView)).slice(0, 5) : []), [q, hitInScope]);
  const shown = !shut && ideas.length > 0;
  const send = () => {
    const pick = ideas[active];
    if (pick && shown) onOpen(pick);
    else onAsk(q);
    setQ("");
    setActive(-1);
  };
  return (
    <form className="relative" onSubmit={(e) => { e.preventDefault(); send(); }} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setShut(true); }}>
      <input ref={own} autoFocus value={q} maxLength={300} aria-label="Votre question" autoComplete="off" role="combobox" aria-expanded={shown} aria-controls="help-ideas" aria-activedescendant={shown && active >= 0 ? `help-idea-${active}` : undefined}
        placeholder={docked ? "Et ensuite ? Par exemple « et avec 500 DT »" : "Racontez ce qui vous arrive, ou posez une question"}
        onFocus={() => setShut(false)}
        onChange={(e) => { setQ(e.target.value); setActive(-1); setShut(false); }}
        onKeyDown={(e) => {
          if (shown && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            // docked, the list is above the field: up goes away from it
            const step = (e.key === "ArrowDown") === !docked ? 1 : -1;
            setActive((a) => Math.max(-1, Math.min(ideas.length - 1, a + step)));
          } else if (e.key === "Escape" && q) { e.stopPropagation(); setQ(""); }
        }}
        className={cn("w-full border border-border-strong bg-panel pl-5 pr-14 shadow-soft outline-none focus:border-fg", docked ? "h-12 rounded-2xl text-[14.5px]" : "h-[60px] rounded-[20px] text-[17px]")} />
      <button type="submit" aria-label="Demander" title="Demander" disabled={!q.trim()} className={cn("absolute right-2.5 flex items-center justify-center rounded-full bg-accent text-accent-fg transition-opacity disabled:opacity-25", docked ? "top-2 size-8" : "top-3 size-9")}><ArrowUp size={17} /></button>
      {shown && (
        <ul id="help-ideas" role="listbox" aria-label="Propositions" className={cn("absolute inset-x-0 z-20 flex overflow-hidden rounded-2xl border border-border bg-panel p-1.5 shadow-pop", docked ? "bottom-[calc(100%+8px)] flex-col-reverse" : "top-[calc(100%+8px)] flex-col")}>
          {ideas.map((v, i) => (
            <li key={viewUrl(v)} id={`help-idea-${i}`} role="option" aria-selected={i === active} tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onClick={() => { onOpen(v); setQ(""); }} onMouseMove={() => setActive(i)}
              className={cn("cursor-pointer truncate rounded-xl px-3.5 py-2 text-[14px]", i === active && "bg-hover")}>{viewTitle(v)}</li>
          ))}
        </ul>
      )}
    </form>
  );
}

/* ─────────── before the first question ─────────── */

/** One of each: a situation with its amount, the company's own figures, a gesture. */
const EXAMPLES = ["facture STEG 240 DT", "qui me doit de l'argent", "ventes du mois dernier", "faire un avoir"];

function Home({ ask, open, last }: { ask: (q: string) => void; open: (v: View) => void; last?: Step }) {
  const navigate = useNavigate();
  const { hasCase } = useHelpScope();
  const { data, isLoading } = useQuery({ queryKey: [RADAR, "help"], queryFn: () => api.get<RadarView>(RADAR), staleTime: 60_000 });
  const now = (data?.signals ?? []).flatMap((s) => {
    const c = s.level === "ok" ? undefined : caseForSignal(s, todayISO());
    return c && hasCase(c.id) ? [{ c, s }] : [];
  }).filter((x, i, all) => all.findIndex((y) => y.c.id === x.c.id) === i).slice(0, 3);
  return (
    <HelpShell width="max-w-[1040px]">
      <div className="mx-auto max-w-[680px] pb-12 pt-10">
        <h2 className="mb-5 text-center text-[30px] font-semibold tracking-[-0.035em]">Que se passe-t-il ?</h2>
        <Composer onAsk={ask} onOpen={open} />
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          {EXAMPLES.map((e) => <Chip key={e} narrow onClick={() => ask(e)}>{e}</Chip>)}
        </div>
        {last && <button type="button" onClick={() => navigate(last.url)} className="mx-auto mt-4 flex max-w-full items-center gap-1.5 text-[12.5px] text-fg-subtle hover:text-fg"><CornerDownRight size={13} className="shrink-0" /><span className="truncate">Reprendre : {last.label}</span></button>}
      </div>
      <SetupChecklist />
      {now.length > 0 && (
        <section aria-label="En ce moment chez vous" className="mb-4 grid gap-4 sm:grid-cols-3">
          {now.map(({ c, s }) => (
            <button key={c.id} type="button" onClick={() => open({ type: "case", id: c.id })} className="flex flex-col rounded-2xl bg-accent p-4 text-left text-accent-fg shadow-soft transition-opacity hover:opacity-90">
              <span className="flex items-center gap-2 text-[12px] opacity-70"><span className={cn("size-1.5 rounded-full", s.level === "act" ? "bg-danger" : "bg-warn")} />En ce moment</span>
              <span className="mt-2 text-[15px] font-semibold leading-snug tracking-[-0.015em]">{s.title}</span>
              <span className="mt-auto pt-3 text-[12.5px] opacity-70">Voir quoi faire</span>
            </button>
          ))}
        </section>
      )}
      {/* after the alerts: they would push it down while it is read */}
      {!isLoading && <Wall open={open} without={now.map((x) => x.c.id)} />}
    </HelpShell>
  );
}

type Idea = { type: "case"; c: Case } | { type: "article"; a: Article } | { type: "demo"; id: DemoId };
/** What everyone meets sooner or later. */
const FREQUENT = ["facture-steg", "client-ne-paie-pas", "cheque-impaye", "recu-sans-facture", "manque-de-tresorerie", "marchandise-cassee", "facture-oubliee", "salaires-du-mois"];
const COLUMNS = 3;

/** Everything the help holds, mixed: for this user first, never twice the same kind in a row, and not yet read. */
function useIdeas(without: string[]): Idea[] {
  const { cases, articles, paths, guess, inScope } = useHelpScope();
  const { done } = useHelpState();
  // the wall stays still while it is read: what was read moves down the next time
  const [read] = useState(() => new Set(done));
  const skip = without.join();
  return useMemo(() => {
    const unreadFirst = <T extends { id: string }>(list: T[]) => [...list.filter((x) => !read.has(x.id)), ...list.filter((x) => read.has(x.id))];
    const rank = (list: string[], id: string) => { const i = list.indexOf(id); return i < 0 ? 99 : i; };
    const byGroup = new Map<string, number>();
    // one of each subject in turn
    const turn = new Map(cases.map((c) => { const n = byGroup.get(c.group) ?? 0; byGroup.set(c.group, n + 1); return [c.id, n]; }));
    const stories = unreadFirst(cases.filter((c) => !skip.split(",").includes(c.id)).sort((a, b) => rank(FREQUENT, a.id) - rank(FREQUENT, b.id) || turn.get(a.id)! - turn.get(b.id)!));
    const job = paths.find((p) => p.id === guess)?.articles ?? [];
    const guides = unreadFirst([...articles].sort((a, b) => rank(job, a.id) - rank(job, b.id)));
    const demos = (Object.keys(DEMOS) as DemoId[]).filter((id) => inScope(article(DEMOS[id].end.article)!));
    const out: Idea[] = [];
    while (stories.length || guides.length || demos.length) {
      for (const c of stories.splice(0, 2)) out.push({ type: "case", c });
      const a = guides.shift();
      if (a) out.push({ type: "article", a });
      if (out.length % 2 || !stories.length) { const d = demos.shift(); if (d) out.push({ type: "demo", id: d }); }
    }
    return out;
  }, [cases, articles, paths, guess, inScope, read, skip]);
}

function Wall({ open, without }: { open: (v: View) => void; without: string[] }) {
  const ideas = useIdeas(without);
  const [n, setN] = useState(12);
  const [demo, setDemo] = useState<DemoId | null>(null);
  const shown = ideas.slice(0, n);
  const card = "w-full rounded-2xl border border-border bg-panel text-left shadow-soft transition-[border-color,box-shadow] hover:border-border-strong hover:shadow-pop";
  return (
    <section aria-label="Idées">
      <div className="flex items-start gap-4">
        {Array.from({ length: COLUMNS }, (_, k) => (
          <div key={k} className="flex min-w-0 flex-1 flex-col gap-4">
            {shown.filter((_, i) => i % COLUMNS === k).map((x) => x.type === "case" ? (
              <button key={x.c.id} type="button" onClick={() => open({ type: "case", id: x.c.id })} className={cn(card, "p-4")}>
                <span className="block text-[15px] font-semibold leading-snug tracking-[-0.015em]">{x.c.title}</span>
                <span className="mt-1.5 line-clamp-3 block text-[12.5px] leading-relaxed text-fg-muted">{plain(x.c.story)}</span>
              </button>
            ) : x.type === "article" ? (
              <button key={x.a.id} type="button" onClick={() => open({ type: "article", id: x.a.id })} className={cn(card, "p-4")}>
                <span className="block text-[14px] font-medium leading-snug">{x.a.title}</span>
                <span className="mt-1 block text-[12.5px] leading-relaxed text-fg-muted"><RichText>{x.a.summary.replace(/\[([^\]]+)\]\([a-z0-9-]+\)/g, "$1")}</RichText></span>
              </button>
            ) : (
              <button key={x.id} type="button" onClick={() => setDemo(x.id)} className={cn(card, "overflow-hidden")}>
                <span className="relative block border-b border-border"><DemoThumb id={x.id} at={Math.min(2, DEMOS[x.id].steps.length - 1)} /><span className="absolute inset-0 flex items-center justify-center"><span className="flex size-9 items-center justify-center rounded-full bg-accent text-accent-fg shadow-pop"><Play size={14} className="ml-0.5" fill="currentColor" /></span></span></span>
                <span className="block px-4 py-3 text-[13.5px] font-medium">{DEMOS[x.id].title}<span className="block text-[12px] font-normal text-fg-muted">À essayer, sans risque</span></span>
              </button>
            ))}
          </div>
        ))}
      </div>
      {n < ideas.length && <div className="mt-6 flex justify-center"><Button onClick={() => setN(n + 12)}>D'autres idées</Button></div>}
      <Dialog open={!!demo} onOpenChange={(v) => !v && setDemo(null)} title={demo ? DEMOS[demo].title : ""} className="top-[5vh] max-h-[90vh] w-[min(980px,calc(100vw-32px))]">
        {demo && <DemoPlayer demo={DEMOS[demo]} onLeave={() => setDemo(null)} />}
      </Dialog>
    </section>
  );
}
