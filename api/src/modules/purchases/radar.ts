import { shiftDate, type RadarPart, type RadarSettings } from "@app/shared";
import { raw } from "../../db/raw";
import { keptQuantity } from "../../lib/chain";

/** Goods received that the supplier has not invoiced: a debt that shows nowhere yet. */
export function purchasesRadar(today: string, s: RadarSettings): RadarPart {
  const old = raw().all<{ id: number; number: string; name: string; amount: number }>(
    `select d.id, d.number, f.name, cast(round(sum(l.total * (l.quantity - l.billed) * 1.0 / l.quantity)) as integer) as amount
     from (select x.*, (select coalesce(sum(i.quantity - ${keptQuantity("purchases", "i.id")}), 0) from purchase_document_lines i join purchase_documents di on di.id = i.document_id
             where i.source_line_id = x.id and di.type = 'invoice' and di.status = 'validated') as billed from purchase_document_lines x where x.quantity > 0) l
     join purchase_documents d on d.id = l.document_id join suppliers f on f.id = d.supplier_id
     where d.type = 'receipt' and d.status = 'validated' and d.date < ? and l.quantity > l.billed
       and not exists (select 1 from purchase_document_lines s join purchase_documents sd on sd.id = s.document_id where s.id = l.source_line_id and sd.type = 'invoice')
     group by d.id order by amount desc`, shiftDate(today, -s.uninvoicedDays));
  const url = "/purchases/t/receptions";
  return {
    signals: [old.length
      ? { id: "purchases.uninvoiced", area: "purchases", level: "watch", title: `${old.length} ${old.length > 1 ? "réceptions sans facture" : "réception sans facture"} depuis plus de ${s.uninvoicedDays} jours`, amount: old.reduce((n, d) => n + d.amount, 0), detail: "Réclamez la facture au fournisseur : sans elle, la TVA n'est pas déductible.", url, items: old.slice(0, 5).map((d) => ({ label: `${d.number} · ${d.name}`, amount: d.amount, url: `/purchases/${d.id}` })) }
      : { id: "purchases.uninvoiced", area: "purchases", level: "ok", title: `Aucune réception sans facture depuis plus de ${s.uninvoicedDays} jours`, url }],
  };
}
