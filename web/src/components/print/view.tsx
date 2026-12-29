import { useEffect, useRef, useState } from "react";
import { DropdownMenu } from "radix-ui";
import { Link, useSearchParams } from "react-router";
import { Check, ChevronDown, Printer } from "lucide-react";
import { contentWidth, paperOf, type PrintData, type PrintKind } from "@app/shared";
import { useAuth } from "@/lib/auth";
import { LoadError } from "@/components/load-error";
import { Button, Spinner } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { PrintPages } from "./pages";
import { MM } from "./sheet-table";
import { CLASSIC, CLASSIC_NAME, usePrintTemplate, usePrintTemplates } from "./templates";

/** A document on screen as it comes out of the printer. Opens the print dialog by itself. */
export function PrintView({ kind, title, data }: { kind: PrintKind | null; title: string; data: PrintData | null }) {
  const { can, hasModule } = useAuth();
  const [params, setParams] = useSearchParams();
  const { choices, chosen, template, failed } = usePrintTemplate(kind, params.get("modele"));
  const [ready, setReady] = useState(false);
  const asked = useRef(false);
  const roll = useRef<HTMLDivElement>(null);
  const [rollHeight, setRollHeight] = useState<number | null>(null);

  useEffect(() => {
    if (title) document.title = title;
  }, [title]);
  useEffect(() => {
    if (!ready || asked.current) return;
    asked.current = true; // choosing another template must not open the dialog again
    setTimeout(() => window.print(), 150);
  }, [ready]);

  if (failed) return <LoadError query={failed} />;
  if (!kind || !data || !template) return <div className="flex h-full items-center justify-center"><Spinner /></div>;
  const paper = paperOf(template.page);
  const height = paper.h ?? rollHeight;

  return (
    <div className="h-full overflow-auto bg-muted print:h-auto print:overflow-visible print:bg-white">
      {height && <style>{`@page { size: ${paper.w}mm ${height}mm; margin: 0 }`}</style>}
      <div className="no-print sticky top-0 z-10 flex items-center justify-center gap-3 border-b border-border bg-panel py-2 text-[12.5px]">
        <Button variant="primary" icon={<Printer size={14} />} disabled={!ready} onClick={() => window.print()}>Imprimer</Button>
        {choices.length > 0 && (
          <label className="flex items-center gap-2 text-fg-muted">
            Modèle
            <Select className="w-[200px]" value={chosen?.id ?? CLASSIC} onChange={(e) => { setReady(false); setParams((p) => { p.set("modele", e.target.value); return p; }, { replace: true }); }}>
              <option value={CLASSIC}>{CLASSIC_NAME}</option>
              {choices.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </Select>
          </label>
        )}
        {hasModule("printing") && can("printing.templates.manage") && (
          <Link className="text-fg-muted hover:text-fg hover:underline" to={chosen ? `/printing/${chosen.id}` : `/printing/new?kind=${kind}`}>{chosen ? "Modifier le modèle" : "Créer un modèle"}</Link>
        )}
        <Button onClick={() => window.close()}>Fermer</Button>
      </div>
      <div ref={roll} className="mx-auto w-fit py-6 print:m-0 print:w-auto print:p-0">
        <PrintPages
          kind={kind} template={template} data={data}
          onReady={() => {
            if (paper.h === null) setRollHeight(Math.ceil((roll.current?.querySelector(".print-page")?.getBoundingClientRect().height ?? 0) / MM) + 2);
            setReady(true);
          }}
        />
      </div>
    </div>
  );
}

/** Miniature of the first page. */
export function PrintThumb({ kind, template, data, width }: { kind: PrintKind; template: Parameters<typeof PrintPages>[0]["template"]; data: PrintData; width: number }) {
  const paper = paperOf(template.page);
  const k = width / (paper.w * MM);
  return (
    <div aria-hidden className="pointer-events-none relative overflow-hidden bg-white" style={{ width, height: Math.min(width * 1.4142, paper.h ? paper.h * MM * k : Infinity) }}>
      <div className="print-thumb absolute left-0 top-0 origin-top-left" style={{ transform: `scale(${k})`, width: `${Math.max(paper.w, contentWidth(template))}mm` }}>
        <PrintPages kind={kind} template={template} data={data} only={1} />
      </div>
    </div>
  );
}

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
