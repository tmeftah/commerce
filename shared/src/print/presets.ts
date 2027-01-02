import { PRINT_KINDS, type Band, type Cell, type CellBorder, type CellStyle, type PageRule, type PrintKind, type PrintTemplate, type TemplateRow } from "./types";

/**
 * The templates that come with the application. "classic" prints a document nobody made a template for; the others
 * are starting points. They are ordinary templates: everything in them can be changed.
 */
export const PRESETS = {
  classic: { label: "Classique", hint: "Sobre, traits fins : le modèle fourni" },
  framed: { label: "Encadré", hint: "Tableau à cadres qui descend jusqu'en bas de la page" },
  modern: { label: "Moderne", hint: "Bandeau de couleur et place pour un logo" },
  ticket: { label: "Ticket 80 mm", hint: "Pour une imprimante de caisse" },
  blank: { label: "Feuille vide", hint: "Partir de zéro, ou coller depuis Excel" },
} as const;
export type PresetId = keyof typeof PRESETS;

type Spec = [col: string, span: number, text: string, style?: CellStyle, rows?: number];
interface RowOptions { band?: Band; on?: PageRule; hide?: boolean; if?: string; keep?: boolean }
const line = (c = "#000000", w: 1 | 2 | 3 = 1): CellBorder => ({ w, s: "solid", c });
const GREY = "#525252", LIGHT = "#737373", RULE = "#d4d4d4";

function sheet(cols: number[], base: Partial<PrintTemplate> = {}) {
  const rows: TemplateRow[] = [];
  const covered = new Set<string>();
  const add = (h: number, cells: Spec[] = [], o: RowOptions = {}) => {
    const r = rows.length;
    const row: TemplateRow = { h, band: o.band ?? "body", cells: cols.map(() => null), ...(o.on ? { on: o.on } : {}), ...(o.hide ? { hideEmpty: true } : {}), ...(o.if ? { if: o.if } : {}), ...(o.keep ? { keep: true } : {}) };
    for (const [col, cs, t, s, rs = 1] of cells) {
      const c = col.charCodeAt(0) - 65;
      const cell: Cell = { ...(t ? { t } : {}), ...(s ? { s } : {}), ...(cs > 1 ? { cs } : {}), ...(rs > 1 ? { rs } : {}) };
      row.cells[c] = cell;
      for (let y = r; y < r + rs; y++) for (let x = c; x < c + cs; x++) if (y !== r || x !== c) covered.add(`${y}:${x}`);
    }
    rows.push(row);
  };
  const done = (): PrintTemplate => ({ v: 1, page: { size: "A4", landscape: false, margins: [14, 14, 12, 14] }, font: "inter", size: 8, cols, rows, copies: [], ...base });
  return { add, done };
}

const party = (kind: PrintKind) => (kind.startsWith("sales.") ? "Client" : kind.startsWith("purchases.") ? "Fournisseur" : "Tiers");
const isInvoice = (kind: PrintKind) => kind === "sales.invoice" || kind === "sales.credit_note";
/** The block under the name of the company. */
const ABOUT_US = "{Societe.AdresseComplete}\n{Societe.Contact}\n{Societe.Identifiants}";
const PAGES = "{Page.Pagination}";
const wordsOf = (kind: PrintKind) => (kind === "sales.invoice" ? "Arrêtée la présente facture à la somme de : {Totaux.EnLettres}." : "Arrêté le présent avoir à la somme de : {Totaux.EnLettres}.");
const partyText = (p: string) => `{${p}.Adresse}\n{${p}.${p === "Client" ? "CodePostalVille" : "Ville"}}\nMF : {${p}.MatriculeFiscal}${p === "Client" ? "\n{Client.Exoneration}" : p === "Fournisseur" ? "\n{Fournisseur.Contact}" : ""}`;
/** From the lines to the amount to pay. The third one: when it is printed. */
const SUMS: [label: string, amount: string, when?: string][] = [
  ["Total brut HT", "{Totaux.BrutHT}", "Totaux.Remise>0"], ["Remises", "-{Totaux.Remise}", "Totaux.Remise>0"], ["Total HT", "{Totaux.HT}"],
  ["FODEC {Totaux.TauxFODEC}", "{Totaux.FODEC}", "Totaux.FODEC>0"], ["Total TVA", "{Totaux.TVA}"], ["Timbre fiscal", "{Totaux.Timbre}", "Totaux.Timbre>0"],
];

/* ───────────── quotes, orders, deliveries, invoices, credit notes ───────────── */

function classic(kind: PrintKind): PrintTemplate {
  const { add, done } = sheet([22, 22, 22, 20, 20, 24, 13, 13, 26]);
  const p = party(kind);
  const receipt = kind === "purchases.receipt";
  heading(add, "E", 5, `\n{Document.EcheanceLibelle} : {Document.Echeance}${p === "Fournisseur" ? "\nReçue le : {Document.RecueLe}" : ""}\n{Document.ReferenceLibelle} : {Document.Reference}`);
  mention(add, 9);
  add(6);
  const box = line(RULE);
  add(5, [["F", 4, p, { size: 6.5, up: true, color: LIGHT, bt: box, bl: box, br: box, valign: "bottom" }]], { keep: true });
  add(5.5, [["F", 4, `{${p}.Nom}`, { size: 9, b: true, bl: box, br: box }]], { keep: true });
  add(10, [["F", 4, partyText(p), { bl: box, br: box, valign: "top" }]], { keep: true });
  add(5, [["F", 4, p === "Client" ? "Code client : {Client.Code}" : "", { size: 6.5, color: LIGHT, bl: box, br: box, bb: box, valign: "top" }]]);
  add(6);

  const head: CellStyle = { size: 6.8, b: true, up: true, bt: line(), bb: line() };
  const headR: CellStyle = { ...head, align: "right" };
  const cell: CellStyle = { bb: line("#e5e5e5"), valign: "top" };
  const cellR: CellStyle = { ...cell, align: "right" };
  const ref: Spec = ["A", 1, kind === "purchases.order" ? "{Ligne.RefFournisseur}" : "{Ligne.Reference}", { ...cell, font: "courier", size: 7 }];
  const qty = "{Ligne.Quantite} {Ligne.Unite}";
  if (receipt) {
    add(6.5, [["A", 1, "Réf.", head], ["B", 4, "Désignation", head], ["F", 1, "Qté", headR], ["G", 3, "Contrôle", headR]], { band: "columns" });
    add(6.5, [ref, ["B", 4, "{Ligne.Designation}", cell], ["F", 1, qty, cellR], ["G", 3, "", cell]], { band: "line" });
  } else {
    add(6.5, [["A", 1, kind === "purchases.order" ? "Réf. fourn." : "Réf.", head], ["B", 3, "Désignation", head], ["E", 1, "Qté", headR], ["F", 1, "P.U. HT", headR], ["G", 1, "Rem.", headR], ["H", 1, "TVA", headR], ["I", 1, "Total HT", headR]], { band: "columns" });
    const sales = p === "Client";
    add(6.5, [ref, ["B", 3, sales ? "{Ligne.Designation}\n{Ligne.Promotion}" : "{Ligne.Designation}", cell], ["E", 1, qty, cellR], ["F", 1, sales ? "{Ligne.PrixHT}\n{Ligne.PrixTTC} TTC" : "{Ligne.PrixHT}", cellR],
      ["G", 1, "{Ligne.Remise}", { ...cellR, noZero: true }], ["H", 1, "{Ligne.TVA}", cellR], ["I", 1, "{Ligne.TotalHT}", cellR]], { band: "line" });
    totals(add, p === "Client", "G", 2);
  }
  closing(add, kind, 9);
  add(9, [], { keep: true });
  const sign: CellStyle = { size: 7, color: LIGHT, bt: box, bl: box, br: box, bb: box, valign: "top" };
  add(24, [["A", 4, receipt ? "Réceptionné par (nom, date, signature)" : "Cachet et signature", sign], ...(kind === "sales.delivery" ? ([["F", 4, "Reçu par (nom, date, signature)", sign]] as Spec[]) : [])]);
  pageFoot(add, 9);
  return done();
}

type Add = ReturnType<typeof sheet>["add"];

/** Company on the left, title, number and date on the right. */
function heading(add: Add, col: string, span: number, more = "", size = 15) {
  const right: CellStyle = { align: "right" };
  add(8.5, [["A", 4, "{Societe.Nom}", { size: 13.5, b: true }], [col, span, "{Document.Titre}", { ...right, size, b: true, up: true }]]);
  add(4.5, [["A", 4, "{Societe.RaisonSociale}"], [col, span, "{Document.Numero}", { ...right, size: 9, font: "courier" }]]);
  add(13, [["A", 4, ABOUT_US, { size: 7, color: GREY, valign: "top" }], [col, span, `Date : {Document.Date}${more}`, { ...right, valign: "top" }]]);
}
function mention(add: Add, cols: number) {
  add(7, [["A", cols, "{Document.Mention}", { size: 7.5, b: true, up: true, align: "center", color: GREY, bt: line("#a3a3a3"), bb: line("#a3a3a3"), bl: line("#a3a3a3"), br: line("#a3a3a3") }]], { hide: true });
}
/** TVA per rate on the left, totals on the right. */
function totals(add: Add, taxes: boolean, col: string, span: number, colored?: CellStyle) {
  const small: CellStyle = { size: 7, color: GREY };
  const next = String.fromCharCode(col.charCodeAt(0) + span);
  const before = String.fromCharCode(col.charCodeAt(0) - 1);
  const top: CellStyle = { ...small, bb: line("#a3a3a3") };
  if (taxes) {
    add(2, [], { keep: true });
    add(4.6, [["A", 1, "Taux TVA", top], ["B", 1, "Base", { ...top, align: "right" }], ["C", 1, "Montant TVA", { ...top, align: "right" }]], { keep: true });
  } else add(4, [], { keep: true });
  const rates: CellStyle = { size: 7, valign: "top" };
  SUMS.forEach(([label, amount, when], i) => add(4.6, [
    ...(taxes && !i ? ([["A", 1, "{TVA.Taux}", rates, SUMS.length], ["B", 1, "{TVA.Base}", { ...rates, align: "right" }, SUMS.length], ["C", 1, "{TVA.Montant}", { ...rates, align: "right" }, SUMS.length]] as Spec[]) : []),
    [before, span + 1, label, { color: "#404040" }], [next, 1, amount, { align: "right" }],
  ], { if: when, keep: true }));
  const total: CellStyle = { size: 9.5, b: true, bt: line(), ...colored };
  // over two columns: an amount of millions, in this size, is wider than one
  const wide = String.fromCharCode(next.charCodeAt(0) - 1);
  add(7, [[before, span, "{Totaux.TTCLibelle}", total], [wide, 2, "{Totaux.TTC}", { ...total, align: "right", fmt: "dinars", nowrap: true }]], { keep: true });
}
/** Amount in words, notes, conditions. */
function closing(add: Add, kind: PrintKind, cols: number) {
  if (isInvoice(kind)) {
    add(4, [], { keep: true });
    add(6, [["A", cols, wordsOf(kind), { size: 7.5 }]], { keep: true });
  }
  add(7, [["A", cols, "{Document.Notes}", { valign: "bottom" }]], { hide: true, keep: true });
  add(7, [["A", cols, "{Textes.Conditions}", { size: 7, color: "#404040", valign: "bottom" }]], { hide: true, keep: true });
}
function pageFoot(add: Add, cols: number) {
  const foot: CellStyle = { size: 6.5, color: LIGHT, align: "center" };
  add(5, [["A", cols, "{Textes.PiedDePage}", { ...foot, bt: line(RULE), valign: "bottom" }]], { band: "footer" });
  add(4, [["A", cols, PAGES, foot]], { band: "footer", hide: true });
}

function framed(kind: PrintKind): PrintTemplate {
  const { add, done } = sheet([22, 22, 22, 20, 20, 24, 13, 13, 26], { fill: true, font: "arial" });
  const p = party(kind);
  const priced = kind !== "purchases.receipt";
  const b = line("#000000");
  const all: CellStyle = { bt: b, bb: b, bl: b, br: b };
  add(9, [["A", 4, "{Societe.Nom}", { size: 14, b: true }], ["F", 4, "{Document.Titre}", { ...all, size: 13, b: true, up: true, align: "center", fill: "#f0f0f0" }]], { band: "header", on: "first" });
  add(16, [["A", 4, `{Societe.RaisonSociale}\n${ABOUT_US}`, { size: 7.5, valign: "top" }, 1], ["F", 4, "N° {Document.Numero}\nDate : {Document.Date}\n{Document.EcheanceLibelle} : {Document.Echeance}\n{Document.ReferenceLibelle} : {Document.Reference}", { ...all, size: 8.5, valign: "middle" }]], { band: "header", on: "first" });
  add(6, [["A", 5, "{Societe.Nom}", { b: true }], ["F", 4, "{Document.Titre} {Document.Numero}", { b: true, align: "right" }]], { band: "header", on: "next" });
  add(3, [], { band: "header" });
  mention(add, 9);
  add(20, [["A", 9, `${p} : {${p}.Nom}\n${partyText(p)}`, { ...all, size: 8.5, valign: "middle" }]]);
  add(3);
  const head: CellStyle = { ...all, size: 7.5, b: true, align: "center", fill: "#f0f0f0" };
  const cell: CellStyle = { bl: b, br: b, valign: "top" };
  const num: CellStyle = { ...cell, align: "right" };
  const ref = kind === "purchases.order" ? "{Ligne.RefFournisseur}" : "{Ligne.Reference}";
  if (priced) {
    add(7, [["A", 1, "Référence", head], ["B", 3, "Désignation", head], ["E", 1, "Quantité", head], ["F", 1, "P.U. HT", head], ["G", 1, "Rem.", head], ["H", 1, "TVA", head], ["I", 1, "Total HT", head]], { band: "columns" });
    add(5.5, [["A", 1, ref, cell], ["B", 3, "{Ligne.Designation}", cell], ["E", 1, "{Ligne.Quantite} {Ligne.Unite}", num], ["F", 1, "{Ligne.PrixHT}", num], ["G", 1, "{Ligne.Remise}", { ...num, noZero: true }], ["H", 1, "{Ligne.TVA}", num], ["I", 1, "{Ligne.TotalHT}", num]], { band: "line" });
    const small: CellStyle = { ...all, size: 7.5 };
    const title: CellStyle = { ...small, b: true, fill: "#f0f0f0" };
    const rates: CellStyle = { ...small, valign: "top" };
    const sum = ([label, amount]: (typeof SUMS)[number]): Spec[] => [["F", 3, label, all], ["I", 1, amount, { ...all, align: "right" }]];
    add(5, [["A", 1, "Taux TVA", title], ["B", 1, "Base", { ...title, align: "right" }], ["C", 1, "Montant TVA", { ...title, align: "right" }], ...sum(SUMS[0])], { keep: true });
    SUMS.slice(1).forEach((x, i, { length }) => add(5, [
      ...(i ? [] : ([["A", 1, "{TVA.Taux}", rates, length], ["B", 1, "{TVA.Base}", { ...rates, align: "right" }, length], ["C", 1, "{TVA.Montant}", { ...rates, align: "right" }, length]] as Spec[])), ...sum(x),
    ], { if: x[2], keep: true }));
    const total: CellStyle = { ...all, size: 10, b: true, fill: "#f0f0f0" };
    add(8, [["F", 3, "{Totaux.TTCLibelle}", total], ["I", 1, "{Totaux.TTC}", { ...total, align: "right", nowrap: true }]], { keep: true });
  } else {
    add(7, [["A", 1, "Référence", head], ["B", 5, "Désignation", head], ["G", 2, "Quantité", head], ["I", 1, "Contrôle", head]], { band: "columns" });
    add(5.5, [["A", 1, ref, cell], ["B", 5, "{Ligne.Designation}", cell], ["G", 2, "{Ligne.Quantite} {Ligne.Unite}", num], ["I", 1, "", cell]], { band: "line" });
    add(2, [["A", 9, "", { bt: b }]], { keep: true });
  }
  closing(add, kind, 9);
  add(3, [], { keep: true });
  const sign: CellStyle = { ...all, size: 7.5, valign: "top" };
  add(22, [["A", 5, kind === "sales.delivery" ? "Reçu par (nom, date, signature)" : "Observations", sign], ["F", 4, "Cachet et signature", sign]]);
  if (priced) add(5, [["A", 9, "À reporter : {Page.AReporter}", { align: "right", i: true }]], { band: "footer", on: "notLast" });
  pageFoot(add, 9);
  return done();
}

function modern(kind: PrintKind): PrintTemplate {
  const INK = "#1f3a5f", PALE = "#eef2f7";
  const { add, done } = sheet([22, 22, 22, 20, 20, 24, 13, 13, 26]);
  const p = party(kind);
  const priced = kind !== "purchases.receipt";
  const band: CellStyle = { fill: INK, color: "#ffffff" };
  add(13, [["A", 5, "  {Societe.Nom}", { ...band, size: 15, b: true }], ["F", 4, "{Document.Titre}  ", { ...band, size: 13, up: true, align: "right" }]]);
  add(2, [["A", 9, "", { fill: "#c8a45c" }]]);
  add(4);
  const label: CellStyle = { size: 6.5, up: true, b: true, color: INK };
  add(5, [["A", 4, "De", label], ["F", 4, p === "Client" ? "Pour" : p, label]], { keep: true });
  add(5.5, [["A", 4, "{Societe.NomOfficiel}", { b: true, size: 9 }], ["F", 4, `{${p}.Nom}`, { b: true, size: 9 }]], { keep: true });
  add(16, [["A", 4, ABOUT_US, { size: 7.5, color: GREY, valign: "top" }], ["F", 4, partyText(p), { size: 7.5, color: GREY, valign: "top" }]]);
  const info: CellStyle = { fill: PALE, valign: "middle", size: 7.5 };
  add(9, [["A", 2, "N° {Document.Numero}", { ...info, b: true }], ["C", 2, "Date : {Document.Date}", info], ["E", 2, "{Document.EcheanceLibelle} : {Document.Echeance}", info], ["G", 3, "{Document.ReferenceLibelle} : {Document.Reference}", { ...info, align: "right" }]]);
  mention(add, 9);
  add(5);
  const head: CellStyle = { ...band, size: 7, b: true, valign: "middle" };
  const headR: CellStyle = { ...head, align: "right" };
  const cell: CellStyle = { bb: line("#dbe2ea") };
  const cellR: CellStyle = { ...cell, align: "right" };
  const ref = kind === "purchases.order" ? "Réf. {Ligne.RefFournisseur}" : "Réf. {Ligne.Reference}";
  add(7.5, priced
    ? [["A", 4, "Désignation", head], ["E", 1, "Quantité", headR], ["F", 1, "P.U. HT", headR], ["G", 1, "Rem.", headR], ["H", 1, "TVA", headR], ["I", 1, "Total HT", headR]]
    : [["A", 6, "Désignation", head], ["G", 2, "Quantité", headR], ["I", 1, "Contrôle", headR]], { band: "columns" });
  add(5, priced
    ? [["A", 4, "{Ligne.Designation}", { b: true }], ["E", 1, "{Ligne.Quantite} {Ligne.Unite}", { align: "right" }], ["F", 1, "{Ligne.PrixHT}", { align: "right" }], ["G", 1, "{Ligne.Remise}", { align: "right", noZero: true }], ["H", 1, "{Ligne.TVA}", { align: "right" }], ["I", 1, "{Ligne.TotalHT}", { align: "right", b: true }]]
    : [["A", 6, "{Ligne.Designation}", { b: true }], ["G", 2, "{Ligne.Quantite} {Ligne.Unite}", { align: "right" }], ["I", 1, ""]], { band: "line" });
  add(4.5, [["A", 4, ref, { ...cell, size: 6.5, color: LIGHT, valign: "top" }], ["E", 5, "", cellR]], { band: "line" });
  if (priced) {
    totals(add, p === "Client", "G", 2, { ...band, bt: undefined });
  }
  closing(add, kind, 9);
  add(8, [], { keep: true });
  add(22, [["A", 4, kind === "sales.delivery" ? "Reçu par (nom, date, signature)" : "", { size: 7, color: LIGHT, valign: "top" }], ["F", 4, "Cachet et signature", { size: 7, color: LIGHT, valign: "top", bt: line(INK) }]]);
  pageFoot(add, 9);
  return done();
}

function ticket(kind: PrintKind): PrintTemplate {
  const { add, done } = sheet([22, 24, 26], { page: { size: "T80", landscape: false, margins: [4, 4, 6, 4] }, font: "arial", size: 8 });
  const p = party(kind);
  const c: CellStyle = { align: "center" };
  const dash: CellBorder = { w: 1, s: "dashed", c: "#000000" };
  add(7, [["A", 3, "{Societe.Nom}", { ...c, size: 12, b: true }]]);
  add(8, [["A", 3, "{Societe.AdresseComplete}\nTél. {Societe.Telephone}\nMF : {Societe.MatriculeFiscal}", { ...c, size: 7 }]]);
  add(6, [["A", 3, "{Document.Titre} {Document.Numero}", { ...c, b: true, bt: dash }]]);
  add(5, [["A", 3, "{Document.Date}", { ...c, bb: dash }]]);
  mention(add, 3);
  add(5, [["A", 3, `${p} : {${p}.Nom}\nMF : {${p}.MatriculeFiscal}\n{${p}.Adresse}`, { bb: dash }]]);
  add(4.5, [["A", 3, "{Ligne.Designation}"]], { band: "line" });
  add(4.5, kind === "purchases.receipt" ? [["A", 3, "{Ligne.Quantite} {Ligne.Unite}", { align: "right" }]] : [["A", 2, "{Ligne.Quantite} × {Ligne.PrixHT} (TVA {Ligne.TVA})\nRemise {Ligne.Remise}", { noZero: true, size: 7, color: "#404040" }], ["C", 1, "{Ligne.TotalHT}", { align: "right" }]], { band: "line" });
  if (kind !== "purchases.receipt") {
    add(1, [["A", 3, "", { bt: dash }]]);
    for (const [label, amount, when] of SUMS) add(4.5, [["A", 2, label], ["C", 1, amount, { align: "right" }]], { if: when });
    add(8, [["A", 1, "{Totaux.TTCLibelle}", { b: true, bt: dash, bb: dash }], ["B", 2, "{Totaux.TTC}", { b: true, size: 11, align: "right", fmt: "dinars", bt: dash, bb: dash }]]);
  }
  if (isInvoice(kind)) add(5, [["A", 3, wordsOf(kind), { size: 6.5 }]]);
  add(5, [["A", 3, "{Document.Notes}"]], { hide: true });
  add(7, [["A", 3, "Merci de votre visite", { ...c, valign: "bottom" }]]);
  return done();
}

/* ───────────── payments ───────────── */

function payment(kind: PrintKind): PrintTemplate {
  const { add, done } = sheet([22, 22, 22, 20, 20, 24, 13, 13, 26]);
  const right: CellStyle = { align: "right" };
  heading(add, "E", 5, "", kind === "payments.certificate" ? 11.5 : 15);
  mention(add, 9);
  add(6);
  const box = line(RULE);
  const all: CellStyle = { bt: box, bb: box, bl: box, br: box };
  const head: CellStyle = { size: 6.8, up: true, b: true, fill: "#f5f5f5", ...all };
  const headR: CellStyle = { ...head, align: "right" };
  const cell: CellStyle = { bb: line("#e5e5e5"), valign: "top" };
  const cellR: CellStyle = { ...cell, align: "right" };
  const small: CellStyle = { size: 6.5, up: true, color: LIGHT, valign: "bottom" };
  const signatures = (left: string, second: string) => {
    add(12, [], { keep: true });
    add(24, [["A", 4, left, { size: 7.5, valign: "top", bt: line("#a3a3a3") }], ...(second ? ([["F", 4, second, { size: 7.5, valign: "top", bt: line("#a3a3a3") }]] as Spec[]) : [])]);
  };
  const box3 = (col: string, span: number, title: string, name: string, more: string): Spec[][] => [
    [[col, span, title, { ...small, bt: box, bl: box, br: box }]], [[col, span, name, { size: 9, b: true, bl: box, br: box }]], [[col, span, more, { valign: "top", bl: box, br: box, bb: box }]],
  ];
  const side = (a: Spec[][], b: Spec[][] = [[], [], []]) => [5, 5.5, 14].forEach((h, i) => add(h, [...a[i], ...b[i]], { keep: i < 2 }));
  const third = box3("F", 4, "{Tiers.Libelle}", "{Tiers.Nom}", partyText("Tiers"));

  if (kind === "payments.certificate") {
    side(box3("A", 4, "Payeur (retenue effectuée par)", "{Societe.NomOfficiel}", "{Societe.Adresse}\n{Societe.Ville}\nMF : {Societe.MatriculeFiscal}"), box3("F", 4, "Bénéficiaire", "{Tiers.Nom}", partyText("Tiers")));
    add(6);
    add(7, [["A", 3, "Nature du paiement", head], ["D", 2, "Montant brut (TTC)", headR], ["F", 1, "Taux", headR], ["G", 2, "Retenue", headR], ["I", 1, "Net servi", headR]]);
    add(10, [["A", 3, "{Retenue.Nature}\nFactures : {Retenue.Factures}", all], ["D", 2, "{Retenue.Base}", { ...all, ...right }], ["F", 1, "{Retenue.Taux}", { ...all, ...right }], ["G", 2, "{Retenue.Montant}", { ...all, ...right, b: true }], ["I", 1, "{Retenue.Net}", { ...all, ...right }]]);
    add(5, [["A", 9, "Net servi, y compris {Retenue.TimbreExclu} DT de timbre fiscal, non soumis à la retenue.", { size: 7, color: GREY }]], { if: "Retenue.TimbreExclu>0" });
    add(8, [["A", 9, "Montant retenu : {Retenue.EnLettres}.", { b: true, valign: "bottom" }]]);
    add(6, [["A", 9, "Payé le {Document.Date} — {Reglement.ModeComplet} — règlement {Reglement.Numero}.", { size: 7, color: GREY }]]);
    signatures("Cachet et signature du payeur", "");
  } else if (kind === "payments.deposit") {
    add(9, [["A", 4, "Banque : {Remise.Banque}", { b: true, valign: "top" }], ["E", 5, "Remettant : {Societe.NomOfficiel}\nRIB : {Societe.RIB}"]]);
    add(4);
    add(6.5, [["A", 1, "Effet", head], ["B", 1, "N°", head], ["C", 2, "Banque tirée", head], ["E", 2, "Tireur", head], ["G", 2, "Échéance", head], ["I", 1, "Montant", headR]], { band: "columns" });
    add(5.5, [["A", 1, "{Ligne.Rang}. {Ligne.Effet}", cell], ["B", 1, "{Ligne.NumeroEffet}", cell], ["C", 2, "{Ligne.Banque}", cell], ["E", 2, "{Ligne.Tireur}", cell], ["G", 2, "{Ligne.Echeance}", cell], ["I", 1, "{Ligne.Montant}", cellR]], { band: "line" });
    add(7, [["A", 6, "{Totaux.Nombre} effet(s) — Total", { b: true }], ["G", 3, "{Totaux.Montant}", { ...right, b: true }]], { keep: true });
    add(6, [["A", 9, "{Totaux.EnLettres}", { i: true }]], { keep: true });
    add(6, [["A", 9, "{Remise.Notes}"]], { hide: true, keep: true });
    signatures("Signature du remettant", "Cachet de la banque");
  } else if (kind === "payments.statement") {
    side([[["A", 4, "Période", small]], [["A", 4, "{Releve.Periode}"]], []], third);
    add(6);
    const last: CellStyle = { b: true, bt: line("#a3a3a3") };
    add(6.5, [["A", 1, "Date", head], ["B", 2, "Libellé", head], ["D", 2, "N°", head], ["F", 1, "Débit", headR], ["G", 2, "Crédit", headR], ["I", 1, "Solde", headR]], { band: "columns" });
    add(5.5, [["B", 2, "Solde antérieur", { ...cell, i: true }], ["A", 1, "", cell], ["D", 2, "", cell], ["F", 1, "", cell], ["G", 2, "", cell], ["I", 1, "{Releve.SoldeAnterieur}", cellR]], { keep: true });
    add(5.5, [["A", 1, "{Ligne.Date}", cell], ["B", 2, "{Ligne.Libelle}", cell], ["D", 2, "{Ligne.Numero}", cell], ["F", 1, "{Ligne.Debit}", { ...cellR, noZero: true }], ["G", 2, "{Ligne.Credit}", { ...cellR, noZero: true }], ["I", 1, "{Ligne.Solde}", cellR]], { band: "line" });
    add(7, [["A", 5, "Solde au {Releve.Au}", last], ["F", 1, "{Totaux.Debit}", { ...last, ...right }], ["G", 2, "{Totaux.Credit}", { ...last, ...right }], ["I", 1, "{Releve.Solde}", { ...last, ...right }]], { keep: true });
    add(9, [["A", 9, "{Releve.SoldeSens} : {Releve.SoldeSansSigne} DT", { size: 9, b: true }]], { keep: true });
    add(5, [["A", 9, "Effets non encore encaissés, déjà déduits du solde : {Releve.EffetsEnCours} DT.", { size: 7.5, color: GREY }]], { if: "Releve.EffetsEnCours>0" });
  } else {
    side([[], [], []], third);
    add(6);
    const t: CellBorder = box;
    add(8, [["A", 9, "{Reglement.Sens} {Tiers.Nom} la somme de {Reglement.Montant} DT", { size: 9.5, b: true, bt: t, bl: t, br: t }]], { keep: true });
    add(6, [["A", 9, "({Reglement.EnLettres})", { i: true, bl: t, br: t }]], { keep: true });
    add(12, [["A", 5, "Mode : {Reglement.ModeComplet}\nÉchéance : {Reglement.Echeance}", { bl: t, bb: t, valign: "top" }], ["F", 4, "Banque : {Reglement.Banque}\nRetenue à la source : {Reglement.RetenueDetail}", { br: t, bb: t, valign: "top" }]]);
    add(6);
    add(6.5, [["A", 3, "En règlement de", head], ["D", 2, "Date", head], ["F", 2, "Montant TTC", headR], ["H", 2, "Réglé", headR]], { band: "columns", if: "NBVAL(Ligne.Numero)>0" });
    add(5.5, [["A", 3, "{Ligne.Numero}", cell], ["D", 2, "{Ligne.Date}", cell], ["F", 2, "{Ligne.TotalTTC}", cellR], ["H", 2, "{Ligne.Regle}", cellR]], { band: "line" });
    add(7, [["A", 9, "Acompte à valoir : {Reglement.Acompte} DT."]], { if: "Reglement.Acompte>0" });
    add(5, [["A", 9, "{Reglement.Reserve}", { size: 7, color: GREY }]], { hide: true });
    signatures("{Reglement.Signataire}", "");
  }
  pageLine(add);
  return done();
}
const pageLine = (add: Add) => add(4, [["A", 9, PAGES, { size: 6.5, color: LIGHT, align: "center" }]], { band: "footer", hide: true });

const blank = (): PrintTemplate => {
  const { add, done } = sheet(Array<number>(8).fill(22.75));
  for (let i = 0; i < 40; i++) add(6);
  return done();
};

/** Starting points offered for a kind of document. */
export const presetsOf = (kind: PrintKind): PresetId[] => (PRINT_KINDS[kind].group === "Règlements" ? ["classic", "blank"] : ["classic", "framed", "modern", "ticket", "blank"]);

export function presetTemplate(kind: PrintKind, preset: PresetId = "classic"): PrintTemplate {
  if (preset === "blank") return blank();
  if (PRINT_KINDS[kind].group === "Règlements") return payment(kind);
  return { classic, framed, modern, ticket }[preset](kind);
}
