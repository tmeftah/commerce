import { memo, useEffect, useRef, useState } from "react";
import { DropdownMenu } from "radix-ui";
import { Link, useSearchParams } from "react-router";
import { Check, ChevronDown, Pencil, Printer } from "lucide-react";
import { contentWidth, paperOf, type PrintData, type PrintKind } from "@app/shared";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { LoadError } from "@/components/load-error";
import { Button, Spinner } from "@/components/ui/button";
import { PrintPages } from "./pages";
import { MM } from "./sheet-table";
import { FitSwitch, PageStage, useFit } from "./stage";
import { CLASSIC, CLASSIC_NAME, factory, usePrintTemplate, usePrintTemplates, useSavedTemplate } from "./templates";

/** A document on screen as it comes out of the printer. Opens the print dialog by itself. */
export function PrintView({ kind, title, data }: { kind: PrintKind | null; title: string; data: PrintData | null }) {
  const { can, hasModule } = useAuth();
  const [params, setParams] = useSearchParams();
  const { choices, chosen, template, failed } = usePrintTemplate(kind, params.get("modele"));
  const [pages, setPages] = useState(0);
  const [fit, setFit] = useFit();
  const asked = useRef(false);
  const [rollHeight, setRollHeight] = useState<number | null>(null);

  useEffect(() => {
    if (title) document.title = title;
  }, [title]);
  useEffect(() => {
    if (!pages || asked.current) return;
    asked.current = true; // choosing another template must not open the dialog again
    setTimeout(() => window.print(), 150);
  }, [pages]);

  if (failed) return <LoadError query={failed} />;
  if (!kind || !data) return <div className="flex h-full items-center justify-center"><Spinner /></div>;
  const paper = template && paperOf(template.page);
  const height = paper && (paper.h ?? rollHeight);
  const pick = (id: string | number) => { if (String(chosen?.id ?? CLASSIC) === String(id)) return; setPages(0); setParams((p) => { p.set("modele", String(id)); return p; }, { replace: true }); };

  return (
    <div className="flex h-full flex-col print:block print:h-auto">
      {paper && height && <style>{`@page { size: ${paper.w}mm ${height}mm; margin: 0 }`}</style>}
      <header className="no-print flex h-[52px] shrink-0 items-center gap-3 border-b border-border bg-panel px-4 text-[12.5px]">
        <Printer size={16} strokeWidth={1.75} className="shrink-0 text-fg-muted" />
        <h1 className="truncate text-[14.5px] font-semibold tracking-[-0.015em]">{title}</h1>
        <span className="tnum shrink-0 text-fg-muted">{pages > 0 && (pages > 1 ? `${pages} pages` : "1 page")}</span>
        <span className="flex-1" />
        {hasModule("printing") && can("printing.templates.manage") && (
          <Link className="flex h-8 shrink-0 items-center gap-2 rounded-md px-2.5 font-medium text-fg-muted hover:bg-hover hover:text-fg" to={chosen ? `/printing/${chosen.id}` : `/printing/new?kind=${kind}`}><Pencil size={14} />{chosen ? "Modifier le modèle" : "Créer un modèle"}</Link>
        )}
        <FitSwitch fit={fit} onFit={setFit} />
        <Button onClick={() => window.close()}>Fermer</Button>
        <Button variant="primary" icon={<Printer size={14} />} disabled={!pages} onClick={() => window.print()}>Imprimer</Button>
      </header>
      <div className="flex min-h-0 flex-1 print:block">
        {choices.length > 0 && (
          <nav aria-label="Modèle" className="no-print flex w-[164px] shrink-0 flex-col gap-4 overflow-y-auto border-r border-border bg-panel p-5">
            <PickTemplate kind={kind} data={data} id={null} name={CLASSIC_NAME} on={!chosen} onPick={() => pick(CLASSIC)} />
            {choices.map((t) => <PickTemplate key={t.id} kind={kind} data={data} id={t.id} name={t.name} on={t.id === chosen?.id} onPick={() => pick(t.id)} />)}
          </nav>
        )}
        {template ? (
          <PageStage
            kind={kind} template={template} data={data} fit={fit} pad={24}
            onReady={(n, px) => { if (paper!.h === null) setRollHeight(Math.ceil(px / MM) + 2); setPages(n); }}
          />
        ) : <div className="flex flex-1 items-center justify-center bg-muted"><Spinner /></div>}
      </div>
    </div>
  );
}

/** A template to print with, shown on this very document. */
function PickTemplate({ kind, data, id, name, on, onPick }: { kind: PrintKind; data: PrintData; id: number | null; name: string; on: boolean; onPick: () => void }) {
  const saved = useSavedTemplate(id);
  const template = id === null ? factory(kind) : saved.data?.content;
  return (
    <button type="button" aria-pressed={on} title={name} onClick={onPick} className="group shrink-0 rounded-md text-left">
      <span className={cn("block h-[173px] w-[124px] overflow-hidden rounded-md border border-border bg-white group-hover:border-border-strong", on && "border-fg ring-2 ring-fg group-hover:border-fg")}>
        {template && <PrintThumb kind={kind} template={template} data={data} width={122} />}
      </span>
      <span className={cn("mt-1.5 block w-[124px] truncate text-[12.5px]", on ? "font-semibold" : "text-fg-muted")}>{name}</span>
    </button>
  );
}

/** Miniatures wait for their turn, one at a time: laying out ten pages at once would hold up the click that asked for them. */
const waiting = new Set<() => void>();
let running = false;
const next = () => {
  const [first] = waiting;
  running = !!first;
  if (!first) return;
  waiting.delete(first);
  first();
  setTimeout(next);
};
function useTurn() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const go = () => setOn(true);
    waiting.add(go);
    if (!running) { running = true; setTimeout(next, 30); }
    return () => void waiting.delete(go);
  }, []);
  return on;
}

/** Miniature of the first page. */
export const PrintThumb = memo(function PrintThumb({ kind, template, data, width }: { kind: PrintKind; template: Parameters<typeof PrintPages>[0]["template"]; data: PrintData; width: number }) {
  const on = useTurn();
  const paper = paperOf(template.page);
  const k = width / (paper.w * MM);
  return (
    <div aria-hidden className="pointer-events-none relative overflow-hidden bg-white" style={{ width, height: Math.min(width * 1.4142, paper.h ? paper.h * MM * k : Infinity) }}>
      <div className="print-thumb absolute left-0 top-0 origin-top-left" style={{ transform: `scale(${k})`, width: `${Math.max(paper.w, contentWidth(template))}mm` }}>
        {on && <PrintPages kind={kind} template={template} data={data} only={1} />}
      </div>
    </div>
  );
});

/** « Imprimer », with a list next to it when there are several templates. */
export function PrintButton({ kind, url, label = "Imprimer" }: { kind: PrintKind; url: string; label?: string }) {
  const { can } = useAuth();
  const templates = (usePrintTemplates().data ?? []).filter((t) => t.kind === kind);
  const open = (id?: string | number) => window.open(id === undefined ? url : `${url}${url.includes("?") ? "&" : "?"}modele=${id}`, "_blank");
  const byDefault = templates.find((t) => t.isDefault);
  const item = "flex h-8 cursor-default items-center gap-2.5 rounded-md px-2 text-[13px] outline-none data-[highlighted]:bg-hover";
  const choice = (id: string | number, name: string, on: boolean) => (
    <DropdownMenu.Item key={id} className={item} onSelect={() => open(id)}>
      <Check size={14} className={on ? "text-fg-subtle" : "invisible"} />
      <span className="truncate">{name}</span>
    </DropdownMenu.Item>
  );
  return (
    <div className="flex items-center">
      <Button variant="ghost" icon={<Printer size={14} />} onClick={() => open()} shortcut="mod+p">{label}</Button>
      {templates.length > 0 && (
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild><Button variant="ghost" size="icon" className="-ml-1.5 w-6" aria-label="Choisir le modèle" title="Choisir le modèle"><ChevronDown size={14} /></Button></DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content align="end" sideOffset={4} className="z-50 w-[240px] rounded-lg border border-border bg-panel p-1 shadow-pop animate-pop">
              <DropdownMenu.Label className="px-2 py-1.5 text-[11.5px] text-fg-subtle">Imprimer avec le modèle</DropdownMenu.Label>
              {choice(CLASSIC, CLASSIC_NAME, !byDefault)}
              {templates.map((t) => choice(t.id, t.name, t === byDefault))}
              {can("printing.templates.manage") && (
                <>
                  <DropdownMenu.Separator className="my-1 h-px bg-border" />
                  <DropdownMenu.Item asChild className={item}><Link to="/printing">Modèles d'impression</Link></DropdownMenu.Item>
                </>
              )}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      )}
    </div>
  );
}
