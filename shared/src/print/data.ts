import { computeDocument, DOCUMENT_FLOW, DOCUMENT_LABELS, type DocumentStatus, type DocumentType, type LineInput, type TaxGroup } from "../sales";
import { formatAmount, formatRate, roundHalfUp } from "../money";
import { amountToWords } from "../words";
import { PURCHASE_FLOW, PURCHASE_LABELS, type PurchaseType } from "../purchases";
import type { PrintData, PrintKind, RawValue } from "./types";

type Company = Record<string, string | undefined>;

export function companyFields(c: Company): Record<string, RawValue> {
  return {
    "Societe.Nom": c.name, "Societe.RaisonSociale": c.legalName, "Societe.MatriculeFiscal": c.matriculeFiscal, "Societe.RC": c.registreCommerce, "Societe.Adresse": c.address,
    "Societe.CodePostal": c.postalCode, "Societe.Ville": c.city, "Societe.Telephone": c.phone, "Societe.Email": c.email, "Societe.SiteWeb": c.website, "Societe.Banque": c.bank, "Societe.RIB": c.rib,
  };
}

/** Bottom of the documents when the user wrote none. */
export const defaultFooter = (c: Company) =>
  [c.legalName || c.name, c.matriculeFiscal && `MF ${c.matriculeFiscal}`, c.bank && c.rib && `${c.bank} — RIB ${c.rib}`].filter(Boolean).join(" · ");

/**
 * The counter in the number of a document: "FA26-00042" → "00042". Nothing for a draft, which has none.
 * The format of the settings says where it is; a document numbered with another one is read without its year.
 */
export function counterOf(number: string, date: string, format?: string): string | null {
  if (number.startsWith("BROUILLON")) return null;
  const [yyyy, yy] = [date.slice(0, 4), date.slice(2, 4)];
  if (format) {
    const pattern = format.split(/(\{(?:PREFIX|YYYY|YY|SEQ\d?)\})/).map((x) => {
      if (x === "{PREFIX}") return ".*?";
      if (x === "{YYYY}") return yyyy;
      if (x === "{YY}") return yy;
      if (x.startsWith("{SEQ")) return `(\\d{${x[4] === "}" ? 1 : x[4]},})`;
      return x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }).join("");
    const found = new RegExp(`^${pattern}$`).exec(number)?.[1];
    if (found) return found;
  }
  const groups: string[] = number.match(/\d+/g) ?? [];
  if (groups.length > 1) {
    const year = groups.includes(yyyy) ? groups.indexOf(yyyy) : groups.indexOf(yy);
    return groups.filter((_, i) => i !== year).at(-1) ?? null;
  }
  // "202600042": the year and the counter side by side
  const [only] = groups;
  if (!only) return null;
  return [yyyy, yy].filter((y) => y && only.startsWith(y) && only.length > y.length + 2).map((y) => only.slice(y.length))[0] ?? only;
}

/** What a template often needs in one piece, made from the other fields so that nobody has to write a formula for it. */
export function readyFields({ fields: f, numberFormat }: PrintData): Record<string, RawValue> {
  const has = (k: string) => f[k] != null && f[k] !== "";
  const join = (sep: string, ...x: (string | false | RawValue)[]) => x.filter(Boolean).join(sep);
  const after = (before: string, k: string) => has(k) && `${before}${f[k]}`;
  const words = (k: string) => (typeof f[k] === "number" ? amountToWords(f[k]) : null);
  const certificate = after(", certificat ", "Reglement.CertificatRetenue") || "";
  return {
    "Document.NumeroSeul": f["Document.Numero"] ? counterOf(String(f["Document.Numero"]), String(f["Document.Date"] ?? ""), numberFormat) : null,
    "Societe.NomOfficiel": f["Societe.RaisonSociale"] || f["Societe.Nom"],
    "Societe.AdresseComplete": join(" — ", f["Societe.Adresse"], join(" ", f["Societe.CodePostal"], f["Societe.Ville"])),
    "Societe.Contact": join(" · ", after("Tél. ", "Societe.Telephone"), f["Societe.Email"], f["Societe.SiteWeb"]),
    "Societe.Identifiants": join(" · ", after("MF : ", "Societe.MatriculeFiscal"), after("RC : ", "Societe.RC")),
    "Client.CodePostalVille": join(" ", f["Client.CodePostal"], f["Client.Ville"]),
    "Client.Contact": join(" · ", f["Client.Telephone"], f["Client.Email"]),
    "Fournisseur.Contact": join(" · ", f["Fournisseur.Telephone"], f["Fournisseur.Email"]),
    "Totaux.EnLettres": words("Totaux.TTC") ?? words("Totaux.Montant"),
    "Reglement.EnLettres": words("Reglement.Montant"),
    "Reglement.ModeComplet": join(" ", f["Reglement.Mode"], after("n° ", "Reglement.NumeroEffet")),
    "Reglement.RetenueDetail": f["Reglement.Retenue"] ? `${formatAmount(Number(f["Reglement.Retenue"]))} (${formatRate(Number(f["Reglement.TauxRetenue"] ?? 0))})${certificate}` : null,
    "Reglement.Signataire": f["Reglement.Sens"] === "Payé à" ? "Signature du bénéficiaire" : "Signature et cachet",
    "Retenue.EnLettres": words("Retenue.Montant"),
    "Releve.SoldeSansSigne": typeof f["Releve.Solde"] === "number" ? Math.abs(f["Releve.Solde"]) : null,
  };
}

/** "Brouillon" and "Annulé": printed by the template where it wants, and across the page whatever it says. */
export function statusMarks(status: DocumentStatus, reason?: string | null): { mention: string | null; watermark?: string } {
  if (status === "draft") return { mention: "Brouillon — document sans valeur", watermark: "BROUILLON" };
  if (status === "cancelled") return { mention: `Document annulé${reason ? ` — ${reason}` : ""}`, watermark: "ANNULÉ" };
  return { mention: null };
}

interface Party { name: string; code?: string | null; matriculeFiscal?: string | null; address?: string | null; postalCode?: string | null; city?: string | null; phone?: string | null; email?: string | null }
export const partyFields = (prefix: string, p: Party | null | undefined): Record<string, RawValue> => ({
  [`${prefix}.Nom`]: p?.name, [`${prefix}.Code`]: p?.code, [`${prefix}.MatriculeFiscal`]: p?.matriculeFiscal, [`${prefix}.Adresse`]: p?.address, [`${prefix}.CodePostal`]: p?.postalCode,
  [`${prefix}.Ville`]: p?.city, [`${prefix}.Telephone`]: p?.phone, [`${prefix}.Email`]: p?.email,
});

export interface CommercialLine {
  sku: string | null;
  supplierSku?: string | null;
  description: string;
  unit: string | null;
  quantity: number;
  unitPrice: number;
  discountBp: number;
  taxBp: number;
  regularPrice?: number | null;
  priceTtc?: number | null;
  net: number;
  fodecAmount: number;
  tax: number;
  total: number;
}
export interface CommercialDocument {
  id: number;
  type: string;
  status: DocumentStatus;
  number: string | null;
  date: string;
  dueDate: string | null;
  notes: string | null;
  gross: number;
  discount: number;
  net: number;
  fodec: number;
  tax: number;
  stamp: number;
  total: number;
  taxGroups: TaxGroup[];
  lines: CommercialLine[];
  sources: { number: string | null; date?: string }[];
  createdByName: string | null;
  validatedByName: string | null;
  cancelReason: string | null;
}
interface Settings { fodecBp: number; numberFormat?: string; conditions?: string; footer?: string }

function commercial(d: CommercialDocument, company: Company, s: Settings, totalLabel: string): PrintData {
  const { mention, watermark } = statusMarks(d.status, d.cancelReason);
  const fields: Record<string, RawValue> = {
    ...companyFields(company),
    "Document.Numero": d.number ?? `BROUILLON #${d.id}`, "Document.Date": d.date, "Document.Mention": mention, "Document.Origine": d.sources.map((x) => x.number).filter(Boolean).join(", "),
    "Document.Notes": d.notes, "Document.CreePar": d.createdByName, "Document.ValidePar": d.validatedByName,
    "Totaux.BrutHT": d.gross, "Totaux.Remise": d.discount, "Totaux.HT": d.net, "Totaux.FODEC": d.fodec, "Totaux.TauxFODEC": s.fodecBp, "Totaux.TVA": d.tax, "Totaux.Timbre": d.stamp, "Totaux.TTC": d.total,
    "Totaux.TTCLibelle": totalLabel, "Totaux.Lignes": d.lines.length, "Textes.Conditions": s.conditions,
    "Textes.PiedDePage": s.footer || defaultFooter(company),
  };
  // one per line, each number in one piece
  const rates = (one: (g: TaxGroup) => string) => d.taxGroups.map((g) => one(g).replace(/ /g, "\u00a0")).join("\n");
  Object.assign(fields, {
    "TVA.Taux": rates((g) => formatRate(g.rateBp)), "TVA.Base": rates((g) => formatAmount(g.base)), "TVA.Montant": rates((g) => formatAmount(g.amount)),
  });
  return {
    fields, watermark, numberFormat: s.numberFormat,
    lines: d.lines.map((l, i) => ({
      "Ligne.Numero": i + 1, "Ligne.Reference": l.sku, "Ligne.RefFournisseur": l.supplierSku ?? l.sku, "Ligne.Designation": l.description, "Ligne.Quantite": l.quantity, "Ligne.Unite": l.unit, "Ligne.PrixHT": l.unitPrice,
      "Ligne.Remise": l.discountBp, "Ligne.PrixNetHT": l.quantity ? roundHalfUp((l.net * 1000) / l.quantity) : l.unitPrice, "Ligne.TVA": l.taxBp, "Ligne.TotalHT": l.net, "Ligne.MontantTVA": l.tax, "Ligne.TotalTTC": l.total,
      "Ligne.PrixTTC": l.priceTtc, "Ligne.Promotion": l.regularPrice != null ? `Promotion : au lieu de ${formatAmount(l.regularPrice)} HT` : null,
    })),
  };
}

export function salesPrintData(
  d: CommercialDocument & { type: DocumentType; reference: string | null; customer: (Party & { vatExempt?: boolean; exemptionRef?: string | null }) | null },
  company: Company,
  settings: { fodecBp: number; footer: string; invoiceTerms: string; numberFormat?: string },
): PrintData {
  const flow = DOCUMENT_FLOW[d.type];
  const c = d.customer;
  // an avoir names the invoice it is for, whatever the customer's own reference was
  const invoices = d.type === "credit_note" ? d.sources.map((x) => (x.number && x.date ? `${x.number} du ${x.date.split("-").reverse().join("/")}` : x.number)).filter(Boolean).join(", ") : "";
  const reference = invoices || d.reference;
  const out = commercial(d, company, { fodecBp: settings.fodecBp, numberFormat: settings.numberFormat, footer: settings.footer, conditions: d.type === "invoice" ? settings.invoiceTerms : "" }, d.type === "invoice" ? "Net à payer" : d.type === "credit_note" ? "Net à votre crédit" : "Total TTC");
  Object.assign(out.fields, partyFields("Client", c), {
    "Document.Titre": DOCUMENT_LABELS[d.type].one,
    "Document.Echeance": flow.hasDueDate ? d.dueDate : null, "Document.EcheanceLibelle": flow.hasDueDate && d.dueDate ? flow.dueDateLabel : null,
    "Document.Reference": reference, "Document.ReferenceLibelle": reference ? (d.type === "credit_note" ? "Facture d'origine" : "Réf. client") : null,
    "Client.Exoneration": c?.vatExempt && d.tax === 0 ? `Exonéré de TVA${c.exemptionRef ? ` — ${c.exemptionRef}` : ""}` : null,
  });
  return out;
}

export function purchasePrintData(
  d: CommercialDocument & { type: PurchaseType; receivedOn: string | null; supplierReference: string | null; supplier: Party | null },
  company: Company,
  settings: { fodecBp: number; orderFooter: string; numberFormat?: string },
): PrintData {
  const flow = PURCHASE_FLOW[d.type];
  const out = commercial(d, company, { fodecBp: settings.fodecBp, numberFormat: settings.numberFormat, conditions: d.type === "order" ? settings.orderFooter : "" }, "Total TTC");
  Object.assign(out.fields, partyFields("Fournisseur", d.supplier), {
    "Document.Titre": d.type === "order" ? "Bon de commande" : PURCHASE_LABELS[d.type].one,
    "Document.Echeance": flow.hasDueDate ? d.dueDate : null, "Document.EcheanceLibelle": flow.hasDueDate && d.dueDate ? flow.dueDateLabel : null,
    "Document.Reference": d.supplierReference, "Document.ReferenceLibelle": d.supplierReference ? flow.supplierRefLabel : null, "Document.RecueLe": d.receivedOn,
  });
  return out;
}

/* ───────────────────────────── an example of each document ───────────────────────────── */

const SAMPLE_COMPANY: Company = {
  name: "Ma Société", legalName: "Ma Société SARL", matriculeFiscal: "1234567/A/M/000", registreCommerce: "B0123456789", address: "12, rue de l'Exemple", postalCode: "1000", city: "Tunis",
  phone: "71 000 000", email: "contact@exemple.tn", website: "www.exemple.tn", bank: "Banque Exemple", rib: "00 000 0000000000000 00",
};
const SAMPLE_PARTY = { name: "Exemple Bâtiment SARL", code: "C0001", matriculeFiscal: "7654321/B/M/000", address: "5, avenue du Modèle", postalCode: "3000", city: "Sfax", phone: "74 000 000", email: "achats@exemple.tn" };
const SAMPLE_LINES: (LineInput & { sku: string; description: string; unit: string; regularPrice?: number })[] = [
  { sku: "CIM-CPA", description: "Ciment CPA 42,5 — sac de 50 kg", unit: "sac", quantity: 40_000, unitPrice: 11_500, discountBp: 0, taxBp: 1900, fodec: true },
  { sku: "PER-650", description: "Perceuse à percussion 650 W", unit: "pce", quantity: 2_000, unitPrice: 189_000, discountBp: 1000, taxBp: 1900, fodec: false },
  { sku: "VIS-440", description: "Vis à bois 4 × 40 — boîte de 200", unit: "bte", quantity: 12_000, unitPrice: 6_200, discountBp: 0, taxBp: 1900, fodec: false, regularPrice: 7_400 },
  { sku: "TRA-LIV", description: "Transport sur chantier", unit: "f", quantity: 1_000, unitPrice: 45_000, discountBp: 0, taxBp: 700, fodec: false },
];

/** Invented data, to show a template when there is no document yet. `company`: the real one, when it is known. `lines`: how many. */
export function samplePrintData(kind: PrintKind, company: Company = {}, lines?: number): PrintData {
  const co = { ...SAMPLE_COMPANY, ...Object.fromEntries(Object.entries(company).filter(([, v]) => v)) };
  const [module, type] = kind.split(".");
  const date = "2026-03-14";
  if (module === "payments") return samplePayment(kind, co, date);
  const rows = Array.from({ length: lines ?? SAMPLE_LINES.length }, (_, i) => SAMPLE_LINES[i % SAMPLE_LINES.length]);
  const sales = module === "sales";
  const stamped = sales ? DOCUMENT_FLOW[type as DocumentType].stamped : PURCHASE_FLOW[type as PurchaseType].stamped;
  const t = computeDocument(rows, { stamp: stamped ? 1000 : 0 });
  const prefix = sales ? DOCUMENT_LABELS[type as DocumentType].prefix : PURCHASE_LABELS[type as PurchaseType].prefix;
  const doc = {
    id: 1, status: "validated" as const, number: `${prefix}26-00042`, date, dueDate: "2026-04-13", notes: "Livraison le matin, avant 10 h.",
    gross: t.gross, discount: t.discount, net: t.net, fodec: t.fodec, tax: t.tax, stamp: t.stamp, total: t.total, taxGroups: t.taxGroups,
    lines: rows.map((l, i) => ({ ...l, supplierSku: `F-${l.sku}`, net: t.lines[i].net, fodecAmount: t.lines[i].fodec, tax: t.lines[i].tax, total: t.lines[i].total })),
    sources: type === "invoice" ? [{ number: sales ? "BL26-00031" : "BR26-00031" }] : [], createdByName: "Salma", validatedByName: "Salma", cancelReason: null,
  };
  if (sales) return salesPrintData({ ...doc, type: type as DocumentType, reference: "CHANTIER-12", customer: SAMPLE_PARTY }, co, { fodecBp: 100, footer: "", invoiceTerms: "Paiement à 30 jours. Passé ce délai, des pénalités de retard peuvent être demandées." });
  return purchasePrintData({ ...doc, type: type as PurchaseType, receivedOn: null, supplierReference: "OFFRE-118", supplier: { ...SAMPLE_PARTY, name: "Fournisseur Exemple SA", code: "F0001" } }, co, { fodecBp: 100, orderFooter: "Merci de rappeler notre numéro de commande sur le BL et la facture." });
}

function samplePayment(kind: PrintKind, co: Company, date: string): PrintData {
  const fields: Record<string, RawValue> = { ...companyFields(co), "Document.Date": date, "Document.Mention": null };
  if (kind === "payments.deposit") {
    const lines = [["Chèque", "4581207", "BIAT", "Exemple Bâtiment SARL", "2026-03-20", 1_250_000], ["Traite", "000118", "STB", "Quincaillerie Modèle", "2026-03-31", 640_500]];
    return {
      fields: { ...fields, "Document.Titre": "Bordereau de remise", "Document.Numero": "RB26-00007", "Remise.Banque": "Banque Exemple", "Totaux.Montant": 1_890_500, "Totaux.Nombre": 2 },
      lines: lines.map(([effet, no, bank, drawer, due, amount], i) => ({ "Ligne.Rang": i + 1, "Ligne.Effet": effet, "Ligne.NumeroEffet": no, "Ligne.Banque": bank, "Ligne.Tireur": drawer, "Ligne.Echeance": due, "Ligne.Montant": amount })),
    };
  }
  Object.assign(fields, partyFields("Tiers", SAMPLE_PARTY), { "Tiers.Libelle": "Client" });
  if (kind === "payments.statement") {
    return {
      fields: { ...fields, "Document.Titre": "Relevé de compte", "Releve.Periode": "du 01/01/2026 au 14/03/2026", "Releve.Du": "2026-01-01", "Releve.Au": date, "Releve.SoldeAnterieur": 320_000, "Releve.Solde": 1_070_000, "Releve.SoldeSens": "Solde en notre faveur", "Releve.EffetsEnCours": 500_000, "Totaux.Debit": 1_250_000, "Totaux.Credit": 500_000 },
      lines: [
        { "Ligne.Date": "2026-01-18", "Ligne.Libelle": "Facture", "Ligne.Numero": "FA26-00012", "Ligne.Debit": 1_250_000, "Ligne.Credit": null, "Ligne.Solde": 1_570_000 },
        { "Ligne.Date": "2026-02-02", "Ligne.Libelle": "Règlement par chèque n° 4581207", "Ligne.Numero": "RC26-00009", "Ligne.Debit": null, "Ligne.Credit": 500_000, "Ligne.Solde": 1_070_000 },
      ],
    };
  }
  const paid = { "Reglement.Mode": "Chèque", "Reglement.NumeroEffet": "4581207", "Reglement.Banque": "BIAT", "Reglement.Echeance": "2026-03-20" };
  if (kind === "payments.certificate") {
    return {
      fields: { ...fields, ...paid, "Tiers.Libelle": "Fournisseur", "Document.Titre": "Certificat de retenue à la source", "Document.Numero": "RF26-00015", "Retenue.Nature": "Acquisition de marchandises et services", "Retenue.Base": 2_380_000, "Retenue.Taux": 100, "Retenue.Montant": 23_800, "Retenue.Net": 2_357_200, "Retenue.TimbreExclu": 1_000, "Retenue.Factures": "FF26-00031", "Reglement.Numero": "RF26-00015" },
      lines: [],
    };
  }
  return {
    fields: { ...fields, ...paid, "Document.Titre": "Reçu de paiement", "Document.Numero": "RC26-00009", "Reglement.Sens": "Reçu de", "Reglement.Montant": 500_000, "Reglement.Acompte": 100_000, "Reglement.Reserve": "Sous réserve d'encaissement." },
    lines: [{ "Ligne.Numero": "FA26-00012", "Ligne.Date": "2026-01-18", "Ligne.TotalTTC": 1_250_000, "Ligne.Regle": 400_000 }],
  };
}
