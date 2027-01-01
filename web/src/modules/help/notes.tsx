import { useState } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { BellRing, Check, Lock, Pencil, Plus, StickyNote, Trash2 } from "lucide-react";
import { askTerms, daysBetween, normalizeAsk, NOTE_REPEATS, type HelpNote, type NoteRepeat } from "@app/shared";
import { Button } from "@/components/ui/button";
import { DateInput } from "@/components/ui/date-input";
import { Dialog, useConfirm } from "@/components/ui/dialog";
import { Checkbox, Field, Input, Textarea } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useForm, useSave } from "@/lib/form";
import { cn, formatDate, todayISO } from "@/lib/utils";
import { caseOf } from "./cases/content";
import { article } from "./content";

export const NOTES = "/core/notes";
export const QUESTIONS = "/core/questions";
export const SHARE = "core.notes.manage";
/** The home page shows the reminders too. */
const REFRESH = [[NOTES], [QUESTIONS], ["/core/radar"]];

/** Every note the user may read: a few dozens, kept at hand so that asking finds them at once. */
export const useNotes = () => useQuery({ queryKey: [NOTES], queryFn: () => api.get<HelpNote[]>(NOTES), staleTime: 60_000 });

/** Notes that speak of what is asked: half of its words are enough. */
export function notesFor(notes: HelpNote[] | undefined, q: string): HelpNote[] {
  const terms = askTerms(normalizeAsk(q)).filter((t) => !/^\d+$/.test(t[0]));
  if (!notes || !terms.length) return [];
  return notes.flatMap((n) => {
    const text = ` ${normalizeAsk(`${n.title} ${n.body}`)} `;
    const found = terms.filter((t) => t.some((w) => (w.length < 4 ? new RegExp(`[^a-z0-9]${w}[^a-z0-9]`).test(text) : text.includes(w.replace(/s$/, ""))))).length / terms.length;
    return found >= 0.5 ? [{ n, found }] : [];
  }).sort((a, b) => b.found - a.found).slice(0, 4).map((x) => x.n);
}

/** What a note is about: a situation, an article or a screen. */
function placeOf(place: string | null): { label: string; to: string } | null {
  if (!place) return null;
  const [kind, id] = place.split(":");
  if (kind === "case") return caseOf(id) ? { label: caseOf(id)!.title, to: `/help/cas/${id}` } : null;
  if (kind === "article") return article(id) ? { label: article(id)!.title, to: `/help/a/${id}` } : null;
  return { label: "Ouvrir la page concernée", to: place };
}

function remindText(day: string) {
  const n = daysBetween(todayISO(), day);
  return n < 0 ? `Prévu le ${formatDate(day)}, en retard` : n === 0 ? "C'est aujourd'hui" : n === 1 ? "C'est demain" : n < 31 ? `Dans ${n} jours, le ${formatDate(day)}` : `Le ${formatDate(day)}`;
}

export function NoteCard({ note: n, lit, hidePlace }: { note: HelpNote; lit?: boolean; hidePlace?: boolean }) {
  const [edit, setEdit] = useState(false);
  const confirm = useConfirm();
  const remove = useSave(() => api.del(`${NOTES}/${n.id}`), { invalidate: REFRESH, success: "Note supprimée" });
  const done = useSave(() => api.post<HelpNote>(`${NOTES}/${n.id}/done`, { remindOn: n.remindOn }), { invalidate: REFRESH, success: (x) => (x.remindOn ? `C'est noté. Prochain rappel le ${formatDate(x.remindOn)}` : "C'est noté") });
  const place = hidePlace ? null : placeOf(n.place);
  const due = !!n.remindOn && daysBetween(todayISO(), n.remindOn) <= 7;
  return (
    <article id={`note-${n.id}`} className={cn("group rounded-lg border bg-panel px-3.5 py-3 shadow-soft", lit ? "border-fg" : "border-border")}>
      <div className="flex items-start gap-2">
        <h4 className="min-w-0 flex-1 text-[13.5px] font-medium leading-snug">{n.title}</h4>
        {!n.shared && <span title="Vous seul la voyez" className="mt-0.5 text-fg-subtle"><Lock size={13} aria-label="Note privée" /></span>}
        {n.editable && (
          <span className="-my-1 flex opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
            <button type="button" aria-label={`Modifier : ${n.title}`} title="Modifier" onClick={() => setEdit(true)} className="flex size-7 items-center justify-center rounded-md text-fg-subtle hover:bg-hover hover:text-fg"><Pencil size={13} /></button>
            <button type="button" aria-label={`Supprimer : ${n.title}`} title="Supprimer" onClick={async () => { if ((await confirm({ title: "Supprimer cette note ?", message: n.shared ? "Toute l'équipe cessera de la voir." : n.title, danger: true, confirmLabel: "Supprimer" })) !== false) remove.mutate(undefined); }} className="flex size-7 items-center justify-center rounded-md text-fg-subtle hover:bg-hover hover:text-danger"><Trash2 size={13} /></button>
          </span>
        )}
      </div>
      {n.body && <p className="mt-1 whitespace-pre-line break-words text-[13px] leading-relaxed text-fg-muted">{n.body}</p>}
      {n.remindOn && (
        <div className={cn("mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12.5px]", due ? "text-fg" : "text-fg-muted")}>
          <span className="flex items-center gap-1.5"><BellRing size={13} className={due ? "text-warn" : undefined} />{remindText(n.remindOn)}{n.repeat !== "none" && `, ${NOTE_REPEATS[n.repeat].toLowerCase()}`}</span>
          {due && <Button size="sm" icon={<Check size={12} />} loading={done.isPending} onClick={() => done.mutate(undefined)}>C'est fait</Button>}
        </div>
      )}
      <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-3 text-[11.5px] text-fg-subtle">
        {place ? <Link to={place.to} className="min-w-0 truncate hover:text-fg hover:underline">{place.label}</Link> : <span />}
        <span>{[n.mine ? "Vous" : n.author, formatDate(n.updatedAt)].filter(Boolean).join(", ")}</span>
      </div>
      {edit && <NoteDialog note={n} onClose={() => setEdit(false)} />}
    </article>
  );
}

type Draft = Pick<HelpNote, "title" | "body" | "place" | "shared" | "remindOn" | "repeat">;
/** `about`: what it is attached to, in words, when it is written from there. `question`: the open question it answers. */
export function NoteDialog({ note, initial, about, question, onClose }: { note?: HelpNote; initial?: Partial<Draft>; about?: string; question?: number; onClose: () => void }) {
  const { can } = useAuth();
  const share = can(SHARE);
  const f = useForm<Draft>({ title: "", body: "", place: null, shared: !!question, remindOn: null, repeat: "none", ...(note && { title: note.title, body: note.body, place: note.place, shared: note.shared, remindOn: note.remindOn, repeat: note.repeat }), ...initial });
  const v = f.values;
  const save = useSave(async () => {
    const saved = note ? await api.put<HelpNote>(`${NOTES}/${note.id}`, v) : await api.post<HelpNote>(NOTES, v);
    if (question) await api.del(`${QUESTIONS}/${question}`);
    return saved;
  }, { form: f, invalidate: REFRESH, success: "Note enregistrée", onSuccess: onClose });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={note ? "Modifier la note" : question ? "Répondre à l'équipe" : "Nouvelle note"} dirty={f.dirty} onSubmit={() => save.mutate(undefined)}
      description={about ? `À propos de : ${about}. Elle s'affichera aussi là-bas.` : "Ce qu'il faut savoir dans votre société. On la retrouve avec la recherche du manuel."}
      footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="primary" type="submit" loading={save.isPending} shortcut="mod+enter">Enregistrer</Button></>}>
      <div className="flex flex-col gap-3">
        <Field label="Titre" error={f.errors.title} required><Input autoFocus value={v.title} invalid={!!f.errors.title} placeholder="STEG du dépôt : comment on la paie" onChange={(e) => f.set("title", e.target.value)} /></Field>
        <Field label="Ce qu'il faut savoir" error={f.errors.body}><Textarea rows={5} value={v.body} placeholder="Prélevée le 15 sur le compte BIAT. Référence 123 456. En cas d'erreur, appeler l'agence de Ben Arous." onChange={(e) => f.set("body", e.target.value)} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Me le rappeler le" error={f.errors.remindOn} hint="Facultatif. Annoncé 7 jours avant sur le tableau de bord."><DateInput value={v.remindOn ?? ""} clearable onValue={(d) => { f.set("remindOn", d || null); if (!d) f.set("repeat", "none"); }} /></Field>
          {v.remindOn && <Field label="Puis" error={f.errors.repeat}><Select value={v.repeat} onChange={(e) => f.set("repeat", e.target.value as NoteRepeat)}>{Object.entries(NOTE_REPEATS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>}
        </div>
        {share ? <Checkbox checked={v.shared} onChange={(b) => f.set("shared", b)} label="Toute l'équipe la voit" hint="N'y mettez pas de mot de passe. Décochée, vous seul la voyez." />
          : <p className="flex items-center gap-2 text-[12.5px] text-fg-muted"><Lock size={13} />Vous seul la verrez. Pour écrire à toute l'équipe, demandez ce droit à un administrateur.</p>}
        {f.errors.shared && <p role="alert" className="text-[12px] text-danger">{f.errors.shared}</p>}
      </div>
    </Dialog>
  );
}

/** Notes attached to a place, and the button to write one there. */
export function NotesHere({ place, about, className }: { place: string; about: string; className?: string }) {
  const { data } = useNotes();
  const [add, setAdd] = useState(false);
  const here = (data ?? []).filter((n) => n.place === place);
  return (
    <section className={className}>
      <div className="mb-1.5 flex items-center justify-between gap-3">
        <h3 className="text-[12px] font-medium text-fg-muted">Chez vous</h3>
        <Button size="sm" variant="ghost" icon={<Plus size={12} />} onClick={() => setAdd(true)}>Ajouter une note</Button>
      </div>
      {here.length ? <div className="flex flex-col gap-2">{here.map((n) => <NoteCard key={n.id} note={n} hidePlace />)}</div>
        : <p className="flex gap-2 text-[12.5px] leading-relaxed text-fg-subtle"><StickyNote size={13} className="mt-[3px] shrink-0" />Une habitude, un contact, un rappel : notez-le, on le retrouvera ici.</p>}
      {add && <NoteDialog initial={{ place }} about={about} onClose={() => setAdd(false)} />}
    </section>
  );
}
