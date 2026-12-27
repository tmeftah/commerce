import { roundHalfUp } from "./money";
import type { TaxGroup } from "./sales";

/**
 * Withholding certificates for the TEJ platform (cahier des charges of September 2026, XSD version 1.0).
 * Everything here is pure: which operation, how a payment splits by TVA rate, and the XML itself.
 */

/* ───────────────────────────── operations ───────────────────────────── */

export interface TejOperationType { id: string; bp: number; label: string }

/** The operations a trading company meets. The official list has 47. */
export const TEJ_OPERATIONS: TejOperationType[] = [
  { id: "RS7_000001", bp: 150, label: "Achats, cas général et personnes physiques" },
  { id: "RS7_000002", bp: 100, label: "Achats, société imposée à 20 %" },
  { id: "RS7_000003", bp: 50, label: "Achats, fournisseur imposé à 10 %" },
  { id: "RS2_000002", bp: 300, label: "Honoraires, société ou régime réel" },
  { id: "RS2_000001", bp: 1000, label: "Honoraires hors régime réel, commissions" },
  { id: "RS2_000003", bp: 1000, label: "Rémunération de la performance" },
  { id: "RS1_000002", bp: 1000, label: "Loyers" },
  { id: "RS1_000001", bp: 500, label: "Loyers d'hôtels" },
  { id: "RS9_000001", bp: 1500, label: "Non-résidents" },
];
/** A supplier nothing is withheld from: water, electricity, telephone, insurance, leasing… */
export const NO_WITHHOLDING = "none";
export const NON_RESIDENT_OPERATION = "RS9_000001";

/** Payments recorded without an operation: only these rates leave no doubt. */
const OBVIOUS = ["RS7_000001", "RS7_000002", "RS7_000003", "RS2_000002"];

export const tejOperation = (id: string | null | undefined) => TEJ_OPERATIONS.find((o) => o.id === id);
export const tejOperationsAt = (bp: number) => TEJ_OPERATIONS.filter((o) => o.bp === bp);
/** The operation chosen on the payment, or the only one its rate can mean; null when it has to be asked. */
export function operationOf(code: string | null | undefined, bp: number): string | null {
  if (code) return tejOperation(code)?.bp === bp ? code : null;
  return tejOperationsAt(bp).find((o) => OBVIOUS.includes(o.id))?.id ?? null;
}

export interface WithholdingRate { label: string; bp: number; code?: string | null }

/** Rates offered on a payment, and the one to propose: the supplier's usual one, else the first of the settings. */
export function offeredRates(rates: WithholdingRate[], usual: string | null | undefined): { rates: WithholdingRate[]; proposed: number } {
  const all = rates.map((r) => ({ ...r, code: operationOf(r.code, r.bp) }));
  const op = tejOperation(usual);
  if (!op) return { rates: all, proposed: 0 };
  const i = all.findIndex((r) => r.code === op.id);
  return i >= 0 ? { rates: all, proposed: i } : { rates: [...all, { label: op.label, bp: op.bp, code: op.id }], proposed: all.length };
}

/* ───────────────────────────── identity ───────────────────────────── */

export type TaxCategory = "PM" | "PP";

/** "1234567/A/A/M/000" → 1234567A. The category letter tells companies (M) from individuals (P, C); the others don't say. */
export function tejMatricule(mf: string | null | undefined): { id: string; category: TaxCategory | null } | null {
  const s = (mf ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!/^\d{7}[A-Z]/.test(s)) return null;
  // key, then sometimes the TVA code, then the category, then the establishment
  const letter = /^\d{7}[A-Z][ABDNP]?([MCPNE])\d{3}$/.exec(s)?.[1];
  return { id: s.slice(0, 8), category: letter === "M" ? "PM" : letter === "P" || letter === "C" ? "PP" : null };
}

/** Accents, quotes, &, ;, *, # and double hyphens are refused by the platform. */
export function tejText(s: string | null | undefined): string {
  return (s ?? "")
    .replace(/œ/g, "oe").replace(/Œ/g, "OE").replace(/æ/g, "ae").replace(/Æ/g, "AE")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9 .,/()+_@%:-]/g, " ")
    .replace(/-{2,}/g, "-").replace(/\s+/g, " ").trim();
}
export const isTejEmail = (s: string | null | undefined) => /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(s ?? "") && !s!.includes("--");

/* ───────────────────────────── amounts ───────────────────────────── */

/** One operation of a certificate: one TVA rate and one invoice year. ttc = ht + vat; amounts in millimes. */
export interface TejAmounts { year: number; vatBp: number; ht: number; vat: number; ttc: number; rs: number }

/** What a payment settles of one invoice. */
export interface TejInvoice { year: number; total: number; stamp: number; taxGroups: TaxGroup[]; amount: number }

/** Shares `total` in proportion to the weights, in whole millimes that add up exactly. */
function spread(total: number, weights: number[]): number[] {
  const sum = weights.reduce((s, w) => s + w, 0);
  const exact = weights.map((w) => (sum ? total * (w / sum) : 0));
  const out = exact.map((x) => Math.floor(x + 1e-6));
  let rest = total - out.reduce((s, n) => s + n, 0);
  const order = exact.map((x, i) => ({ i, frac: x - out[i] })).sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (let k = 0; rest > 0 && order.length; k = (k + 1) % order.length, rest--) out[order[k].i]++;
  return out;
}

/**
 * Splits the recorded base and withholding by TVA rate, as the invoices paid are made up.
 * The totals are always the recorded ones: they are what the monthly declaration pays.
 * The timbre, when it is part of the base, and an advance without invoice carry no TVA.
 */
export function tejAmounts(p: { base: number; withholding: number; settled: number; year: number; invoices: TejInvoice[] }): TejAmounts[] {
  const cells = new Map<string, { year: number; vatBp: number; ttc: number; ht: number }>();
  const add = (year: number, vatBp: number, ttc: number, ht: number) => {
    if (ttc <= 0) return;
    const key = `${year}|${vatBp}`;
    const c = cells.get(key) ?? { year, vatBp, ttc: 0, ht: 0 };
    c.ttc += ttc;
    c.ht += ht;
    cells.set(key, c);
  };
  const withStamp = p.base >= p.settled;
  for (const inv of p.invoices) {
    const share = inv.amount / inv.total;
    for (const g of inv.taxGroups) add(inv.year, g.rateBp, (g.base + g.amount) * share, g.base * share);
    if (withStamp) add(inv.year, 0, inv.stamp * share, inv.stamp * share);
  }
  const advance = p.settled - p.invoices.reduce((s, i) => s + i.amount, 0);
  add(p.year, 0, advance, advance);

  const list = [...cells.values()].sort((a, b) => a.year - b.year || a.vatBp - b.vatBp);
  const ttc = spread(p.base, list.map((c) => c.ttc));
  const rs = spread(p.withholding, ttc);
  return list
    .map((c, i) => {
      const ht = c.vatBp ? roundHalfUp(ttc[i] * (c.ht / c.ttc)) : ttc[i];
      return { year: c.year, vatBp: c.vatBp, ht, vat: ttc[i] - ht, ttc: ttc[i], rs: rs[i] };
    })
    .filter((o) => o.ttc > 0);
}

/* ───────────────────────────── the file ───────────────────────────── */

export interface TejCertificate {
  /** Ref_certif_chez_declarant: the number of the payment, which never changes. */
  ref: string;
  date: string;
  beneficiary: {
    /** A CIN needs the birth date and is always an individual's. */
    idType: "matricule" | "cin";
    id: string;
    birthDate: string | null;
    category: TaxCategory;
    name: string;
    address: string;
    email: string;
    phone: string;
  };
  code: string;
  rateBp: number;
  operations: TejAmounts[];
}
export interface TejChanges { add: TejCertificate[]; modify: TejCertificate[]; cancel: string[] }
export interface TejDeclarant { id: string; category: TaxCategory }

/** What makes a certificate wrong when it differs. A supplier who moves or changes telephone does not reopen past months. */
const substance = (c: TejCertificate) => {
  const { idType, id, birthDate, category, name } = c.beneficiary;
  return JSON.stringify([c.date, idType, id, birthDate, category, name, c.code, c.rateBp, c.operations.map((o) => [o.year, o.vatBp, o.ht, o.vat, o.ttc, o.rs])]);
};
export const sameCertificate = (a: TejCertificate, b: TejCertificate) => substance(a) === substance(b);

export const tejFileName = (declarant: TejDeclarant, period: string, act: 0 | 1) => `${declarant.id}-${period}-${act}.xml`;

const frDate = (iso: string) => iso.split("-").reverse().join("/");
const el = (name: string, value: string | number, attrs = "") => `<${name}${attrs}>${value}</${name}>`;

function certificateXml(c: TejCertificate): string {
  const b = c.beneficiary;
  const sum = (of: (o: TejAmounts) => number) => c.operations.reduce((s, o) => s + of(o), 0);
  const id = b.idType === "matricule"
    ? el("MatriculeFiscal", el("TypeIdentifiant", 1) + el("Identifiant", b.id) + el("CategorieContribuable", b.category))
    : el("CIN", el("TypeIdentifiant", 2) + el("Identifiant", b.id) + el("DateNaissance", frDate(b.birthDate!)) + el("CategorieContribuable", "PP"));
  return el("Certificat", [
    el("Beneficiaire", [
      el("IdTaxpayer", id),
      el("Resident", 1),
      el("NometprenonOuRaisonsociale", tejText(b.name)), // spelt this way in the official schema
      el("Adresse", tejText(b.address)),
      el("InfosContact", el("AdresseMail", b.email) + el("NumTel", tejText(b.phone))),
    ].join("")),
    el("DatePayement", frDate(c.date)),
    el("Ref_certif_chez_declarant", tejText(c.ref)),
    el("ListeOperations", c.operations.map((o) => el("Operation", [
      el("AnneeFacturation", o.year),
      el("CNPC", 0),
      el("P_Charge", 0),
      el("MontantHT", o.ht),
      el("TauxRS", (c.rateBp / 100).toFixed(2)),
      el("TauxTVA", o.vatBp / 100),
      el("MontantTVA", o.vat),
      el("MontantTTC", o.ttc),
      el("MontantRS", o.rs),
      el("MontantNetServi", o.ttc - o.rs),
    ].join(""), ` IdTypeOperation="${c.code}"`)).join("")),
    el("TotalPayement", [
      el("TotalMontantHT", sum((o) => o.ht)),
      el("TotalMontantTVA", sum((o) => o.vat)),
      el("TotalMontantTTC", sum((o) => o.ttc)),
      el("TotalMontantRS", sum((o) => o.rs)),
      el("TotalMontantNetServi", sum((o) => o.ttc - o.rs)),
    ].join("")),
  ].join(""));
}

/** act 0: first file of the month; act 1: corrections, once a first file was accepted. */
export function buildTejXml(declarant: TejDeclarant, period: string, act: 0 | 1, changes: TejChanges): string {
  const [year, month] = period.split("-");
  const block = (name: string, items: string[]) => (items.length ? el(name, items.join("\n")) : "");
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<DeclarationsRS VersionSchema="1.0">`,
    el("Declarant", el("TypeIdentifiant", 1) + el("Identifiant", declarant.id) + el("CategorieContribuable", declarant.category)),
    el("ReferenceDeclaration", el("ActeDepot", act) + el("AnneeDepot", year) + el("MoisDepot", month)),
    block("AjouterCertificats", changes.add.map(certificateXml)),
    block("ModifierCertificats", changes.modify.map(certificateXml)),
    block("AnnulerCertificats", changes.cancel.map((ref) => el("Certificat", el("Ref_certif_chez_declarant", tejText(ref))))),
    `</DeclarationsRS>`,
  ].filter(Boolean).join("\n");
}
