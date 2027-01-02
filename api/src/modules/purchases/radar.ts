import { sql } from "drizzle-orm";
import { backMonths, lastMonths, movers, shiftDate, type RadarFigure, type RadarPart, type RadarRange, type RadarSettings } from "@app/shared";
import { db } from "../../db/client";
import { raw } from "../../db/raw";
import { openQuantitySql, uninvoicedGoods } from "../../lib/chain";
import { suppliers } from "../products/schema";

const add = <T>(rows: T[], of: (r: T) => number) => rows.reduce((n, r) => n + of(r), 0);

/** Validated orders with something still to come, and what that rest is worth HT. */
export const awaitedOrders = () =>
  db.all<{ id: number; number: string; name: string; dueDate: string | null; amount: number }>(sql`
    select id, number, name, dueDate, cast(round(sum(net * open * 1.0 / quantity)) as integer) as amount from (
      select d.id, d.number, f.name, d.due_date as dueDate, l.net, l.quantity, ${openQuantitySql("purchases")} as open
      from purchase_document_lines l join purchase_documents d on d.id = l.document_id join suppliers f on f.id = d.supplier_id
      where d.type = 'order' and d.status = 'validated' and d.closed_at is null and l.quantity > 0
    ) where open > 0 group by id order by amount desc`);

/** What was ordered and has not come, and what was bought. */
export function purchaseFigures(may: { orders: boolean; invoices: boolean }, today: string, { from, to, before }: RadarRange): RadarFigure[] {
  const figures: RadarFigure[] = [];
  if (may.orders) {
    const open = awaitedOrders();
    const late = open.filter((o) => o.dueDate && o.dueDate < today).length;
    figures.push({
      id: "purchases.awaited", area: "purchases", label: "Marchandise attendue, HT", value: add(open, (o) => o.amount), unit: "amount", url: "/purchases/t/commandes",
      note: `${open.length} ${open.length > 1 ? "commandes" : "commande"}${late ? `, dont ${late} en retard` : ""}`,
      drivers: [{ title: "Les plus grosses", items: open.slice(0, 5).map((o) => ({ label: `${o.name} · ${o.number}`, amount: o.amount, url: `/purchases/${o.id}` })) }],
    });
  }
  if (may.invoices) {
    const billed = "d.type in ('invoice', 'credit_note') and d.status = 'validated'";
    const signed = "sum(case when d.type = 'credit_note' then -d.net else d.net end)";
    const rows = raw().all<{ key: number; label: string; now: number; before: number }>(
      `select f.id as key, f.name as label, ${signed.replace("sum(", "sum((d.date >= ?) * ")} as now, ${signed.replace("sum(", "sum((d.date <= ?) * ")} as before
       from purchase_documents d join suppliers f on f.id = d.supplier_id
       where ${billed} and (d.date between ? and ? or d.date between ? and ?) group by f.id`, from, before.to, from, to, before.from, before.to);
    figures.push({
      id: "purchases.bought", area: "purchases", label: "Achats facturés HT", value: add(rows, (r) => r.now), unit: "amount", previous: add(rows, (r) => r.before), url: `/purchases/t/factures?tag=from:${from}`,
      trend: lastMonths(raw().all<{ month: string; value: number }>(`select substr(d.date, 1, 7) as month, ${signed} as value from purchase_documents d where ${billed} and d.date between ? and ? group by 1`, backMonths(`${today.slice(0, 7)}-01`, 11), today), today),
      drivers: [{ title: "Fournisseurs qui font la différence", signed: true, items: movers(rows) }],
    });
  }
  return figures;
}

/** Receipts dated before that day with something the supplier has not invoiced, and what it is worth. */
export function uninvoicedReceipts(before: string) {
  const names = new Map(db.select({ id: suppliers.id, name: suppliers.name }).from(suppliers).all().map((f) => [f.id, f.name]));
  return uninvoicedGoods(db, "purchases", before).map(({ party, ...d }) => ({ ...d, name: names.get(party) ?? "" }));
}

/** Goods received that the supplier has not invoiced: a debt that shows nowhere yet. */
export function purchasesRadar(today: string, s: RadarSettings): RadarPart {
  const old = uninvoicedReceipts(shiftDate(today, -s.uninvoicedDays));
  const url = "/purchases/t/receptions";
  return {
    signals: [old.length
      ? { id: "purchases.uninvoiced", area: "purchases", level: "watch", title: `${old.length} ${old.length > 1 ? "réceptions sans facture" : "réception sans facture"} depuis plus de ${s.uninvoicedDays} jours`, amount: old.reduce((n, d) => n + d.amount, 0), detail: "Réclamez la facture au fournisseur : sans elle, la TVA n'est pas déductible.", url, items: old.slice(0, 5).map((d) => ({ label: `${d.number} · ${d.name}`, amount: d.amount, url: `/purchases/${d.id}` })) }
      : { id: "purchases.uninvoiced", area: "purchases", level: "ok", title: `Aucune réception sans facture depuis plus de ${s.uninvoicedDays} jours`, url }],
  };
}
