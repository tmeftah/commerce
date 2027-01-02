import { BP, roundHalfUp } from "./money";

/**
 * Déclaration mensuelle des impôts (Tunisia), in the order of the official form.
 *
 * `MonthFigures` is what the application knows from its documents, `DeclarationInputs` what only the
 * accountant knows (payroll, imports, expenses paid outside the app). `computeDeclaration` puts them
 * together; the API uses it to file, the screen to show the result while typing.
 *
 * Rules and sources: docs/fiscalite/OBLIGATIONS.md
 */

/* ───────────────────────────── settings ───────────────────────────── */

/** Who files decides the day of the following month (art. 18-IV of the VAT code, LF 2024 art. 69). */
export const FILERS = {
  company_online: { label: "Société, télédéclaration", day: 20 },
  company: { label: "Société, dépôt papier", day: 28 },
  individual: { label: "Personne physique (régime réel)", day: 15 },
} as const;
export type Filer = keyof typeof FILERS;

export interface TaxSettings {
  filer: Filer;
  /** Taxe de formation professionnelle, on gross pay. */
  tfpBp: number;
  foprolosBp: number;
  /** Taxe sur les établissements (TCL), on local and export turnover. */
  tclBp: number;
  tclExportBp: number;
  /** Least amount to pay with a declaration, all taxes together (even a nil one). */
  minimumDue: number;
  /** Cash payments from this amount are fined (supplier side) or reported once a year (customer side). */
  cashThreshold: number;
}

export const DEFAULT_TAX_SETTINGS: TaxSettings = {
  filer: "company_online",
  tfpBp: 200,
  foprolosBp: 100,
  tclBp: 20,
  tclExportBp: 10,
  minimumDue: 30_000,
  cashThreshold: 5_000_000,
};

/* ───────────────────────────── figures ───────────────────────────── */

export interface VatLine {
  rateBp: number;
  base: number;
  vat: number;
}

/** What the validated documents and payments of a month add up to. Every amount is positive. */
export interface MonthFigures {
  sales: {
    invoiceCount: number;
    creditCount: number;
    /** Taxable sales invoiced, per rate; credit notes are apart (the form has its own line for them). */
    invoiced: VatLine[];
    credited: VatLine[];
    /** Sales without TVA, net of credit notes. */
    suspended: number;
    exempt: number;
    fodecBase: number;
    fodec: number;
    stampCount: number;
    stamp: number;
    /** TTC without the timbre, net of credit notes: base of the TCL. */
    turnover: number;
  };
  purchases: {
    invoiceCount: number;
    creditCount: number;
    invoiced: VatLine[];
    credited: VatLine[];
    untaxed: number;
  };
  /** Withheld on suppliers, per rate. */
  withheld: { rateBp: number; count: number; base: number; amount: number }[];
  /** Withheld by customers: deducted from the yearly income tax, not here. */
  suffered: { count: number; base: number; amount: number; missing: number };
}

export interface BaseAndVat {
  base: number;
  vat: number;
}

export interface DeclarationInputs {
  /** TVA credit of the previous month; null: the one of the previous declaration. */
  openingCredit: number | null;
  /** Part of the sales without TVA that was exported. */
  exports: number;
  // deductible TVA on what was not entered as a supplier invoice
  realEstate: BaseAndVat;
  equipmentLocal: BaseAndVat;
  equipmentImport: BaseAndVat;
  otherLocal: BaseAndVat;
  otherImport: BaseAndVat;
  /** 25 % of the TVA kept by public customers, with their certificate. */
  vatWithheld: number;
  vatDeductionOther: number;
  vatRepayOther: number;
  payrollGross: number;
  salaryTax: number;
  salaryCss: number;
  otherWithholdings: { label: string; base: number; amount: number }[];
  otherTaxes: { label: string; amount: number }[];
  notes: string;
}

const none = (): BaseAndVat => ({ base: 0, vat: 0 });
export const emptyInputs = (): DeclarationInputs => ({
  openingCredit: null,
  exports: 0,
  realEstate: none(),
  equipmentLocal: none(),
  equipmentImport: none(),
  otherLocal: none(),
  otherImport: none(),
  vatWithheld: 0,
  vatDeductionOther: 0,
  vatRepayOther: 0,
  payrollGross: 0,
  salaryTax: 0,
  salaryCss: 0,
  otherWithholdings: [],
  otherTaxes: [],
  notes: "",
});

/* ───────────────────────────── declaration ───────────────────────────── */

export type SectionKey = "withholding" | "tfp" | "foprolos" | "vat" | "fodec" | "stamp" | "tcl" | "other";

export interface DeclarationLine {
  key: string;
  label: string;
  base: number | null;
  rateBp: number | null;
  /** Signed: a deduction is negative. */
  amount: number;
  /** Where the figure comes from: the journal that details it, or typed by the user. */
  source: "sales" | "purchases" | "withholdings" | "input" | "computed";
}

export interface DeclarationSection {
  key: SectionKey;
  title: string;
  lines: DeclarationLine[];
  /** To pay for this tax (never negative: a TVA credit is carried forward). */
  due: number;
}

export interface Declaration {
  sections: DeclarationSection[];
  vat: { collected: number; deductible: number; opening: number; due: number; credit: number };
  /** Reported without being taxed. */
  information: { suspended: number; exempt: number; exports: number; untaxedPurchases: number; suffered: number };
  /** Sum of the taxes, before the minimum. */
  taxes: number;
  /** Added to reach the minimum. */
  minimumTopUp: number;
  total: number;
}

const rate = (base: number, bp: number) => roundHalfUp((base * bp) / BP);
const sum = <T>(items: T[], of: (i: T) => number) => items.reduce((s, i) => s + of(i), 0);

/** Lines of the withholding section that a rate usually belongs to. */
export function withholdingLineLabel(bp: number): string {
  if (bp === 50 || bp === 100 || bp === 150) return "Achats de biens et services ≥ 1 000 DT";
  if (bp === 300) return "Honoraires (sociétés et régime réel)";
  if (bp === 1000) return "Commissions, loyers, honoraires hors régime réel";
  if (bp === 1500) return "Non-résidents";
  return "Autres retenues";
}

export function computeDeclaration(f: MonthFigures, i: DeclarationInputs, s: TaxSettings, previousCredit: number): Declaration {
  const sections: DeclarationSection[] = [];
  const add = (key: SectionKey, title: string, lines: DeclarationLine[], due = sum(lines, (l) => l.amount)) => {
    sections.push({ key, title, lines, due });
    return due;
  };
  const typed = (key: string, label: string, amount: number, base: number | null = null): DeclarationLine[] =>
    amount || base ? [{ key, label, base, rateBp: null, amount, source: "input" }] : [];

  add("withholding", "Retenues à la source", [
    ...typed("salary", "Traitements et salaires (IRPP)", i.salaryTax, i.payrollGross || null),
    ...typed("css", "Contribution sociale de solidarité sur salaires", i.salaryCss),
    ...f.withheld.map((w): DeclarationLine => ({ key: `rs-${w.rateBp}`, label: withholdingLineLabel(w.rateBp), base: w.base, rateBp: w.rateBp, amount: w.amount, source: "withholdings" })),
    ...i.otherWithholdings.map((w, n): DeclarationLine => ({ key: `rs-other-${n}`, label: w.label, base: w.base, rateBp: null, amount: w.amount, source: "input" })),
  ]);

  add("tfp", "Taxe de formation professionnelle (TFP)", [{ key: "tfp", label: "Salaires bruts du mois", base: i.payrollGross, rateBp: s.tfpBp, amount: rate(i.payrollGross, s.tfpBp), source: "input" }]);
  add("foprolos", "FOPROLOS", [{ key: "foprolos", label: "Salaires bruts du mois", base: i.payrollGross, rateBp: s.foprolosBp, amount: rate(i.payrollGross, s.foprolosBp), source: "input" }]);

  /* TVA */
  const opening = i.openingCredit ?? previousCredit;
  const deduction = (key: string, label: string, v: BaseAndVat) => typed(key, label, -v.vat, v.base || null);
  const collected: DeclarationLine[] = f.sales.invoiced.map((g) => ({ key: `vat-out-${g.rateBp}`, label: "Chiffre d'affaires imposable HT", base: g.base, rateBp: g.rateBp, amount: g.vat, source: "sales" }));
  const repaid: DeclarationLine[] = [
    ...f.purchases.credited.map((g): DeclarationLine => ({ key: `vat-in-credit-${g.rateBp}`, label: "TVA à reverser : avoirs fournisseurs", base: g.base, rateBp: g.rateBp, amount: g.vat, source: "purchases" })),
    ...typed("vat-repay", "TVA à reverser : autres régularisations", i.vatRepayOther),
  ];
  const deducted: DeclarationLine[] = [
    ...deduction("vat-real-estate", "Achats déductibles : immeubles", i.realEstate),
    ...deduction("vat-equipment-local", "Achats déductibles : équipements, marché local", i.equipmentLocal),
    ...deduction("vat-equipment-import", "Achats déductibles : équipements importés", i.equipmentImport),
    ...f.purchases.invoiced.map((g): DeclarationLine => ({ key: `vat-in-${g.rateBp}`, label: "Autres achats locaux : factures fournisseurs", base: g.base, rateBp: g.rateBp, amount: -g.vat, source: "purchases" })),
    ...deduction("vat-other-local", "Autres achats locaux : hors application", i.otherLocal),
    ...deduction("vat-other-import", "Autres achats importés", i.otherImport),
    ...typed("vat-withheld", "TVA retenue à la source par des clients publics", -i.vatWithheld),
    ...f.sales.credited.map((g): DeclarationLine => ({ key: `vat-out-credit-${g.rateBp}`, label: "Déduction complémentaire : avoirs clients", base: g.base, rateBp: g.rateBp, amount: -g.vat, source: "sales" })),
    ...typed("vat-deduction-other", "Déduction complémentaire : autres", -i.vatDeductionOther),
  ];
  const carried: DeclarationLine[] = opening ? [{ key: "vat-opening", label: "Crédit de TVA du mois précédent", base: null, rateBp: null, amount: -opening, source: i.openingCredit == null ? "computed" : "input" }] : [];
  const out = sum(collected, (l) => l.amount) + sum(repaid, (l) => l.amount);
  const back = -sum(deducted, (l) => l.amount);
  const balance = out - back - opening;
  const vat = { collected: out, deductible: back, opening, due: Math.max(0, balance), credit: Math.max(0, -balance) };
  add("vat", "Taxe sur la valeur ajoutée (TVA)", [...collected, ...repaid, ...deducted, ...carried], vat.due);

  add("fodec", "FODEC", f.sales.fodec || f.sales.fodecBase ? [{ key: "fodec", label: "FODEC facturé aux clients", base: f.sales.fodecBase, rateBp: null, amount: f.sales.fodec, source: "sales" }] : [], Math.max(0, f.sales.fodec));
  add("stamp", "Droit de timbre", [{ key: "stamp", label: `Factures émises (${f.sales.stampCount})`, base: null, rateBp: null, amount: f.sales.stamp, source: "sales" }]);

  /* TCL: the exports are part of the turnover, at their own rate. More credit notes than sales: nothing due. */
  const exported = Math.min(i.exports, Math.max(0, f.sales.turnover));
  const local = Math.max(0, f.sales.turnover - exported);
  add("tcl", "Taxe sur les établissements (TCL)", [
    { key: "tcl", label: "Chiffre d'affaires local TTC", base: local, rateBp: s.tclBp, amount: rate(local, s.tclBp), source: "sales" },
    ...(exported ? [{ key: "tcl-export", label: "Chiffre d'affaires à l'exportation", base: exported, rateBp: s.tclExportBp, amount: rate(exported, s.tclExportBp), source: "input" } as DeclarationLine] : []),
  ]);

  add("other", "Autres taxes", i.otherTaxes.map((t, n) => ({ key: `other-${n}`, label: t.label, base: null, rateBp: null, amount: t.amount, source: "input" })));

  const taxes = sum(sections, (x) => x.due);
  const total = Math.max(taxes, s.minimumDue);
  return {
    sections,
    vat,
    information: { suspended: f.sales.suspended, exempt: f.sales.exempt, exports: i.exports, untaxedPurchases: f.purchases.untaxed, suffered: f.suffered.amount },
    taxes,
    minimumTopUp: total - taxes,
    total,
  };
}

/** What changed between the declaration filed and the same one computed now. */
export function declarationDrift(filed: Declaration, now: Declaration): { key: string; label: string; filed: number; now: number }[] {
  const flat = (d: Declaration) => new Map(d.sections.flatMap((x) => x.lines.map((l) => [l.key, { label: `${x.title} — ${l.label}`, amount: l.amount }] as const)));
  const [a, b] = [flat(filed), flat(now)];
  return [...new Set([...a.keys(), ...b.keys()])]
    .map((key) => ({ key, label: (a.get(key) ?? b.get(key))!.label, filed: a.get(key)?.amount ?? 0, now: b.get(key)?.amount ?? 0 }))
    .filter((x) => x.filed !== x.now);
}

/* ───────────────────────────── calendar ───────────────────────────── */

/** Fixed public holidays (MM-DD). The religious ones follow the moon: check the DGI calendar around them. */
const HOLIDAYS = new Set(["01-01", "03-20", "04-09", "05-01", "07-25", "08-13", "10-15", "12-17"]);
const iso = (d: Date) => d.toISOString().slice(0, 10);

/** A deadline on a week-end or a public holiday moves to the next working day. */
export function nextWorkingDay(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  while ([0, 6].includes(d.getUTCDay()) || HOLIDAYS.has(iso(d).slice(5))) d.setUTCDate(d.getUTCDate() + 1);
  return iso(d);
}

/** "2026-12" + 1 → "2027-01" */
export function shiftPeriod(period: string, months: number): string {
  const [y, m] = period.split("-").map(Number);
  return iso(new Date(Date.UTC(y, m - 1 + months, 1))).slice(0, 7);
}
export function periodEnd(period: string): string {
  const [y, m] = period.split("-").map(Number);
  return iso(new Date(Date.UTC(y, m, 0)));
}

export const monthlyDeadline = (period: string, filer: Filer) => nextWorkingDay(`${shiftPeriod(period, 1)}-${FILERS[filer].day}`);

/**
 * Late penalties when paid without being asked (art. 81 CDPF): 1.25 % per month or part of a month,
 * plus 3 % after 60 days, never more than the tax itself. An estimate: the tax office has the last word.
 */
export function latePenalty(tax: number, deadline: string, paidOn: string): number {
  if (paidOn <= deadline || tax <= 0) return 0;
  const [from, to] = [new Date(`${deadline}T00:00:00Z`), new Date(`${paidOn}T00:00:00Z`)];
  let months = (to.getUTCFullYear() - from.getUTCFullYear()) * 12 + to.getUTCMonth() - from.getUTCMonth();
  if (to.getUTCDate() > from.getUTCDate()) months++;
  const days = (to.getTime() - from.getTime()) / 86_400_000;
  return Math.min(tax, rate(tax, 125 * Math.max(1, months) + (days > 60 ? 300 : 0)));
}

export const MONTH_NAMES = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
/** "2026-12" → "décembre 2026" */
export const periodLabel = (period: string) => `${MONTH_NAMES[Number(period.slice(5)) - 1]} ${period.slice(0, 4)}`;

/* ───────────────────────────── taxes and books ───────────────────────────── */

/** What was typed in the accounts for a month and belongs in its declaration too: no document of the application has it. */
export interface TypedInBooks {
  /** Income outside the sales: TVA collected on a rent, a one-off sale… */
  income: BaseAndVat;
  expenses: BaseAndVat;
  assets: BaseAndVat;
  salaries: { gross: number; tax: number; css: number };
  /** Where these entries are listed. */
  url: string;
}
/** A filed declaration as the accounts see it: what is owed, and its payment. */
export interface DeclarationInBooks {
  amount: number;
  /** All that was paid, with the day and the account of the last payment. */
  payment: { date: string; amount: number; account: string } | null;
  /** Still to pay: filed again for more than was paid, for example. */
  left: number;
}
export type DeclarationStatus = "filed" | "running" | "late" | "due";
/** A month and its declaration, for the screens that follow several of them. */
export interface DeclarationMonth {
  period: string;
  deadline: string;
  state: DeclarationStatus;
  vatDue: number;
  vatCredit: number;
  total: number;
  filedOn: string | null;
  reference: string | null;
  /** Reopened after it was filed: to be filed again. */
  refile: boolean;
}
