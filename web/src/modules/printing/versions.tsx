import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { History, RotateCcw } from "lucide-react";
import { LIMITS, type PrintData, type PrintKind, type PrintTemplate } from "@app/shared";
import { api } from "@/lib/api";
import { cn, formatDateTime } from "@/lib/utils";
import { LoadError, loadFailed } from "@/components/load-error";
import { PageStage } from "@/components/print/stage";
import { TEMPLATES, type SavedTemplate } from "@/components/print/templates";
import { PrintThumb } from "@/components/print/view";
import { Button, Spinner } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";

export interface TemplateVersion { id: number; name: string; content: PrintTemplate; savedAt: string; savedByName: string | null; /** Images deleted since: their cells come back empty. */ lostImages: number }
/** Not under TEMPLATES: that one is refreshed at each save, this one only read when asked for. */
const VERSIONS = "print-versions";

/** What the template was before its last changes, in large. Taking one back is a change like any other: it can be undone, and is saved by the user. */
export function VersionsDialog({ saved, kind, data, onClose, onRestore }: { saved: SavedTemplate; kind: PrintKind; data: PrintData; onClose: () => void; onRestore: (v: TemplateVersion) => void }) {
  const q = useQuery({ queryKey: [VERSIONS, saved.id, saved.updatedAt], queryFn: async () => (await api.get<{ items: TemplateVersion[] }>(`${TEMPLATES}/${saved.id}/versions`)).items });
  const [picked, setPicked] = useState<number | null>(null);
  const versions = q.data ?? [];
  // the one before is what is looked for most often
  const id = picked ?? versions[0]?.id ?? 0;
  const version = versions.find((v) => v.id === id);
  const item = (key: number, content: PrintTemplate, title: string, note: string, name?: string) => (
    <button
      key={key} type="button" aria-pressed={id === key} onClick={() => setPicked(key)}
      className={cn("flex w-full shrink-0 items-center gap-3 rounded-lg border border-transparent p-2 text-left hover:bg-hover", id === key && "border-border-strong bg-muted hover:bg-muted")}
    >
      <span className="h-[82px] w-[58px] shrink-0 overflow-hidden rounded border border-border bg-white"><PrintThumb kind={kind} template={content} data={data} width={56} /></span>
      <span className="min-w-0 text-[12.5px]">
        <span className="block font-medium">{title}</span>
        <span className="block text-fg-muted">{note}</span>
        {name && name !== saved.name && <span className="block truncate text-[11.5px] text-fg-subtle" title={name}>« {name} »</span>}
      </span>
    </button>
  );
  return (
    <Dialog
      open onOpenChange={(v) => !v && onClose()} title={`Versions de « ${saved.name} »`} description={`Les ${LIMITS.versions} dernières versions sont gardées. Chaque enregistrement qui change la feuille en crée une.`}
      className="top-[5vh] h-[90vh] max-h-[90vh] w-[min(980px,calc(100vw-32px))]"
      footer={<>
        <span className="mr-auto text-[12px] text-fg-muted">{version?.lostImages ? "Une image de cette version a été supprimée depuis : sa cellule reviendra vide." : ""}</span>
        <Button variant="ghost" onClick={onClose}>Fermer</Button>
        <Button variant="primary" icon={<RotateCcw size={14} />} disabled={!version} onClick={() => version && onRestore(version)}>Reprendre cette version</Button>
      </>}
    >
      {loadFailed(q) ? <LoadError query={q} compact /> : !q.data ? <Spinner /> : (
        <div className="-mx-5 -my-4 flex h-[calc(100%+32px)]">
          <div className="flex w-[250px] shrink-0 flex-col gap-1 overflow-y-auto border-r border-border p-2.5">
            {item(0, saved.content, "Version actuelle", `Enregistrée le ${formatDateTime(saved.updatedAt)}`)}
            {versions.map((v) => item(v.id, v.content, formatDateTime(v.savedAt), v.savedByName ?? "", v.name))}
            {!versions.length && <p className="flex gap-2 px-2 py-3 text-[12.5px] text-fg-muted"><History size={15} className="mt-0.5 shrink-0" />Pas encore de version précédente : elle apparaîtra ici à votre prochain enregistrement.</p>}
          </div>
          <PageStage kind={kind} template={version?.content ?? saved.content} data={data} fit="page" className="rounded-none" />
        </div>
      )}
    </Dialog>
  );
}
