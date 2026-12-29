import { FormulaError, FORMULA_ERRORS, formulasIn, functionOf, fieldId, mapRefs, namesIn, parseFormula } from "./formula";
import { fieldOf } from "./fields";
import { cellName, contentWidth, coveredBy, paperOf, sheetWidth, type PrintKind, type PrintTemplate } from "./types";

export interface TemplateIssue {
  level: "error" | "warn";
  message: string;
  at?: { r: number; c: number };
}

/** What the law wants on an invoice or a credit note: any of these fields will do. */
const REQUIRED: { label: string; any: string[] }[] = [
  { label: "le numéro du document", any: ["Document.Numero"] },
  { label: "la date", any: ["Document.Date"] },
  { label: "le nom de votre société", any: ["Societe.Nom", "Societe.RaisonSociale", "Societe.NomOfficiel"] },
  { label: "votre matricule fiscal", any: ["Societe.MatriculeFiscal", "Societe.Identifiants"] },
  { label: "votre adresse", any: ["Societe.Adresse", "Societe.AdresseComplete"] },
  { label: "le nom du client", any: ["Client.Nom"] },
  { label: "l'adresse du client", any: ["Client.Adresse"] },
  { label: "le matricule fiscal du client", any: ["Client.MatriculeFiscal"] },
  { label: "la désignation des articles", any: ["Ligne.Designation"] },
  { label: "les quantités", any: ["Ligne.Quantite"] },
  { label: "les prix unitaires", any: ["Ligne.PrixHT", "Ligne.PrixNetHT", "Ligne.PrixTTC"] },
  { label: "le total HT", any: ["Totaux.HT"] },
  { label: "le taux de TVA", any: ["Ligne.TVA", "TVA.Taux"] },
  { label: "le montant de la TVA", any: ["Totaux.TVA", "TVA.Montant"] },
  { label: "le timbre fiscal", any: ["Totaux.Timbre"] },
  { label: "le total à payer", any: ["Totaux.TTC"] },
];

/** Reads a template without a document: wrong formulas, unknown fields, missing mentions, columns that are too wide. */
export function checkTemplate(kind: PrintKind, t: PrintTemplate): TemplateIssue[] {
  const out: TemplateIssue[] = [];
  const used = new Set<string>();
  const covered = coveredBy(t);
  const read = (text: string, line: boolean, at: { r: number; c: number }, where: string) => {
    for (const { src } of formulasIn(text)) {
      try {
        const { fields, functions } = namesIn(parseFormula(src));
        for (const { name, summed } of fields) {
          const f = fieldOf(kind, name);
          used.add(fieldId(name));
          if (!f) out.push({ level: "error", at, message: `${where} : le champ « ${name} » n'existe pas pour ce document.` });
          else if (f.line && !line && !summed) out.push({ level: "error", at, message: `${where} : « ${f.key} » n'a de valeur que dans une « Ligne du document ».` });
        }
        for (const name of functions) if (!functionOf(name)) out.push({ level: "error", at, message: `${where} : la fonction ${name} n'existe pas.` });
      } catch (e) {
        const code = e instanceof FormulaError ? e.code : "#SYNTAXE!";
        out.push({ level: "error", at, message: `${where} : ${FORMULA_ERRORS[code].toLowerCase()}.` });
      }
    }
    if (text.includes("#REF!")) out.push({ level: "error", at, message: `${where} : la formule utilise une cellule supprimée.` });
    mapRefs(text, (from, to) => {
      for (const x of [from, to]) if (x && (x.r >= t.rows.length || x.c >= t.cols.length)) out.push({ level: "error", at, message: `${where} : la cellule ${cellName(x.r, x.c)} n'existe pas.` });
      return to ? [from, to] : [from];
    });
  };
  t.rows.forEach((row, r) => {
    row.cells.forEach((cell, c) => { if (cell?.t && !covered.has(`${r}:${c}`)) read(cell.t, row.band === "line", { r, c }, `Cellule ${cellName(r, c)}`); });
    if (row.if) read(`=${row.if.replace(/^=/, "")}`, row.band === "line", { r, c: 0 }, `Condition de la ligne ${r + 1}`);
  });

  if (kind === "sales.invoice" || kind === "sales.credit_note") {
    // a credit note bears no stamp
    const missing = REQUIRED.filter((x) => (kind === "sales.invoice" || x.label !== "le timbre fiscal") && !x.any.some((f) => used.has(fieldId(f))));
    if (missing.length) out.push({ level: "warn", message: `Mentions obligatoires absentes : ${missing.map((x) => x.label).join(", ")}.` });
  }
  if (!t.rows.some((r) => r.band === "line") && kind !== "payments.certificate") out.push({ level: "warn", message: "Aucune ligne n'est du type « Ligne du document » : les articles ne seront pas imprimés." });
  const [w, max] = [sheetWidth(t), contentWidth(t)];
  if (w > max + 0.5) out.push({ level: "warn", message: `Les colonnes font ${Math.round(w)} mm pour ${Math.round(max)} mm de papier : elles seront resserrées à l'impression.` });
  const { h } = paperOf(t.page);
  if (h) {
    const fixed = t.rows.filter((r) => r.band === "header" || r.band === "footer").reduce((s, r) => s + r.h, 0);
    if (fixed > (h - t.page.margins[0] - t.page.margins[2]) * 0.7) out.push({ level: "warn", message: "Le haut et le bas de page prennent presque toute la page." });
  }
  return out;
}
