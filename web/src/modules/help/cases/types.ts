// Situations: a real day in a company, played with figures the user can change. Data and small pure functions, no import
// from "@/…", so that api/src/cases.test.ts can play them all and compare their entries with those of the application.
import type { Rich, TopicId } from "../types";
import type { CaseEntry } from "./book";

/** How the library is arranged: by what happens to people, not by module. */
export const CASE_GROUPS = [
  { id: "routine", label: "Chaque mois", hint: "Les factures et dépenses qui reviennent" },
  { id: "client", label: "Avec un client", hint: "Il paie en retard, il rend, il conteste" },
  { id: "supplier", label: "Avec un fournisseur", hint: "Il livre mal, il facture tard, il change ses prix" },
  { id: "late", label: "Un retard ou un oubli", hint: "Rattraper sans fausser les chiffres" },
  { id: "mistake", label: "Une erreur à réparer", hint: "Ce qui se corrige, et comment" },
  { id: "goods", label: "Marchandise et stock", hint: "Casse, vol, périmés, inventaire" },
  { id: "money", label: "Argent et banque", hint: "Caisse, chèques, crédit, fin de mois difficile" },
  { id: "tax", label: "Impôts et contrôles", hint: "TVA, retenue, déclaration, visite du contrôleur" },
  { id: "people", label: "Personnel et associés", hint: "Salaires, avances, argent du gérant" },
  { id: "decision", label: "Une décision à prendre", hint: "Acheter, baisser un prix, accorder un délai" },
  { id: "year", label: "Fin d'année", hint: "Inventaire, factures à cheval, clôture" },
] as const;
export type CaseGroupId = (typeof CASE_GROUPS)[number]["id"];

/** A figure of the situation the user can change. Amounts in millimes, rates in basis points, a box is 0 or 1. */
export interface CaseInput {
  key: string;
  label: string;
  type: "amount" | "rate" | "count" | "choice" | "check";
  value: number;
  options?: readonly { value: number; label: string }[];
  /** Taken from the question: the first amount, the second, or the rate it gives. */
  fill?: "amount" | "amount2" | "rate";
  /** An amount that doesn't grow with the main one: bank fees, a timbre. */
  fixed?: boolean;
  suffix?: string;
}
export type CaseValues = Record<string, number>;

/** One moment of the situation, in the order of time. */
export interface Moment {
  /** "Le 12 mars", "Un mois plus tard", "Le 20 du mois suivant". */
  when: string;
  title: string;
  /** What happens and why. */
  text?: Rich;
  /** What to do in the application, gesture by gesture. */
  steps?: Rich[];
  /** Opens the real screen, filled in when it can be. `right`: one of RIGHTS. */
  open?: { to: string; label: string; right?: string };
  /** Entries this moment writes. `by`: the application on its own, the user with a guided operation, or the accountant. */
  entry?: CaseEntry | CaseEntry[];
  by?: "app" | "you" | "accountant";
  /** Pieces in or out of the stock. */
  stock?: number;
  tone?: "ok" | "warn";
}

export interface WhatIf {
  /** "Et si je la paie le mois prochain ?" */
  q: string;
  a?: Rich;
  /** Plays the situation again with these figures. */
  set?: CaseValues;
  /** Or leads to another situation. */
  case?: string;
}

export interface Case {
  id: string;
  group: CaseGroupId;
  /** Module it needs, as for the articles. */
  topic: TopicId;
  /** As the user would say it: "La facture STEG est arrivée". */
  title: string;
  /** Ways to ask for it, as people type them. Each one must find it: a test checks. */
  asks: string[];
  keywords: string;
  /** Who, what, how much: two or three sentences, with names. */
  story: Rich;
  /** The answer in one or two sentences, before any detail. */
  answer: Rich | ((v: CaseValues) => Rich);
  inputs?: CaseInput[];
  play: (v: CaseValues) => Moment[];
  whatIf?: WhatIf[];
  /** What goes wrong in real life. */
  traps?: Rich[];
  /** Not read in an official text, or depends on the company: to ask the accountant. */
  confirm?: Rich;
  /** Official texts behind it. */
  sources?: string[];
  articles?: string[];
  cases?: string[];
  /** Alerts of the dashboard it answers, by the start of their id. "late:…": only once the date of the alert is past. */
  signals?: string[];
}
