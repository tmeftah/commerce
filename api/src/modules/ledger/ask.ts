import { EXPENSES, type AskFact, type Question, type StoryPart, type StorySubject } from "@app/shared";
import { raw } from "../../db/raw";
import { asked, dt, during, periodOr } from "../../lib/ask";
import { frDate } from "../../lib/http";
import { accountLabels } from "./accounts";
import { trialBalance, type TrialRow } from "./reports";
import { closedYears, currentAccount, ledgerSettings, openingDone } from "./settings";
import { syncLedger } from "./sync";

const sum = (rows: TrialRow[], of: (r: TrialRow) => number) => rows.reduce((n, r) => n + of(r), 0);

/* ───────────────────────────── questions ───────────────────────────── */

const SPENT = "depense depenser paye payer regler coute couter consomme charge frais total";

export function ledgerFacts(today: string, question: Question): AskFact[] {
  const q = asked(question);
  const s = ledgerSettings();
  // what is owed is not in the bank, and the TVA has its own answer
  if (q.how || !s.startedOn || q.has("tva") || /\b(doi[st]|doivent|devons)\b/.test(q.plain)) return [];
  const many = /\bcombien\b|\b9?[gk]?ad+ech\b|قداش/.test(q.plain);

  if ((many || /\bsolde\b|\bdisponible\b/.test(q.plain)) && q.has("banque", "caisse", "argent") && !q.rest("banque caisse argent solde disponible dispo compte reste rester").length) {
    const [bank, cash] = [q.has("banque"), q.has("caisse")];
    syncLedger();
    const day = question.period && question.period.to < today ? question.period.to : today;
    if (day < s.startedOn) return [];
    const rows = trialBalance(`${day.slice(0, 4)}-01-01`, day).filter((r) => (bank === cash ? /^(532|54)/ : bank ? /^532/ : /^54/).test(r.account));
    const total = sum(rows, (r) => r.closing);
    const where = bank === cash ? "en banque et en caisse" : bank ? "en banque" : "en caisse";
    return [{
      id: "ledger.money", score: 0.95, title: total < 0 ? `Il vous ${day < today ? "manquait" : "manque"} ${dt(-total)} ${where}` : `Vous ${day < today ? "aviez" : "avez"} ${dt(total)} ${where}`, tone: total < 0 ? "warn" : undefined, case: total < 0 ? "manque-de-tresorerie" : undefined,
      detail: `D'après la comptabilité, au ${frDate(day)}.${openingDone() ? "" : " Les soldes de départ ne sont pas repris : ce chiffre est incomplet."}`,
      items: rows.length > 1 ? rows.map((r) => ({ label: r.label, amount: r.closing, url: `/ledger/accounts/${r.account}?from=${day.slice(0, 4)}-01-01&to=${day}` })) : undefined,
      url: bank && !cash ? "/ledger/bank" : rows.length === 1 ? `/ledger/accounts/${rows[0].account}` : "/ledger",
    }];
  }

  const p = periodOr(question, "cette annee", today);
  const to = p.to < today ? p.to : today;
  if (p.from > today || to < s.startedOn) return [];
  const partial = p.from < s.startedOn ? ` Depuis le ${frDate(s.startedOn)}, départ de la comptabilité.` : "";
  /** What went on these accounts from one day to another: `trialBalance` counts from the start of the year. */
  const moved = (from: string, until: string, test: (account: string) => boolean) => sum(trialBalance(from, until).filter((r) => test(r.account)), (r) => r.debit - r.credit);
  /** When no period was said: the year before too, the new one may have just begun. */
  const lastYear = (figure: (from: string, until: string) => number) => {
    const y = String(Number(today.slice(0, 4)) - 1);
    const amount = question.period || `${y}-12-31` < s.startedOn! ? 0 : figure(`${y}-01-01`, `${y}-12-31`);
    return amount ? [{ label: `En ${y}`, amount }] : undefined;
  };

  if (/\b(benefices?|resultat|gagne|pertes?|rentable)\b/.test(q.plain) && !q.rest("benefice resultat net gagne argent perte rentable exercice comptable societe entreprise fait").length) {
    syncLedger();
    const result = -moved(p.from, to, (a) => /^[67]/.test(a));
    const closed = closedYears().some((y) => y.year === p.from.slice(0, 4));
    return [{
      id: "ledger.result", score: 0.95, title: result ? `${result < 0 ? "Perte" : "Bénéfice"} ${p.label} : ${dt(Math.abs(result))}` : `Rien en comptabilité ${during(p)} pour l'instant`, tone: result < 0 ? "warn" : undefined, url: "/ledger/statements",
      detail: !result ? partial.trim() || undefined : `${closed ? "Exercice clôturé." : "Provisoire : le stock, les amortissements et l'impôt de fin d'année peuvent encore le changer."}${partial}`,
      items: lastYear((from, until) => -moved(from, until, (a) => /^[67]/.test(a))),
    }];
  }

  // "j'ai payé", "je paie": a verb here, and wages elsewhere
  const verb = /\b(j'ai|je|on( a)?|nous avons|nous) (deja )?(paye|paie|paies)\b/;
  const spends = verb.test(q.plain) || /\b(depense[res]*|depensons|payee?s?|coutee?|coute|consomme|charges?|frais)\b/.test(q.plain);
  if (!many || !spends) return [];
  const own = asked({ ...question, plain: q.plain.replace(verb, " ") });
  const words = own.rest(SPENT);
  const named = words.length ? whichExpense(own) : null;
  if (words.length && !named) return [];
  const [code, label] = named ?? ["6", "toutes dépenses confondues"];
  const account = currentAccount(s, code);
  syncLedger();
  const test = (a: string) => a.startsWith(account);
  const amount = moved(p.from, to, test);
  const others = EXPENSES.filter((e) => e.account === code);
  return [{
    id: "ledger.spent", score: 0.9, title: amount ? `Vous avez dépensé ${dt(amount)} ${named ? `en « ${label} »` : label} ${during(p)}` : `Aucune dépense${named ? ` en « ${label} »` : ""} ${during(p)}`,
    detail: `D'après la comptabilité, hors TVA récupérable.${others.length > 1 ? ` Ce compte réunit : ${others.map((e) => e.label).join(" ; ")}.` : ""}${partial}`,
    items: lastYear((from, until) => moved(from, until, test)),
    url: named && accountLabels().has(account) ? `/ledger/accounts/${account}?from=${p.from}&to=${p.to}` : "/ledger/accounts",
  }];
}

/** The account of an expense, from the usual words for it, and the name of that account. */
function whichExpense(q: ReturnType<typeof asked>): [string, string] | null {
  if (q.has("salaire", "employe")) return ["64", "Salaires et charges du personnel"];
  const said = [q.plain, ...EXPENSE_WORDS.filter((w) => q.has(w))].join(" ");
  const e = EXPENSES.find((x) => x.match?.test(said));
  return e ? [e.account, accountLabels().get(e.account) ?? e.label] : null;
}
/** First words of their groups in `SAME_WORDS`: "dhaw" is said for "steg". */
const EXPENSE_WORDS = ["steg", "sonede", "loyer", "telephone", "carburant", "assurance", "restaurant"];

/* ───────────────────────────── story ───────────────────────────── */

const KEYS: Record<StorySubject, string[]> = { sales: ["sales"], purchases: ["purchases"], payments: ["payment", "paid", "rejected"] };

/** The entries of a document, with those a later change has reversed. */
export function ledgerStory(module: StorySubject, id: number): StoryPart | null {
  const s = ledgerSettings();
  if (!s.startedOn) return null;
  const out: StoryPart = { events: [], state: [], next: [], entries: [] };
  if (module !== "payments") {
    const doc = raw().get<{ type: string; status: string }>(`select type, status from ${module === "sales" ? "sales" : "purchase"}_documents where id = ?`, id);
    if (doc?.type !== "invoice" && doc?.type !== "credit_note") return null;
    if (doc.status === "draft") return { ...out, next: [{ text: "Son écriture comptable se fera toute seule à la validation.", article: "ecritures" }] };
  }
  syncLedger();
  const found = KEYS[module].flatMap((k) => raw().all<{ id: number; date: string; label: string; number: string | null; review: string | null }>(
    "select id, date, label, number, review from ledger_entries where source_key = ? or source_key glob ?", `${k}:${id}`, `${k}:${id}#*`)).sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
  if (!found.length) {
    const day = raw().get<{ date: string; off: number }>(`select date, status = 'cancelled' as off from ${{ sales: "sales_documents", purchases: "purchase_documents", payments: "payments" }[module]} where id = ?`, id);
    if (day && !day.off && day.date < s.startedOn) out.state.push({ text: `Il date d'avant le départ de la comptabilité (${frDate(s.startedOn)}) : il est compté dans les soldes de départ.` });
    return out;
  }
  const labels = accountLabels();
  const url = (entry: number) => `/ledger/entries?entry=${entry}`;
  out.entries = found.map((e) => ({
    id: e.id, date: e.date, label: e.label, url: url(e.id),
    lines: raw().all<{ account: string; debit: number; credit: number }>("select account, debit, credit from ledger_lines where entry_id = ? order by position", e.id).map((l) => ({ ...l, label: labels.get(l.account) ?? l.account })),
  }));
  // validated ones have their number for good
  out.state.push(found.every((e) => e.number)
    ? { text: "Son mois est validé en comptabilité : ses écritures ne changent plus. Une correction en ferait de nouvelles, sur le premier mois ouvert.", tone: "ok" }
    : { text: "Ses écritures sont faites. Elles suivent le document tant que le mois n'est pas validé en comptabilité." });
  const review = found.find((e) => e.review);
  if (review) out.next.push({ text: `À confirmer en comptabilité : ${review.review}`, url: url(review.id), article: "ecritures" });
  return out;
}
