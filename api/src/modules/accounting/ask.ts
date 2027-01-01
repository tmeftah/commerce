import { monthlyDeadline, periodLabel, shiftPeriod, upcomingObligations, type AskFact, type DeclarationMonth, type Question, type StoryPart, type StorySubject } from "@app/shared";
import { db } from "../../db/client";
import { raw } from "../../db/raw";
import { asked, dt } from "../../lib/ask";
import { frDate } from "../../lib/http";
import { DEDUCTED_ON } from "../purchases/service";
import { monthsToFollow } from "./radar";
import { declarationMonths, declarationRow, taxSettings } from "./service";
import { tejMonth } from "./tej";

const url = (period: string) => `/accounting/declarations/${period}`;
const month = (period: string) => declarationMonths([period])[0];
/** "de décembre 2026", "d'avril 2026". */
const of = (period: string) => `${/^[ao]/.test(periodLabel(period)) ? "d'" : "de "}${periodLabel(period)}`;

const filing = (m: DeclarationMonth) =>
  m.state === "filed" ? `Déclaration déposée${m.filedOn ? ` le ${frDate(m.filedOn)}` : ""}.`
  : m.state === "late" ? `Déclaration en retard : elle était à déposer avant le ${frDate(m.deadline)}.`
  : m.state === "running" ? `Provisoire, le mois n'est pas fini. À déposer avant le ${frDate(m.deadline)}.`
  : `À déposer avant le ${frDate(m.deadline)}.`;
const caseOf = (m: DeclarationMonth) => (m.state === "late" ? { tone: "warn" as const, case: "declaration-en-retard" } : {});

/* ───────────────────────────── questions ───────────────────────────── */

export function accountingFacts(today: string, question: Question): AskFact[] {
  const q = asked(question);
  const s = q.plain;
  if (q.how) return [];
  const now = today.slice(0, 7);
  const asks = question.period && { from: question.period.from.slice(0, 7), to: question.period.to.slice(0, 7) };
  /** The month over that waits for its declaration, else the running one. */
  const current = () => {
    const last = month(shiftPeriod(now, -1));
    return last.state !== "filed" && (last.total || last.vatCredit) ? last : month(now);
  };

  if (q.has("tva") && (asks || /\b(combien|payer|paye|paie|credit|montant|dois|doit)\b|\b9?[gk]?ad+ech\b|قداش/.test(s)) && !q.rest("tva payer paye paie credit montant impot etat reverser declaration devoir").length) {
    if (asks && asks.from > now) return [];
    if (asks && asks.from !== asks.to) {
      const all = declarationMonths(Array.from({ length: 12 }, (_, i) => shiftPeriod(asks.from, i)).filter((p) => p <= now));
      const due = all.filter((m) => m.vatDue);
      return [{ id: "accounting.vat", score: 0.95, title: `TVA à payer en ${asks.from.slice(0, 4)} : ${dt(due.reduce((n, m) => n + m.vatDue, 0))}`, detail: "Somme des déclarations de l'année, y compris celles qui restent à déposer.", items: due.slice(-5).reverse().map((m) => ({ label: periodLabel(m.period), amount: m.vatDue, url: url(m.period) })), url: `/accounting/declarations` }];
    }
    const m = asks ? month(asks.from) : current();
    return [{
      id: "accounting.vat", score: 0.95, detail: filing(m), url: url(m.period), ...caseOf(m),
      title: m.vatDue ? `TVA à payer pour ${periodLabel(m.period)} : ${dt(m.vatDue)}` : m.vatCredit ? `Pas de TVA à payer pour ${periodLabel(m.period)} : vous avez un crédit de ${dt(m.vatCredit)}` : `Pas de TVA à payer pour ${periodLabel(m.period)}`,
    }];
  }

  if (/\becheances?\b/.test(s) && /\b(prochaines?|fiscales?|impots?|declarations?|etat)\b/.test(s) && !q.rest("echeance prochain prochaine fiscal fiscale impot declaration deposer etat taxe tva").length) {
    const { filer } = taxSettings();
    const list = upcomingObligations(today, filer).map((o) => {
      if (o.id !== "monthly") return { ...o, url: o.id === "tej" ? "/accounting/tej" : "/accounting/obligations" };
      // the month of this deadline may be filed already: the next one is what comes
      const period = shiftPeriod(o.date.slice(0, 7), -1);
      const next = declarationRow(period)?.status === "filed" ? shiftPeriod(period, 1) : period;
      return { ...o, title: `Déclaration mensuelle ${of(next)}`, date: monthlyDeadline(next, filer), url: url(next) };
    }).sort((a, b) => a.date.localeCompare(b.date));
    const late = declarationMonths(monthsToFollow(today)).filter((m) => m.state === "late");
    return [{
      id: "accounting.next", score: 0.95, title: `Prochaine échéance fiscale : ${list[0].title}, le ${frDate(list[0].date)}`, url: "/accounting/obligations",
      detail: late.length ? `En retard : ${late.map((m) => periodLabel(m.period)).reverse().join(", ")}.` : undefined, tone: late.length ? "warn" : undefined, case: late.length ? "declaration-en-retard" : undefined,
      items: list.slice(0, 4).map((o) => ({ label: o.title, note: frDate(o.date), url: o.url })),
    }];
  }

  if (/\bdeclarations?\b/.test(s) && /\b(deposees?|faites?|envoyees?|declarees?|retard)\b/.test(s) && (asks || /\?|\b(quelles?|derniere|est-elle|ai-je)\b/.test(s)) && !q.rest("declaration depose deposee faite envoyee declaree retard tva mensuelle impot").length) {
    if (asks && (asks.from !== asks.to || asks.from > now)) return [];
    const m = month(asks?.from ?? shiftPeriod(now, -1));
    const title = { filed: `La déclaration ${of(m.period)} est déposée`, late: `La déclaration ${of(m.period)} est en retard`, due: `La déclaration ${of(m.period)} n'est pas encore déposée`, running: `La déclaration ${of(m.period)} n'est pas encore à déposer` }[m.state];
    return [{ id: "accounting.filed", score: 0.95, title, detail: `${filing(m)}${m.reference ? ` Référence : ${m.reference}.` : ""} ${m.state === "filed" ? "Total déclaré" : "Total calculé"} : ${dt(m.total)}.`, url: url(m.period), tone: m.state === "filed" ? "ok" : undefined, ...caseOf(m) }];
  }
  return [];
}

/* ───────────────────────────── story ───────────────────────────── */

/** The declaration a document or a withholding belongs to. */
export function accountingStory(today: string, module: StorySubject, id: number): StoryPart | null {
  const out: StoryPart = { events: [], state: [], next: [] };
  if (module === "payments") {
    const p = raw().get<{ date: string; withholding: number }>("select date, withholding from payments where id = ? and withholding > 0 and party_kind = 'supplier' and status = 'validated'", id);
    if (!p) return null;
    const m = month(p.date.slice(0, 7));
    const tej = tejMonth(m.period);
    const row = tej.rows.find((r) => r.paymentId === id);
    if (!row) return null; // bounced: nothing was withheld
    filed(out, m, today);
    out.state.push({ text: m.state === "filed" ? `La retenue de ${dt(p.withholding)} est dans la déclaration ${of(m.period)}, déposée.` : `La retenue de ${dt(p.withholding)} est à reverser avec la déclaration ${of(m.period)}.`, tone: m.state === "filed" ? "ok" : undefined, url: url(m.period) });
    const file = `/accounting/tej?period=${m.period}`;
    if (row.state === "declared") out.state.push({ text: "Son certificat est déposé sur TEJ.", tone: "ok", url: file });
    else {
      out.state.push({ text: row.state === "prepared" ? "Son certificat est dans le fichier TEJ préparé, pas encore accepté." : row.state === "changed" ? "Son certificat a changé depuis le dépôt sur TEJ." : "Son certificat n'est pas encore déposé sur TEJ.", url: file });
      out.events.push({ date: tej.deadline, text: "Certificat de retenue à déposer sur TEJ", expected: tej.deadline >= today, tone: tej.deadline < today ? "warn" : undefined, url: file });
      out.next.push({ text: row.state === "incomplete" ? `Son certificat est incomplet${row.issues[0] ? ` : ${row.issues[0].message[0].toLowerCase()}${row.issues[0].message.slice(1)}` : ""}. Complétez la fiche du fournisseur ou le règlement.` : `Déposez le fichier TEJ avant le ${frDate(tej.deadline)}.`, url: file, article: "fichier-tej" });
    }
    return out;
  }

  const sale = module === "sales";
  const d = raw().get<{ type: string; status: string; day: string; tax: number }>(
    sale ? "select type, status, date as day, tax from sales_documents where id = ?" : `select d.type, d.status, ${DEDUCTED_ON} as day, d.tax from purchase_documents d where d.id = ?`, id);
  if (!d?.tax || d.status === "cancelled" || (d.type !== "invoice" && d.type !== "credit_note")) return null;
  const m = month(d.day.slice(0, 7));
  const what = d.type === "invoice" ? (sale ? "Sa TVA" : "Sa TVA déductible") : "La TVA de cet avoir";
  if (d.status === "draft") {
    if (m.state !== "filed") out.next.push({ text: `Une fois ${d.type === "invoice" ? "validée" : "validé"}, ${what[0].toLowerCase()}${what.slice(1)} comptera dans la déclaration ${of(m.period)}.`, article: "declaration-mensuelle" });
    return out;
  }
  filed(out, m, today);
  out.state.push({ text: `${what}${sale ? ` (${dt(d.tax)})` : ""} compte dans la déclaration ${of(m.period)}, ${m.state === "filed" ? `déposée${m.filedOn ? ` le ${frDate(m.filedOn)}` : ""}` : m.state === "late" ? "en retard" : `à déposer avant le ${frDate(m.deadline)}`}.`, tone: m.state === "filed" ? "ok" : m.state === "late" ? "warn" : undefined, url: url(m.period) });
  if (m.state === "late") out.next.push({ text: `Déposez la déclaration ${of(m.period)} au plus vite : la pénalité augmente chaque mois.`, url: url(m.period), case: "declaration-en-retard", article: "declaration-mensuelle" });
  return out;
}

function filed(out: StoryPart, m: DeclarationMonth, today: string) {
  if (m.state === "filed") {
    if (m.filedOn) out.events.push({ date: m.filedOn, text: `Déclaration ${of(m.period)} déposée`, tone: "ok", url: url(m.period) });
  } else out.events.push({ date: m.deadline, text: `Déclaration ${of(m.period)} à déposer`, expected: m.deadline >= today, tone: m.deadline < today ? "warn" : undefined, url: url(m.period) });
}
