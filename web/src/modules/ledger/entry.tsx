import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { Copy, ExternalLink, Pencil, Plus, Trash2, Undo2, X } from "lucide-react";
import { formatAmount, type JournalCode } from "@app/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useForm, useSave } from "@/lib/form";
import { formatDate, todayISO } from "@/lib/utils";
import { LoadError, loadFailed } from "@/components/load-error";
import { Button, Spinner } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { DateInput } from "@/components/ui/date-input";
import { Dialog, useConfirm } from "@/components/ui/dialog";
import { AmountInput, Checkbox, Field, Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/misc";
import { Select } from "@/components/ui/select";
import { useMayOpen } from "@/lib/may-open";
import { ENTRIES, LEDGER, REFRESH, RIGHTS, useEntry, useLedgerSettings, useModels, useParties, type Entry, type EntryModel, type PartyKind } from "./api";
import { AccountPicker, EntryLines, useJournals } from "./ui";

const WIDE = "w-[min(860px,calc(100vw-32px))]";

/** One entry: read, then changed when that is allowed. "new": an empty one, for who knows the accounts. */
export function EntryDialog({ id, model, date, onClose }: { id: number | "new"; /** Start from this model, on this day. */ model?: number; date?: string; onClose: () => void }) {
  const [editing, setEditing] = useState(id === "new");
  /** Typed again from this one: a copy, or the right version of what was just reversed. */
  const [like, setLike] = useState<{ entry: Entry; date?: string } | null>(null);
  const q = useEntry(id === "new" ? null : id);
  if (like) return <EntryEditor entry={null} like={like.entry} date={like.date} onClose={onClose} />;
  if (editing) return <EntryEditor entry={q.data ?? null} model={model} date={date} onClose={() => (id === "new" ? onClose() : setEditing(false))} />;
  if (!q.data) return <Dialog open onOpenChange={(o) => !o && onClose()} title="Écriture">{loadFailed(q) ? <LoadError query={q} notFound="Écriture introuvable" /> : <div className="flex justify-center py-10"><Spinner /></div>}</Dialog>;
  return <EntryDetail e={q.data} onEdit={() => setEditing(true)} onCopy={(date) => setLike({ entry: q.data, date })} onClose={onClose} />;
}

function EntryDetail({ e, onEdit, onCopy, onClose }: { e: Entry; onEdit: () => void; onCopy: (date?: string) => void; onClose: () => void }) {
  const navigate = useNavigate();
  // shown on the document itself: nowhere to go
  const { pathname } = useLocation();
  const mayOpen = useMayOpen();
  const journals = useJournals();
  const confirm = useConfirm();
  const { can } = useAuth();
  const edit = can(RIGHTS.edit);
  const [reversing, setReversing] = useState<"undo" | "fix" | null>(null);
  const remove = useSave(() => api.del(`${ENTRIES}/${e.id}`), { once: true, invalidate: REFRESH, success: "Écriture supprimée", onSuccess: onClose });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={e.label} className={WIDE}
      description={[journals.label(e.journal), formatDate(e.date), e.piece && `pièce ${e.piece}`].filter(Boolean).join(" · ")}
      footer={
        <>
          {e.url && e.url !== pathname && mayOpen(e.url) && <Button icon={<ExternalLink size={14} />} className="mr-auto" onClick={() => navigate(e.url!)}>Ouvrir le document</Button>}
          {edit && e.editable && <Button variant="danger" icon={<Trash2 size={14} />} onClick={async () => { if (await confirm({ title: "Supprimer cette écriture ?", message: "Elle n'est pas encore validée : elle disparaît sans laisser d'autre écriture.", danger: true, confirmLabel: "Supprimer" })) remove.mutate(undefined); }}>Supprimer</Button>}
          {edit && e.editable && <Button icon={<Pencil size={14} />} onClick={onEdit}>Modifier</Button>}
          {edit && !e.automatic && <Button icon={<Copy size={14} />} title="Une nouvelle écriture avec les mêmes lignes, à la date d'aujourd'hui" onClick={() => onCopy()}>Copier</Button>}
          {edit && e.number && !e.automatic && <Button icon={<Undo2 size={14} />} onClick={() => setReversing("undo")}>Écriture inverse</Button>}
          {edit && e.number && !e.automatic && <Button icon={<Pencil size={14} />} onClick={() => setReversing("fix")}>Corriger</Button>}
          <Button variant="primary" onClick={onClose}>Fermer</Button>
        </>
      }>
      <div className="mb-3 flex flex-wrap items-center gap-1.5">
        {e.number ? <Badge tone="ok">Validée · {e.number}</Badge> : <Badge>Pas encore validée</Badge>}
        {e.automatic && <Badge>Automatique</Badge>}
        {e.bankLineId && <Badge tone="ok">Vue sur le relevé</Badge>}
      </div>
      {!e.number && e.supplier && edit && <ChooseAccount key={e.id} e={e} />}
      {e.review && !(e.supplier && !e.number) && <p className="mb-3 text-[12.5px] text-warn">{e.review}</p>}
      <EntryLines lines={e.lines} link year={e.date.slice(0, 4)} />
      {e.automatic && <p className="mt-3 text-[12px] text-fg-subtle">{e.number ? "Validée : si le document change, l'application fait une écriture d'annulation et une nouvelle." : "Cette écriture suit son document : corrigez le document, elle changera avec lui."}</p>}
      {reversing && <ReverseDialog e={e} fix={reversing === "fix"} onClose={() => setReversing(null)} onDone={(date) => (reversing === "fix" ? onCopy(date) : onClose())} />}
    </Dialog>
  );
}

/** Teaches the account of a purchase: for this invoice, or for the supplier from now on. */
function ChooseAccount({ e }: { e: Entry }) {
  const present = e.lines.find((l) => l.debit > 0 && /^[236]/.test(l.account))?.account ?? null;
  const [account, setAccount] = useState<string | null>(present);
  const [always, setAlways] = useState(true);
  const choose = useSave(() => api.post<Entry>(`${ENTRIES}/${e.id}/account`, { account, always }), { once: true, invalidate: REFRESH, success: always ? `Retenu pour ${e.supplier!.name}` : "Compte changé" });
  const agree = useSave(() => api.post<Entry>(`${ENTRIES}/${e.id}/reviewed`), { once: true, invalidate: REFRESH, success: "Écriture confirmée" });
  const same = account === present;
  return (
    <div className="mb-4 rounded-md border border-border bg-subtle/50 p-3">
      <p className="mb-2 text-[12.5px]">{e.review ?? "Cet achat est-il sur le bon compte ?"}</p>
      <div className="flex items-start gap-3">
        <div className="w-[320px]"><AccountPicker value={account} only={/^[236]/} allowClear={false} onChange={setAccount} /></div>
        <div className="pt-1.5"><Checkbox checked={always} onChange={setAlways} label={`Toujours pour ${e.supplier!.name}`} /></div>
        <span className="ml-auto flex gap-2">
          {e.review && same && !always ? <Button variant="primary" loading={agree.isPending} onClick={() => agree.mutate(undefined)}>C'est juste</Button>
            : <Button variant={e.review || !same ? "primary" : "secondary"} disabled={!account || (same && !always)} loading={choose.isPending} onClick={() => choose.mutate(undefined)}>{same ? "Confirmer ce compte" : "Changer le compte"}</Button>}
        </span>
      </div>
    </div>
  );
}

function ReverseDialog({ e, fix, onClose, onDone }: { e: Entry; fix: boolean; onClose: () => void; onDone: (date: string) => void }) {
  const f = useForm({ date: todayISO() });
  const save = useSave(() => api.post<Entry>(`${ENTRIES}/${e.id}/reverse`, f.values), { form: f, invalidate: REFRESH, success: fix ? "Écriture annulée : saisissez la bonne" : "Écriture inverse enregistrée", onSuccess: () => onDone(f.values.date) });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={fix ? "Corriger l'écriture" : "Écriture inverse"} description={fix ? "Elle est validée : on l'annule par son contraire, puis vous saisissez la bonne, déjà remplie." : "Une écriture validée ne se change pas : on l'annule par son contraire."} onSubmit={() => save.mutate(undefined)} className="w-[min(440px,calc(100vw-32px))]"
      footer={<><Button variant="ghost" onClick={onClose} shortcut="escape">Annuler</Button><Button variant="primary" type="submit" loading={save.isPending}>{fix ? "Annuler l'ancienne et continuer" : "Enregistrer"}</Button></>}>
      <Field label="Date" error={f.errors.date} required><DateInput autoFocus value={f.values.date} onValue={(d) => f.set("date", d)} /></Field>
    </Dialog>
  );
}

/* ───────────────────────────── typing ───────────────────────────── */

interface Line { key: number; account: string | null; partyId: number | null; label: string; debit: number | null; credit: number | null }
let keys = 0;
const line = (l: Partial<Line> = {}): Line => ({ key: ++keys, account: null, partyId: null, label: "", debit: null, credit: null, ...l });

/** Always one empty line waiting at the end. */
const waiting = (lines: Line[]) => { const last = lines.at(-1); return !last || last.account || last.debit || last.credit ? [...lines, line()] : lines; };

function EntryEditor({ entry: e, like, model, date, onClose }: { entry: Entry | null; like?: Entry; model?: number; date?: string; onClose: () => void }) {
  const journals = useJournals();
  const models = useModels(!e).data;
  const [managing, setManaging] = useState(false);
  /** Keep what is on screen as a model too. */
  const [keep, setKeep] = useState<{ name: string; monthly: boolean } | null>(null);
  const A = useLedgerSettings().data?.accounts;
  const from = e ?? like;
  const [round, setRound] = useState(0);
  const f = useForm({
    journal: (from?.journal ?? "OD") as JournalCode, date: e?.date ?? date ?? todayISO(), label: from?.label ?? "", piece: e?.piece ?? "", modelId: null as number | null,
    lines: waiting(from ? from.lines.map((l) => line({ account: l.account, partyId: l.partyId, label: l.label ?? "", debit: l.debit || null, credit: l.credit || null })) : [line(), line()]),
  });
  const v = f.values;
  const fill = (id: number | null) => {
    const m = models?.find((x) => x.id === id);
    f.setValues((old) => (m ? { ...old, modelId: m.id, journal: m.journal, label: m.label, lines: waiting(m.lines.map((l) => line({ account: l.account, partyId: l.partyId, label: l.label ?? "", debit: l.debit || null, credit: l.credit || null }))) } : { ...old, modelId: null }));
  };
  /** Already saved as a model: not twice when the entry was refused. */
  const kept = useRef<number | null>(null);
  const asked = useRef(model);
  useEffect(() => {
    if (!asked.current || !models) return;
    fill(asked.current);
    asked.current = undefined;
  });
  const kindOf = (account: string | null): PartyKind | null => (!A || !account ? null : account === A.customers ? "customer" : account === A.suppliers ? "supplier" : null);
  const parties = useParties(v.lines.some((l) => kindOf(l.account))).data;
  const [debit, credit] = [v.lines.reduce((n, l) => n + (l.debit ?? 0), 0), v.lines.reduce((n, l) => n + (l.credit ?? 0), 0)];
  const gap = debit - credit;
  const change = (key: number, patch: Partial<Line>) => f.set("lines", waiting(v.lines.map((l) => (l.key === key ? { ...l, ...patch } : l))));
  /** Puts what is missing on the first line without an amount, or on a new one. */
  const balance = () => {
    const missing = { debit: gap < 0 ? -gap : null, credit: gap > 0 ? gap : null };
    const empty = v.lines.find((l) => !l.debit && !l.credit);
    f.set("lines", waiting(empty ? v.lines.map((l) => (l === empty ? { ...l, ...missing } : l)) : [...v.lines, line(missing)]));
  };
  const body = () => ({
    journal: v.journal, date: v.date, label: v.label, piece: v.piece || null, modelId: v.modelId,
    lines: linesOf(v.lines.filter((l) => l.debit || l.credit)),
  });
  const linesOf = (list: Line[]) => list.filter((l) => l.account).map((l) => ({ account: l.account, partyKind: kindOf(l.account), partyId: kindOf(l.account) ? l.partyId : null, label: l.label || null, debit: l.debit ?? 0, credit: l.credit ?? 0 }));
  const save = useSave(async () => {
    // the model first: the entry is then its first one, and this month is done
    if (keep) kept.current ??= (await api.post<{ id: number }>(`${LEDGER}/models`, { ...keep, name: keep.name.trim() || v.label, journal: v.journal, label: v.label, lines: linesOf(v.lines) })).id;
    const all = { ...body(), ...(keep && { modelId: kept.current }) };
    return e ? api.put<Entry>(`${ENTRIES}/${e.id}`, all) : api.post<Entry>(ENTRIES, all);
  }, {
    form: f, invalidate: REFRESH, success: keep ? "Écriture et modèle enregistrés" : "Écriture enregistrée",
    onSuccess: () => {
      if (!next.current) return onClose();
      // same day, same journal: the pile of papers goes on
      setKeep(null);
      kept.current = null;
      f.reset({ ...v, label: "", piece: "", modelId: null, lines: [line(), line()] });
      setRound((n) => n + 1);
    },
  });
  const next = useRef(false);
  const submit = (more = false) => {
    next.current = more;
    if (v.lines.some((l) => !l.account && (l.debit || l.credit))) return f.setErrors({ lines: "Une ligne avec un montant n'a pas de compte." });
    save.mutate(undefined);
  };
  const lineError = f.errors.lines ?? f.errors.account ?? Object.entries(f.errors).find(([k]) => k.startsWith("lines."))?.[1];
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={e ? "Modifier l'écriture" : "Écriture libre"} className={WIDE} dirty={f.dirty} onSubmit={() => submit()}
      footer={
        <>
          <span className="mr-auto text-[12.5px]">{gap ? <span className="flex items-center gap-2 text-warn">Il manque {formatAmount(Math.abs(gap))} au {gap > 0 ? "crédit" : "débit"}<Button size="sm" onClick={balance}>Équilibrer</Button></span> : debit > 0 && <span className="text-ok">Équilibrée</span>}</span>
          <Button variant="ghost" onClick={onClose} shortcut="escape">Annuler</Button>
          {!e && <Button disabled={!!gap || !debit || save.isPending} title="Garde la date et le journal" onClick={() => submit(true)}>Enregistrer et saisir la suivante</Button>}
          <Button variant="primary" type="submit" disabled={!!gap || !debit} loading={save.isPending} shortcut="mod+enter">Enregistrer</Button>
        </>
      }>
      {!e && !!models?.length && (
        <div className="mb-3 flex items-center gap-2 text-[12.5px]">
          <Select value={v.modelId ?? ""} aria-label="Modèle" className="w-[280px]" onChange={(x) => fill(Number(x.target.value) || null)}>
            <option value="">Partir d'un modèle…</option>
            {models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </Select>
          <Button size="sm" variant="ghost" onClick={() => setManaging(true)}>Gérer les modèles</Button>
        </div>
      )}
      <div className="grid grid-cols-[150px_1fr_150px_170px] gap-3">
        <Field label="Date" error={f.errors.date} required><DateInput value={v.date} onValue={(d) => f.set("date", d)} /></Field>
        <Field label="Libellé" error={f.errors.label} required><Input key={round} autoFocus value={v.label} onChange={(x) => f.set("label", x.target.value)} /></Field>
        <Field label="N° de pièce" error={f.errors.piece}><Input value={v.piece} onChange={(x) => f.set("piece", x.target.value)} /></Field>
        <Field label="Journal"><Select value={v.journal} onChange={(x) => f.set("journal", x.target.value as JournalCode)}>{journals.all.filter((j) => j.code !== "AN").map((j) => <option key={j.code} value={j.code}>{j.label}</option>)}</Select></Field>
      </div>
      <div className="mt-4 grid grid-cols-[minmax(0,1fr)_128px_128px_24px] items-start gap-2">
        {["Compte", "Débit", "Crédit"].map((h, i) => <span key={h} className={`text-[11px] font-medium uppercase tracking-[0.04em] text-fg-subtle ${i ? "text-right" : ""}`}>{h}</span>)}<span />
        {v.lines.map((l, i) => {
          const kind = kindOf(l.account);
          return (
            <div key={l.key} className="contents">
              <div className="flex gap-2">
                <AccountPicker className="h-8" value={l.account} onChange={(account) => change(l.key, { account, partyId: null })} />
                {kind && <Combobox className="h-8" value={l.partyId} onChange={(partyId) => change(l.key, { partyId })} placeholder={kind === "customer" ? "Quel client ?" : "Quel fournisseur ?"} options={(parties?.[kind] ?? []).map((p) => ({ value: p.id, label: p.name, hint: p.code ?? undefined }))} />}
              </div>
              <AmountInput aria-label={`Débit, ligne ${i + 1}`} value={l.debit} onValue={(n) => change(l.key, { debit: n, ...(n && { credit: null }) })} />
              <AmountInput aria-label={`Crédit, ligne ${i + 1}`} value={l.credit} onValue={(n) => change(l.key, { credit: n, ...(n && { debit: null }) })} />
              <button type="button" tabIndex={-1} aria-label={`Retirer la ligne ${i + 1}`} className="flex h-8 items-center justify-center rounded text-fg-subtle hover:text-fg" onClick={() => f.set("lines", waiting(v.lines.filter((x) => x !== l)))}><X size={14} /></button>
            </div>
          );
        })}
      </div>
      <div className="mt-2 flex items-center justify-between">
        <Button size="sm" variant="ghost" icon={<Plus size={13} />} onClick={() => f.set("lines", [...v.lines, line()])}>Ajouter une ligne</Button>
        {lineError && <span role="alert" className="text-[12px] text-danger">{lineError}</span>}
      </div>
      {!v.modelId && (
        <div className="mt-3 flex min-h-8 items-center gap-4 border-t border-border pt-3">
          <Checkbox checked={!!keep} onChange={(on) => setKeep(on ? { name: "", monthly: false } : null)} label="Garder comme modèle" />
          {keep && <><Input autoFocus aria-label="Nom du modèle" className="w-[240px]" placeholder={v.label || "Nom du modèle"} value={keep.name} onChange={(x) => setKeep({ ...keep, name: x.target.value })} /><Checkbox checked={keep.monthly} onChange={(monthly) => setKeep({ ...keep, monthly })} label="Revient chaque mois" /></>}
        </div>
      )}
      {managing && <ModelsDialog onClose={() => setManaging(false)} />}
    </Dialog>
  );
}

/** The models kept: renamed, expected every month or not, removed. */
export function ModelsDialog({ onClose }: { onClose: () => void }) {
  const models = useModels().data;
  const confirm = useConfirm();
  const save = useSave(({ id, ...m }: EntryModel) => api.put(`${LEDGER}/models/${id}`, m), { invalidate: REFRESH });
  const remove = useSave((m: EntryModel) => api.del(`${LEDGER}/models/${m.id}`), { once: true, invalidate: REFRESH, success: "Modèle supprimé" });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Modèles d'écritures" description="Un modèle garde les comptes, et les montants s'ils sont toujours les mêmes." footer={<Button variant="primary" onClick={onClose}>Fermer</Button>}>
      {!models?.length ? <p className="text-[12.5px] text-fg-muted">Aucun modèle. Cochez « Garder comme modèle » en saisissant une écriture.</p> : (
        <ul className="flex flex-col gap-2">
          {models.map((m) => (
            <li key={m.id} className="flex items-center gap-3">
              <Input aria-label={`Nom du modèle ${m.name}`} defaultValue={m.name} onBlur={(x) => { const name = x.target.value.trim(); if (name && name !== m.name) save.mutate({ ...m, name }); }} />
              <span className="shrink-0"><Checkbox checked={m.monthly} onChange={(monthly) => save.mutate({ ...m, monthly })} label="Chaque mois" /></span>
              <Button size="icon" variant="ghost" aria-label={`Supprimer le modèle ${m.name}`} title="Supprimer" onClick={async () => { if (await confirm({ title: `Supprimer le modèle « ${m.name} » ?`, message: "Les écritures déjà faites restent.", danger: true, confirmLabel: "Supprimer" })) remove.mutate(m); }}><Trash2 size={14} /></Button>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
