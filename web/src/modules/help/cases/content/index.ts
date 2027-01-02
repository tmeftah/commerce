import type { Case } from "../types";
import { CLIENTS } from "./clients";
import { DECISIONS } from "./decisions";
import { GOODS } from "./goods";
import { LATE } from "./late";
import { MISTAKES } from "./mistakes";
import { MONEY } from "./money";
import { PEOPLE } from "./people";
import { ROUTINE } from "./routine";
import { SUPPLIERS } from "./suppliers";
import { TAX } from "./tax";
import { YEAR } from "./year";

export const CASES: Case[] = [...ROUTINE, ...MONEY, ...PEOPLE, ...CLIENTS, ...DECISIONS, ...MISTAKES, ...SUPPLIERS, ...GOODS, ...TAX, ...LATE, ...YEAR];
const byId = new Map(CASES.map((c) => [c.id, c]));
export const caseOf = (id: string | undefined | null) => (id ? byId.get(id) : undefined);
/** What to do about an alert of the dashboard. "late:…" only once its date is past: nobody is late before. */
export const caseForSignal = (s: { id: string; due?: string }, today: string) =>
  CASES.find((c) => c.signals?.some((x) => (x.startsWith("late:") ? !!s.due && s.due < today && s.id.startsWith(x.slice(5)) : s.id.startsWith(x))));
/** Its figures as they come, or with those a question gives. */
export const valuesOf = (c: Case, from: Record<string, number> = {}) => Object.fromEntries((c.inputs ?? []).map((i) => [i.key, from[i.key] ?? i.value]));
