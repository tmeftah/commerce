import { asc, eq } from "drizzle-orm";
import { formatAmount, periodEnd, periodLabel, shiftDate, shiftPeriod, upcomingObligations, type RadarFlow, type RadarPart, type RadarSettings, type RadarSignal } from "@app/shared";
import { db } from "../../db/client";
import { raw } from "../../db/raw";
import { frDate } from "../../lib/http";
import { taxDeclarations } from "./schema";
import { DEDUCTED_ON } from "../purchases/service";
import { loadDeclaration, taxSettings } from "./service";
import { tejMonth } from "./tej";

/** Reported from the declaration and the TEJ file themselves. */
const REPORTED = ["monthly", "tej"];

const active = (period: string) =>
  !!raw().get(
    `select 1 from sales_documents where type in ('invoice', 'credit_note') and status = 'validated' and date between ? and ?
     union all select 1 from purchase_documents d where type in ('invoice', 'credit_note') and status = 'validated' and ${DEDUCTED_ON} between ? and ?
     union all select 1 from payments where withholding > 0 and status = 'validated' and date between ? and ? limit 1`, ...[1, 2, 3].flatMap(() => [`${period}-01`, periodEnd(period)]));

/**
 * The months that are over, latest first: all of them since the first declaration filed here, else the last
 * two (what came before was declared elsewhere).
 */
export function monthsToFollow(today: string): string[] {
  const filed = db.select({ period: taxDeclarations.period }).from(taxDeclarations).where(eq(taxDeclarations.status, "filed")).orderBy(asc(taxDeclarations.period)).all().map((r) => r.period);
  const last = shiftPeriod(today.slice(0, 7), -1);
  const first = filed[0] ?? shiftPeriod(last, -1);
  const out: string[] = [];
  for (let p = last; p >= first && out.length < 24; p = shiftPeriod(p, -1)) if (p === last || filed.length || active(p)) out.push(p);
  return out;
}

export function accountingRadar(today: string, s: RadarSettings): RadarPart {
  const signals: RadarSignal[] = [];
  const flows: RadarFlow[] = [];
  const soon = shiftDate(today, s.aheadDays);
  const thisMonth = today.slice(0, 7);
  const months = monthsToFollow(today);
  const declarations = months.map((p) => loadDeclaration(p, db, { checks: false }));

  const open = declarations.filter((d) => d.status !== "filed");
  /** Reopened after it was paid: only the difference is left. */
  const toPay = (d: (typeof open)[number]) => d.earlier?.left ?? d.declaration.total;
  for (const d of open) flows.push({ date: d.deadline, direction: "out", amount: toPay(d) });
  // several late months are one and the same job: one line, the oldest first
  const overdue = open.filter((d) => d.deadline < today).reverse();
  if (overdue.length > 1) {
    const penalty = overdue.reduce((n, d) => n + d.penalty, 0);
    signals.push({
      id: "accounting.declaration.late", area: "tax", level: "act", amount: overdue.reduce((n, d) => n + toPay(d), 0), due: overdue[0].deadline, url: `/accounting/declarations/${overdue[0].period}`,
      title: `${overdue.length} déclarations mensuelles en retard`, detail: `${penalty > 0 ? `Pénalités estimées à ce jour : ${formatAmount(penalty)} DT. ` : ""}Commencez par la plus ancienne : le crédit de TVA passe d'un mois à l'autre.`,
      items: overdue.map((d) => ({ label: periodLabel(d.period), amount: toPay(d), url: `/accounting/declarations/${d.period}` })),
    });
  }
  for (const d of open) {
    const late = d.deadline < today;
    if (late && overdue.length > 1) continue;
    const checks = loadDeclaration(d.period).checks.filter((c) => c.level !== "info").length;
    signals.push({
      id: `accounting.declaration.${d.period}`, area: "tax", level: late || d.deadline <= soon ? "act" : "watch", amount: toPay(d), due: d.deadline, url: `/accounting/declarations/${d.period}`,
      title: d.earlier ? `Déclaration de ${periodLabel(d.period)} rouverte, à déposer de nouveau` : late ? `Déclaration de ${periodLabel(d.period)} en retard` : `Déclaration de ${periodLabel(d.period)} à déposer`,
      detail: [d.earlier && `Déjà déposée le ${frDate(d.earlier.filedOn)} pour ${formatAmount(d.earlier.total)} DT.`, late && d.penalty > 0 && `Pénalité estimée à ce jour : ${formatAmount(d.penalty)} DT.`, checks ? `${checks} ${checks > 1 ? "points" : "point"} à vérifier avant le dépôt.` : "Aucun point à vérifier."].filter(Boolean).join(" "),
    });
  }
  if (!open.length) signals.push({ id: "accounting.declaration", area: "tax", level: "ok", title: `Déclarations déposées jusqu'à ${periodLabel(months[0])}`, url: "/accounting/declarations" });
  const drifted = declarations.filter((d) => d.drift.length);
  if (drifted.length) {
    signals.push({ id: "accounting.drift", area: "tax", level: "watch", title: `${drifted.length} ${drifted.length > 1 ? "mois déclarés ont changé" : "mois déclaré a changé"} depuis le dépôt`, detail: "Voyez avec votre expert-comptable s'il faut une déclaration rectificative.", url: `/accounting/declarations/${drifted[0].period}`, items: drifted.slice(0, 5).map((d) => ({ label: periodLabel(d.period), url: `/accounting/declarations/${d.period}` })) });
  }

  // one line for all the months: several late ones are one and the same job
  const tej = months.flatMap((period) => {
    const m = tejMonth(period);
    const incomplete = m.rows.filter((r) => r.state === "incomplete").length;
    if (!m.next && !m.pending && !incomplete) return [];
    return [{ period, deadline: m.deadline, pending: m.pending, incomplete, waiting: m.rows.filter((r) => r.state !== "declared").length + m.cancelled.length }];
  }).reverse();
  if (tej.length) {
    const total = (of: (m: (typeof tej)[number]) => number) => tej.reduce((n, m) => n + of(m), 0);
    const [waiting, incomplete, { deadline }] = [total((m) => m.waiting), total((m) => m.incomplete), tej[0]];
    const url = (period: string) => `/accounting/tej?period=${period}`;
    signals.push({
      id: "accounting.tej", area: "tax", level: deadline <= soon ? "act" : "watch", due: deadline, url: url(tej[0].period),
      title: `${waiting} ${waiting > 1 ? "certificats" : "certificat"} de retenue à déposer sur TEJ`,
      detail: [tej.some((m) => m.pending) && "Un fichier est prêt : envoyez-le, puis indiquez s'il a été accepté.", incomplete && `${incomplete} ${incomplete > 1 ? "sont incomplets" : "est incomplet"} : complétez la fiche du fournisseur ou le règlement.`].filter(Boolean).join(" ") || "Tous sont complets : le fichier peut être préparé.",
      items: tej.length > 1 ? tej.map((m) => ({ label: `${periodLabel(m.period)} : ${m.waiting}`, url: url(m.period) })) : undefined,
    });
  } else signals.push({ id: "accounting.tej", area: "tax", level: "ok", title: "Certificats de retenue déposés sur TEJ", url: "/accounting/tej" });

  const others = upcomingObligations(today, taxSettings().filer).filter((o) => !REPORTED.includes(o.id));
  for (const o of others.filter((x) => x.date <= soon)) {
    signals.push({ id: `accounting.obligation.${o.id}`, area: "tax", level: "watch", due: o.date, title: o.title, detail: `${o.to}. ${o.content}`, url: "/accounting/obligations" });
  }

  const running = loadDeclaration(thisMonth, db, { checks: false });
  flows.push({ date: running.deadline, direction: "out", amount: running.declaration.total });
  const { due, credit } = running.declaration.vat;
  return {
    signals, flows,
    figures: [{ id: "accounting.vat", area: "tax", label: due || !credit ? "TVA à payer, mois en cours" : "Crédit de TVA, mois en cours", value: due || credit, unit: "amount", note: "Provisoire", url: `/accounting/declarations/${thisMonth}` }],
  };
}
