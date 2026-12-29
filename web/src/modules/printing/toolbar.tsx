import { useState, type ReactNode } from "react";
import { Popover } from "radix-ui";
import {
  AlignCenter, AlignJustify, AlignLeft, AlignRight, ArrowDownToLine, ArrowUpToLine, Bold, CaseUpper, ChevronDown, FoldVertical,
  ImagePlus, Italic, PaintRoller, Redo2, RemoveFormatting, TableCellsMerge, TableCellsSplit, Underline, Undo2, WrapText,
} from "lucide-react";
import { BORDER_PRESETS, BORDER_STYLES, CELL_FORMATS, PRINT_FONTS, type BorderPreset, type Cell, type CellBorder, type CellFormat, type CellStyle, type PrintFont, type PrintTemplate } from "@app/shared";
import { cn } from "@/lib/utils";
import { shortcutLabel } from "@/lib/hotkeys";
import { inputClass } from "@/components/ui/input";
import { BorderIcon, FillColorIcon, NoZeroIcon, TextColorIcon } from "./icons";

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
      className={cn("flex h-7 min-w-7 shrink-0 items-center justify-center rounded-md px-1 text-fg-muted transition-colors hover:bg-hover hover:text-fg disabled:pointer-events-none disabled:opacity-35", on && "bg-panel text-fg shadow-soft ring-1 ring-border-strong hover:bg-panel")}
    >
      {children}
    </button>
  );
}
/** Tools that go together. */
const Group = ({ children }: { children: ReactNode }) => <div className="flex shrink-0 items-center gap-px rounded-lg bg-subtle p-0.5">{children}</div>;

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
function Borders({ onPick }: { onPick: (p: BorderPreset, b: CellBorder) => void }) {
  const [b, setB] = useState<CellBorder>({ w: 1, s: "solid", c: "#000000" });
  return (
    <>
      <div className="grid grid-cols-2 gap-0.5">
        {(Object.keys(BORDER_PRESETS) as BorderPreset[]).map((p) => (
          <button key={p} type="button" onClick={() => onPick(p, b)} className="flex h-7 items-center gap-2 rounded-md px-1.5 text-left hover:bg-hover">
            <BorderIcon sides={p} />
            <span className="truncate">{BORDER_PRESETS[p]}</span>
          </button>
        ))}
      </div>
      <div className="mt-2 flex items-center gap-1.5 border-t border-border pt-2">
        <select aria-label="Trait" className={cn(inputClass, "select-arrow h-7 min-w-0 flex-1 appearance-none pl-2 pr-6 text-[12px]")} value={b.s} onChange={(e) => setB({ ...b, s: e.target.value as CellBorder["s"] })}>{BORDER_STYLES.map((s) => <option key={s} value={s}>{LINES[s]}</option>)}</select>
        <select aria-label="Épaisseur" className={cn(inputClass, "select-arrow h-7 w-[78px] appearance-none pl-2 pr-6 text-[12px]")} value={b.w} onChange={(e) => setB({ ...b, w: Number(e.target.value) as CellBorder["w"] })}><option value={1}>Fin</option><option value={2}>Moyen</option><option value={3}>Épais</option></select>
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
  const small = cn(inputClass, "select-arrow h-7 shrink-0 appearance-none pl-2 pr-6 text-[12px] shadow-none");
  const icon = { size: 16, strokeWidth: 1.75 };
  return (
    <div role="toolbar" aria-label="Mise en forme" className="flex flex-wrap items-center gap-1.5 border-b border-border bg-panel px-3 py-1" data-help="print-toolbar">
      <Group>
        <Tool label="Annuler" shortcut="mod+z" disabled={!undo} onClick={undo}><Undo2 {...icon} /></Tool>
        <Tool label="Rétablir" shortcut="mod+y" disabled={!redo} onClick={redo}><Redo2 {...icon} /></Tool>
        <Tool label="Reproduire la mise en forme : cliquez ensuite sur les cellules" on={painting} onClick={onPaint}><PaintRoller {...icon} /></Tool>
        <Tool label="Effacer la mise en forme" onClick={onClear}><RemoveFormatting {...icon} /></Tool>
      </Group>
      <select aria-label="Police" title="Police" tabIndex={-1} className={cn(small, "w-[112px]")} value={s.font ?? ""} onChange={(e) => { style({ font: (e.target.value || undefined) as PrintFont | undefined }); back(); }}>
        <option value="">{PRINT_FONTS[t.font].label}</option>
        {(Object.keys(PRINT_FONTS) as PrintFont[]).filter((f) => f !== t.font).map((f) => <option key={f} value={f}>{PRINT_FONTS[f].label}</option>)}
      </select>
      <select aria-label="Taille" title="Taille du texte" tabIndex={-1} className={cn(small, "tnum w-[62px]")} value={size} onChange={(e) => { style({ size: Number(e.target.value) }); back(); }}>
        {[...new Set([...SIZES, size])].sort((a, b) => a - b).map((x) => <option key={x} value={x}>{String(x).replace(".", ",")}</option>)}
      </select>
      <Group>
        <Tool label="Gras" shortcut="mod+b" on={!!s.b} onClick={() => flip("b")}><Bold {...icon} /></Tool>
        <Tool label="Italique" shortcut="mod+i" on={!!s.i} onClick={() => flip("i")}><Italic {...icon} /></Tool>
        <Tool label="Souligné" shortcut="mod+u" on={!!s.u} onClick={() => flip("u")}><Underline {...icon} /></Tool>
        <Tool label="Capitales" on={!!s.up} onClick={() => flip("up")}><CaseUpper size={18} strokeWidth={1.75} /></Tool>
      </Group>
      <Group>
        <Pop label="Couleur du texte" onClosed={back} trigger={<TextColorIcon color={s.color} />}>
          {(close) => <Colors value={s.color} none="Noir (automatique)" onPick={(color, done) => { style({ color }, "color"); if (done) close(); }} />}
        </Pop>
        <Pop label="Couleur de fond" onClosed={back} trigger={<FillColorIcon color={s.fill} />}>
          {(close) => <Colors value={s.fill} none="Aucun fond" onPick={(fill, done) => { style({ fill }, "fill"); if (done) close(); }} />}
        </Pop>
        <Pop label="Bordures" width={250} onClosed={back} trigger={<BorderIcon sides="all" />}>{(close) => <Borders onPick={(p, b) => { onBorders(p, b); close(); }} />}</Pop>
      </Group>
      <Group>
        <Tool label="Aligner à gauche" on={s.align === "left"} onClick={() => align("left")}><AlignLeft {...icon} /></Tool>
        <Tool label="Centrer" on={s.align === "center"} onClick={() => align("center")}><AlignCenter {...icon} /></Tool>
        <Tool label="Aligner à droite" on={s.align === "right"} onClick={() => align("right")}><AlignRight {...icon} /></Tool>
        <Tool label="Justifier" on={s.align === "justify"} onClick={() => align("justify")}><AlignJustify {...icon} /></Tool>
      </Group>
      <Group>
        <Tool label="En haut de la cellule" on={s.valign === "top"} onClick={() => valign("top")}><ArrowUpToLine {...icon} /></Tool>
        <Tool label="Au milieu de la cellule" on={!s.valign || s.valign === "middle"} onClick={() => valign("middle")}><FoldVertical {...icon} /></Tool>
        <Tool label="En bas de la cellule" on={s.valign === "bottom"} onClick={() => valign("bottom")}><ArrowDownToLine {...icon} /></Tool>
      </Group>
      <Group>
        <Tool label="Renvoyer à la ligne quand le texte est trop long" on={!s.nowrap} onClick={() => flip("nowrap")}><WrapText {...icon} /></Tool>
        <Tool label={merged ? "Défusionner les cellules" : "Fusionner les cellules"} on={merged} onClick={onMerge}>{merged ? <TableCellsSplit {...icon} /> : <TableCellsMerge {...icon} />}</Tool>
        <Tool label="Insérer une image" onClick={onImage}><ImagePlus {...icon} /></Tool>
      </Group>
      <select aria-label="Format" title="Format des nombres et des dates" tabIndex={-1} className={cn(small, "w-[154px]")} value={s.fmt ?? ""} onChange={(e) => { style({ fmt: (e.target.value || undefined) as CellFormat | undefined }); back(); }}>
        <option value="">Format automatique</option>
        {(Object.keys(CELL_FORMATS) as CellFormat[]).map((f) => <option key={f} value={f}>{CELL_FORMATS[f]}</option>)}
      </select>
      <Group><Tool label="Ne rien imprimer quand la valeur est zéro" on={!!s.noZero} onClick={() => flip("noZero")}><NoZeroIcon /></Tool></Group>
    </div>
  );
}
