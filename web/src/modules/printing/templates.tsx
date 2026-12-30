import { useMemo, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { Copy, CopyPlus, MoreHorizontal, Pencil, Plus, Star, Trash2 } from "lucide-react";
import { isPrintKind, PRESETS, presetsOf, presetTemplate, PRINT_KIND_IDS, PRINT_KINDS, samplePrintData, type PresetId, type PrintKind, type PrintTemplate } from "@app/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useSave } from "@/lib/form";
import { cn } from "@/lib/utils";
import { openAppMenuAt } from "@/components/app-menu";
import { LoadError, loadFailed } from "@/components/load-error";
import { FitSwitch, PageStage, useFit } from "@/components/print/stage";
import { CLASSIC_NAME, factory, TEMPLATES, usePrintTemplates, useSavedTemplate, type TemplateSummary } from "@/components/print/templates";
import { PrintThumb } from "@/components/print/view";
import type { MenuEntry } from "@/components/row-menu";
import { Button, Spinner } from "@/components/ui/button";
import { Dialog, useConfirm } from "@/components/ui/dialog";
import { Field } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Badge, EmptyState, PageHeader } from "@/components/ui/misc";
import { activeModules } from "../registry";
import { KIND_ICONS } from "./icons";
import { TrialSelect, useTrial } from "./trial";

/** Miniatures take advantage of a large screen. */
const thumbWidth = () => (window.innerWidth >= 1700 ? 156 : 116);
/** One of the user's templates, or one that comes with the application. */
type Choice = number | PresetId;

function Tile({ kind, template, name, note, on, isDefault, onPick, onOpen, onMenu }: {
  kind: PrintKind; template: PrintTemplate | null; name: string; note?: ReactNode; on: boolean; isDefault?: boolean; onPick: () => void; onOpen: () => void; onMenu?: (e: MouseEvent) => void;
}) {
  const { me } = useAuth();
  const THUMB = thumbWidth();
  const data = useMemo(() => samplePrintData(kind, me?.company ?? {}), [kind, me?.company]);
  return (
    <div className="group relative" style={{ width: THUMB }} onContextMenu={onMenu}>
      <button type="button" aria-pressed={on} title={name} onClick={onPick} onDoubleClick={onOpen} className="block w-full rounded-md text-left">
        <span
          className={cn("flex items-start justify-center overflow-hidden rounded-md border border-border bg-white transition-shadow group-hover:border-border-strong", on && "border-fg ring-2 ring-fg group-hover:border-fg")}
          style={{ height: Math.round(THUMB * 1.4142) }}
        >
          {template && <PrintThumb kind={kind} template={template} data={data} width={THUMB - 2} />}
        </span>
        <span className={cn("mt-1.5 flex items-center gap-1 text-[12.5px]", on ? "font-semibold" : "font-medium", onMenu && "pr-5")}>
          <span className="truncate">{name}</span>
          {isDefault && <Star size={11} fill="currentColor" className="shrink-0" aria-label="Par défaut" />}
        </span>
        {note && <span className="block text-[11.5px] leading-snug text-fg-muted">{note}</span>}
      </button>
      {onMenu && <button type="button" aria-label={`Actions de ${name}`} title="Actions" onClick={onMenu} style={{ top: Math.round(THUMB * 1.4142) + 5 }} className="absolute -right-1 rounded p-0.5 text-fg-subtle hover:bg-hover hover:text-fg"><MoreHorizontal size={15} /></button>}
    </div>
  );
}

function OwnTile({ t, ...rest }: { t: TemplateSummary; on: boolean; onPick: () => void; onOpen: () => void; onMenu: (e: MouseEvent) => void }) {
  return <Tile kind={t.kind} template={useSavedTemplate(t.id).data?.content ?? null} name={t.name} isDefault={t.isDefault} {...rest} />;
}

/** All the ways to print each document: the documents, their templates, and the page as it comes out. */
export function TemplatesPage() {
  const { me } = useAuth();
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const confirm = useConfirm();
  const list = usePrintTemplates();
  const [reusing, setReusing] = useState<TemplateSummary | null>(null);
  const setDefault = useSave(({ kind, id }: { kind: PrintKind; id: number | null }) => api.put(`/printing/defaults/${kind}`, { id }), { once: true, invalidate: [[TEMPLATES]], success: "Modèle par défaut changé" });
  const remove = useSave((id: number) => api.del(`${TEMPLATES}/${id}`), { once: true, invalidate: [[TEMPLATES]], success: "Modèle supprimé" });
  const enabled = new Set(activeModules(me).flatMap((m) => m.prints ?? []).map((p) => p.kind));
  const kinds = PRINT_KIND_IDS.filter((k) => enabled.has(k));
  const groups = [...new Set(kinds.map((k) => PRINT_KINDS[k].group))];

  // kept here, and in the address to find it again: the router may put a change of address off, and a quick second click would undo the first
  const [at, setAt] = useState(() => ({ doc: params.get("doc"), modele: params.get("modele") }));
  const asked = at.doc;
  const kind = isPrintKind(asked) && enabled.has(asked) ? asked : kinds[0];
  const own = (list.data ?? []).filter((t) => t.kind === kind);
  const byDefault = own.find((t) => t.isDefault);
  const wanted = at.modele;
  const presets = kind ? presetsOf(kind).filter((p) => p !== "classic") : [];
  const choice: Choice = own.find((t) => String(t.id) === wanted)?.id ?? (wanted === "classic" ? "classic" : presets.find((p) => p === wanted)) ?? byDefault?.id ?? "classic";
  const go = (k: PrintKind, c?: Choice) => {
    setAt({ doc: k, modele: c === undefined ? null : String(c) });
    setParams(c === undefined ? { doc: k } : { doc: k, modele: String(c) }, { replace: true });
  };
  const open = (c: Choice) => nav(typeof c === "number" ? `/printing/${c}` : `/printing/new?kind=${kind}&preset=${c}`);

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
  const menu = (t: TemplateSummary) => (e: MouseEvent) => { e.preventDefault(); e.stopPropagation(); openAppMenuAt(e.currentTarget, e.clientX, e.clientY, actions(t)); };
  const onArrows = (e: KeyboardEvent<HTMLElement>) => {
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    const next = step && kinds[kinds.indexOf(kind) + step];
    if (!step) return;
    e.preventDefault();
    if (!next) return;
    go(next);
    e.currentTarget.querySelector<HTMLElement>(`[data-kind="${next}"]`)?.focus();
  };

  if (loadFailed(list)) return <LoadError query={list} />;
  if (!kind) return <EmptyState title="Aucun document à imprimer" />;
  const chosen = own.find((t) => t.id === choice);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader title="Modèles d'impression" subtitle="Comment s'impriment vos documents. Un même document peut avoir plusieurs modèles." />
      <div className="flex min-h-0 flex-1">
        <nav aria-label="Documents" onKeyDown={onArrows} className="flex w-[206px] shrink-0 flex-col gap-3 overflow-y-auto border-r border-border bg-panel p-2.5">
          {groups.map((g) => (
            <div key={g} className="flex flex-col gap-px">
              <h2 className="px-2 pb-1 text-[11.5px] font-medium text-fg-subtle">{g}</h2>
              {kinds.filter((k) => PRINT_KINDS[k].group === g).map((k) => {
                const Icon = KIND_ICONS[k];
                const count = (list.data ?? []).filter((t) => t.kind === k).length;
                return (
                  <button
                    key={k} type="button" data-kind={k} aria-current={k === kind || undefined} tabIndex={k === kind ? 0 : -1} onClick={() => go(k)}
                    className={cn("flex h-[30px] shrink-0 items-center gap-2.5 rounded-md px-2 text-left text-[13px] transition-colors", k === kind ? "bg-muted font-medium text-fg" : "text-fg-muted hover:bg-hover hover:text-fg")}
                  >
                    <Icon size={15} strokeWidth={1.75} className="shrink-0" />
                    <span className="min-w-0 flex-1 truncate">{PRINT_KINDS[k].label}</span>
                    {count > 0 && <span className="tnum text-[11.5px] text-fg-subtle" title={count > 1 ? `${count} modèles à vous` : "1 modèle à vous"}>{count}</span>}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="min-w-0 flex-1 overflow-y-auto px-5 py-4">
          <section>
            <h3 className="mb-3 text-[13px] font-semibold">{PRINT_KINDS[kind].label} : vos modèles</h3>
            <div className="flex flex-wrap gap-x-3.5 gap-y-4">
              <Tile key={kind} kind={kind} template={factory(kind)} name={CLASSIC_NAME} note={own.length ? undefined : "Fourni avec l'application"} isDefault={!byDefault} on={choice === "classic"} onPick={() => go(kind, "classic")} onOpen={() => open("classic")} />
              {own.map((t) => <OwnTile key={t.id} t={t} on={choice === t.id} onPick={() => go(kind, t.id)} onOpen={() => open(t.id)} onMenu={menu(t)} />)}
            </div>
          </section>
          <section className="mt-6" data-print-starts>
            <h3 className="text-[13px] font-semibold">Nouveau modèle</h3>
            <p className="mb-3 text-[12px] text-fg-muted">Choisissez un point de départ : tout se change ensuite.</p>
            <div className="flex flex-wrap gap-x-3.5 gap-y-4">
              {presets.map((p) => <Start key={`${kind}-${p}`} kind={kind} preset={p} on={choice === p} onPick={() => go(kind, p)} onOpen={() => open(p)} />)}
            </div>
          </section>
        </div>

        <Preview
          key={kind} kind={kind} choice={choice} t={chosen} isDefault={choice === "classic" ? !byDefault : !!chosen?.isDefault} onOpen={() => open(choice)} onMenu={chosen && menu(chosen)}
          onDefault={chosen || choice === "classic" ? () => setDefault.mutate({ kind, id: chosen?.id ?? null }) : undefined}
        />
      </div>
      {reusing && <Reuse t={reusing} kinds={kinds.filter((k) => k !== reusing.kind)} onClose={() => setReusing(null)} />}
    </div>
  );
}

function Start({ kind, preset, ...rest }: { kind: PrintKind; preset: PresetId; on: boolean; onPick: () => void; onOpen: () => void }) {
  const template = useMemo(() => presetTemplate(kind, preset), [kind, preset]);
  return <Tile kind={kind} template={template} name={PRESETS[preset].label} note={PRESETS[preset].hint} {...rest} />;
}

/** The chosen template in large, on an example or on a document of the user. */
function Preview({ kind, choice, t, isDefault, onOpen, onMenu, onDefault }: {
  kind: PrintKind; choice: Choice; t?: TemplateSummary; isDefault: boolean; onOpen: () => void; onMenu?: (e: MouseEvent) => void;
  /** Not for a starting point: it has to be saved as a template first. */
  onDefault?: () => void;
}) {
  const saved = useSavedTemplate(t?.id ?? null);
  const template = useMemo(() => (typeof choice === "number" ? saved.data?.content : choice === "classic" ? factory(kind) : presetTemplate(kind, choice)), [choice, kind, saved.data]);
  const trial = useTrial(kind);
  const [fit, setFit] = useFit();
  const [pages, setPages] = useState(0);
  return (
    <section aria-label="Aperçu du modèle" className="flex w-[43%] shrink-0 flex-col border-l border-border bg-panel" data-print-preview>
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-4">
        <h3 className="truncate text-[13.5px] font-semibold">{t?.name ?? PRESETS[choice as PresetId].label}</h3>
        {isDefault && <Badge><Star size={10} fill="currentColor" /> Par défaut</Badge>}
        <span className="flex-1" />
        {!isDefault && onDefault && <Button variant="ghost" size="icon" aria-label="Utiliser par défaut" title="Utiliser par défaut" onClick={onDefault}><Star size={15} /></Button>}
        {onMenu && <Button variant="ghost" size="icon" aria-label="Autres actions" title="Autres actions" onClick={onMenu}><MoreHorizontal size={16} /></Button>}
        <Button variant="primary" icon={t ? <Pencil size={14} /> : <Plus size={14} />} onClick={onOpen}>{t ? "Modifier" : "Créer un modèle"}</Button>
      </header>
      <div className="flex h-10 shrink-0 items-center gap-3 border-b border-border px-4">
        <TrialSelect trial={trial} className="h-7 w-[190px] text-[12px]" />
        <span className="tnum min-w-0 flex-1 truncate text-right text-[12px] text-fg-muted">{pages > 0 && (pages > 1 ? `${pages} pages` : "1 page")}</span>
        <FitSwitch fit={fit} onFit={setFit} />
      </div>
      {loadFailed(trial.real) && <LoadError query={trial.real} compact />}
      {t && loadFailed(saved) ? <LoadError query={saved} compact />
        : template ? <PageStage kind={kind} template={template} data={trial.data} fit={fit} onReady={setPages} />
          : <div className="flex flex-1 items-center justify-center bg-muted"><Spinner /></div>}
    </section>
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
