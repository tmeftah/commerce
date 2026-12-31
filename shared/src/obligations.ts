import { monthlyDeadline, nextWorkingDay, periodEnd, shiftPeriod, type Filer } from "./accounting";

/** What a trading company declares, besides or through the monthly declaration. Details and sources: docs/fiscalite/OBLIGATIONS.md */
export interface Obligation {
  id: string;
  title: string;
  /** Who receives it. */
  to: string;
  frequency: "Mensuelle" | "Trimestrielle" | "Annuelle" | "Acomptes";
  rule: string;
  content: string;
  /** What the application brings. */
  coverage: "ready" | "partial" | "none";
  coverageNote: string;
  /** Not read in an official text: to be confirmed. */
  toConfirm?: boolean;
  /** Only for these filers. */
  filers?: Filer[];
  /** Page of the application that helps. */
  url?: string;
  /** Module that brings it: without it, the obligation is prepared elsewhere. */
  needs?: string;
  next: (today: string, filer: Filer) => string;
}

/** First date of the series (one per period, oldest first) that is not past. */
function firstFrom(today: string, dates: string[]): string {
  return dates.find((d) => d >= today) ?? dates[dates.length - 1];
}
const yearly = (...days: string[]) => (today: string) => {
  const y = Number(today.slice(0, 4));
  return firstFrom(today, [y, y + 1].flatMap((n) => days.map((d) => nextWorkingDay(`${n}-${d}`))));
};
/** Day of the month that follows each calendar quarter. */
const quarterly = (day: string) => yearly(...["01", "04", "07", "10"].map((m) => `${m}-${day}`));
const COMPANIES: Filer[] = ["company_online", "company"];

export const OBLIGATIONS: Obligation[] = [
  {
    id: "monthly", title: "Déclaration mensuelle des impôts", to: "DGI", frequency: "Mensuelle", rule: "Le 20 du mois suivant (société en ligne), le 28 (société sur papier), le 15 (personne physique)",
    content: "Retenues à la source, TFP, FOPROLOS, TVA, FODEC, droit de timbre, TCL. Obligatoire même sans activité.",
    coverage: "ready", coverageNote: "Calculée à partir des factures et des règlements ; salaires et importations à saisir", url: "/accounting/declarations",
    next: (today, filer) => firstFrom(today, [-2, -1, 0].map((n) => monthlyDeadline(shiftPeriod(today.slice(0, 7), n), filer))),
  },
  {
    id: "tej", title: "Certificats de retenue à la source", to: "Plateforme TEJ", frequency: "Mensuelle", rule: "Avant la fin du mois qui suit le paiement",
    content: "Un certificat par paiement soumis à retenue : bénéficiaire, montants HT, TVA et TTC, taux, retenue.",
    coverage: "ready", coverageNote: "Fichier du mois et fichiers rectificatifs, à envoyer vous-même sur TEJ", url: "/accounting/tej",
    next: (today) => firstFrom(today, [0, 1].map((n) => periodEnd(shiftPeriod(today.slice(0, 7), n)))),
  },
  {
    id: "suspension", title: "Ventes et achats en suspension de TVA", to: "DGI", frequency: "Trimestrielle", rule: "28 jours après la fin du trimestre",
    content: "Liste détaillée des factures émises en suspension, avec l'attestation de chaque client. Liste séparée pour les achats en suspension.",
    coverage: "partial", coverageNote: "Ventes sans TVA et n° d'attestation dans le journal ; fichier officiel à venir", url: "/accounting/journals?kind=sales", next: quarterly("28"),
  },
  {
    id: "cnss", title: "Déclaration des salaires", to: "CNSS", frequency: "Trimestrielle", rule: "Le 15 du mois qui suit le trimestre", content: "Salaires et cotisations par salarié.", coverage: "none", coverageNote: "La paie n'est pas gérée", toConfirm: true, next: quarterly("15"),
  },
  {
    id: "is", title: "Impôt sur les sociétés et liasse fiscale", to: "DGI et TEJ", frequency: "Annuelle", rule: "25 mars (exercice clos le 31 décembre)", filers: COMPANIES,
    content: "Résultat fiscal, IS (20 % en général) ou minimum de 0,2 % du chiffre d'affaires, contribution sociale de solidarité, états financiers.",
    coverage: "partial", coverageNote: "Bilan, résultat et estimation de l'impôt en comptabilité ; tableaux fiscaux et notes à faire ailleurs", url: "/ledger/statements", needs: "ledger", next: yearly("03-25"),
  },
  {
    id: "irpp", title: "Impôt sur le revenu du commerçant", to: "DGI", frequency: "Annuelle", rule: "25 avril", filers: ["individual"], content: "Bénéfice de l'activité et autres revenus, contribution sociale de solidarité.", coverage: "partial", coverageNote: "Bilan, résultat et estimation de l'impôt en comptabilité ; tableaux fiscaux et notes à faire ailleurs", url: "/ledger/statements", needs: "ledger", next: yearly("04-25"),
  },
  {
    id: "employer", title: "Déclaration de l'employeur", to: "Plateforme TEJ", frequency: "Annuelle", rule: "30 avril",
    content: "Récapitulatif de l'année : salaires, honoraires, loyers, achats d'au moins 1 000 DT, retenues opérées, encaissements en espèces d'au moins 5 000 DT.",
    coverage: "partial", coverageNote: "Retenues et espèces connues ; annexes à venir", url: "/payments/withholdings?group=party", next: yearly("04-30"),
  },
  {
    id: "instalments", title: "Acomptes provisionnels (3 × 30 %)", to: "DGI", frequency: "Acomptes", rule: "28 juin, 28 septembre, 28 décembre (sociétés)", filers: COMPANIES,
    content: "30 % de l'impôt de l'année précédente, moins les retenues subies.", coverage: "partial", coverageNote: "Retenues subies connues", url: "/accounting/journals?kind=suffered", next: yearly("06-28", "09-28", "12-28"),
  },
  {
    id: "instalments-individual", title: "Acomptes provisionnels (3 × 30 %)", to: "DGI", frequency: "Acomptes", rule: "25 juin, 25 septembre, 25 décembre (personnes physiques)", filers: ["individual"],
    content: "30 % de l'impôt de l'année précédente, moins les retenues subies.", coverage: "partial", coverageNote: "Retenues subies connues", url: "/accounting/journals?kind=suffered", next: yearly("06-25", "09-25", "12-25"),
  },
  {
    id: "rne", title: "Dépôt des états financiers", to: "RNE", frequency: "Annuelle", rule: "31 juillet", filers: COMPANIES, content: "États financiers approuvés par l'assemblée.", coverage: "partial", coverageNote: "Bilan, résultat et estimation de l'impôt en comptabilité ; tableaux fiscaux et notes à faire ailleurs", url: "/ledger/statements", needs: "ledger", toConfirm: true, next: yearly("07-31"),
  },
];

/** What this filer has to do, the nearest date first. */
export const upcomingObligations = (today: string, filer: Filer) =>
  OBLIGATIONS.filter((o) => !o.filers || o.filers.includes(filer))
    .map((o) => ({ ...o, date: o.next(today, filer) }))
    .sort((a, b) => a.date.localeCompare(b.date));
