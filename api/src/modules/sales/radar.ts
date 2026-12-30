import { changeOf, daysBetween, formatAmount, formatRate, shiftDate, type RadarPart, type RadarRange, type RadarSettings, type RadarSignal } from "@app/shared";
import { raw } from "../../db/raw";
import { keptQuantity } from "../../lib/chain";
import { invoicesOf, margin, openOrders, openQuotes, plural, salesFigures, silentCustomers, sold, turnover, type SalesRights } from "./figures";

export function salesRadar(may: SalesRights, userId: number, today: string, s: RadarSettings, range: RadarRange): RadarPart {
  const signals: RadarSignal[] = [];
  const from = shiftDate(today, -29);

  if (may.invoices) {
    const now = turnover(from, today);
    const before = turnover(shiftDate(today, -59), shiftDate(today, -30));
    const change = changeOf(now, before);
    const drop = change != null && change < 0 ? -change : 0;
    signals.push(drop >= s.turnoverDropBp && drop > 0
      ? { id: "sales.turnover", area: "sales", level: drop >= 2 * s.turnoverDropBp ? "act" : "watch", title: `Ventes en baisse de ${formatRate(drop)} sur 30 jours`, amount: now - before, detail: `${formatAmount(now)} DT HT, contre ${formatAmount(before)} DT les 30 jours d'avant.`, url: "/sales/t/factures" }
      : { id: "sales.turnover", area: "sales", level: "ok", title: change == null ? "Ventes : pas encore de comparaison possible" : "Ventes stables ou en hausse sur 30 jours", url: "/sales/t/factures" });

    const drafts = raw().all<{ id: number; name: string; amount: number }>(
      `select d.id, c.name, d.total as amount from sales_documents d join customers c on c.id = d.customer_id
       where d.type = 'invoice' and d.status = 'draft' and d.date < ? order by d.total desc`, shiftDate(today, -7));
    signals.push(drafts.length
      ? { id: "sales.drafts", area: "sales", level: "watch", title: plural(drafts.length, "facture en brouillon depuis plus d'une semaine", "factures en brouillon depuis plus d'une semaine"), amount: drafts.reduce((n, d) => n + d.amount, 0), detail: "Tant qu'elles ne sont pas validées, elles ne sont ni dues ni déclarées.", url: "/sales/t/factures?status=draft", items: drafts.slice(0, 5).map((d) => ({ label: d.name, amount: d.amount, url: `/sales/${d.id}` })) }
      : { id: "sales.drafts", area: "sales", level: "ok", title: "Aucune facture oubliée en brouillon", url: "/sales/t/factures" });

    if (may.costs) {
      const { known, bp } = margin(sold(from, today));
      if (bp != null) {
        const rate = `${bp < 0 ? "−" : ""}${formatRate(Math.abs(bp))}`;
        const loss = known.filter((l) => l.margin < 0).sort((a, b) => a.margin - b.margin);
        const low = bp < s.marginBp;
        const lossTitle = plural(loss.length, "article vendu sous son coût actuel", "articles vendus sous leur coût actuel");
        signals.push(low || loss.length
          ? { id: "sales.margin", area: "sales", level: bp < 0 ? "act" : "watch", title: low ? `Marge estimée à ${rate}` : lossTitle, amount: loss.length ? loss.reduce((n, l) => n + l.margin, 0) : undefined, detail: `${low ? `Sous votre seuil de ${formatRate(s.marginBp)}${loss.length ? `, avec ${lossTitle}` : ""}. ` : ""}Ventes des 30 derniers jours, aux coûts d'aujourd'hui.`, items: loss.slice(0, 5).map((l) => ({ label: l.label, amount: l.margin })) }
          : { id: "sales.margin", area: "sales", level: "ok", title: `Marge estimée à ${rate}, aucun article vendu à perte` });
      }
    }
  }

  if (may.invoices) {
    const silent = silentCustomers(today);
    signals.push(silent.length
      ? { id: "sales.silent", area: "sales", level: "watch", followUp: true, title: plural(silent.length, "client régulier n'achète plus", "clients réguliers n'achètent plus"), amount: silent.reduce((n, c) => n + c.amount, 0), detail: "Rien depuis plus d'un mois, et deux fois plus longtemps que d'habitude. Montant : leurs achats HT sur un an.", items: silent.slice(0, 5).map((c) => ({ label: `${c.name} : rien depuis ${daysBetween(c.last, today)} jours`, amount: c.amount, url: invoicesOf(c.id) })) }
      : { id: "sales.silent", area: "sales", level: "ok", followUp: true, title: "Aucun client régulier ne s'est arrêté d'acheter" });
  }

  if (may.quotes) {
    const old = openQuotes(today).filter((q) => q.date <= shiftDate(today, -7));
    signals.push(old.length
      ? { id: "sales.quotes", area: "sales", level: "watch", followUp: true, title: `${old.length} devis sans réponse depuis plus d'une semaine`, amount: old.reduce((n, q) => n + q.amount, 0), detail: "Un appel suffit souvent. Les plus gros d'abord.", url: "/sales/t/devis", items: old.slice(0, 5).map((q) => ({ label: `${q.name} · ${q.number}`, amount: q.amount, url: `/sales/${q.id}` })) }
      : { id: "sales.quotes", area: "sales", level: "ok", followUp: true, title: "Aucun devis à relancer", url: "/sales/t/devis" });
  }

  if (may.orders) {
    const late = openOrders().filter((o) => o.dueDate && o.dueDate < today);
    signals.push(late.length
      ? { id: "sales.orders.late", area: "sales", level: "act", followUp: true, title: plural(late.length, "commande client en retard de livraison", "commandes clients en retard de livraison"), amount: late.reduce((n, o) => n + o.amount, 0), detail: "La date promise est passée. Livrez, prévenez le client, ou soldez la commande.", url: "/sales/t/commandes", items: late.slice(0, 5).map((o) => ({ label: `${o.name} · ${o.number}`, amount: o.amount, url: `/sales/${o.id}` })) }
      : { id: "sales.orders.late", area: "sales", level: "ok", followUp: true, title: "Aucune commande client en retard de livraison", url: "/sales/t/commandes" });
  }

  if (may.deliveries) {
    const old = raw().all<{ id: number; number: string; name: string; amount: number }>(
      `select d.id, d.number, c.name, cast(round(sum(l.total * (l.quantity - l.billed) * 1.0 / l.quantity)) as integer) as amount
       from (select x.*, (select coalesce(sum(i.quantity - ${keptQuantity("sales", "i.id")}), 0) from sales_document_lines i join sales_documents di on di.id = i.document_id
               where i.source_line_id = x.id and di.type = 'invoice' and di.status = 'validated') as billed from sales_document_lines x where x.quantity > 0) l
       join sales_documents d on d.id = l.document_id join customers c on c.id = d.customer_id
       where d.type = 'delivery' and d.status = 'validated' and d.date < ? and l.quantity > l.billed
         and not exists (select 1 from sales_document_lines s join sales_documents sd on sd.id = s.document_id where s.id = l.source_line_id and sd.type = 'invoice')
       group by d.id order by amount desc`, shiftDate(today, -s.uninvoicedDays));
    signals.push(old.length
      ? { id: "sales.uninvoiced", area: "sales", level: "act", title: `${plural(old.length, "livraison non facturée", "livraisons non facturées")} depuis plus de ${s.uninvoicedDays} jours`, amount: old.reduce((n, d) => n + d.amount, 0), detail: "De l'argent que vous ne pouvez pas réclamer, et une TVA déjà due.", url: "/sales/t/livraisons", items: old.slice(0, 5).map((d) => ({ label: `${d.number} · ${d.name}`, amount: d.amount, url: `/sales/${d.id}` })) }
      : { id: "sales.uninvoiced", area: "sales", level: "ok", title: `Aucune livraison non facturée depuis plus de ${s.uninvoicedDays} jours`, url: "/sales/t/livraisons" });
  }
  return { signals, figures: salesFigures(may, userId, today, s, range) };
}
