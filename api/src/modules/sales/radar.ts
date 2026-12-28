import { formatAmount, formatRate, roundHalfUp, shiftDate, type RadarPart, type RadarSettings, type RadarSignal } from "@app/shared";
import { raw } from "../../db/raw";
import { keptQuantity } from "../../lib/chain";
import { unitCosts } from "../products/service";

const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;

/** Invoices less credit notes, HT. Thirty days against the thirty before: no month that has just begun. */
const turnover = (from: string, to: string) =>
  raw().get<{ net: number }>(
    `select coalesce(sum(case when type = 'credit_note' then -net else net end), 0) as net from sales_documents
     where type in ('invoice', 'credit_note') and status = 'validated' and date between ? and ?`, from, to)!.net;

export function salesRadar(may: { invoices: boolean; deliveries: boolean; costs: boolean }, today: string, s: RadarSettings): RadarPart {
  const signals: RadarSignal[] = [];
  const figures: NonNullable<RadarPart["figures"]> = [];
  const from = shiftDate(today, -29);

  if (may.invoices) {
    const now = turnover(from, today);
    const before = turnover(shiftDate(today, -59), shiftDate(today, -30));
    const change = before > 0 ? Math.round(((now - before) * 10_000) / before) : null;
    const said = change == null ? "Pas de ventes les 30 jours d'avant" : `${change >= 0 ? "+" : "−"}${formatRate(Math.abs(change))} par rapport aux 30 jours d'avant`;
    figures.push({ id: "sales.turnover", label: "Ventes HT, 30 jours", value: now, unit: "amount", note: said, url: "/sales/t/factures" });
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
      const lines = raw().all<{ variantId: number | null; label: string; quantity: number; net: number }>(
        // a credit note without goods coming back (price correction) lowers the amount, not the quantity
        `select l.variant_id as variantId, max(l.description) as label,
           sum(case when d.type = 'invoice' then l.quantity when json_extract(d.ext, '$.stock.restock') is 0 and json_extract(d.ext, '$.stock.kept') is not 1 then 0 else -l.quantity end) as quantity,
           sum(case when d.type = 'credit_note' then -l.net else l.net end) as net
         from sales_document_lines l join sales_documents d on d.id = l.document_id
         where d.type in ('invoice', 'credit_note') and d.status = 'validated' and d.date between ? and ? group by coalesce(l.variant_id, -l.id)`, from, today);
      const costs = unitCosts(lines.flatMap((l) => l.variantId ?? []));
      const known = lines.flatMap((l) => {
        const c = l.variantId == null ? undefined : costs.get(l.variantId);
        return c ? [{ ...l, margin: l.net - roundHalfUp((c.cost * l.quantity) / 1000) }] : [];
      });
      const net = known.reduce((n, l) => n + l.net, 0);
      if (net > 0) {
        const total = known.reduce((n, l) => n + l.margin, 0);
        const bp = Math.round((total * 10_000) / net);
        const rate = `${bp < 0 ? "−" : ""}${formatRate(Math.abs(bp))}`;
        const missing = lines.reduce((n, l) => n + l.net, 0) - net;
        figures.push({ id: "sales.margin", label: "Marge estimée, 30 jours", value: bp, unit: "rate", note: `${formatAmount(total)} DT, aux coûts actuels${missing > 0 ? ` ; ${formatAmount(missing)} DT de ventes sans coût connu` : ""}` });
        const loss = known.filter((l) => l.margin < 0).sort((a, b) => a.margin - b.margin);
        const low = bp < s.marginBp;
        const lossTitle = plural(loss.length, "article vendu sous son coût actuel", "articles vendus sous leur coût actuel");
        signals.push(low || loss.length
          ? { id: "sales.margin", area: "sales", level: bp < 0 ? "act" : "watch", title: low ? `Marge estimée à ${rate}` : lossTitle, amount: loss.length ? loss.reduce((n, l) => n + l.margin, 0) : undefined, detail: `${low ? `Sous votre seuil de ${formatRate(s.marginBp)}${loss.length ? `, avec ${lossTitle}` : ""}. ` : ""}Ventes des 30 derniers jours, aux coûts d'aujourd'hui.`, items: loss.slice(0, 5).map((l) => ({ label: l.label, amount: l.margin })) }
          : { id: "sales.margin", area: "sales", level: "ok", title: `Marge estimée à ${rate}, aucun article vendu à perte` });
      }
    }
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
  return { signals, figures };
}
