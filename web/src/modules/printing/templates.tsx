import { useMemo, useState, type MouseEvent } from "react";
import { Link, useNavigate } from "react-router";
import { CopyPlus, Copy, MoreHorizontal, Pencil, Plus, Star, Trash2 } from "lucide-react";
import { PRESETS, presetsOf, presetTemplate, PRINT_KIND_IDS, PRINT_KINDS, samplePrintData, type PrintKind, type PrintTemplate } from "@app/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useSave } from "@/lib/form";
import { openAppMenuAt } from "@/components/app-menu";
import { LoadError, loadFailed } from "@/components/load-error";
import { CLASSIC_NAME, factory, TEMPLATES, usePrintTemplates, useSavedTemplate, type TemplateSummary } from "@/components/print/templates";
import { PrintThumb } from "@/components/print/view";
import type { MenuEntry } from "@/components/row-menu";
import { Button } from "@/components/ui/button";
import { Dialog, useConfirm } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/input";
import { Badge, PageHeader } from "@/components/ui/misc";
import { activeModules } from "../registry";

const THUMB = 132;

function useSample(kind: PrintKind) {
  const { me } = useAuth();
  return useMemo(() => samplePrintData(kind, me?.company ?? {}), [kind, me?.company]);
}

function Thumb({ kind, template }: { kind: PrintKind; template: PrintTemplate | null }) {
  const data = useSample(kind);
  return (
    <div className="flex items-start justify-center overflow-hidden rounded-md border border-border bg-white transition-colors group-hover:border-border-strong" style={{ width: THUMB, height: THUMB * 1.4142 }}>
      {template && <PrintThumb kind={kind} template={template} data={data} width={THUMB - 2} />}
    </div>
  );
}

function Card({ kind, t, actions }: { kind: PrintKind; t: TemplateSummary; actions: (t: TemplateSummary) => MenuEntry[][] }) {
  const saved = useSavedTemplate(t.id);
  const menu = (e: MouseEvent) => { e.preventDefault(); e.stopPropagation(); openAppMenuAt(e.currentTarget, e.clientX, e.clientY, actions(t)); };
  return (
    <div className="group relative" style={{ width: THUMB }} onContextMenu={menu}>
      <Link to={`/printing/${t.id}`} className="block rounded-md" title={`Modifier « ${t.name} »`}><Thumb kind={kind} template={saved.data?.content ?? null} /></Link>
      <div className="mt-1.5 flex items-start gap-1">
        <Link to={`/printing/${t.id}`} tabIndex={-1} className="min-w-0 flex-1 truncate text-[12.5px] font-medium hover:underline" title={t.name}>{t.name}</Link>
        <button type="button" aria-label={`Actions de ${t.name}`} onClick={menu} className="-mr-1 rounded p-0.5 text-fg-subtle hover:bg-hover hover:text-fg"><MoreHorizontal size={15} /></button>
      </div>
      {t.isDefault && <Badge className="mt-1"><Star size={10} fill="currentColor" /> Par défaut</Badge>}
    </div>
  );
}

/** All the ways to print each document. */
export function TemplatesPage() {
  const { me } = useAuth();
  const nav = useNavigate();
  const confirm = useConfirm();
  const list = usePrintTemplates();
  const [creating, setCreating] = useState<PrintKind | null>(null);
  const [reusing, setReusing] = useState<TemplateSummary | null>(null);
  const setDefault = useSave(({ kind, id }: { kind: PrintKind; id: number | null }) => api.put(`/printing/defaults/${kind}`, { id }), { once: true, invalidate: [[TEMPLATES]], success: "Modèle par défaut changé" });
  const remove = useSave((id: number) => api.del(`${TEMPLATES}/${id}`), { once: true, invalidate: [[TEMPLATES]], success: "Modèle supprimé" });
  const enabled = new Set(activeModules(me).flatMap((m) => m.prints ?? []).map((p) => p.kind));
  const kinds = PRINT_KIND_IDS.filter((k) => enabled.has(k));
  const groups = [...new Set(kinds.map((k) => PRINT_KINDS[k].group))];

  const actions = (t: TemplateSummary): MenuEntry[][] => [
    [
      { id: "edit", label: "Modifier", icon: Pencil, run: () => nav(`/printing/${t.id}`) },
      { id: "duplicate", label: "Dupliquer", icon: Copy, run: () => nav(`/printing/new?kind=${t.kind}&from=${t.id}`) },
      { id: "reuse", label: "Reprendre pour un autre document…", icon: CopyPlus, run: () => setReusing(t) },
      { id: "default", label: t.isDefault ? "Ne plus utiliser par défaut" : "Utiliser par défaut", icon: Star, run: () => setDefault.mutate({ kind: t.kind, id: t.isDefault ? null : t.id }) },
    ],
    [{
      id: "delete", label: "Supprimer", icon: Trash2, danger: true,
      run: () => void confirm({ title: `Supprimer « ${t.name} » ?`, message: t.isDefault ? `C'est le modèle par défaut : ${PRINT_KINDS[t.kind].label} s'imprimera de nouveau avec le modèle ${CLASSIC_NAME}.` : "Les documents déjà imprimés ne changent pas.", danger: true, confirmLabel: "Supprimer" }).then((ok) => ok && remove.mutate(t.id)),
    }],
  ];

  if (loadFailed(list)) return <LoadError query={list} />;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader title="Modèles d'impression" subtitle="Comment s'impriment vos documents. Un même document peut avoir plusieurs modèles." />
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
        {groups.map((g) => (
          <section key={g} className="mb-7">
            <h2 className="mb-3 text-[13px] font-semibold">{g}</h2>
            <div className="flex flex-col divide-y divide-border rounded-lg border border-border bg-panel shadow-soft">
              {kinds.filter((k) => PRINT_KINDS[k].group === g).map((kind) => {
                const own = (list.data ?? []).filter((t) => t.kind === kind);
                return (
                  <div key={kind} className="flex gap-5 p-4" data-kind={kind}>
                    <div className="flex w-[170px] shrink-0 flex-col items-start gap-2">
                      <h3 className="text-[13px] font-medium">{PRINT_KINDS[kind].label}</h3>
                      <Button size="sm" icon={<Plus size={13} />} onClick={() => setCreating(kind)}>Nouveau modèle</Button>
                    </div>
                    <div className="flex min-w-0 flex-1 flex-wrap gap-4">
                      <div style={{ width: THUMB }} className="group">
                        <Link to={`/printing/new?kind=${kind}`} title="Créer un modèle à partir de celui-ci" className="block rounded-md"><Thumb kind={kind} template={factory(kind)} /></Link>
                        <div className="mt-1.5 truncate text-[12.5px] font-medium">{CLASSIC_NAME}</div>
                        {own.some((t) => t.isDefault)
                          ? <button type="button" className="mt-0.5 text-[11.5px] text-fg-muted hover:text-fg hover:underline" onClick={() => setDefault.mutate({ kind, id: null })}>Utiliser par défaut</button>
                          : <Badge className="mt-1"><Star size={10} fill="currentColor" /> Par défaut</Badge>}
                      </div>
                      {own.map((t) => <Card key={t.id} kind={kind} t={t} actions={actions} />)}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </div>
      {creating && <NewTemplate kind={creating} onClose={() => setCreating(null)} />}
      {reusing && <Reuse t={reusing} kinds={kinds.filter((k) => k !== reusing.kind)} onClose={() => setReusing(null)} />}
    </div>
  );
}

function NewTemplate({ kind, onClose }: { kind: PrintKind; onClose: () => void }) {
  const nav = useNavigate();
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()} title={`Nouveau modèle : ${PRINT_KINDS[kind].label}`} description="Choisissez un point de départ : tout se change ensuite." className="w-[min(800px,calc(100vw-32px))]">
      <div className="flex flex-wrap gap-4">
        {presetsOf(kind).map((p) => (
          <button key={p} type="button" className="group flex flex-col items-start text-left" style={{ width: THUMB }} onClick={() => nav(`/printing/new?kind=${kind}&preset=${p}`)}>
            <Thumb kind={kind} template={p === "classic" ? factory(kind) : presetTemplate(kind, p)} />
            <span className="mt-1.5 text-[12.5px] font-medium">{PRESETS[p].label}</span>
            <span className="text-[11.5px] leading-snug text-fg-muted">{PRESETS[p].hint}</span>
          </button>
        ))}
      </div>
    </Dialog>
  );
}

function Reuse({ t, kinds, onClose }: { t: TemplateSummary; kinds: PrintKind[]; onClose: () => void }) {
  const nav = useNavigate();
  const [kind, setKind] = useState(kinds[0]);
  const go = () => nav(`/printing/new?kind=${kind}&from=${t.id}`);
  return (
    <Dialog
      open onOpenChange={(v) => !v && onClose()} title={`Reprendre « ${t.name} »`} description="Pour donner la même présentation à un autre document." onSubmit={go}
      footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="primary" type="submit">Continuer</Button></>}
    >
      <Field label="Document" hint="Les champs qui n'existent pas pour ce document vous seront signalés."><Select autoFocus value={kind} onChange={(e) => setKind(e.target.value as PrintKind)}>{kinds.map((k) => <option key={k} value={k}>{PRINT_KINDS[k].label}</option>)}</Select></Field>
    </Dialog>
  );
}
