import { sql } from "drizzle-orm";
import { backMonths, changeOf, daysBetween, formatAmount, formatRate, lastMonths, movers, roundHalfUp, shiftDate, signedAmount, type RadarFigure, type RadarRange, type RadarSettings } from "@app/shared";
import { db } from "../../db/client";
import { raw } from "../../db/raw";
import { ChainQuota, keptQuantity, openQuantitySql } from "../../lib/chain";
import { unitCosts } from "../products/service";

export const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;
const add = <T>(rows: T[], of: (r: T) => number) => rows.reduce((n, r) => n + of(r), 0);
const BILLED = "d.type in ('invoice', 'credit_note') and d.status = 'validated'";
const signed = (col: string) => `sum(case when d.type = 'credit_note' then -${col} else ${col} end)`;
// a credit note without goods coming back (price correction) lowers the amount, not the quantity
const QUANTITY = `sum(case when d.type = 'invoice' then l.quantity when json_extract(d.ext, '$.stock.restock') is 0 and json_extract(d.ext, '$.stock.kept') is not 1 then 0 else -l.quantity end)`;
export const invoicesOf = (customerId: number) => `/sales/t/factures?tag=customer:${customerId}`;

/** Invoices less credit notes, HT, each on its own date. */
export const turnover = (from: string, to: string) =>
  raw().get<{ net: number }>(`select coalesce(${signed("d.net")}, 0) as net from sales_documents d where ${BILLED} and d.date between ? and ?`, from, to)!.net;

interface SoldLine { key: string; variantId: number | null; label: string; quantity: number; net: number }
/** What was sold, by article; free lines by their text. */
export const sold = (from: string, to: string) =>
  raw().all<SoldLine>(
    `select coalesce(l.variant_id, l.description) as key, l.variant_id as variantId, max(l.description) as label, ${QUANTITY} as quantity, ${signed("l.net")} as net
     from sales_document_lines l join sales_documents d on d.id = l.document_id
     where ${BILLED} and d.date between ? and ? group by 1`, from, to);

/** Margin at today's costs, on the articles whose cost is known. */
export function margin(lines: SoldLine[]) {
  const costs = unitCosts(lines.flatMap((l) => l.variantId ?? []));
  const known = lines.flatMap((l) => {
    const c = l.variantId == null ? undefined : costs.get(l.variantId);
    return c ? [{ ...l, margin: l.net - roundHalfUp((c.cost * l.quantity) / 1000) }] : [];
  });
  const [net, total] = [add(known, (l) => l.net), add(known, (l) => l.margin)];
  return { known, net, total, bp: net > 0 ? Math.round((total * 10_000) / net) : null, missing: add(lines, (l) => l.net) - net };
}

/** Something was made from the document `d`. */
const ANSWERED = `exists (select 1 from sales_document_links k join sales_documents t on t.id = k.target_id where k.source_id = d.id and t.status <> 'cancelled')`;

/** Quotes that still wait for an answer: nothing was made from them, and they have not expired. */
export const openQuotes = (today: string) =>
  raw().all<{ id: number; number: string; name: string; date: string; dueDate: string | null; amount: number }>(
    `select d.id, d.number, c.name, d.date, d.due_date as dueDate, d.net as amount from sales_documents d join customers c on c.id = d.customer_id
     where d.type = 'quote' and d.status = 'validated' and case when d.due_date is null then d.date >= ? else d.due_date >= ? end and not ${ANSWERED}
     order by d.net desc, d.id`, shiftDate(today, -90), today);

/** Validated orders with something left to deliver, and what that rest is worth HT. */
export const openOrders = () =>
  db.all<{ id: number; number: string; name: string; dueDate: string | null; amount: number }>(sql`
    select id, number, name, dueDate, cast(round(sum(net * open * 1.0 / quantity)) as integer) as amount from (
      select d.id, d.number, c.name, d.due_date as dueDate, l.net, l.quantity, ${openQuantitySql("sales")} as open
      from sales_document_lines l join sales_documents d on d.id = l.document_id join customers c on c.id = d.customer_id
      where d.type = 'order' and d.status = 'validated' and d.closed_at is null and l.quantity > 0
    ) where open > 0 group by id order by amount desc`);

/** Delivery notes dated before that day with something left to invoice, and what that rest is worth. */
export function uninvoicedDeliveries(before: string): { id: number; number: string; name: string; amount: number }[] {
  const lines = raw().all<{ line: number; quantity: number; total: number; id: number; number: string; name: string }>(
    `select l.id as line, l.quantity, l.total, d.id, d.number, c.name
     from sales_document_lines l join sales_documents d on d.id = l.document_id join customers c on c.id = d.customer_id
     where d.type = 'delivery' and d.status = 'validated' and d.date < ? and l.quantity > 0
       and l.quantity > (select coalesce(sum(i.quantity - ${keptQuantity("sales", "i.id")}), 0) from sales_document_lines i join sales_documents di on di.id = i.document_id
         where i.source_line_id = l.id and di.type = 'invoice' and di.status = 'validated')
     order by d.date, d.id, l.position`, before);
  // the order may have been invoiced without going through the BL
  const quota = new ChainQuota(db, "sales", "invoice", { validatedOnly: true });
  const out = new Map<number, { id: number; number: string; name: string; amount: number }>();
  for (const l of lines) {
    const left = quota.takeUpTo(l.line, l.quantity);
    if (!left) continue;
    const doc = out.get(l.id) ?? { id: l.id, number: l.number, name: l.name, amount: 0 };
    doc.amount += roundHalfUp((l.total * left) / l.quantity);
    out.set(l.id, doc);
  }
  return [...out.values()].sort((a, b) => b.amount - a.amount);
}

export interface SalesRights { invoices: boolean; deliveries: boolean; quotes: boolean; orders: boolean; costs: boolean }

export function salesFigures(may: SalesRights, userId: number, today: string, s: RadarSettings, range: RadarRange): RadarFigure[] {
  const figures: RadarFigure[] = [];
  const { from, to, before } = range;
  const period = `&tag=from:${from}`;

  if (may.invoices) {
    const [now, past] = [turnover(from, to), turnover(before.from, before.to)];
    const change = changeOf(now, past);
    const customers = raw().all<{ key: number; label: string; now: number; before: number }>(
      `select c.id as key, c.name as label, ${signed("case when d.date >= ? then d.net else 0 end")} as now, ${signed("case when d.date <= ? then d.net else 0 end")} as before
       from sales_documents d join customers c on c.id = d.customer_id
       where ${BILLED} and (d.date between ? and ? or d.date between ? and ?) group by c.id`, from, from, before.to, before.to, from, to, before.from, before.to)
      .map((c) => ({ ...c, url: invoicesOf(c.key) }));
    const [lines, linesBefore] = [sold(from, to), sold(before.from, before.to)];
    const articles = new Map(linesBefore.map((l) => [l.key, { key: l.key, label: l.label, now: 0, before: l.net }]));
    for (const l of lines) articles.set(l.key, { key: l.key, label: l.label, now: l.net, before: articles.get(l.key)?.before ?? 0 });
    const trend = lastMonths(raw().all<{ month: string; value: number }>(`select substr(d.date, 1, 7) as month, ${signed("d.net")} as value from sales_documents d where ${BILLED} and d.date between ? and ? group by 1`, backMonths(`${today.slice(0, 7)}-01`, 11), today), today);
    // the customer who weighs most in the same direction
    const main = movers(customers, customers.length).find((c) => Math.sign(c.amount) === Math.sign(now - past));
    figures.push({
      id: "sales.turnover", area: "sales", label: "Ventes HT", value: now, unit: "amount", previous: past, better: "up", url: `/sales/t/factures?${period.slice(1)}`,
      trend,
      drivers: [
        ...(past > 0 ? [
          { title: "Clients qui font la différence", signed: true, items: movers(customers) },
          { title: "Articles qui font la différence", signed: true, items: movers([...articles.values()]) },
        ] : []),
        { title: "Meilleures ventes de la période", items: [...lines].sort((a, b) => b.net - a.net).filter((l) => l.net > 0).slice(0, 5).map((l) => ({ label: l.label, amount: l.net })) },
      ],
      insight: change ? {
        text: `Ventes en ${change > 0 ? "hausse" : "baisse"} de ${formatRate(Math.abs(change))}, soit ${signedAmount(now - past)} DT${main ? `. Plus forte ${change > 0 ? "hausse" : "baisse"} : ${main.label} (${signedAmount(main.amount)})` : ""}.`,
        impact: Math.abs(now - past), tone: change > 0 ? "good" : "bad",
      } : undefined,
    });

    // the pace of the last 90 days for what is left of the month: its first days alone say nothing
    const soFar = turnover(`${today.slice(0, 7)}-01`, today);
    const monthEnd = shiftDate(backMonths(`${today.slice(0, 7)}-01`, -1), -1);
    const expected = soFar + Math.max(0, Math.round((turnover(shiftDate(today, -90), shiftDate(today, -1)) / 90) * daysBetween(today, monthEnd)));
    const goal = s.monthlyGoal;
    figures.push(goal
      ? { id: "sales.goal", area: "sales", label: "Objectif du mois", value: Math.round((soFar * 10_000) / goal), unit: "rate", progress: { done: Math.round((soFar * 10_000) / goal), expected: Math.round((expected * 10_000) / goal) }, trend, note: `${formatAmount(soFar)} sur ${formatAmount(goal)} DT, ${formatAmount(expected)} prévus en fin de mois`, url: "/sales/t/factures?tag=date:month" }
      : { id: "sales.goal", area: "sales", label: "Ventes HT prévues en fin de mois", value: expected, unit: "amount", trend, note: `${formatAmount(soFar)} déjà facturés, le reste au rythme des 90 derniers jours`, url: "/sales/t/factures?tag=date:month" });

    if (may.costs) {
      const [m, p] = [margin(lines), margin(linesBefore)];
      if (m.bp != null) {
        const diff = m.total - p.total;
        const against = past > 0 && Math.sign(diff) !== Math.sign(now - past);
        figures.push({
          id: "sales.margin", area: "sales", label: "Marge estimée", value: m.total, unit: "amount", previous: p.bp == null ? undefined : p.total, better: "up",
          note: `${m.bp < 0 ? "−" : ""}${formatRate(Math.abs(m.bp))} des ventes, aux coûts actuels${m.missing > 0 ? ` ; ${formatAmount(m.missing)} DT de ventes sans coût connu` : ""}`,
          drivers: [
            { title: "Articles qui rapportent le plus", items: [...m.known].sort((a, b) => b.margin - a.margin).slice(0, 5).filter((l) => l.margin > 0).map((l) => ({ label: l.label, amount: l.margin })) },
            { title: "Articles vendus sous leur coût", signed: true, items: [...m.known].sort((a, b) => a.margin - b.margin).slice(0, 5).filter((l) => l.margin < 0).map((l) => ({ label: l.label, amount: l.margin })) },
          ],
          // said only when it does not simply follow the sales, which come first
          insight: p.bp != null && diff && against ? { text: diff < 0 ? `La marge recule de ${formatAmount(-diff)} DT alors que les ventes montent : regardez vos prix et vos remises.` : `La marge gagne ${formatAmount(diff)} DT malgré des ventes en baisse.`, impact: Math.abs(diff) + Math.abs(now - past), tone: diff < 0 ? "bad" : "good" } : undefined,
        });
      }
    }
  }

  if (may.quotes) {
    const open = openQuotes(today);
    const amount = add(open, (q) => q.amount);
    // those of the last 90 days, less the last week: too recent to be answered
    const r = raw().get<{ n: number; won: number }>(`select count(*) as n, coalesce(sum(${ANSWERED}), 0) as won from sales_documents d where d.type = 'quote' and d.status = 'validated' and d.date between ? and ?`, shiftDate(today, -97), shiftDate(today, -7))!;
    figures.push({
      id: "sales.quotes", area: "sales", label: "Devis en attente, HT", value: amount, unit: "amount", url: "/sales/t/devis",
      note: `${plural(open.length, "devis", "devis")}${r.n ? ` ; ${formatRate(Math.round((r.won * 10_000) / r.n))} acceptés sur 90 jours` : ""}`,
      drivers: [{ title: "Les plus gros", items: open.slice(0, 5).map((q) => ({ label: `${q.name} · ${q.number}`, amount: q.amount, url: `/sales/${q.id}` })) }],
      insight: open.length ? { text: `${formatAmount(amount)} DT de devis attendent une réponse.`, impact: amount, tone: "info" } : undefined,
    });
  }

  if (may.orders) {
    const open = openOrders();
    const late = open.filter((o) => o.dueDate && o.dueDate < today);
    figures.push({
      id: "sales.orders", area: "sales", label: "Commandes à livrer, HT", value: add(open, (o) => o.amount), unit: "amount", url: "/sales/t/commandes",
      note: `${plural(open.length, "commande", "commandes")}${late.length ? `, dont ${late.length} en retard` : ""}`,
      drivers: [{ title: "Les plus grosses", items: open.slice(0, 5).map((o) => ({ label: `${o.name} · ${o.number}`, amount: o.amount, url: `/sales/${o.id}` })) }],
    });
    // orders, not invoices: these are often made by someone else than the seller
    const mine = (a: string, b: string) => raw().get<{ net: number; n: number }>(`select coalesce(sum(net), 0) as net, count(*) as n from sales_documents where type = 'order' and status = 'validated' and created_by = ? and date between ? and ?`, userId, a, b)!;
    const [m, p] = [mine(from, to), mine(before.from, before.to)];
    if (m.n || p.n) figures.push({ id: "sales.mine", area: "sales", label: "Mes commandes HT", value: m.net, unit: "amount", previous: p.net, better: "up", note: `${plural(m.n, "commande créée", "commandes créées")} par vous`, url: `/sales/t/commandes?tag=user:me${period}` });
  }
  return figures;
}

/** Regular customers who have been silent for twice their usual delay, and more than a month. */
export const silentCustomers = (today: string) =>
  raw().all<{ id: number; name: string; first: string; last: string; days: number; amount: number }>(
    `select c.id, c.name, min(case when d.type = 'invoice' then d.date end) as first, max(case when d.type = 'invoice' then d.date end) as last,
       count(distinct case when d.type = 'invoice' then d.date end) as days, ${signed("d.net")} as amount
     from sales_documents d join customers c on c.id = d.customer_id
     where ${BILLED} and c.is_active = 1 and d.date between ? and ? group by c.id having days >= 3`, shiftDate(today, -365), today)
    .filter((c) => daysBetween(c.last, today) > Math.max(30, (2 * daysBetween(c.first, c.last)) / (c.days - 1)))
    .sort((a, b) => b.amount - a.amount);
