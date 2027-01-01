import { formatAmount, formatRate, roundHalfUp, BP } from "../money";
import { ASSET_KINDS, EXPENSES, type JournalCode, type LedgerRole } from "./chart";
import { splitRates, vatAccountOf, vatRateOf, type VatKind, type VatSplit } from "./vat";

/**
 * Guided operations: what happened, in everyday words, becomes a balanced entry. The screen shows the entry
 * while the user types, and the API builds it again from the same function.
 */
export type OperationId = "expense" | "salaries" | "pay-salaries" | "pay-cnss" | "transfer" | "owner-in" | "owner-out" | "loan-in" | "loan-pay" | "asset" | "instalment" | "other-income";
export interface OperationInput {
  date: string;
  piece?: string | null;
  kind?: string | null;
  label?: string | null;
  /** Accounts of the money: where it leaves from, or arrives. Empty for salaries paid later. */
  treasury?: string | null;
  to?: string | null;
  amount?: number | null;
  vat?: number | null;
  /** Rate of that TVA. Not given: worked out from the amounts. 0: several rates. */
  vatBp?: number | null;
  [key: string]: string | number | boolean | null | undefined;
}
export interface OperationField {
  key: string;
  label: string;
  type: "amount" | "kind" | "treasury" | "vat" | "text";
  hint?: string;
  optional?: boolean;
  options?: readonly { id: string; label: string }[];
}
export interface OperationDef {
  id: OperationId;
  label: string;
  group: "Dépenses" | "Personnel" | "Banque et caisse" | "Associés et emprunts" | "Impôts et investissements";
  hint: string;
  keywords: string;
  /** Usually comes back every month: missing, it is proposed again. */
  monthly?: boolean;
  fields: readonly OperationField[];
}

const money = (label = "Montant payé", hint?: string): OperationField => ({ key: "amount", label, type: "amount", hint });
const paidWith: OperationField = { key: "treasury", label: "Payé avec", type: "treasury" };
const OWNERS = [{ id: "current", label: "Compte courant de l'associé (à lui rendre)" }, { id: "capital", label: "Capital de la société" }, { id: "exploitant", label: "Personne physique : compte de l'exploitant" }] as const;

export const OPERATIONS: readonly OperationDef[] = [
  { id: "expense", label: "Une dépense", group: "Dépenses", monthly: true, hint: "Loyer, STEG, téléphone, carburant, assurance… payé sans facture fournisseur dans « Achats ».", keywords: "loyer electricite eau telephone carburant assurance frais facture charge", fields: [
    { key: "kind", label: "Quelle dépense ?", type: "kind", options: EXPENSES }, money("Montant payé, TTC"), { key: "vat", label: "dont TVA", type: "vat", optional: true, hint: "Seulement si la facture porte le matricule fiscal du vendeur et la TVA. Reprenez-la aussi dans la déclaration du mois." }, paidWith, { key: "label", label: "Précision", type: "text", optional: true },
  ] },
  { id: "salaries", label: "Les salaires du mois", group: "Personnel", monthly: true, hint: "D'après les fiches de paie : brut, CNSS, impôt. Les cotisations sont proposées aux taux habituels.", keywords: "paie salaire brut net cnss irpp employe", fields: [
    { key: "gross", label: "Total des salaires bruts", type: "amount" },
    { key: "cnssEmployee", label: "CNSS, part des salariés", type: "amount", hint: "9,68 % en général." },
    { key: "incomeTax", label: "Impôt retenu (IRPP)", type: "amount", optional: true },
    { key: "css", label: "Contribution sociale de solidarité retenue", type: "amount", optional: true },
    { key: "cnssEmployer", label: "CNSS, part de l'employeur", type: "amount", hint: "17,07 %, plus l'accident du travail (0,4 % à 4 % selon l'activité)." },
    { key: "treasury", label: "Net payé avec", type: "treasury", optional: true, hint: "Vide : les salaires restent à payer." },
  ] },
  { id: "pay-salaries", label: "Paiement des salaires", group: "Personnel", hint: "Quand les salaires ont été enregistrés sans être payés, ou une avance.", keywords: "virement salaire net avance", fields: [money(), paidWith] },
  { id: "pay-cnss", label: "Paiement à la CNSS", group: "Personnel", hint: "Les cotisations du trimestre.", keywords: "cnss cotisation trimestre", fields: [money(), paidWith] },
  { id: "transfer", label: "Versement ou retrait", group: "Banque et caisse", hint: "L'argent passe de la caisse à la banque, ou d'une banque à l'autre.", keywords: "versement espece retrait virement interne alimenter caisse", fields: [money("Montant"), { key: "treasury", label: "Depuis", type: "treasury" }, { key: "to", label: "Vers", type: "treasury" }] },
  { id: "owner-in", label: "L'associé apporte de l'argent", group: "Associés et emprunts", hint: "Un apport de sa poche, à la société.", keywords: "apport capital compte courant associe gerant", fields: [money("Montant apporté"), { key: "kind", label: "En échange de", type: "kind", options: OWNERS }, { key: "treasury", label: "Reçu sur", type: "treasury" }] },
  { id: "owner-out", label: "L'associé reprend de l'argent", group: "Associés et emprunts", hint: "Un remboursement de son compte courant, ou un prélèvement de l'exploitant.", keywords: "retrait prelevement associe gerant remboursement", fields: [money("Montant repris"), { key: "kind", label: "Pris sur", type: "kind", options: OWNERS.filter((o) => o.id !== "capital") }, paidWith] },
  { id: "loan-in", label: "Un crédit reçu de la banque", group: "Associés et emprunts", hint: "Le jour où l'argent arrive.", keywords: "emprunt credit pret banque leasing", fields: [money("Montant reçu"), { key: "treasury", label: "Reçu sur", type: "treasury" }] },
  { id: "loan-pay", label: "Une échéance de crédit", group: "Associés et emprunts", monthly: true, hint: "Le tableau d'amortissement de la banque sépare le capital et les intérêts.", keywords: "mensualite echeance interet remboursement", fields: [{ key: "principal", label: "Capital remboursé", type: "amount" }, { key: "interest", label: "Intérêts", type: "amount", optional: true }, paidWith] },
  { id: "asset", label: "Un achat qui dure", group: "Impôts et investissements", hint: "Véhicule, ordinateur, mobilier, travaux : il s'amortit sur plusieurs années. En dessous de 500 DT HT, c'est une dépense.", keywords: "immobilisation investissement vehicule ordinateur mobilier materiel", fields: [
    { key: "kind", label: "Quel bien ?", type: "kind", options: ASSET_KINDS }, { key: "label", label: "Nom du bien", type: "text" }, money("Prix payé, TTC"), { key: "vat", label: "dont TVA", type: "vat", optional: true, hint: "La TVA d'une voiture de tourisme ne se déduit pas." }, paidWith,
  ] },
  { id: "instalment", label: "Un acompte provisionnel", group: "Impôts et investissements", hint: "Juin, septembre, décembre : une avance sur l'impôt de l'année.", keywords: "acompte impot is irpp avance", fields: [money(), paidWith] },
  { id: "other-income", label: "Une autre recette", group: "Banque et caisse", hint: "Hors ventes : loyer reçu, indemnité d'assurance, intérêts…", keywords: "produit recette indemnite loyer recu interet", fields: [{ key: "kind", label: "Quelle recette ?", type: "kind", options: [{ id: "rent", label: "Loyer reçu" }, { id: "interest", label: "Intérêts reçus" }, { id: "other", label: "Indemnité ou autre recette" }] }, money("Montant reçu"), { key: "treasury", label: "Reçu sur", type: "treasury" }, { key: "label", label: "Précision", type: "text", optional: true }] },
];
export const operationDef = (id: string) => OPERATIONS.find((o) => o.id === id);

/** CNSS of a trading company in 2026, régime général: 9.18 + 0.5 % and 16.57 + 0.5 %, plus the lowest rate for work accidents. */
export const CNSS_EMPLOYEE_BP = 968;
export const CNSS_EMPLOYER_BP = 1747;
export const cnssOf = (gross: number) => ({ employee: roundHalfUp((gross * CNSS_EMPLOYEE_BP) / BP), employer: roundHalfUp((gross * CNSS_EMPLOYER_BP) / BP) });

export interface BuiltLine { account: string; partyKind: null; partyId: null; label: string | null; debit: number; credit: number }
export type BuiltOperation =
  | { error: { field: string; message: string }; entry?: undefined }
  | { error?: undefined; entry: { journal: JournalCode; label: string; lines: BuiltLine[] }; /** The same thing in a sentence. */ says: string };

export function buildOperation(id: OperationId, x: OperationInput, A: Record<LedgerRole, string>, split?: VatSplit | null): BuiltOperation {
  const def = operationDef(id)!;
  for (const f of def.fields) {
    if (f.optional) continue;
    const v = x[f.key];
    if (v == null || v === "" || (f.type === "amount" && !(Number(v) > 0))) return { error: { field: f.key, message: f.type === "amount" ? "Montant requis." : "Requis." } };
  }
  const n = (k: string) => Math.round(Number(x[k] ?? 0)) || 0;
  const lines: BuiltLine[] = [];
  const add = (account: string, amount: number, label: string | null = null) => {
    if (amount) lines.push({ account, partyKind: null, partyId: null, label, debit: Math.max(0, amount), credit: Math.max(0, -amount) });
  };
  const amount = n("amount");
  const addVat = (kind: VatKind, vat: number) => {
    const rate = split ? x.vatBp ?? vatRateOf(amount - vat, vat, splitRates(split)) : null;
    const account = vatAccountOf(A, split, kind, rate, x.date);
    add(account, vat, account === A[kind] ? null : `TVA ${formatRate(rate)}`);
  };
  const t = x.treasury ?? "";
  const extra = typeof x.label === "string" && x.label.trim() ? x.label.trim() : "";
  const journal: JournalCode = t === A.cash ? "CA" : t.startsWith("53") ? "BQ" : "OD";
  const done = (label: string, says: string, j = journal): BuiltOperation => ({ entry: { journal: j, label: label.slice(0, 200), lines }, says });
  const dt = (v: number) => `${formatAmount(v)} DT`;

  switch (id) {
    case "expense": {
      const e = EXPENSES.find((k) => k.id === x.kind);
      if (!e) return { error: { field: "kind", message: "Choisissez la dépense." } };
      const vat = n("vat");
      if (vat >= amount) return { error: { field: "vat", message: "La TVA est plus grande que le montant payé." } };
      add(e.account, amount - vat);
      addVat("vatDeductible", vat);
      add(t, -amount);
      return done(extra ? `${e.label} · ${extra}` : e.label, `${dt(amount - vat)} de charge${vat ? `, ${dt(vat)} de TVA à récupérer` : ""}. L'argent sort.`);
    }
    case "salaries": {
      const [gross, employee, tax, css, employer] = [n("gross"), n("cnssEmployee"), n("incomeTax"), n("css"), n("cnssEmployer")];
      const net = gross - employee - tax - css;
      if (net <= 0) return { error: { field: "gross", message: "Les retenues dépassent le salaire brut." } };
      add(A.salaries, gross);
      add(A.socialCharges, employer);
      add(A.socialDue, -(employee + employer));
      add(A.withheldByUs, -(tax + css));
      add(t || A.salariesDue, -net);
      return done("Salaires du mois", `Net à payer : ${dt(net)}. Coût total pour l'entreprise : ${dt(gross + employer)}.`, "OD");
    }
    case "pay-salaries":
      add(A.salariesDue, amount);
      add(t, -amount);
      return done("Paiement des salaires", `${dt(amount)} ne sont plus dus au personnel.`);
    case "pay-cnss":
      add(A.socialDue, amount);
      add(t, -amount);
      return done("Paiement à la CNSS", `${dt(amount)} ne sont plus dus à la CNSS.`);
    case "transfer":
      if (x.to === t) return { error: { field: "to", message: "Choisissez deux comptes différents." } };
      add(x.to!, amount);
      add(t, -amount);
      return done(x.to === A.cash ? "Retrait pour la caisse" : t === A.cash ? "Versement d'espèces" : "Virement interne", `${dt(amount)} changent de place : ni charge ni produit.`, "BQ");
    case "owner-in":
    case "owner-out": {
      const account = x.kind === "capital" ? "101" : x.kind === "exploitant" ? "108" : A.partner;
      const sign = id === "owner-in" ? 1 : -1;
      if (id === "owner-out" && x.kind === "capital") return { error: { field: "kind", message: "Le capital ne se reprend pas ainsi : voyez votre expert-comptable." } };
      if (sign > 0) { add(t, amount); add(account, -amount); } else { add(account, amount); add(t, -amount); }
      return done(sign > 0 ? "Apport de l'associé" : "Retrait de l'associé", sign > 0 ? `L'argent entre. Ce n'est pas une vente : le résultat ne change pas.` : `L'argent sort. Ce n'est pas une charge : le résultat ne change pas.`);
    }
    case "loan-in":
      add(t, amount);
      add(A.loans, -amount);
      return done("Crédit bancaire reçu", `${dt(amount)} à rembourser. Ce n'est pas un produit.`);
    case "loan-pay":
      add(A.loans, n("principal"));
      add(A.interest, n("interest"));
      add(t, -(n("principal") + n("interest")));
      return done("Échéance de crédit", `La dette baisse de ${dt(n("principal"))}. Seuls les intérêts sont une charge.`);
    case "asset": {
      const k = ASSET_KINDS.find((a) => a.id === x.kind);
      if (!k) return { error: { field: "kind", message: "Choisissez le bien." } };
      const vat = n("vat");
      if (vat >= amount) return { error: { field: "vat", message: "La TVA est plus grande que le montant payé." } };
      add(k.account, amount - vat);
      addVat("vatAssets", vat);
      add(t, -amount);
      return done(`Achat : ${extra}`, `Un bien de ${dt(amount - vat)}. Sa charge se répartit sur ${k.rateBp ? `${Math.round(BP / k.rateBp)} ans` : "aucune année : un terrain ne s'amortit pas"}.`);
    }
    case "instalment":
      add(A.instalments, amount);
      add(t, -amount);
      return done("Acompte provisionnel", `Une avance de ${dt(amount)}, à déduire de l'impôt de l'année.`);
    case "other-income": {
      add(t, amount);
      add(x.kind === "rent" ? "732" : x.kind === "interest" ? "753" : "736", -amount);
      const label = x.kind === "rent" ? "Loyer reçu" : x.kind === "interest" ? "Intérêts reçus" : "Autre recette";
      return done(extra ? `${label} · ${extra}` : label, `${dt(amount)} de produit, hors ventes.`);
    }
  }
}
