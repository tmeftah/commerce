import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Plus, Search, StickyNote, Trash2 } from "lucide-react";
import type { OpenQuestion } from "@app/shared";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/misc";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useSave } from "@/lib/form";
import { cn, formatDate } from "@/lib/utils";
import { caseOf } from "./cases/content";
import { CASE_GROUPS, type CaseGroupId } from "./cases/types";
import { CaseView } from "./cases/view";
import { NoteCard, NoteDialog, NotesHere, notesFor, QUESTIONS, SHARE, useNotes } from "./notes";
import { useHelpScope } from "./scope";
import { searchHelp } from "./search";
import { HelpShell, SectionTitle } from "./shell";
import { StillStuck } from "./support";

const fieldClass = "h-9 w-full rounded-lg border border-border bg-panel pl-9 pr-3 text-[13.5px] shadow-soft outline-none focus:border-fg";

/* ─────────── situations ─────────── */

export function CasesPage() {
  const { cases, hasCase } = useHelpScope();
  const [params, setParams] = useSearchParams();
  const group = params.get("groupe") as CaseGroupId | null;
  const [q, setQ] = useState("");
  const found = useMemo(() => (q.trim() ? searchHelp(q, 60).flatMap((h) => (h.type === "case" && hasCase(h.case.id) ? [h.case] : [])) : null), [q, hasCase]);
  const groups = CASE_GROUPS.map((g) => ({ ...g, items: cases.filter((c) => c.group === g.id) })).filter((g) => g.items.length);
  const shown = group ? groups.filter((g) => g.id === group) : groups;
  const list = (items: typeof cases) => (
    <ul className="grid gap-x-8 sm:grid-cols-2">
      {items.map((c) => <li key={c.id}><Link to={`/help/cas/${c.id}`} className="group flex items-center justify-between gap-3 border-b border-border/70 py-2.5 text-[13.5px] font-medium hover:border-border-strong"><span>{c.title}</span><ArrowRight size={14} className="shrink-0 text-fg-subtle transition-transform group-hover:translate-x-0.5" /></Link></li>)}
    </ul>
  );
  return (
    <HelpShell wide>
      <SectionTitle note="Des journées réelles, jouées du début à la fin : quoi faire, ce que l'application écrit, ce que cela change pour vous.">Situations</SectionTitle>
      <div className="relative mb-3">
        <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-fg-subtle" />
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} aria-label="Chercher une situation" placeholder="Que se passe-t-il ? « marchandise cassée », « client qui ne paie pas »…" className={fieldClass} />
      </div>
      {!found && (
        <div className="mb-8 flex flex-wrap gap-1" role="group" aria-label="Filtrer les situations">
          {[{ id: null, label: "Toutes" }, ...groups].map((g) => (
            <button key={g.id ?? ""} type="button" aria-pressed={group === g.id} onClick={() => setParams(g.id ? { groupe: g.id } : {}, { replace: true })} className={cn("h-7 rounded-md px-2.5 text-[12.5px] font-medium transition-colors", group === g.id ? "bg-accent text-accent-fg" : "text-fg-muted hover:bg-hover hover:text-fg")}>{g.label}</button>
          ))}
        </div>
      )}
      {found ? (found.length ? list(found) : <EmptyState title="Aucune situation ne correspond" action={<Link to={`/help?q=${encodeURIComponent(q)}`} className="text-[13px] font-medium hover:underline">Poser la question dans tout le manuel</Link>}>Essayez avec d'autres mots.</EmptyState>)
        : <div className="flex flex-col gap-9">{shown.map((g) => <section key={g.id}><h3 className="text-[15px] font-semibold tracking-[-0.015em]">{g.label}</h3><p className="mb-1.5 text-[12.5px] text-fg-muted">{g.hint}</p>{list(g.items)}</section>)}</div>}
    </HelpShell>
  );
}

export function CasePage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { hasCase } = useHelpScope();
  const c = caseOf(id);
  const [params] = useSearchParams();
  // figures of a question, kept in the address: "?total=240000"
  const from = useMemo(() => Object.fromEntries((c?.inputs ?? []).flatMap((i) => (params.has(i.key) && Number.isFinite(Number(params.get(i.key))) ? [[i.key, Math.max(0, Math.round(Number(params.get(i.key))))]] : []))), [c, params]);
  if (!c || !hasCase(c.id)) return <HelpShell><EmptyState title="Situation introuvable" action={<Button onClick={() => navigate("/help/cas")}>Voir les situations</Button>}>Elle n'est pas dans le manuel, ou son module n'est pas activé.</EmptyState></HelpShell>;
  const group = CASE_GROUPS.find((g) => g.id === c.group)!;
  return (
    <HelpShell wide>
      <nav className="text-[12.5px] text-fg-muted" aria-label="Fil d'Ariane"><Link to="/help/cas" className="hover:underline">Situations</Link> / <Link to={`/help/cas?groupe=${group.id}`} className="hover:underline">{group.label}</Link></nav>
      <h1 className="mb-2 mt-2 text-[26px] font-semibold leading-tight tracking-[-0.03em]">{c.title}</h1>
      <CaseView key={c.id} case={c} from={from} onCase={(x) => navigate(`/help/cas/${x}`)} onArticle={(a) => navigate(`/help/a/${a}`)} />
      <NotesHere className="mt-8 border-t border-border pt-4" place={`case:${c.id}`} about={c.title} />
      <div className="mt-8"><StillStuck /></div>
    </HelpShell>
  );
}

/* ─────────── what the team knows ─────────── */

export function MemoryPage() {
  const { can } = useAuth();
  const [params] = useSearchParams();
  const lit = Number(params.get("note")) || null;
  const [q, setQ] = useState("");
  const [add, setAdd] = useState(false);
  const { data: notes } = useNotes();
  useEffect(() => {
    if (lit && notes) document.getElementById(`note-${lit}`)?.scrollIntoView({ block: "center" });
  }, [lit, notes]);
  const shown = q.trim() ? notesFor(notes, q) : notes ?? [];
  const soon = shown.filter((n) => n.remindOn).sort((a, b) => a.remindOn!.localeCompare(b.remindOn!));
  const rest = shown.filter((n) => !n.remindOn);
  const grid = (items: typeof shown) => <div className="grid items-start gap-3 sm:grid-cols-2">{items.map((n) => <NoteCard key={n.id} note={n} lit={n.id === lit} />)}</div>;
  return (
    <HelpShell wide>
      <SectionTitle note="Ce que le manuel ne peut pas savoir : vos habitudes, vos contacts, vos échéances. On le retrouve en posant une question."
        action={<Button variant="primary" icon={<Plus size={14} />} onClick={() => setAdd(true)}>Nouvelle note</Button>}>La mémoire de la société</SectionTitle>
      {can(SHARE) && <OpenQuestions />}
      {notes && !notes.length ? (
        <EmptyState icon={<StickyNote size={18} />} title="Rien de noté pour l'instant" action={<Button onClick={() => setAdd(true)}>Écrire la première note</Button>}>Par exemple : « Loyer du dépôt, virement le 5 à M. Trabelsi », avec un rappel chaque mois.</EmptyState>
      ) : notes && (
        <>
          <div className="relative mb-6">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-fg-subtle" />
            <input value={q} onChange={(e) => setQ(e.target.value)} aria-label="Chercher une note" placeholder="Chercher une note" className={fieldClass} />
          </div>
          {!shown.length && <EmptyState title="Aucune note ne correspond">Essayez avec un seul mot.</EmptyState>}
          {soon.length > 0 && <section className="mb-8"><h3 className="mb-2 text-[14px] font-semibold">Rappels</h3>{grid(soon)}</section>}
          {rest.length > 0 && <section><h3 className="mb-2 text-[14px] font-semibold">À savoir</h3>{grid(rest)}</section>}
        </>
      )}
      {add && <NoteDialog onClose={() => setAdd(false)} />}
    </HelpShell>
  );
}

/** What people looked for and did not find: each answer makes the next one unnecessary. */
function OpenQuestions() {
  const { data } = useQuery({ queryKey: [QUESTIONS], queryFn: () => api.get<OpenQuestion[]>(QUESTIONS) });
  const [answer, setAnswer] = useState<OpenQuestion | null>(null);
  const drop = useSave((id: number) => api.del(`${QUESTIONS}/${id}`), { invalidate: [[QUESTIONS]] });
  if (!data?.length) return null;
  return (
    <section className="mb-8 rounded-xl border border-border bg-panel shadow-soft">
      <header className="border-b border-border px-4 py-3"><h3 className="text-[14px] font-semibold">L'équipe se demande</h3><p className="text-[12.5px] text-fg-muted">Questions gardées par vos collègues. Votre réponse devient une note, que chacun retrouvera.</p></header>
      <ul>
        {data.map((x) => (
          <li key={x.id} className="flex items-center gap-3 border-b border-border/60 px-4 py-2 last:border-0">
            <span className="min-w-0 flex-1"><span className="block text-[13.5px] font-medium">{x.text}</span><span className="block text-[12px] text-fg-muted">{[x.askedBy, formatDate(x.lastAt), x.times > 1 && `demandé ${x.times} fois`].filter(Boolean).join(", ")}</span></span>
            <Button size="sm" onClick={() => setAnswer(x)}>Répondre</Button>
            <button type="button" aria-label={`Retirer : ${x.text}`} title="Retirer" onClick={() => drop.mutate(x.id)} className="flex size-7 items-center justify-center rounded-md text-fg-subtle hover:bg-hover hover:text-fg"><Trash2 size={13} /></button>
          </li>
        ))}
      </ul>
      {answer && <NoteDialog question={answer.id} initial={{ title: answer.text.slice(0, 120), shared: true }} onClose={() => setAnswer(null)} />}
    </section>
  );
}
