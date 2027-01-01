import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { Plus, Search, StickyNote, Trash2 } from "lucide-react";
import type { OpenQuestion } from "@app/shared";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/misc";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useSave } from "@/lib/form";
import { formatDate } from "@/lib/utils";
import { NoteCard, NoteDialog, notesFor, QUESTIONS, SHARE, useNotes } from "./notes";
import { HelpShell, SectionTitle } from "./shell";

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
  // what has a date comes first, the nearest on top
  const sorted = [...shown].sort((a, b) => (a.remindOn ?? "9999").localeCompare(b.remindOn ?? "9999"));
  return (
    <HelpShell>
      <SectionTitle note="Ce que le manuel ne peut pas savoir : vos habitudes, vos contacts, vos échéances. On le retrouve en posant une question."
        action={<Button variant="primary" icon={<Plus size={14} />} onClick={() => setAdd(true)}>Nouvelle note</Button>}>La mémoire de la société</SectionTitle>
      {can(SHARE) && <OpenQuestions />}
      {notes && !notes.length ? (
        <EmptyState icon={<StickyNote size={18} />} title="Rien de noté pour l'instant" action={<Button onClick={() => setAdd(true)}>Écrire la première note</Button>}>Par exemple : « Loyer du dépôt, virement le 5 à M. Trabelsi », avec un rappel chaque mois.</EmptyState>
      ) : notes && (
        <>
          <div className="relative mb-6">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-fg-subtle" />
            <input value={q} onChange={(e) => setQ(e.target.value)} aria-label="Chercher une note" placeholder="Chercher une note" className="h-9 w-full rounded-lg border border-border bg-panel pl-9 pr-3 text-[13.5px] shadow-soft outline-none focus:border-fg" />
          </div>
          {!shown.length && <EmptyState title="Aucune note ne correspond">Essayez avec un seul mot.</EmptyState>}
          <div className="grid items-start gap-3 sm:grid-cols-2">{sorted.map((n) => <NoteCard key={n.id} note={n} lit={n.id === lit} />)}</div>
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
