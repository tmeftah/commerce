import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { FileText, MoveHorizontal } from "lucide-react";
import { paperOf, type PrintData, type PrintKind, type PrintTemplate } from "@app/shared";
import { cn } from "@/lib/utils";
import { PrintPages } from "./pages";
import { MM } from "./sheet-table";

/** The whole page in sight, or as wide as there is room for. */
export type Fit = "page" | "width";

const KEY = "print-fit";
/** Remembered from one page to the next. */
export function useFit() {
  const [fit, setFit] = useState<Fit>(() => (localStorage.getItem(KEY) === "width" ? "width" : "page"));
  return [fit, (f: Fit) => { setFit(f); localStorage.setItem(KEY, f); }] as const;
}

export function FitSwitch({ fit, onFit }: { fit: Fit; onFit: (f: Fit) => void }) {
  const choice = (f: Fit, label: string, Icon: typeof FileText) => (
    <button
      type="button" tabIndex={-1} aria-label={label} title={label} aria-pressed={fit === f} onMouseDown={(e) => e.preventDefault()} onClick={() => onFit(f)}
      className={cn("flex h-6 w-7 items-center justify-center rounded text-fg-muted transition-colors hover:text-fg", fit === f && "bg-panel text-fg shadow-soft ring-1 ring-border")}
    ><Icon size={14} strokeWidth={1.75} /></button>
  );
  return <div className="flex shrink-0 gap-0.5 rounded-md bg-subtle p-0.5">{choice("page", "Page entière", FileText)}{choice("width", "Toute la largeur", MoveHorizontal)}</div>;
}

/** Printed pages at the size of the room there is, side by side when several fit. */
export function PageStage({ kind, template, data, fit, onReady, pad = 20, className }: {
  kind: PrintKind; template: PrintTemplate; data: PrintData; fit: Fit;
  /** The pages are there; `height`: of the first one, in CSS pixels at full size. */
  onReady?: (pages: number, height: number) => void;
  pad?: number;
  className?: string;
}) {
  const outer = useRef<HTMLDivElement>(null), inner = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ w: 0, h: 0 });
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const el = outer.current!;
    const measure = () => setRoom((now) => (now.w === el.clientWidth && now.h === el.clientHeight ? now : { w: el.clientWidth, h: el.clientHeight }));
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  useEffect(() => {
    // the height at full size: drawing it smaller doesn't change it
    const seen = new ResizeObserver(() => setHeight(inner.current?.offsetHeight ?? 0));
    seen.observe(inner.current!);
    return () => seen.disconnect();
  }, []);
  const paper = paperOf(template.page);
  const w = Math.max(80, room.w - 2 * pad), h = Math.max(80, room.h - 2 * pad);
  const wide = w / (paper.w * MM);
  // a roll is as long as what is on it; a very long one stays readable
  const zoom = fit === "page" ? Math.min(wide, paper.h === null ? Math.min(1.25, Math.max(0.55, h / (height || h))) : h / (paper.h * MM), 1.5) : Math.min(wide, 1.75);
  return (
    <div ref={outer} className={cn("print-stage min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden bg-muted [scrollbar-gutter:stable] print:bg-white", className)}>
      <div className="print-stage-size overflow-hidden print:overflow-visible" style={{ height: height * zoom + 2 * pad }}>
        <div ref={inner} className={cn("print-stage-pages", !room.w && "invisible")} style={{ width: w / zoom + 1, transform: `translate(${pad}px, ${pad}px) scale(${zoom})` }}>
          <PrintPages kind={kind} template={template} data={data} onReady={(pages) => onReady?.(pages, inner.current?.querySelector<HTMLElement>(".print-page")?.offsetHeight ?? 0)} />
        </div>
      </div>
    </div>
  );
}
