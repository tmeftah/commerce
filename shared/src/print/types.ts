/**
 * Print templates: a sheet of cells, edited like a spreadsheet, that says how a document is printed.
 *
 * Each row has a band: most are printed once, where they are; some are repeated at the top or the bottom of
 * each page, or once per line of the document. A cell holds a text with fields between braces
 * ("Date : {Document.Date}") or a formula ("=Ligne.Quantite*Ligne.PrixHT"), see formula.ts.
 */

export const PRINT_KINDS = {
  "sales.quote": { label: "Devis", group: "Ventes" },
  "sales.order": { label: "Bon de commande", group: "Ventes" },
  "sales.delivery": { label: "Bon de livraison", group: "Ventes" },
  "sales.invoice": { label: "Facture", group: "Ventes" },
  "sales.credit_note": { label: "Avoir", group: "Ventes" },
  "purchases.order": { label: "Commande fournisseur", group: "Achats" },
  "purchases.receipt": { label: "Bon de réception", group: "Achats" },
  "purchases.invoice": { label: "Facture fournisseur", group: "Achats" },
  "purchases.credit_note": { label: "Avoir fournisseur", group: "Achats" },
  "payments.receipt": { label: "Reçu de règlement", group: "Règlements" },
  "payments.certificate": { label: "Certificat de retenue", group: "Règlements" },
  "payments.deposit": { label: "Bordereau de remise", group: "Règlements" },
  "payments.statement": { label: "Relevé de compte", group: "Règlements" },
} as const;
export type PrintKind = keyof typeof PRINT_KINDS;
export const PRINT_KIND_IDS = Object.keys(PRINT_KINDS) as PrintKind[];
export const isPrintKind = (k: string | null | undefined): k is PrintKind => !!k && Object.hasOwn(PRINT_KINDS, k);

/* ───────────────────────────── the sheet ───────────────────────────── */

export const PAPER = {
  A4: { label: "A4", w: 210, h: 297 },
  A5: { label: "A5", w: 148, h: 210 },
  Letter: { label: "Lettre US", w: 216, h: 279 },
  /** A roll: the page is as long as what is printed. */
  T80: { label: "Ticket 80 mm", w: 80, h: null },
  T58: { label: "Ticket 58 mm", w: 58, h: null },
} as const;
export type PaperId = keyof typeof PAPER;

export const PRINT_FONTS = {
  inter: { label: "Inter", css: '"Inter Variable", Arial, sans-serif' },
  arial: { label: "Arial", css: "Arial, Helvetica, sans-serif" },
  calibri: { label: "Calibri", css: 'Calibri, Carlito, "Segoe UI", sans-serif' },
  verdana: { label: "Verdana", css: "Verdana, Geneva, sans-serif" },
  times: { label: "Times New Roman", css: '"Times New Roman", Times, serif' },
  georgia: { label: "Georgia", css: "Georgia, serif" },
  courier: { label: "Courier New", css: '"Courier New", Courier, monospace' },
} as const;
export type PrintFont = keyof typeof PRINT_FONTS;

export const BORDER_STYLES = ["solid", "dashed", "dotted", "double"] as const;
export interface CellBorder {
  /** Thickness: 1 thin, 2 medium, 3 thick. */
  w: 1 | 2 | 3;
  s: (typeof BORDER_STYLES)[number];
  /** #rrggbb */
  c: string;
}

export const CELL_FORMATS = {
  amount: "Montant (1 234,500)",
  amount2: "Montant, 2 décimales (1 234,50)",
  dinars: "Montant avec DT (1 234,500 DT)",
  number: "Nombre (1 234,5)",
  integer: "Nombre entier (1 235)",
  percent: "Pourcentage (19 %)",
  date: "Date (31/12/2026)",
  dateLong: "Date longue (31 décembre 2026)",
} as const;
export type CellFormat = keyof typeof CELL_FORMATS;

export interface CellStyle {
  font?: PrintFont;
  /** In points, as in a spreadsheet. */
  size?: number;
  b?: boolean;
  i?: boolean;
  u?: boolean;
  /** Capitals. */
  up?: boolean;
  color?: string;
  fill?: string;
  /** Without it, numbers go right and the rest left. */
  align?: "left" | "center" | "right" | "justify";
  valign?: "top" | "middle" | "bottom";
  /** On one line, even when it is too long. */
  nowrap?: boolean;
  fmt?: CellFormat;
  /** Prints nothing instead of 0. */
  noZero?: boolean;
  bt?: CellBorder;
  br?: CellBorder;
  bb?: CellBorder;
  bl?: CellBorder;
}

export interface Cell {
  /** Text with {fields}, or a formula when it starts with "=". */
  t?: string;
  s?: CellStyle;
  /** Merged cells: held by the first one. */
  cs?: number;
  rs?: number;
  /** Id of an image, which fills the cell. */
  img?: number;
}

export const BANDS = {
  body: { label: "Normale", hint: "Imprimée une fois, à sa place" },
  header: { label: "Haut de page", hint: "Répétée en haut des pages" },
  columns: { label: "Titres du tableau", hint: "Répétés quand le tableau continue sur une autre page" },
  line: { label: "Ligne du document", hint: "Imprimée une fois par ligne" },
  footer: { label: "Bas de page", hint: "Collée en bas des pages" },
} as const;
export type Band = keyof typeof BANDS;

/** For the rows of the top and bottom of the page. */
export const PAGE_RULES = { all: "Toutes les pages", first: "Première page", next: "Pages suivantes", last: "Dernière page", notLast: "Toutes sauf la dernière" } as const;
export type PageRule = keyof typeof PAGE_RULES;

export interface TemplateRow {
  /** At least this high, in mm: a long text makes it grow. */
  h: number;
  band: Band;
  on?: PageRule;
  /** Not printed when all its fields are empty. */
  hideEmpty?: boolean;
  /** Printed only when this formula is true. */
  if?: string;
  /** Stays on the same page as the next row. */
  keep?: boolean;
  /** One per column; null: empty, or covered by a merged cell. */
  cells: (Cell | null)[];
}

export interface PrintTemplate {
  v: 1;
  page: { size: PaperId; landscape: boolean; /** Top, right, bottom, left, in mm. */ margins: [number, number, number, number] };
  font: PrintFont;
  size: number;
  /** Widths in mm. */
  cols: number[];
  rows: TemplateRow[];
  /** The table goes down to the bottom of the page, and what follows it is at the bottom. */
  fill?: boolean;
  /** One copy per label ("Original", "Duplicata"). Empty: a single copy, without a label. */
  copies: string[];
}

export const LIMITS = { cols: 52, rows: 300, text: 4000, copies: 5, imageBytes: 1_400_000, /** Kept besides the one in use. */ versions: 3 } as const;

/** Paper size in mm, turned if needed. A roll has no height. */
export function paperOf(page: PrintTemplate["page"]): { w: number; h: number | null } {
  const p = PAPER[page.size];
  return page.landscape && p.h ? { w: p.h, h: p.w } : { w: p.w, h: p.h };
}
/** Width available between the margins. */
export const contentWidth = (t: PrintTemplate) => paperOf(t.page).w - t.page.margins[1] - t.page.margins[3];
export const sheetWidth = (t: PrintTemplate) => t.cols.reduce((s, w) => s + w, 0);

/* ───────────────────────────── addresses ───────────────────────────── */

/** 0 → "A", 26 → "AA" */
export function colName(c: number): string {
  let s = "";
  for (let n = c + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
export const colIndex = (name: string) => [...name.toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
export const cellName = (r: number, c: number) => `${colName(c)}${r + 1}`;

/** Rectangle of cells, limits included. */
export interface Range { r1: number; c1: number; r2: number; c2: number }
export const rangeOf = (a: { r: number; c: number }, b: { r: number; c: number }): Range => ({ r1: Math.min(a.r, b.r), c1: Math.min(a.c, b.c), r2: Math.max(a.r, b.r), c2: Math.max(a.c, b.c) });

/** For each cell covered by a merge, the cell that holds it. */
export function coveredBy(t: PrintTemplate): Map<string, { r: number; c: number }> {
  const out = new Map<string, { r: number; c: number }>();
  t.rows.forEach((row, r) => row.cells.forEach((cell, c) => {
    for (let y = r; y < r + (cell?.rs ?? 1); y++) for (let x = c; x < c + (cell?.cs ?? 1); x++) if (y !== r || x !== c) out.set(`${y}:${x}`, { r, c });
  }));
  return out;
}

/* ───────────────────────────── what is printed ───────────────────────────── */

export type RawValue = number | string | boolean | null | undefined;
/** Values of one document, by field key, in the units of the database (millimes, thousandths, bp, ISO dates). */
export interface PrintData {
  fields: Record<string, RawValue>;
  lines: Record<string, RawValue>[];
  /** How the numbers are made ("{PREFIX}{YY}-{SEQ5}"), to find the counter in the one of the document. */
  numberFormat?: string;
  /** Across each page, whatever the template: a draft or a cancelled document must not pass for a real one. */
  watermark?: string;
}
