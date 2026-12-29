import { useState, type ReactNode } from "react";
import { Popover } from "radix-ui";
import {
  AlignCenter, AlignJustify, AlignLeft, AlignRight, AlignVerticalJustifyCenter, AlignVerticalJustifyEnd, AlignVerticalJustifyStart, Baseline, Bold, CaseUpper, ChevronDown,
  Grid2x2, ImagePlus, Italic, Merge, PaintBucket, Paintbrush, Redo2, RemoveFormatting, Underline, Undo2, WrapText,
} from "lucide-react";
import { BORDER_PRESETS, BORDER_STYLES, CELL_FORMATS, PRINT_FONTS, type BorderPreset, type Cell, type CellBorder, type CellFormat, type CellStyle, type PrintFont, type PrintTemplate } from "@app/shared";
import { cn } from "@/lib/utils";
import { shortcutLabel } from "@/lib/hotkeys";
import { inputClass } from "@/components/ui/input";

const COLORS = [
  "#000000", "#404040", "#737373", "#a3a3a3", "#d4d4d4", "#f5f5f5", "#ffffff",
  "#7f1d1d", "#b91c1c", "#c2410c", "#b45309", "#ca8a04", "#fde68a", "#fef3c7",
  "#14532d", "#15803d", "#0f766e", "#0e7490", "#99f6e4", "#bbf7d0", "#dcfce7",
  "#1e3a5f", "#1d4ed8", "#4338ca", "#7e22ce", "#be185d", "#bfdbfe", "#fbcfe8",
];

/** A press must not take the focus away from the sheet. */
const stay = (e: { preventDefault: () => void }) => e.preventDefault();

export function Tool({ label, shortcut, on, disabled, onClick, children }: { label: string; shortcut?: string; on?: boolean; disabled?: boolean; onClick?: () => void; children: ReactNode }) {
  return (
    <button
      type="button" tabIndex={-1} aria-label={label} aria-pressed={on} disabled={disabled} onMouseDown={stay} onClick={onClick}
      title={shortcut ? `${label} (${shortcutLabel(shortcut).join(" ")})` : label}
      className={cn("flex h-7 min-w-7 shrink-0 items-center justify-center rounded-md px-1 text-fg-muted transition-colors hover:bg-hover hover:text-fg disabled:pointer-events-none disabled:opacity-35", on && "bg-muted text-fg")}
    >
      {children}
    </button>
  );
}
const Sep = () => <span className="mx-1 h-5 w-px shrink-0 bg-border" />;

/** A panel under a button. The focus goes back to the sheet when it closes. */
export function Pop({ label, trigger, children, onClosed, width, align = "start" }: { label: string; trigger: ReactNode; children: (close: () => void) => ReactNode; onClosed: () => void; width?: number; align?: "start" | "end" }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button type="button" tabIndex={-1} aria-label={label} title={label} onMouseDown={stay} className="flex h-7 shrink-0 items-center gap-0.5 rounded-md px-1 text-fg-muted hover:bg-hover hover:text-fg data-[state=open]:bg-hover">{trigger}<ChevronDown size={11} /></button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align={align} sideOffset={4} aria-label={label} style={{ width }} className="z-50 rounded-lg border border-border bg-panel p-2 text-[12.5px] shadow-pop animate-pop" onCloseAutoFocus={(e) => { e.preventDefault(); onClosed(); }}>
          {children(() => setOpen(false))}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function Colors({ value, none, onPick }: { value?: string; none: string; onPick: (c: string | undefined, done: boolean) => void }) {
  return (
    <>
      <button type="button" className="mb-1.5 flex h-7 w-full items-center rounded-md px-1.5 hover:bg-hover" onClick={() => onPick(undefined, true)}>{none}</button>
      <div className="grid grid-cols-7 gap-1">
        {COLORS.map((c) => (
          <button key={c} type="button" aria-label={c} title={c} onClick={() => onPick(c, true)} style={{ background: c }} className={cn("size-6 rounded border border-black/15", value === c && "ring-2 ring-fg ring-offset-1 ring-offset-panel")} />
        ))}
      </div>
      <label className="mt-2 flex items-center justify-between gap-2 text-fg-muted">
        Autre couleur
        <input type="color" value={value ?? "#000000"} onChange={(e) => onPick(e.target.value, false)} className="h-7 w-14 cursor-pointer rounded border border-border bg-panel" />
      </label>
    </>
  );
}

const LINES: Record<CellBorder["s"], string> = { solid: "Trait plein", dashed: "Tirets", dotted: "Pointillés", double: "Double" };
const BORDER_SIDES: Record<BorderPreset, string> = {
  all: "border border-current", outside: "border border-current", inside: "border border-dotted border-fg-subtle", top: "border border-dotted border-fg-subtle border-t-current border-t-2 border-t-solid",
  bottom: "border border-dotted border-fg-subtle border-b-current border-b-2", left: "border border-dotted border-fg-subtle border-l-current border-l-2", right: "border border-dotted border-fg-subtle border-r-current border-r-2", none: "border border-dotted border-fg-subtle",
};
function Borders({ onPick }: { onPick: (p: BorderPreset, b: CellBorder) => void }) {
  const [b, setB] = useState<CellBorder>({ w: 1, s: "solid", c: "#000000" });
  return (
    <>
      <div className="grid grid-cols-2 gap-0.5">
        {(Object.keys(BORDER_PRESETS) as BorderPreset[]).map((p) => (
          <button key={p} type="button" onClick={() => onPick(p, b)} className="flex h-7 items-center gap-2 rounded-md px-1.5 text-left hover:bg-hover">
            <span className={cn("relative size-3.5 shrink-0", BORDER_SIDES[p])}>
              {(p === "all" || p === "inside") && <><span className="absolute inset-y-0 left-1/2 w-px bg-current" /><span className="absolute inset-x-0 top-1/2 h-px bg-current" /></>}
            </span>
            <span className="truncate">{BORDER_PRESETS[p]}</span>
          </button>
        ))}
      </div>
      <div className="mt-2 flex items-center gap-1.5 border-t border-border pt-2">
        <select aria-label="Trait" className={cn(inputClass, "h-7 min-w-0 flex-1 px-1.5 text-[12px]")} value={b.s} onChange={(e) => setB({ ...b, s: e.target.value as CellBorder["s"] })}>{BORDER_STYLES.map((s) => <option key={s} value={s}>{LINES[s]}</option>)}</select>
        <select aria-label="Épaisseur" className={cn(inputClass, "h-7 w-[74px] px-1.5 text-[12px]")} value={b.w} onChange={(e) => setB({ ...b, w: Number(e.target.value) as CellBorder["w"] })}><option value={1}>Fin</option><option value={2}>Moyen</option><option value={3}>Épais</option></select>
        <input type="color" aria-label="Couleur du trait" value={b.c} onChange={(e) => setB({ ...b, c: e.target.value })} className="h-7 w-8 cursor-pointer rounded border border-border bg-panel" />
      </div>
    </>
  );
}

const SIZES = [5, 6, 7, 7.5, 8, 8.5, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 36, 48];

export function Toolbar({ template: t, cell, style, merged, painting, onBorders, onMerge, onPaint, onImage, onClear, undo, redo, back }: {
  template: PrintTemplate;
  /** The active cell. */
  cell: Cell | null;
  style: (s: Partial<CellStyle>, key?: string) => void;
  onBorders: (p: BorderPreset, b: CellBorder) => void;
  merged: boolean;
  onMerge: () => void;
  painting: boolean;
  onPaint: () => void;
  onImage: () => void;
  onClear: () => void;
  undo?: () => void;
  redo?: () => void;
  /** Gives the focus back to the sheet. */
  back: () => void;
}) {
  const s = cell?.s ?? {};
  const size = s.size ?? t.size;
  const flip = (key: "b" | "i" | "u" | "up" | "nowrap" | "noZero") => style({ [key]: s[key] ? undefined : true });
  const align = (align: CellStyle["align"]) => style({ align: s.align === align ? undefined : align });
  const valign = (valign: CellStyle["valign"]) => style({ valign: s.valign === valign ? undefined : valign });
  const small = cn(inputClass, "h-7 shrink-0 px-1.5 text-[12px] shadow-none");
  return (
    <div role="toolbar" aria-label="Mise en forme" className="flex flex-wrap items-center gap-0.5 border-b border-border bg-panel px-3 py-1" data-help="print-toolbar">
      <Tool label="Annuler" shortcut="mod+z" disabled={!undo} onClick={undo}><Undo2 size={15} /></Tool>
      <Tool label="Rétablir" shortcut="mod+y" disabled={!redo} onClick={redo}><Redo2 size={15} /></Tool>
      <Tool label="Reproduire la mise en forme : cliquez ensuite sur les cellules" on={painting} onClick={onPaint}><Paintbrush size={15} /></Tool>
      <Tool label="Effacer la mise en forme" onClick={onClear}><RemoveFormatting size={15} /></Tool>
      <Sep />
      <select aria-label="Police" title="Police" tabIndex={-1} className={cn(small, "w-[108px]")} value={s.font ?? ""} onChange={(e) => { style({ font: (e.target.value || undefined) as PrintFont | undefined }); back(); }}>
        <option value="">{PRINT_FONTS[t.font].label}</option>
        {(Object.keys(PRINT_FONTS) as PrintFont[]).filter((f) => f !== t.font).map((f) => <option key={f} value={f}>{PRINT_FONTS[f].label}</option>)}
      </select>
      <select aria-label="Taille" title="Taille du texte" tabIndex={-1} className={cn(small, "w-[60px]")} value={size} onChange={(e) => { style({ size: Number(e.target.value) }); back(); }}>
        {[...new Set([...SIZES, size])].sort((a, b) => a - b).map((x) => <option key={x} value={x}>{String(x).replace(".", ",")}</option>)}
      </select>
      <Tool label="Gras" shortcut="mod+b" on={!!s.b} onClick={() => flip("b")}><Bold size={15} /></Tool>
      <Tool label="Italique" shortcut="mod+i" on={!!s.i} onClick={() => flip("i")}><Italic size={15} /></Tool>
      <Tool label="Souligné" shortcut="mod+u" on={!!s.u} onClick={() => flip("u")}><Underline size={15} /></Tool>
      <Tool label="Capitales" on={!!s.up} onClick={() => flip("up")}><CaseUpper size={16} /></Tool>
      <Pop label="Couleur du texte" onClosed={back} trigger={<span className="flex flex-col items-center"><Baseline size={15} style={{ color: s.color }} /></span>}>
        {(close) => <Colors value={s.color} none="Noir (automatique)" onPick={(color, done) => { style({ color }, "color"); if (done) close(); }} />}
      </Pop>
      <Pop label="Couleur de fond" onClosed={back} trigger={<span className="rounded-sm p-px" style={{ background: s.fill }}><PaintBucket size={15} /></span>}>
        {(close) => <Colors value={s.fill} none="Aucun fond" onPick={(fill, done) => { style({ fill }, "fill"); if (done) close(); }} />}
      </Pop>
      <Pop label="Bordures" width={250} onClosed={back} trigger={<Grid2x2 size={15} />}>{(close) => <Borders onPick={(p, b) => { onBorders(p, b); close(); }} />}</Pop>
      <Sep />
      <Tool label="Aligner à gauche" on={s.align === "left"} onClick={() => align("left")}><AlignLeft size={15} /></Tool>
      <Tool label="Centrer" on={s.align === "center"} onClick={() => align("center")}><AlignCenter size={15} /></Tool>
      <Tool label="Aligner à droite" on={s.align === "right"} onClick={() => align("right")}><AlignRight size={15} /></Tool>
      <Tool label="Justifier" on={s.align === "justify"} onClick={() => align("justify")}><AlignJustify size={15} /></Tool>
      <Tool label="En haut de la cellule" on={s.valign === "top"} onClick={() => valign("top")}><AlignVerticalJustifyStart size={15} /></Tool>
      <Tool label="Au milieu de la cellule" on={!s.valign || s.valign === "middle"} onClick={() => valign("middle")}><AlignVerticalJustifyCenter size={15} /></Tool>
      <Tool label="En bas de la cellule" on={s.valign === "bottom"} onClick={() => valign("bottom")}><AlignVerticalJustifyEnd size={15} /></Tool>
      <Tool label="Renvoyer à la ligne quand le texte est trop long" on={!s.nowrap} onClick={() => flip("nowrap")}><WrapText size={15} /></Tool>
      <Sep />
      <Tool label={merged ? "Défusionner les cellules" : "Fusionner les cellules"} on={merged} onClick={onMerge}><Merge size={15} /></Tool>
      <select aria-label="Format" title="Format des nombres et des dates" tabIndex={-1} className={cn(small, "w-[128px]")} value={s.fmt ?? ""} onChange={(e) => { style({ fmt: (e.target.value || undefined) as CellFormat | undefined }); back(); }}>
        <option value="">Format automatique</option>
        {(Object.keys(CELL_FORMATS) as CellFormat[]).map((f) => <option key={f} value={f}>{CELL_FORMATS[f]}</option>)}
      </select>
      <Tool label="Ne rien imprimer quand la valeur est zéro" on={!!s.noZero} onClick={() => flip("noZero")}><span className="text-[12px] font-medium line-through">0</span></Tool>
      <Sep />
      <Tool label="Insérer une image" onClick={onImage}><ImagePlus size={15} /></Tool>
    </div>
  );
}
