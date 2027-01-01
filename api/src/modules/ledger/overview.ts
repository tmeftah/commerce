import { EXPENSES, formatAmount, monthlyDeadline, OPERATIONS, operationDef, periodEnd, periodLabel, shiftPeriod, type OperationId, type OperationInput } from "@app/shared";
import { db, type Tx } from "../../db/client";
import { raw } from "../../db/raw";
import { frDate, localToday } from "../../lib/http";
import type { AuthUser } from "../types";
import { runHook } from "../hooks";
import { assetsToCreate, assetsWithoutPurchase } from "./asset-lines";
import { listAssets } from "./assets";
import { bankAccounts } from "./bank";
import { monthStates, negativeCash, openingChanged, yearEnd } from "./closing";
import { unpaidDeclarations } from "./declarations";
import { listModels, missingModels } from "./entries";
import { trialBalance } from "./reports";
import { ledgerSettings, openingDone, workYear } from "./settings";
import { syncLedger } from "./sync";

export interface Todo {
  id: string;
  /** act: wrong or late; do: to be done; know: worth a look. */
  level: "act" | "do" | "know";
  title: string;
  detail: string;
  url?: string;
  action?: { label: string; kind: "pay-declaration"; period: string } | { label: string; kind: "model"; model: number; date: string } | { label: string; kind: "repeat"; operation: OperationId; inputs: OperationInput };
}

const many = (n: number, one: string, more: string) => `${n} ${n > 1 ? more : one}`;

/** Rent, salaries…: made last month and not this one. Proposed again with the same amounts. */
function habits(month: string) {
  const monthly = new Set<string>(OPERATIONS.filter((o) => o.monthly).map((o) => o.id));
  const of = (p: string) => raw().all<{ operation: string; label: string; inputs: string }>("select operation, label, inputs from ledger_entries where operation is not null and date between ? and ? order by date", `${p}-01`, periodEnd(p)).filter((r) => monthly.has(r.operation));
  const key = (r: { operation: string; inputs: string }) => `${r.operation}|${(JSON.parse(r.inputs) as OperationInput).kind ?? ""}`;
  const now = new Set(of(month).map(key));
  return of(shiftPeriod(month, -1)).filter((r) => !now.has(key(r)));
}

/** What this company types most, to offer it first. */
function usual(): { operation: OperationId; kind: string | null; label: string }[] {
  const rows = raw().all<{ operation: string; kind: string | null }>(
    "select operation, json_extract(inputs, '$.kind') as kind from ledger_entries where operation is not null group by 1, 2 order by count(*) desc, max(date) desc limit 5");
  return rows.map((r) => ({ operation: r.operation as OperationId, kind: r.operation === "expense" ? r.kind : null, label: (r.operation === "expense" && EXPENSES.find((e) => e.id === r.kind)?.label) || operationDef(r.operation)?.label || "" })).filter((r, i, all) => r.label && all.findIndex((x) => x.label === r.label) === i);
}

export function overview(user: AuthUser, asked?: string, tx: Tx = db) {
  const s = ledgerSettings(tx);
  if (!s.startedOn) {
    const first = raw().get<{ d: string | null }>("select min(d) as d from (select min(date) as d from sales_documents where status = 'validated' union all select min(date) from purchase_documents where status = 'validated' union all select min(date) from payments)")!.d;
    return { startedOn: null, firstDocument: first } as const;
  }
  syncLedger(tx);
  const today = localToday();
  const thisMonth = today.slice(0, 7);
  // the exercise at work, whatever the year on screen
  const year = workYear(tx);
  const current = asked && asked >= s.startedOn.slice(0, 4) && asked <= today.slice(0, 4) ? asked : year;
  const day = current === today.slice(0, 4) ? today : yearEnd(current);
  const rows = trialBalance(`${current}-01-01`, day, false, tx);
  const sum = (test: RegExp) => rows.filter((r) => test.test(r.account)).reduce((n, r) => n + r.closing, 0);
  const A = s.accounts;
  const months = monthStates(current, tx);
  const todo: Todo[] = [];

  if (!openingDone(tx)) {
    todo.push({ id: "opening", level: "do", title: "Reprendre les soldes de départ", detail: `Banque, stock, capital, dettes au ${frDate(s.startedOn)} : importez la balance de votre ancien logiciel ou saisissez-les. Sans eux, le bilan est incomplet. Une société neuve n'a rien à reprendre.`, url: "/ledger/closing?tab=opening" });
  }
  else if (openingChanged(tx)) todo.push({ id: "opening-changed", level: "do", title: "Un document d'avant le départ a changé", detail: `Les soldes au ${frDate(s.startedOn)} ne disent plus la même chose que vos clients et fournisseurs. Ouvrez-les, reprenez les montants proposés et enregistrez.`, url: "/ledger/closing?tab=opening" });
  const cash = negativeCash(A.cash, `${current}-01-01`, day, rows.find((r) => r.account === A.cash)?.opening ?? 0);
  if (cash) todo.push({ id: "cash", level: "act", title: `Caisse négative le ${frDate(cash.date)}`, detail: `La caisse ne peut pas contenir ${formatAmount(cash.balance)} DT. Il manque un encaissement en espèces, un retrait de la banque ou un apport.`, url: `/ledger/accounts/${A.cash}?from=${current}-01-01&to=${current}-12-31` });

  // the taxes, when they are followed here too: the last months over
  const over = [3, 2, 1].map((n) => shiftPeriod(thisMonth, -n)).filter((p) => p >= s.startedOn!.slice(0, 7));
  for (const d of runHook("declaration.months", tx, over, user).flat().filter((x) => x.state === "late" || x.state === "due")) {
    todo.push({ id: `declare-${d.period}`, level: d.state === "late" ? "act" : "do", title: `Déclaration de ${periodLabel(d.period)} ${d.state === "late" ? "non déposée" : "à déposer"}`, detail: `${formatAmount(d.total)} DT à payer d'après vos documents. Date limite : ${frDate(d.deadline)}.`, url: `/accounting/declarations/${d.period}` });
  }
  const unpaid = unpaidDeclarations(tx);
  if (unpaid.length > 2) todo.push({ id: "pay-all", level: "do", title: `${unpaid.length} déclarations dont le paiement n'est pas enregistré`, detail: `${formatAmount(unpaid.reduce((n, d) => n + d.amount, 0))} DT en tout, de ${periodLabel(unpaid[0].period)} à ${periodLabel(unpaid.at(-1)!.period)}. Dans Clôture, chaque mois a son bouton.`, url: `/ledger/closing?year=${unpaid[0].period.slice(0, 4)}` });
  else for (const d of unpaid) {
    todo.push({ id: `pay-${d.period}`, level: "do", title: `Enregistrer le paiement de la déclaration de ${periodLabel(d.period)}`, detail: `${formatAmount(d.amount)} DT déclarés. L'écriture est prête : il ne manque que la date et le compte.`, url: `/accounting/declarations/${d.period}`, action: { label: "Enregistrer le paiement", kind: "pay-declaration", period: d.period } });
  }
  const reviews = raw().get<{ n: number }>("select count(*) as n from ledger_entries where review is not null")!.n;
  if (reviews) todo.push({ id: "review", level: "do", title: `${many(reviews, "écriture à confirmer", "écritures à confirmer")}`, detail: "L'application a choisi un compte d'après les mots de la facture. Confirmez ou changez : elle retiendra pour ce fournisseur.", url: "/ledger/entries?review=1" });
  const banks = bankAccounts(tx);
  for (const b of banks.filter((x) => x.todo)) todo.push({ id: `bank-${b.code}`, level: "do", title: `${b.label} : ${many(b.todo, "ligne du relevé à traiter", "lignes du relevé à traiter")}`, detail: "Une proposition accompagne chaque ligne reconnue.", url: `/ledger/bank?account=${b.code}` });
  const suspense = rows.find((r) => r.account === A.suspense)?.closing ?? 0;
  if (suspense) todo.push({ id: "suspense", level: "do", title: `Compte d'attente : ${formatAmount(suspense)} DT à classer`, detail: "Ce compte doit être vide avant la clôture.", url: `/ledger/accounts/${A.suspense}?from=${current}-01-01&to=${current}-12-31` });
  const assets = assetsToCreate();
  if (assets.length) todo.push({ id: "assets", level: "do", title: many(assets.length, "immobilisation à inscrire", "immobilisations à inscrire"), detail: "Un achat durable s'amortit : confirmez sa durée, le calcul se fait ensuite chaque année.", url: "/ledger/assets" });
  for (const a of assetsWithoutPurchase()) todo.push({ id: `asset-${a.id}`, level: "act", title: `${a.label} : son achat a été ${a.returned ? "rendu au fournisseur" : "annulé"}`, detail: "Le bien continue de s'amortir. Supprimez-le, ou cédez-le si des amortissements sont déjà enregistrés.", url: "/ledger/assets" });
  // the month before, once it is over; the current one from its last days would be too early to blame
  const last = shiftPeriod(thisMonth, -1);
  if (last >= s.startedOn.slice(0, 7) && (!s.lockedUntil || s.lockedUntil < periodEnd(last))) {
    for (const m of missingModels(last, periodEnd(last)).slice(0, 4)) todo.push({ id: `model-${m.id}`, level: "know", title: `${m.name} : rien pour ${periodLabel(last)}`, detail: "Ce modèle revient chaque mois. L'écriture est prête : vérifiez les montants.", action: { label: "Saisir", kind: "model", model: m.id, date: periodEnd(last) } });
    for (const h of habits(last).slice(0, 4)) {
      todo.push({ id: `habit-${h.operation}-${h.label}`, level: "know", title: `${h.label} : rien pour ${periodLabel(last)}`, detail: "Saisi le mois d'avant, pas celui-ci. Un clic reprend les mêmes montants.", action: { label: "Reprendre", kind: "repeat", operation: h.operation as OperationId, inputs: { ...(JSON.parse(h.inputs) as OperationInput), date: periodEnd(last) } } });
    }
  }
  const open = months.filter((m) => m.state === "open" && m.period >= s.startedOn!.slice(0, 7));
  // a month is ready to validate once its declaration had to be filed, by the latest of the legal dates
  const late = open.filter((m) => monthlyDeadline(m.period, "company") < today);
  if (late.length) todo.push({ id: "months", level: "know", title: `${many(late.length, "mois à valider", "mois à valider")}`, detail: `Depuis ${periodLabel(late[0].period)}. Valider numérote les écritures et les protège.`, url: "/ledger/closing" });
  if (year < today.slice(0, 4)) todo.push({ id: "year", level: Number(today.slice(0, 4)) - Number(year) > 1 || today.slice(5) > "03-25" ? "act" : "do", title: `Clôturer l'exercice ${year}`, detail: "Stock, amortissements, impôt : l'assistant prépare chaque écriture. Les états financiers sont à déposer avant le 25 mars.", url: `/ledger/closing?tab=year&year=${year}` });
  if (today.slice(5) >= "12-01" && listAssets(current, tx).some((a) => a.amount) && !raw().get("select 1 from ledger_entries where source_key = ?", `depreciation:${current}`)) {
    todo.push({ id: "depreciation", level: "know", title: `Amortissements ${current} à enregistrer`, detail: "Le montant est calculé : un clic dans l'assistant de clôture.", url: `/ledger/closing?tab=year&year=${current}` });
  }

  const order = { act: 0, do: 1, know: 2 };
  return {
    startedOn: s.startedOn, lockedUntil: s.lockedUntil, year: current, workYear: year, closed: current < year, day, months, banks, models: listModels(tx).map((m) => ({ id: m.id, name: m.name })), habits: usual(),
    todo: todo.sort((a, b) => order[a.level] - order[b.level]),
    figures: {
      income: -sum(/^7/), charges: sum(/^6/), result: -sum(/^[67]/), cash: sum(/^54/), bank: sum(/^532/), customers: sum(new RegExp(`^${A.customers}`)), suppliers: -sum(new RegExp(`^${A.suppliers}`)),
      vat: -(sum(new RegExp(`^${A.vatCollected}`)) + sum(new RegExp(`^${A.vatDeductible}`)) + sum(new RegExp(`^${A.vatAssets}`)) + sum(new RegExp(`^${A.vatCredit}`))),
    },
    entries: raw().get<{ auto: number; typed: number }>("select coalesce(sum(source_key is not null), 0) as auto, coalesce(sum(source_key is null), 0) as typed from ledger_entries where date like ?", `${current}%`)!,
  };
}
export type Overview = ReturnType<typeof overview>;
