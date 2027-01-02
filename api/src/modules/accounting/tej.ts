import { createHash } from "node:crypto";
import { asc, eq } from "drizzle-orm";
import {
  isTejEmail, NON_RESIDENT_OPERATION, operationOf, periodEnd, sameCertificate, shiftPeriod, tejAmounts, tejMatricule, tejOperation, tejText,
  type TaxGroup, type TejCertificate, type TejChanges, type TejDeclarant, type TejInvoice,
} from "@app/shared";
import { DEFAULT_COMPANY, getSetting } from "../../core/services";
import { users } from "../../core/schema";
import { db, type Tx } from "../../db/client";
import { raw } from "../../db/raw";
import { notFound } from "../../lib/errors";
import { tejFiles } from "./schema";
import { declarationRow, taxSettings, withholdings, type WithholdingRow } from "./service";

/** Something missing (block: the certificate stays out of the file) or doubtful (warn). */
export interface TejIssue { level: "block" | "warn"; message: string; fix: "supplier" | "payment" }

export interface TejRow {
  paymentId: number;
  number: string;
  date: string;
  partyId: number;
  partyName: string;
  matriculeFiscal: string | null;
  documents: string | null;
  code: string | null;
  rateBp: number;
  base: number;
  amount: number;
  issues: TejIssue[];
  /** new: not sent yet; changed: differs from what TEJ has; prepared: in the file waiting to be sent. */
  state: "incomplete" | "new" | "changed" | "prepared" | "declared";
}

interface Source {
  name: string; matricule: string | null; category: "PM" | "PP" | null; cin: string | null; birthDate: string | null;
  address: string | null; city: string | null; email: string | null; phone: string | null; code: string | null; settled: number;
}

const VAT_RATES = [0, 700, 1300, 1900];

function certificate(w: WithholdingRow): { certificate: TejCertificate | null; code: string | null; beneficiary: string | null; issues: TejIssue[] } {
  const s = raw().get<Source>(
    `select s.name, s.matricule_fiscal as matricule, s.tax_category as category, s.cin, s.birth_date as birthDate, s.address, s.city, s.email, s.phone,
       p.withholding_code as code, p.amount + p.withholding as settled
     from payments p join suppliers s on s.id = p.supplier_id where p.id = ?`, w.id)!;
  const invoices: TejInvoice[] = raw()
    .all<{ date: string; total: number; stamp: number; taxGroups: string; amount: number }>(
      `select d.date, d.total, d.stamp, d.tax_groups as taxGroups, a.amount from payment_allocations a join purchase_documents d on d.id = a.document_id
       where a.payment_id = ? and a.module = 'purchases' order by a.id`, w.id)
    .map((d) => ({ year: Number(d.date.slice(0, 4)), total: d.total, stamp: d.stamp, taxGroups: JSON.parse(d.taxGroups) as TaxGroup[], amount: d.amount }));
  const operations = tejAmounts({ base: w.base, withholding: w.amount, settled: s.settled, year: Number(w.date.slice(0, 4)), invoices });

  const issues: TejIssue[] = [];
  const add = (level: TejIssue["level"], fix: TejIssue["fix"], message: string) => issues.push({ level, fix, message });
  const code = operationOf(s.code, w.rateBp);
  if (!code) add("block", "payment", "Nature du paiement à préciser (loyer, honoraires…)");
  if (code === NON_RESIDENT_OPERATION) add("block", "supplier", "Fournisseur non résident : à saisir directement sur TEJ");

  const mf = tejMatricule(s.matricule);
  const category = mf ? s.category ?? mf.category : ("PP" as const);
  if (!mf) {
    if (s.matricule) add("block", "supplier", "Matricule fiscal incorrect (7 chiffres et une lettre attendus)");
    else if (!s.cin) add("block", "supplier", "Matricule fiscal manquant (ou CIN, pour une personne physique)");
    else if (!s.birthDate) add("block", "supplier", "Date de naissance manquante, obligatoire avec la CIN");
  } else if (!category) add("block", "supplier", "Personne morale ou physique : à préciser, le matricule ne le dit pas");
  const name = tejText(s.name);
  if (!/[A-Za-z0-9]/.test(name)) add("block", "supplier", "Raison sociale à écrire en caractères latins");
  const address = tejText([s.address, s.city].filter(Boolean).join(", "));
  if (!/[A-Za-z0-9]/.test(address)) add("block", "supplier", "Adresse manquante, ou sans caractères latins");
  if (!isTejEmail(s.email)) add("block", "supplier", s.email ? "E-mail incorrect" : "E-mail manquant");
  if (!/\d/.test(tejText(s.phone))) add("block", "supplier", "Téléphone manquant");

  const odd = operations.find((o) => !VAT_RATES.includes(o.vatBp));
  if (odd) add("block", "payment", `TVA à ${odd.vatBp / 100} % : TEJ n'accepte que 0, 7, 13 et 19 %`);
  if (s.settled > invoices.reduce((n, i) => n + i.amount, 0)) add("warn", "payment", "Acompte sans facture : déclaré sans TVA. Lettrez-le avec sa facture, puis envoyez une correction");
  if (code === "RS7_000002" && category === "PP") add("warn", "supplier", "1 % est prévu pour une société imposée à 20 % ; pour une personne physique, le taux est de 1,5 %");

  const beneficiary = mf?.id ?? s.cin;
  if (issues.some((i) => i.level === "block")) return { certificate: null, code, beneficiary, issues };
  return {
    code, beneficiary, issues,
    certificate: {
      ref: w.number, date: w.date, code: code!, rateBp: w.rateBp, operations,
      beneficiary: { idType: mf ? "matricule" : "cin", id: mf?.id ?? s.cin!, birthDate: mf ? null : s.birthDate, category: category!, name, address, email: s.email!, phone: tejText(s.phone) },
    },
  };
}

/** Accepted by TEJ, and nothing it declared has changed: an e-mail or an address taken off the supplier's card since asks for nothing. */
const stillRight = (c: TejCertificate, w: WithholdingRow, code: string | null, beneficiary: string | null) => {
  const sum = (of: (o: TejCertificate["operations"][number]) => number) => c.operations.reduce((n, o) => n + of(o), 0);
  return c.date === w.date && c.code === code && c.rateBp === w.rateBp && c.beneficiary.id === beneficiary && sum((o) => o.ttc) === w.base && sum((o) => o.rs) === w.amount;
};

export const tejFilesOf = (period: string, tx: Tx = db) => tx.select().from(tejFiles).where(eq(tejFiles.period, period)).orderBy(asc(tejFiles.id)).all();
export function tejFile(id: number, tx: Tx = db) {
  const f = tx.select().from(tejFiles).where(eq(tejFiles.id, id)).get();
  if (!f) throw notFound("Fichier introuvable.");
  return f;
}

/** Reads a month: what TEJ knows, what the payments say now, and the file that would bring them together. */
export function tejMonth(period: string, tx: Tx = db) {
  const files = tejFilesOf(period, tx);
  const known = new Map<string, TejCertificate>();
  for (const f of files.filter((x) => x.status === "accepted")) {
    for (const c of [...f.changes.add, ...f.changes.modify]) known.set(c.ref, c);
    for (const ref of f.changes.cancel) known.delete(ref);
  }
  const waiting = files.find((f) => f.status === "prepared");
  const inFile = new Set([...(waiting?.changes.add ?? []), ...(waiting?.changes.modify ?? [])].map((c) => c.ref));

  const changes: TejChanges = { add: [], modify: [], cancel: [] };
  const current = new Map<string, TejCertificate>();
  const standing = withholdings("supplier", `${period}-01`, periodEnd(period));
  const rows = standing.map((w): TejRow => {
    const { certificate: cert, code, beneficiary, issues } = certificate(w);
    if (cert) current.set(w.number, cert);
    const old = known.get(w.number);
    let state: TejRow["state"] = "incomplete";
    if (cert && !old) {
      state = "new";
      changes.add.push(cert);
    } else if (cert && old) {
      state = sameCertificate(cert, old) ? "declared" : "changed";
      if (state === "changed") changes.modify.push(cert);
    } else if (old && stillRight(old, w, code, beneficiary)) state = "declared";
    if (inFile.has(w.number)) state = "prepared";
    return {
      paymentId: w.id, number: w.number, date: w.date, partyId: w.partyId, partyName: w.partyName, matriculeFiscal: w.matriculeFiscal, documents: w.documents,
      code, rateBp: w.rateBp, base: w.base, amount: w.amount, issues: state === "declared" ? issues.filter((i) => i.level === "warn") : issues, state,
    };
  });
  const present = new Set(standing.map((w) => w.number));
  const cancelled = [...known.values()].filter((c) => !present.has(c.ref));
  changes.cancel = cancelled.map((c) => c.ref);

  // the file waiting to be sent was made before a payment changed
  const same = (c: TejCertificate) => !!current.get(c.ref) && sameCertificate(current.get(c.ref)!, c);
  const outdated = !!waiting && !([...waiting.changes.add, ...waiting.changes.modify].every(same) && waiting.changes.cancel.every((ref) => !present.has(ref)));

  const mf = tejMatricule(getSetting("company", DEFAULT_COMPANY, tx).matriculeFiscal);
  const declarant: TejDeclarant | null = mf && { id: mf.id, category: taxSettings(tx).filer === "individual" ? "PP" : "PM" };
  const act: 0 | 1 = files.some((f) => f.status === "accepted") ? 1 : 0;
  const some = changes.add.length + changes.modify.length + changes.cancel.length > 0;
  const filed = declarationRow(period, tx);
  const names = new Map(tx.select({ id: users.id, name: users.name }).from(users).all().map((u) => [u.id, u.name]));
  return {
    period,
    /** The certificates of a month are due before the end of the next one. */
    deadline: periodEnd(shiftPeriod(period, 1)),
    declarant,
    declarantIssue: declarant ? null : "Le matricule fiscal de votre société est absent ou incorrect : complétez-le dans Paramètres → Société.",
    rows,
    /** Known by TEJ, but the payment was cancelled or its cheque bounced. */
    cancelled: cancelled.map((c) => ({ ref: c.ref, date: c.date, name: c.beneficiary.name, label: tejOperation(c.code)?.label ?? c.code, amount: c.operations.reduce((s, o) => s + o.rs, 0) })),
    total: rows.reduce((s, r) => s + r.amount, 0),
    /** Withheld on supplier payments according to the monthly declaration, once filed. */
    filedTotal: filed?.status === "filed" ? filed.snapshot!.figures.withheld.reduce((s, w) => s + w.amount, 0) : null,
    /** `version` proves that the user saw these very changes. */
    next: some ? { act, changes, version: createHash("sha1").update(JSON.stringify([act, changes])).digest("hex") } : null,
    pending: !!waiting,
    /** What it holds is no longer what the payments say. */
    outdated,
    files: files.map((f) => ({
      id: f.id, act: f.act, name: f.name, status: f.status, acceptedOn: f.acceptedOn, reference: f.reference, createdAt: f.createdAt,
      createdByName: f.createdBy ? names.get(f.createdBy) ?? null : null,
      counts: { add: f.changes.add.length, modify: f.changes.modify.length, cancel: f.changes.cancel.length },
    })).reverse(),
  };
}
