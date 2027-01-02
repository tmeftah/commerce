import { useMemo, useState } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, BookmarkPlus, Check, Clock, Search, TriangleAlert } from "lucide-react";
import { formatAmount, type AskFact, type Story, type StorySubject } from "@app/shared";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/misc";
import { api } from "@/lib/api";
import { useSave } from "@/lib/form";
import { useMayOpen } from "@/lib/may-open";
import { cn, formatDate, todayISO } from "@/lib/utils";
import { caseOf } from "./cases/content";
import { article } from "./content";
import { NoteCard, notesFor, QUESTIONS, useNotes } from "./notes";
import { hitKey, hitTitle, toView, type View } from "./results";
import { useHelpScope } from "./scope";
import { plain, searchHelp, type HelpHit } from "./search";
import { hitLink, Where } from "./search-field";
import { StillStuck } from "./support";

export const ASK = "/core/ask";
/** What the company's own data answers. Nothing for a question about how to do something. */
export function useFacts(q: string) {
  return useFactsQuery(q).data?.facts ?? NO_FACTS;
}
const NO_FACTS: AskFact[] = [];
function useFactsQuery(q: string) {
  return useQuery({ queryKey: [ASK, q], queryFn: () => api.get<{ facts: AskFact[] }>(ASK, { q: q.slice(0, 300) }), enabled: q.trim().split(/\s+/).length > 1, staleTime: 30_000, retry: false });
}
/** Everything that answers a question: the data, the notes of the team, then the handbook. */
export function useAnswer(q: string) {
  const { hitInScope } = useHelpScope();
  const notes = useNotes().data;
  const asked = useFactsQuery(q);
  return {
    facts: asked.data?.facts ?? NO_FACTS,
    loading: asked.isLoading,
    notes: useMemo(() => notesFor(notes, q), [notes, q]),
    hits: useMemo(() => searchHelp(q, 30).filter(hitInScope), [q, hitInScope]),
  };
}

const Tone = ({ tone }: { tone?: "ok" | "warn" }) => (tone === "warn" ? <TriangleAlert size={15} className="mt-[3px] shrink-0 text-warn" /> : tone === "ok" ? <Check size={15} className="mt-[3px] shrink-0 text-ok" /> : null);

export function FactCard({ fact: f, narrow, onCase }: { fact: AskFact; narrow?: boolean; onCase: (id: string) => void }) {
  const { hasCase } = useHelpScope();
  return (
    <section className={cn("rounded-xl border border-border-strong bg-panel shadow-soft", narrow ? "px-3.5 py-3" : "px-5 py-4")}>
      <div className="flex gap-2.5"><Tone tone={f.tone} /><h3 className={cn("font-semibold tracking-[-0.015em]", narrow ? "text-[14px]" : "text-[17px]")}>{f.title}</h3></div>
      {f.detail && <p className="mt-1 text-[13px] leading-relaxed text-fg-muted">{f.detail}</p>}
      {!!f.items?.length && (
        <ul className="mt-2.5 border-t border-border">
          {f.items.map((i, n) => (
            <li key={n} className="flex items-baseline justify-between gap-4 border-b border-border/60 py-1.5 text-[13px] last:border-0">
              <span className="min-w-0 truncate">{i.url ? <Link to={i.url} className="hover:underline">{i.label}</Link> : i.label}{i.note && <span className="ml-2 text-[12px] text-fg-subtle">{i.note}</span>}</span>
              {i.amount != null && <span className="shrink-0 tnum">{formatAmount(i.amount)}</span>}
            </li>
          ))}
        </ul>
      )}
      <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] font-medium">
        {f.url && <Link to={f.url} className="inline-flex items-center gap-1 hover:underline">Voir le détail<ArrowRight size={13} /></Link>}
        {f.case && hasCase(f.case) && <button type="button" onClick={() => onCase(f.case!)} className="inline-flex items-center gap-1 text-fg-muted hover:text-fg hover:underline">Que faire ? {caseOf(f.case)!.title}</button>}
      </div>
    </section>
  );
}

/** What a search gives: figures of the company, its notes, then the pages of the book that speak of it. `url`: with the figures that were typed. */
export function Answer({ q, narrow, open }: { q: string; narrow?: boolean; open: (v: View, url?: string) => void }) {
  const { facts, loading, notes, hits } = useAnswer(q);
  // what is much further from the search is not about it
  const pages = useMemo(() => hits.filter((h) => h.score >= hits[0].score * 0.45).slice(0, facts.length ? 3 : 12), [hits, facts.length]);
  // the figures first: the pages would push them away while they are read
  if (loading) return <p className="text-[13px] text-fg-subtle" role="status">Recherche…</p>;
  if (!facts.length && !notes.length && !hits.length) return <Nothing q={q} narrow={narrow} />;
  return (
    <div className={cn("flex flex-col", narrow ? "gap-5" : "gap-8")}>
      {facts.map((f) => <FactCard key={f.id} fact={f} narrow={narrow} onCase={(id) => open({ type: "case", id })} />)}
      {notes.length > 0 && <section aria-label="Dans votre mémoire" className={cn("grid items-start gap-2", !narrow && "sm:grid-cols-2")}>{notes.map((n) => <NoteCard key={n.id} note={n} />)}</section>}
      {pages.length > 0 && (
        <ol aria-label="Dans le manuel" className="divide-y divide-border">
          {pages.map((h) => {
            const v = toView(h);
            return (
              <li key={hitKey(h)}>
                <button type="button" onClick={() => open(v, hitLink(h, q))} className={cn("group block w-full text-left", narrow ? "py-2.5" : "py-3.5")}>
                  <span className="flex items-baseline justify-between gap-4"><span className={cn("font-medium group-hover:underline", narrow ? "text-[13.5px]" : "text-[15px]")}>{hitTitle(h)}</span>{!narrow && <Where view={v} className="shrink-0" />}</span>
                  <span className={cn("mt-0.5 line-clamp-2 block leading-relaxed text-fg-muted", narrow ? "text-[12.5px]" : "text-[13px]")}>{plain(excerpt(h))}</span>
                </button>
              </li>
            );
          })}
        </ol>
      )}
      <KeepQuestion q={q} />
    </div>
  );
}
const excerpt = (h: HelpHit) => (h.type === "article" ? h.article.summary : h.type === "case" ? h.case.story : h.type === "message" ? h.message.why : h.assistant.summary);

/** Nothing leaves without a click: what people look for is theirs until they say so. */
function KeepQuestion({ q, main }: { q: string; main?: boolean }) {
  const [kept, setKept] = useState<string | null>(null);
  const keep = useSave(() => api.post(QUESTIONS, { text: q.trim().slice(0, 300) }), { invalidate: [[QUESTIONS]], onSuccess: () => setKept(q) });
  if (kept === q) return <p className="flex items-center gap-2 text-[12.5px] text-fg-muted"><Check size={14} className="text-ok" />Question gardée. Quand quelqu'un y répondra, vous la retrouverez en la reposant.</p>;
  return (
    <div className={cn("flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12.5px] text-fg-muted", main && "justify-center")}>
      {!main && "Ce n'est pas ce que vous cherchez ?"}
      <Button size="sm" variant={main ? "primary" : "ghost"} icon={<BookmarkPlus size={13} />} loading={keep.isPending} onClick={() => keep.mutate(undefined)}>Garder la question pour l'équipe</Button>
    </div>
  );
}

function Nothing({ q, narrow }: { q: string; narrow?: boolean }) {
  return (
    <div>
      <EmptyState icon={<Search size={18} />} title="Rien trouvé" action={<KeepQuestion q={q} main />}>Essayez avec d'autres mots, ou gardez la question : la personne qui tient les notes de la société la verra et pourra y répondre.</EmptyState>
      {!narrow && <StillStuck />}
    </div>
  );
}

/* ───────────── the life of the document on screen ───────────── */

export function storyOf(pathname: string): { module: StorySubject; id: number } | null {
  const m = /^\/(sales|purchases|payments)\/(\d+)$/.exec(pathname);
  return m ? { module: m[1] as StorySubject, id: Number(m[2]) } : null;
}

/** What happened to this document, where it stands, and what can be done now. */
export function StoryView({ of, onCase, onArticle }: { of: { module: StorySubject; id: number }; onCase: (id: string) => void; onArticle: (id: string) => void }) {
  const { hasCase, inScope } = useHelpScope();
  const mayOpen = useMayOpen();
  const [entries, setEntries] = useState(false);
  // always asked again: the document may have changed since the panel was last open
  const { data: s } = useQuery({ queryKey: [ASK, "story", of.module, of.id], queryFn: () => api.get<Story>(`${ASK}/story/${of.module}/${of.id}`), staleTime: 0, retry: false });
  if (!s) return null;
  const today = todayISO();
  return (
    <section className="mb-6">
      <h2 className="text-[15px] font-semibold leading-snug tracking-[-0.015em]">{s.title}</h2>
      {s.state.map((x, i) => <p key={i} className="mt-1.5 flex gap-2 text-[13px] leading-relaxed"><Tone tone={x.tone} /><span>{x.url ? <Link to={x.url} className="hover:underline">{x.text}</Link> : x.text}</span></p>)}
      {s.events.length > 0 && (
        <ol className="mt-3.5">
          {s.events.map((e, i) => (
            <li key={i} className="relative flex gap-3 pb-2.5 text-[12.5px] leading-snug last:pb-0">
              {i < s.events.length - 1 && <span aria-hidden className="absolute bottom-0 left-[3.5px] top-[12px] w-px bg-border-strong" />}
              <span aria-hidden className={cn("relative mt-[5px] size-2 shrink-0 rounded-full", e.expected ? "border border-fg-subtle bg-panel" : e.tone === "warn" ? "bg-warn" : e.tone === "ok" ? "bg-ok" : "bg-fg-subtle")} />
              <span className="min-w-0 flex-1">{e.url ? <Link to={e.url} className="hover:underline">{e.text}</Link> : e.text}</span>
              <span className="flex shrink-0 items-center gap-1 self-start text-fg-subtle tnum">{e.expected && e.date >= today && <Clock size={11} aria-label="prévu" />}{formatDate(e.date)}</span>
            </li>
          ))}
        </ol>
      )}
      {s.next.length > 0 && (
        <div className="mt-4 rounded-lg bg-subtle px-3.5 py-3">
          <h3 className="text-[12.5px] font-semibold">Et maintenant ?</h3>
          <ul className="mt-1 flex flex-col gap-1.5 text-[13px] leading-relaxed">
            {s.next.map((n, i) => {
              const c = n.case && hasCase(n.case) ? caseOf(n.case) : undefined;
              const a = !c && n.article ? article(n.article) : undefined;
              return <li key={i}>{n.url ? <Link to={n.url} className="underline decoration-border-strong underline-offset-[3px] hover:decoration-fg">{n.text}</Link> : n.text}{c ? <> <button type="button" onClick={() => onCase(c.id)} className="font-medium underline decoration-border-strong underline-offset-[3px] hover:decoration-fg">Voir comment</button></> : a && inScope(a) ? <> <button type="button" onClick={() => onArticle(a.id)} className="font-medium underline decoration-border-strong underline-offset-[3px] hover:decoration-fg">Voir comment</button></> : null}</li>;
            })}
          </ul>
        </div>
      )}
      {!!s.entries?.length && (
        <div className="mt-3">
          <button type="button" aria-expanded={entries} onClick={() => setEntries(!entries)} className="text-[12.5px] font-medium text-fg-muted hover:text-fg hover:underline">{entries ? "Masquer la comptabilité" : `En comptabilité : ${s.entries.length} écriture${s.entries.length > 1 ? "s" : ""}`}</button>
          {entries && s.entries.map((e) => (
            <div key={e.id} className="mt-2 rounded-lg border border-border px-3 py-2 text-[12px]">
              <div className="flex justify-between gap-3 font-medium">{mayOpen(e.url) ? <Link to={e.url} className="hover:underline">{e.label}</Link> : <span>{e.label}</span>}<span className="shrink-0 font-normal text-fg-subtle tnum">{formatDate(e.date)}</span></div>
              {e.lines.map((l, i) => <div key={i} className={cn("mt-1 flex justify-between gap-3", !!l.credit && "pl-4")}><span className="min-w-0 truncate"><span className="mr-1.5 font-mono text-[11px] text-fg-muted">{l.account}</span>{l.label}</span><span className="shrink-0 tnum">{formatAmount(l.debit || l.credit)}</span></div>)}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
