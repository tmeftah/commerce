import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent, type MouseEvent } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle, ArrowDownToLine, ArrowLeft, ArrowLeftToLine, ArrowRightToLine, ArrowUpToLine, Check, ClipboardPaste, Copy, Eraser, Eye, History, PaintRoller, PanelRight, Rows3, Save, Scissors, Star, Table2, TableCellsMerge, TableCellsSplit, Trash2, X,
} from "lucide-react";
import { toast } from "sonner";
import {
  BANDS, cellName, checkTemplate, clearContents, clearStyles, colIndex, contentWidth, copyCells, coveredBy, deleteCols, deleteRows, insertCols, insertRows, isPrintKind, LIMITS, merge, mergeRefusal, pasteOver, presetTemplate, PRESETS, PRINT_KINDS,
  rangeOf, retarget, setBorders, setColWidth, setImage, setRows, setStyle, setText, Sheet, sheetWidth, unmerge, wholeRange, type Band, type CellStyle, type Clip, type PresetId, type PrintData, type PrintKind, type PrintTemplate, type Range,
} from "@app/shared";
import { api } from "@/lib/api";
import { copyText } from "@/lib/clipboard";
import { useForm, useSave } from "@/lib/form";
import { useHotkey } from "@/lib/hotkeys";
import { cn, isMac } from "@/lib/utils";
import { openAppMenuAt } from "@/components/app-menu";
import { LoadError, loadFailed } from "@/components/load-error";
import { FitSwitch, PageStage, useFit } from "@/components/print/stage";
import { TEMPLATES, usePrintTemplates, useSavedTemplate, type SavedTemplate } from "@/components/print/templates";
import type { MenuEntry } from "@/components/row-menu";
import { Button, Spinner } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/dialog";
import { inputClass } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/misc";
import { CELLS_TYPE, parseHtml, parseTsv, toTsv, type Pasted } from "./clipboard";
import { Grid, ZOOMS, type GridHandle, type Pos, type Selection, type Typing, type Zoom } from "./grid";
import { KIND_ICONS } from "./icons";
import { ImageDialog, useUploadImage } from "./images";
import { FIELD_TYPE, Panel, type PanelTab } from "./panel";
import { useSheetHistory } from "./state";
import { Suggest } from "./suggest";
import { Pop, Toolbar } from "./toolbar";
import { TrialSelect, useTrial } from "./trial";
import { VersionsDialog, type TemplateVersion } from "./versions";

const ZOOM = "print-sheet-zoom", TOOLS = "print-tools";
const isTab = (x: string | null): x is PanelTab => x === "fields" || x === "formulas" || x === "row" || x === "page";
const usedIn = (t: PrintTemplate) => t.rows.some((r) => r.cells.some((c) => c?.t || c?.img));

/** Opens a saved template, or a new one started from a preset (`?preset=`) or another template (`?from=`). */
export function TemplateEditor() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const isNew = id === "new";
  const from = Number(params.get("from")) || null;
  const source = useSavedTemplate(isNew ? from : Number(id) || null);
  const list = usePrintTemplates();
  const asked = params.get("kind");

  if (!isNew && !Number(id)) return <EmptyState title="Modèle introuvable" />;
  // deleted by someone else while it is open here: what is on screen is not thrown away
  if (!source.data && loadFailed(source)) return <LoadError query={source} notFound="Modèle introuvable" />;
  if (isNew && loadFailed(list)) return <LoadError query={list} />;
  if (((!isNew || from) && !source.data) || (isNew && !list.data)) return <div className="flex h-full items-center justify-center"><Spinner /></div>;
  const kind = isNew ? (isPrintKind(asked) ? asked : source.data?.kind) : source.data!.kind;
  if (!kind) return <EmptyState title="Type de document inconnu" />;

  const asPreset = params.get("preset");
  const preset: PresetId = asPreset && Object.hasOwn(PRESETS, asPreset) ? (asPreset as PresetId) : "classic";
  const start = (): Start => {
    if (!isNew) return { kind, name: source.data!.name, content: source.data!.content, saved: source.data! };
    const taken = new Set((list.data ?? []).filter((t) => t.kind === kind).map((t) => t.name.toLocaleLowerCase("fr")));
    const base = source.data?.name ?? (preset === "blank" ? "Mon modèle" : PRESETS[preset].label);
    let name = source.data && source.data.kind !== kind ? base : `${base} (copie)`;
    if (!source.data) name = preset === "blank" ? base : `Mon modèle ${base.toLocaleLowerCase("fr")}`;
    for (let n = 2, first = name; taken.has(name.toLocaleLowerCase("fr")); n++) name = `${first} ${n}`;
    return { kind, name, content: source.data ? retarget(source.data.content, source.data.kind, kind) : presetTemplate(kind, preset), saved: null };
  };
  // the template just created stays open as it is: same screen, same history
  return <Editor key={isNew ? `new-${params}` : id} start={start} />;
}
interface Start { kind: PrintKind; name: string; content: PrintTemplate; saved: SavedTemplate | null }

function Editor({ start }: { start: () => Start }) {
  const [initial] = useState(start);
  const { kind } = initial;
  const nav = useNavigate();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const templates = usePrintTemplates();
  const [saved, setSaved] = useState(initial.saved);
  const form = useForm({ name: initial.name });
  const { setDirty } = form;
  const history = useSheetHistory(useCallback(() => setDirty(true), [setDirty]));
  const { start: open, change, now } = history;
  useEffect(() => { open(initial.content); }, [open, initial]);

  const t = history.sheet ?? initial.content;
  const [live, setLive] = useState<PrintTemplate | null>(null); // an edge being dragged
  const view = live ?? t;
  const [picked, setPicked] = useState<Selection>({ at: { r: 0, c: 0 }, to: { r: 0, c: 0 } });
  const clamp = (p: Pos): Pos => ({ r: Math.min(p.r, view.rows.length - 1), c: Math.min(p.c, view.cols.length - 1) });
  const selection: Selection = { at: clamp(picked.at), to: clamp(picked.to) };
  const range = wholeRange(view, rangeOf(selection.at, selection.to));
  const covered = useMemo(() => coveredBy(view), [view]);
  const active = covered.get(`${selection.at.r}:${selection.at.c}`) ?? selection.at;
  const cell = view.rows[active.r].cells[active.c];

  const [typing, setTyping] = useState<Typing | null>(null);
  const [zoom, setZoom] = useState<Zoom>(() => Number(localStorage.getItem(ZOOM)) || "auto");
  const [shown, setShown] = useState(1);
  const [fit, setFit] = useFit();
  const [pages, setPages] = useState(0);
  const [panel, setPanel] = useState<PanelTab | null>(() => { const x = localStorage.getItem(TOOLS); return x === "none" ? null : isTab(x) ? x : "fields"; });
  const showPanel = (x: PanelTab | null) => { setPanel(x); localStorage.setItem(TOOLS, x ?? "none"); back(); };
  const [preview, setPreview] = useState(false);
  /** The printed page next to the sheet, always up to date. Remembered; at first, only where there is room for it. */
  const [beside, setBeside] = useState(() => (localStorage.getItem("print-beside") ?? String(window.innerWidth >= 1280)) === "true");
  const [brush, setBrush] = useState<CellStyle | null>(null);
  const [copied, setCopied] = useState<Range | null>(null);
  const [picking, setPicking] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  const clip = useRef<{ clip: Clip; plain: string } | null>(null);
  const asText = useRef(false);
  const grid = useRef<GridHandle>(null);
  const bar = useRef<HTMLTextAreaElement>(null);
  const back = useCallback(() => setTimeout(() => grid.current?.focus()), []);
  useEffect(() => { if (!preview) back(); }, [preview, back]);
  useEffect(() => localStorage.setItem(ZOOM, String(zoom)), [zoom]);
  const showBeside = (on: boolean) => { setBeside(on); localStorage.setItem("print-beside", String(on)); back(); };

  /* ─────────── the document it is tried on ─────────── */

  const trial = useTrial(kind);
  const { data, real } = trial;
  const sheet = useMemo(() => new Sheet(kind, view, data), [kind, view, data]);
  /** What is being typed, already worked out: null when there is nothing to work out. */
  const typed = useMemo(() => {
    if (!typing || typing.text === (view.rows[active.r].cells[active.c]?.t ?? "")) return null;
    const next = setText(view, active.r, active.c, typing.text);
    return { next, ...new Sheet(kind, next, data).text(active.r, active.c, next.rows[active.r].band === "line" && data.lines.length ? 0 : null) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typing, view, active.r, active.c, kind, data]);
  // a formula half written does not put an error on the page
  const page = useDeferredValue(typed && !typed.error ? typed.next : view);
  const calculated = typing && (typing.text.startsWith("=") || typing.text.includes("{"));
  const result = calculated ? (typed ?? sheet.text(active.r, active.c, view.rows[active.r].band === "line" && data.lines.length ? 0 : null)) : null;
  const issues = useMemo(() => checkTemplate(kind, t), [kind, t]);

  /* ─────────── changes ─────────── */

  const select = (s: Selection) => {
    setPicked(s);
    if (brush) { change((x) => setStyle(clearStyles(x, wholeRange(x, rangeOf(s.at, s.to))), wholeRange(x, rangeOf(s.at, s.to)), brush), "brush"); }
  };
  const goTo = (p: Pos) => { setPicked({ at: p, to: p }); setPreview(false); back(); };
  /** Takes what is being typed. */
  const commit = (move?: Pos) => {
    if (typing) {
      const { r, c } = active;
      const text = typing.text;
      if (text !== (t.rows[r].cells[c]?.t ?? "")) change((x) => setText(x.rows[r].cells[c]?.img && text ? setImage(x, r, c, undefined) : x, r, c, text));
      setTyping(null);
      setCopied(null);
    }
    if (move) setPicked({ at: move, to: move });
    grid.current?.focus();
  };
  const style = (s: Partial<CellStyle>, key?: string) => change((x) => setStyle(x, range, s), key);
  const toggle = (key: "b" | "i" | "u") => style({ [key]: cell?.s?.[key] ? undefined : true });
  const merged = !!cell && ((cell.cs ?? 1) > 1 || (cell.rs ?? 1) > 1);
  const mergeCells = () => {
    if (merged) return change((x) => unmerge(x, range));
    if (range.r1 === range.r2 && range.c1 === range.c2) return void toast.info("Sélectionnez d'abord plusieurs cellules.");
    const refusal = mergeRefusal(t, range);
    if (refusal) return void toast.error(refusal);
    change((x) => merge(x, range));
    setPicked({ at: { r: range.r1, c: range.c1 }, to: { r: range.r1, c: range.c1 } });
  };
  // a merged cell alone counts for one row and one column
  const single = selection.at.r === selection.to.r && selection.at.c === selection.to.c;
  const rows = single ? 1 : range.r2 - range.r1 + 1, cols = single ? 1 : range.c2 - range.c1 + 1;
  const addRows = (below: boolean) => {
    if (t.rows.length + rows > LIMITS.rows) return void toast.error(`Une feuille a ${LIMITS.rows} lignes au plus.`);
    change((x) => insertRows(x, below ? range.r2 + 1 : range.r1, rows, below ? range.r2 : range.r1));
    if (below) setPicked({ at: { r: range.r2 + 1, c: selection.at.c }, to: { r: range.r2 + rows, c: selection.to.c } });
  };
  const addCols = (right: boolean) => {
    if (t.cols.length + cols > LIMITS.cols) return void toast.error(`Une feuille a ${LIMITS.cols} colonnes au plus.`);
    change((x) => insertCols(x, right ? range.c2 + 1 : range.c1, cols));
    if (right) setPicked({ at: { r: selection.at.r, c: range.c2 + 1 }, to: { r: selection.to.r, c: range.c2 + cols } });
  };
  const removeRows = () => (rows >= t.rows.length ? void toast.error("Une feuille garde au moins une ligne.") : change((x) => deleteRows(x, single ? selection.at.r : range.r1, rows)));
  const removeCols = () => (cols >= t.cols.length ? void toast.error("Une feuille garde au moins une colonne.") : change((x) => deleteCols(x, single ? selection.at.c : range.c1, cols)));

  /** Where the text is being typed: the focus may be in the panel meanwhile. */
  const textField = () => (typing?.bar ? bar.current : grid.current?.field()) ?? null;
  const insertText = (text: string) => {
    textField()?.focus({ preventScroll: true });
    document.execCommand("insertText", false, text);
  };
  const typeInto = (text: string) => {
    if (typing) return insertText(text);
    setTyping({ text, bar: false });
  };
  const insertField = (key: string) => {
    if (typing) {
      const el = textField();
      if (!el) return;
      const before = el.value.slice(0, el.selectionStart);
      return insertText(el.value.startsWith("=") || before.lastIndexOf("{") > before.lastIndexOf("}") ? key : `{${key}}`);
    }
    const text = cell?.t ?? "";
    change((x) => setText(x, active.r, active.c, text && !text.startsWith("=") ? `${text} {${key}}` : `{${key}}`));
    back();
  };

  /* ─────────── clipboard ─────────── */

  const texts = (x: Range) => {
    const out: string[][] = [];
    for (let r = x.r1; r <= x.r2; r++) {
      const line: string[] = [];
      for (let c = x.c1; c <= x.c2; c++) line.push(covered.has(`${r}:${c}`) ? "" : sheet.text(r, c, view.rows[r].band === "line" && data.lines.length ? 0 : null).text.replace(/[\u00a0\u202f]/g, " "));
      out.push(line);
    }
    return out;
  };
  const take = (cut: boolean) => {
    const plain = toTsv(texts(range));
    clip.current = { clip: copyCells(t, range), plain };
    setCopied(cut ? null : range);
    if (cut) change((x) => clearStyles(clearContents(unmerge(x, range), range), range));
    return plain;
  };
  const onCopy = (e: ClipboardEvent, cut: boolean) => {
    e.preventDefault();
    const rowsOf = texts(range);
    const plain = take(cut);
    const safe = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/\n/g, "<br>");
    e.clipboardData.setData("text/plain", plain);
    e.clipboardData.setData("text/html", `<table>${rowsOf.map((r) => `<tr>${r.map((x) => `<td>${safe(x)}</td>`).join("")}</tr>`).join("")}</table>`);
    e.clipboardData.setData(CELLS_TYPE, JSON.stringify(clip.current!.clip));
  };
  const put = (x: Clip | Pasted, only?: "text") => {
    const sizes = "widths" in x && x.widths && !usedIn(t) ? x : null; // a whole sheet brought into an empty one: with its sizes
    const at = { r1: range.r1, c1: range.c1 };
    change((y) => {
      let out = pasteOver(y, range, x, only);
      if (!sizes) return out;
      const total = sizes.widths!.reduce((s, w) => s + w, 0);
      const k = at.c1 === 0 ? Math.min(1, contentWidth(out) / total) : 1;
      sizes.widths!.forEach((w, i) => { if (at.c1 + i < out.cols.length) out = setColWidth(out, at.c1 + i, at.c1 + i, w * k); });
      sizes.heights!.forEach((h, i) => { if (at.r1 + i < out.rows.length) out = setRows(out, at.r1 + i, at.r1 + i, { h: Math.min(400, h) }); });
      // the columns left over from the empty sheet would push it off the paper
      if (at.c1 === 0 && out.cols.length > sizes.widths!.length) out = deleteCols(out, sizes.widths!.length, out.cols.length - sizes.widths!.length);
      return out;
    });
    const [h, w] = [x.cells.length, Math.max(...x.cells.map((r) => r.length))];
    setPicked({ at: { r: at.r1, c: at.c1 }, to: { r: Math.max(range.r2, at.r1 + h - 1), c: Math.max(range.c2, at.c1 + w - 1) } });
    setCopied(null);
  };
  const upload = useUploadImage((x) => change((y) => setImage(y, active.r, active.c, x.id)));
  const onPaste = (e: ClipboardEvent) => {
    e.preventDefault();
    const d = e.clipboardData;
    const plainOnly = asText.current;
    asText.current = false;
    const plain = d.getData("text/plain");
    const own = clip.current && clip.current.plain.trim() === plain.replace(/\r\n/g, "\n").trim() ? clip.current.clip : null;
    try {
      if (own) return put(own, plainOnly ? "text" : undefined);
      const cells = d.getData(CELLS_TYPE);
      if (cells) {
        const x = JSON.parse(cells) as Clip;
        if (Array.isArray(x?.cells) && x.cells.length) return put(x, plainOnly ? "text" : undefined);
      }
      const html = plainOnly ? "" : d.getData("text/html");
      const table = html && /<table/i.test(html) ? parseHtml(html) : null;
      if (table) return put(table);
      const image = [...d.files].find((f) => f.type.startsWith("image/"));
      if (image && !plain) return upload.mutate(image);
      if (plain) put(parseTsv(plain), "text");
    } catch {
      toast.error("Ces cellules n'ont pas pu être collées.");
    }
  };
  const pasteFromMenu = async () => {
    if (clip.current && copied) return put(clip.current.clip);
    const text = await navigator.clipboard?.readText?.().catch(() => null);
    if (text === null || text === undefined) return clip.current ? put(clip.current.clip) : void toast.error("Le navigateur a refusé l'accès au presse-papiers : utilisez Ctrl+V.");
    if (clip.current?.plain.trim() === text.replace(/\r\n/g, "\n").trim()) put(clip.current.clip);
    else if (text) put(parseTsv(text), "text");
  };

  /* ─────────── keyboard and menu ─────────── */

  const onKey = (e: KeyboardEvent): boolean => {
    const mod = isMac ? e.metaKey : e.ctrlKey;
    const k = e.key.toLowerCase();
    if (mod && !e.altKey) {
      if (k === "z") { if (e.shiftKey) history.redo(); else history.undo(); return true; }
      if (k === "y") { history.redo(); return true; }
      if (k === "b" || k === "i" || k === "u") { toggle(k); return true; }
      if (k === "v") { asText.current = e.shiftKey; return false; }
      return false;
    }
    if (e.key === "Delete" || e.key === "Backspace") { change((x) => clearContents(x, range)); return true; }
    if (e.key === "Escape" && (copied || brush)) { e.nativeEvent.stopImmediatePropagation(); setCopied(null); setBrush(null); return true; }
    return false;
  };
  const onMenu = (e: MouseEvent, where: "cell" | "row" | "col") => {
    e.preventDefault();
    e.stopPropagation();
    const many = (n: number, one: string, more: string) => (n > 1 ? `${n} ${more}` : one);
    const rowEntries: MenuEntry[] = [
      { id: "row-above", label: `Insérer ${many(rows, "une ligne", "lignes")} au-dessus`, icon: ArrowUpToLine, run: () => addRows(false) },
      { id: "row-below", label: `Insérer ${many(rows, "une ligne", "lignes")} au-dessous`, icon: ArrowDownToLine, run: () => addRows(true) },
      { id: "row-delete", label: rows > 1 ? `Supprimer ces ${rows} lignes` : "Supprimer la ligne", icon: Trash2, danger: true, run: removeRows },
    ];
    const colEntries: MenuEntry[] = [
      { id: "col-left", label: `Insérer ${many(cols, "une colonne", "colonnes")} à gauche`, icon: ArrowLeftToLine, run: () => addCols(false) },
      { id: "col-right", label: `Insérer ${many(cols, "une colonne", "colonnes")} à droite`, icon: ArrowRightToLine, run: () => addCols(true) },
      { id: "col-delete", label: cols > 1 ? `Supprimer ces ${cols} colonnes` : "Supprimer la colonne", icon: Trash2, danger: true, run: removeCols },
    ];
    const bands: MenuEntry[] = (Object.keys(BANDS) as Band[]).map((band) => ({
      id: `band-${band}`, label: `Type : ${BANDS[band].label}`, icon: t.rows[range.r1].band === band ? Check : Rows3,
      run: () => { change((x) => setRows(x, range.r1, range.r2, { band, ...(band === "header" || band === "footer" ? {} : { on: undefined }) })); back(); },
    }));
    const cells: MenuEntry[] = [
      { id: "cell-cut", label: "Couper", icon: Scissors, shortcut: "mod+x", run: () => void copyText(take(true)).then(back) },
      { id: "cell-copy", label: "Copier", icon: Copy, shortcut: "mod+c", run: () => void copyText(take(false)).then(back) },
      { id: "cell-paste", label: "Coller", icon: ClipboardPaste, shortcut: "mod+v", run: () => void pasteFromMenu().then(back) },
      { id: "cell-clear", label: "Effacer le contenu", icon: Eraser, shortcut: "delete", run: () => { change((x) => clearContents(x, range)); back(); } },
    ];
    const shape: MenuEntry[] = [
      { id: "merge", label: merged ? "Défusionner les cellules" : "Fusionner les cellules", icon: merged ? TableCellsSplit : TableCellsMerge, disabled: !merged && single ? "Sélectionnez plusieurs cellules." : undefined, run: () => { mergeCells(); back(); } },
      { id: "brush", label: "Reproduire la mise en forme", icon: PaintRoller, run: () => { setBrush(cell?.s ?? {}); back(); } },
    ];
    const target = e.currentTarget as Element;
    openAppMenuAt(target.closest("[data-print-grid]") ?? target, e.clientX, e.clientY, where === "row" ? [cells, rowEntries, bands] : where === "col" ? [cells, colEntries] : [cells, rowEntries, colEntries, shape]);
  };

  /* ─────────── saving ─────────── */

  const load = async () => {
    const x = await qc.fetchQuery({ queryKey: [TEMPLATES, saved!.id], queryFn: () => api.get<SavedTemplate>(`${TEMPLATES}/${saved!.id}`), staleTime: 0 });
    setTyping(null);
    setSaved(x);
    open(x.content);
    form.reset({ name: x.name });
  };
  const ready = () => ({ name: form.values.name.trim(), content: { ...now.current!, copies: now.current!.copies.map((c) => c.trim()).filter(Boolean) } });
  const makeDefault = useSave((x: { id: number | null }) => api.put(`/printing/defaults/${kind}`, x), { once: true, invalidate: [[TEMPLATES]] });
  const save = useSave<void, SavedTemplate>(
    () => (saved ? api.put<SavedTemplate>(`${TEMPLATES}/${saved.id}`, { ...ready(), updatedAt: saved.updatedAt }) : api.post<SavedTemplate>(TEMPLATES, { ...ready(), kind })),
    {
      form, stays: true, onStale: () => void load(), success: "Modèle enregistré",
      onSuccess: (out, edited) => {
        const first = !saved;
        qc.setQueryData([TEMPLATES, out.id], out);
        void qc.invalidateQueries({ queryKey: [TEMPLATES], exact: true });
        setSaved(out);
        if (edited) form.setDirty(true);
        else { form.setErrors({}); form.setDirty(false); }
        const wrong = issues.filter((i) => i.level === "error").length;
        if (wrong) toast.warning(wrong > 1 ? `${wrong} cellules sont à corriger : elles s'imprimeraient avec une erreur.` : "Une cellule est à corriger : elle s'imprimerait avec une erreur.");
        if (!first) return;
        window.history.replaceState(window.history.state, "", `/printing/${out.id}`);
        void confirm({ title: "Utiliser ce modèle par défaut ?", message: `Il servira à imprimer : ${PRINT_KINDS[kind].label}. Les autres modèles restent proposés à côté du bouton « Imprimer ».`, confirmLabel: "Par défaut" }).then((yes) => { if (yes) makeDefault.mutate({ id: out.id }); back(); });
      },
    },
  );
  const restore = (v: TemplateVersion) => {
    setBrowsing(false);
    setTyping(null);
    setCopied(null);
    change(() => v.content);
    toast.info("Version reprise. Enregistrez pour la garder, ou annulez avec Ctrl+Z.");
    back();
  };
  const saveNow = () => {
    commit();
    // what was being typed is in `now` by then
    save.mutate();
  };
  useHotkey("mod+s", saveNow, { inInputs: true });
  useHotkey("mod+p", () => { if (typing) commit(); setPreview((v) => !v); }, { inInputs: true });
  const isDefault = !!saved && !!templates.data?.find((x) => x.id === saved.id)?.isDefault;

  /* ─────────── formula bar ─────────── */

  const barText = typing ? typing.text : cell?.t ?? "";
  const address = single ? cellName(active.r, active.c) : `${cellName(range.r1, range.c1)}:${cellName(range.r2, range.c2)}`;
  const wrong = issues.find((i) => i.at && i.at.r === active.r && i.at.c === active.c);
  const errors = issues.filter((i) => i.level === "error").length;
  const [w, max] = [sheetWidth(view), contentWidth(view)];

  const KindIcon = KIND_ICONS[kind];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border bg-panel px-3">
        <Link to={`/printing?doc=${kind}${saved ? `&modele=${saved.id}` : ""}`} aria-label="Modèles d'impression" title="Tous les modèles" className="flex size-8 items-center justify-center rounded-md text-fg-muted hover:bg-hover hover:text-fg"><ArrowLeft size={16} /></Link>
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span className="flex h-7 shrink-0 items-center gap-1.5 rounded-md bg-subtle px-2 text-[12px] font-medium text-fg-muted"><KindIcon size={14} strokeWidth={1.75} />{PRINT_KINDS[kind].label}</span>
          <input
            aria-label="Nom du modèle" aria-invalid={!!form.errors.name || undefined} title={form.errors.name} value={form.values.name} maxLength={80} onChange={(e) => form.set("name", e.target.value)} onKeyDown={(e) => e.key === "Enter" && back()}
            className={cn(inputClass, "w-[250px] border-transparent bg-transparent px-2 text-[14.5px] font-semibold shadow-none")}
          />
          {form.errors.name && <span className="truncate text-[12px] text-danger">{form.errors.name}</span>}
        </div>
        <TrialSelect trial={trial} onDone={back} className="w-[200px]" />
        {preview && <><span className="tnum text-[12px] text-fg-muted">{pages > 1 ? `${pages} pages` : "1 page"}</span><FitSwitch fit={fit} onFit={setFit} /></>}
        {saved && <Button variant="ghost" size="icon" aria-label="Versions" title="Versions : revoir ou reprendre une version précédente" onClick={() => { if (typing) commit(); setBrowsing(true); }}><History size={16} strokeWidth={1.75} /></Button>}
        {saved && (
          <Button variant="ghost" size="icon" aria-pressed={isDefault} aria-label={isDefault ? "Modèle par défaut" : "Utiliser par défaut"} title={isDefault ? "Modèle par défaut : cliquez pour revenir au modèle Classique" : "Utiliser ce modèle par défaut"} onClick={() => makeDefault.mutate({ id: isDefault ? null : saved.id })}>
            <Star size={15} fill={isDefault ? "currentColor" : "none"} />
          </Button>
        )}
        {!preview && (
          <Button variant="ghost" size="icon" aria-pressed={beside} className={cn(beside && "bg-muted text-fg")} aria-label="Résultat à côté de la feuille" title="Résultat à côté de la feuille : la page se met à jour pendant que vous tapez" onClick={() => showBeside(!beside)}><PanelRight size={16} strokeWidth={1.75} /></Button>
        )}
        <Button icon={preview ? <Table2 size={14} /> : <Eye size={14} />} shortcut="mod+p" onClick={() => { if (typing) commit(); setPreview(!preview); }}>{preview ? "Feuille" : "Aperçu"}</Button>
        <Button variant="primary" icon={<Save size={14} />} shortcut="mod+s" loading={save.isPending} disabled={!form.dirty && !!saved && !typing} onClick={saveNow}>Enregistrer</Button>
      </header>

      {preview ? (
        <>
          {loadFailed(real) && <LoadError query={real} compact />}
          <PageStage kind={kind} template={t} data={data} fit={fit} onReady={setPages} pad={24} />
        </>
      ) : (
        <>
          <Toolbar
            template={t} cell={cell} style={style} merged={merged} painting={!!brush} back={back}
            onBorders={(p, b) => change((x) => setBorders(x, range, p, b))} onMerge={mergeCells} onPaint={() => { setBrush(brush ? null : cell?.s ?? {}); back(); }} onImage={() => { if (typing) commit(); setPicking(true); }} onClear={() => change((x) => clearStyles(x, range))}
            undo={history.canUndo ? () => { setTyping(null); history.undo(); } : undefined} redo={history.canRedo ? () => { setTyping(null); history.redo(); } : undefined}
          />
          <div className="flex shrink-0 items-start gap-1.5 border-b border-border bg-panel px-3 py-1" data-help="print-formula">
            <NameBox address={address} onGo={(s) => { setPicked(s); back(); }} t={t} />
            {typing && (
              <>
                <button type="button" tabIndex={-1} aria-label="Annuler la saisie" title="Annuler la saisie (Esc)" className="flex h-7 w-6 items-center justify-center text-fg-muted hover:text-fg" onMouseDown={(e) => { e.preventDefault(); setTyping(null); back(); }}><X size={14} /></button>
                <button type="button" tabIndex={-1} aria-label="Valider la saisie" title="Valider la saisie (↵)" className="flex h-7 w-6 items-center justify-center text-fg-muted hover:text-fg" onMouseDown={(e) => { e.preventDefault(); commit(); }}><Check size={14} /></button>
              </>
            )}
            <textarea
              ref={bar} data-cell-text="" aria-label="Contenu de la cellule" spellCheck={false} value={barText} rows={Math.min(5, barText.split("\n").length)} maxLength={LIMITS.text}
              placeholder={cell?.img ? "Cette cellule contient une image" : "Texte, {champ} ou =formule"}
              onChange={(e) => setTyping({ text: e.target.value, bar: true })}
              onFocus={() => setTyping((x) => ({ text: x?.text ?? cell?.t ?? "", bar: true }))}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === "Escape") { e.preventDefault(); e.nativeEvent.stopImmediatePropagation(); setTyping(null); back(); }
                else if (e.key === "Enter" && (e.altKey || e.shiftKey)) { e.preventDefault(); document.execCommand("insertText", false, "\n"); }
                else if (e.key === "Enter" && !e.ctrlKey && !e.metaKey) { e.preventDefault(); commit({ r: Math.min(t.rows.length - 1, active.r + (cell?.rs ?? 1)), c: selection.at.c }); }
                else if (e.key === "Tab") { e.preventDefault(); commit({ r: selection.at.r, c: Math.min(t.cols.length - 1, active.c + (cell?.cs ?? 1)) }); }
              }}
              className={cn(inputClass, "h-auto min-h-7 flex-1 resize-none py-1 leading-[18px] shadow-none")}
            />
          </div>
          {result && (
            <div className="flex shrink-0 gap-2 border-b border-border bg-subtle px-3 py-1 text-[12px]" aria-live="polite" data-print-result>
              <span className="text-fg-muted">Résultat</span>
              <span className={cn("max-h-[54px] min-w-0 overflow-hidden whitespace-pre-line", result.error ? "text-fg-subtle" : "font-medium")}>{result.error ? "formule à compléter" : result.text || "vide dans cet essai"}</span>
            </div>
          )}
          <div className="flex min-h-0 flex-1">
            <Grid
              ref={grid} sheet={sheet} zoom={zoom} onZoom={setZoom} onShown={setShown} selection={selection} onSelect={select} typing={typing} onTyping={(x) => { setTyping(x); if (x) setBrush(null); }} onCommit={commit} onKey={onKey} onCopy={onCopy} onPaste={onPaste} onMenu={onMenu} copied={copied}
              onColWidth={(a, b, mm, done) => { const f = (x: PrintTemplate) => setColWidth(x, a, b, mm); setLive(done ? null : f(t)); if (done) change(f); }}
              onRowHeight={(a, b, mm, done) => { const f = (x: PrintTemplate) => setRows(x, a, b, { h: Math.min(400, mm) }); setLive(done ? null : f(t)); if (done) change(f); }}
              onDrop={(p, d) => {
                const key = d.getData(FIELD_TYPE);
                const text = t.rows[p.r].cells[p.c]?.t ?? "";
                if (key) change((x) => setText(x, p.r, p.c, text && !text.startsWith("=") ? `${text} {${key}}` : `{${key}}`));
                else if (d.files[0]?.type.startsWith("image/")) upload.mutate(d.files[0]);
              }}
            />
            {beside && <Beside kind={kind} template={page} data={data} onClose={() => showBeside(false)} />}
            <Panel tab={panel} onTab={showPanel} kind={kind} sheet={sheet} range={range} change={change} onField={insertField} onFunction={(name) => typeInto(typing ? `${name}(` : `=${name}(`)} />
          </div>
          {typing && <Suggest kind={kind} text={typing.text} field={textField} />}
        </>
      )}

      <footer className="flex h-7 shrink-0 items-center gap-4 border-t border-border bg-panel px-3 text-[12px] text-fg-muted">
        {issues.length ? (
          <Pop
            label="Points à vérifier" width={440} onClosed={() => {}}
            trigger={<span className={cn("flex items-center gap-1.5", errors ? "text-danger" : "text-warn")}><AlertTriangle size={13} />{issues.length === 1 ? "1 point à vérifier" : `${issues.length} points à vérifier`}</span>}
          >
            {(close) => (
              <ul className="flex max-h-[300px] flex-col overflow-y-auto">
                {issues.map((i, k) => (
                  <li key={k}>
                    <button type="button" disabled={!i.at} className="flex w-full gap-2 rounded-md px-2 py-1.5 text-left enabled:hover:bg-hover" onClick={() => { close(); if (i.at) goTo(i.at); }}>
                      <AlertTriangle size={13} className={cn("mt-0.5 shrink-0", i.level === "error" ? "text-danger" : "text-warn")} />{i.message}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Pop>
        ) : <span className="flex items-center gap-1.5 px-1"><Check size={13} /> Rien à signaler</span>}
        <span className="min-w-0 flex-1 truncate">{wrong ? wrong.message : brush ? "Cliquez sur les cellules à mettre en forme. Esc pour arrêter." : `Ligne ${active.r + 1} : ${BANDS[view.rows[active.r].band].label.toLowerCase()}. ${BANDS[view.rows[active.r].band].hint}.`}</span>
        <span className={cn("tnum", w > max + 0.5 && "text-warn")} title="Largeur des colonnes et largeur du papier entre les marges">{Math.round(w)} / {Math.round(max)} mm</span>
        {!preview && (
          <select aria-label="Zoom" title="Zoom (Ctrl + molette)" className="rounded bg-transparent text-right outline-none hover:text-fg" value={zoom} onChange={(e) => { setZoom(e.target.value === "auto" ? "auto" : Number(e.target.value)); back(); }}>
            <option value="auto">Ajusté ({Math.round(shown * 100)} %)</option>
            {ZOOMS.map((z) => <option key={z} value={z}>{z * 100} %</option>)}
          </select>
        )}
      </footer>
      {browsing && saved && <VersionsDialog saved={saved} kind={kind} data={data} onClose={() => { setBrowsing(false); back(); }} onRestore={restore} />}
      <ImageDialog open={picking} onClose={() => { setPicking(false); back(); }} onPick={(image) => { setPicking(false); change((x) => setImage(x, active.r, active.c, image)); back(); }} />
    </div>
  );
}

const BESIDE = "print-beside-width";
/** The printed page, whole, next to the sheet. Its edge can be dragged. */
function Beside({ kind, template, data, onClose }: { kind: PrintKind; template: PrintTemplate; data: PrintData; onClose: () => void }) {
  const box = useRef<HTMLElement>(null);
  const [width, setWidth] = useState(() => Number(localStorage.getItem(BESIDE)) || null);
  const drag = (e: MouseEvent) => {
    e.preventDefault(); // the sheet keeps the focus
    const right = box.current!.getBoundingClientRect().right;
    let size = width;
    const move = (x: globalThis.MouseEvent) => setWidth((size = Math.round(Math.max(220, Math.min(window.innerWidth * 0.5, right - x.clientX)))));
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      if (size) localStorage.setItem(BESIDE, String(size));
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };
  return (
    <section ref={box} aria-label="Résultat" style={{ width: width ?? "clamp(260px, 44vw - 290px, 640px)", maxWidth: "50vw" }} className="relative flex shrink-0 flex-col border-l border-border bg-muted" data-print-beside>
      <span className="absolute -left-1 top-0 z-20 h-full w-2 cursor-col-resize hover:bg-fg/10" title="Glissez pour changer la largeur. Double-clic : largeur d'origine" onMouseDown={drag} onDoubleClick={() => { setWidth(null); localStorage.removeItem(BESIDE); }} />
      <header className="flex h-[22px] shrink-0 items-center justify-between border-b border-border bg-subtle pl-3 pr-1 text-[11.5px] text-fg-muted">
        Résultat
        <button type="button" tabIndex={-1} aria-label="Fermer le résultat" title="Fermer" className="p-0.5 hover:text-fg" onMouseDown={(e) => e.preventDefault()} onClick={onClose}><X size={13} /></button>
      </header>
      <PageStage kind={kind} template={template} data={data} fit="page" pad={12} />
    </section>
  );
}

/** Address of the selection. Typing another one goes there. */
function NameBox({ address, onGo, t }: { address: string; onGo: (s: Selection) => void; t: PrintTemplate }) {
  const [text, setText] = useState<string | null>(null);
  const go = () => {
    const m = /^\s*([a-z]{1,2})(\d{1,3})(?::([a-z]{1,2})(\d{1,3}))?\s*$/i.exec(text ?? address);
    setText(null);
    if (!m) return;
    const pos = (c: string, r: string): Pos => ({ r: Math.max(0, Math.min(t.rows.length, Number(r)) - 1), c: Math.min(t.cols.length - 1, colIndex(c)) });
    const at = pos(m[1], m[2]);
    onGo({ at, to: m[3] ? pos(m[3], m[4]) : at });
  };
  return (
    <input
      aria-label="Adresse de la cellule" title="Adresse : tapez-en une autre pour y aller" value={text ?? address} onFocus={(e) => e.target.select()} onChange={(e) => setText(e.target.value)} onBlur={() => setText(null)}
      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); go(); } }} className={cn(inputClass, "tnum h-7 w-[92px] shrink-0 px-2 text-center text-[12.5px] shadow-none")}
    />
  );
}
