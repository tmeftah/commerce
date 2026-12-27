import { useEffect } from "react";
import { useParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { DEFAULT_FODEC_BP, formatAmount, formatQty, formatRate, PURCHASE_FLOW, PURCHASE_LABELS } from "@app/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatDate } from "@/lib/utils";
import { LoadError, loadFailed } from "@/components/load-error";
import { Spinner } from "@/components/ui/button";
import { usePurchaseSettings, type PurchaseDocument } from "./api";

/** A4 print view: the purchase order sent to the supplier (and internal copies of the other types). */
export function PrintPurchase() {
  const { id } = useParams();
  const { me } = useAuth();
  const settings = usePurchaseSettings();
  const doc = useQuery({ queryKey: ["/purchases/documents", Number(id)], queryFn: () => api.get<PurchaseDocument>(`/purchases/documents/${id}`) });

  useEffect(() => {
    if (doc.data && settings.data) {
      document.title = `${PURCHASE_LABELS[doc.data.type].one} ${doc.data.number ?? "brouillon"}`;
      const t = setTimeout(() => window.print(), 300);
      return () => clearTimeout(t);
    }
  }, [doc.data, settings.data]);

  const failed = [doc, settings].find(loadFailed);
  if (failed) return <LoadError query={failed} notFound={failed === doc ? "Document introuvable" : undefined} />;
  if (!doc.data || !settings.data || !me) return <div className="flex h-full items-center justify-center"><Spinner /></div>;
  const d = doc.data;
  const c = me.company;
  const s = d.supplier;
  const flow = PURCHASE_FLOW[d.type];
  const isOrder = d.type === "order";
  const isReceipt = d.type === "receipt";

  return (
    <div className="h-full overflow-auto bg-muted print:h-auto print:overflow-visible print:bg-white">
      <div className="no-print sticky top-0 flex items-center justify-center gap-3 border-b border-border bg-panel py-2 text-[12.5px]">
        <button className="rounded-md bg-accent px-3 py-1.5 text-accent-fg" onClick={() => window.print()}>Imprimer</button>
        <button className="rounded-md border border-border px-3 py-1.5" onClick={() => window.close()}>Fermer</button>
      </div>
      <div className="mx-auto my-6 min-h-[297mm] w-[210mm] bg-white p-[14mm] text-[10.5px] leading-snug text-black shadow-pop print:m-0 print:w-auto print:p-0 print:shadow-none">
        <div className="flex items-start justify-between gap-8">
          <div>
            <div className="text-[18px] font-bold tracking-tight">{c.name}</div>
            {c.legalName && <div>{c.legalName}</div>}
            <div className="mt-1 text-[9.5px] text-neutral-600">
              {[c.address, [c.postalCode, c.city].filter(Boolean).join(" ")].filter(Boolean).join(" — ")}
              <br />
              {[c.phone && `Tél. ${c.phone}`, c.email].filter(Boolean).join(" · ")}
              <br />
              {[c.matriculeFiscal && `MF : ${c.matriculeFiscal}`, c.registreCommerce && `RC : ${c.registreCommerce}`].filter(Boolean).join(" · ")}
            </div>
          </div>
          <div className="text-right">
            <div className="text-[20px] font-semibold uppercase tracking-wide">{isOrder ? "Bon de commande" : PURCHASE_LABELS[d.type].one}</div>
            <div className="mt-1 font-mono text-[12px]">{d.number ?? `BROUILLON #${d.id}`}</div>
            <div className="mt-1">Date : {formatDate(d.date)}</div>
            {flow.hasDueDate && d.dueDate && <div>{flow.dueDateLabel} : {formatDate(d.dueDate)}</div>}
            {d.receivedOn && <div>Reçue le : {formatDate(d.receivedOn)}</div>}
            {d.supplierReference && <div>{flow.supplierRefLabel} : {d.supplierReference}</div>}
          </div>
        </div>

        {d.status !== "validated" && (
          <div className="mt-4 border border-neutral-400 px-3 py-1.5 text-center text-[10px] font-semibold uppercase tracking-wider text-neutral-600">
            {d.status === "draft" ? "Brouillon — document sans valeur" : `Document annulé — ${d.cancelReason ?? ""}`}
          </div>
        )}

        <div className="mt-6 flex justify-end">
          <div className="w-[85mm] rounded border border-neutral-300 p-3">
            <div className="text-[9px] uppercase tracking-wider text-neutral-500">Fournisseur</div>
            <div className="mt-0.5 text-[12px] font-semibold">{s?.name}</div>
            {s?.address && <div>{s.address}</div>}
            {s?.city && <div>{s.city}</div>}
            {s?.matriculeFiscal && <div className="mt-1">MF : {s.matriculeFiscal}</div>}
            {[s?.phone, s?.email].filter(Boolean).length > 0 && <div className="mt-1 text-[9.5px]">{[s?.phone, s?.email].filter(Boolean).join(" · ")}</div>}
          </div>
        </div>

        <table className="mt-6 w-full border-collapse">
          <thead>
            <tr className="border-y border-black text-[9px] uppercase tracking-wider">
              <th className="py-1.5 pr-2 text-left font-semibold">{isOrder ? "Réf. fourn." : "Réf."}</th>
              <th className="py-1.5 pr-2 text-left font-semibold">Désignation</th>
              <th className="py-1.5 pr-2 text-right font-semibold">Qté</th>
              {!isReceipt && <th className="py-1.5 pr-2 text-right font-semibold">P.U. HT</th>}
              {!isReceipt && <th className="py-1.5 pr-2 text-right font-semibold">Rem.</th>}
              {!isReceipt && <th className="py-1.5 pr-2 text-right font-semibold">TVA</th>}
              {!isReceipt && <th className="py-1.5 text-right font-semibold">Total HT</th>}
              {isReceipt && <th className="w-[28mm] py-1.5 text-right font-semibold">Contrôle</th>}
            </tr>
          </thead>
          <tbody>
            {d.lines.map((l) => (
              <tr key={l.id} className="border-b border-neutral-200 align-top">
                <td className="py-1.5 pr-2 font-mono text-[9.5px]">{isOrder ? l.supplierSku ?? l.sku : l.sku}</td>
                <td className="py-1.5 pr-2">{l.description}</td>
                <td className="py-1.5 pr-2 text-right tnum whitespace-nowrap">{formatQty(l.quantity)} {l.unit}</td>
                {!isReceipt && <td className="py-1.5 pr-2 text-right tnum">{formatAmount(l.unitPrice)}</td>}
                {!isReceipt && <td className="py-1.5 pr-2 text-right tnum">{l.discountBp ? formatRate(l.discountBp) : ""}</td>}
                {!isReceipt && <td className="py-1.5 pr-2 text-right tnum">{formatRate(l.taxBp)}</td>}
                {!isReceipt && <td className="py-1.5 text-right tnum">{formatAmount(l.net ?? 0)}</td>}
                {isReceipt && <td className="py-1.5" />}
              </tr>
            ))}
          </tbody>
        </table>

        {!isReceipt && (
          <div className="mt-5 flex justify-end">
            <div className="w-[75mm]">
              <Row label="Total HT" value={d.net} />
              {d.fodec > 0 && <Row label={`FODEC ${formatRate(DEFAULT_FODEC_BP)}`} value={d.fodec} />}
              <Row label="Total TVA" value={d.tax} />
              {d.stamp > 0 && <Row label="Timbre fiscal" value={d.stamp} />}
              <div className="mt-1 flex justify-between border-t border-black pt-1.5 text-[12.5px] font-bold">
                <span>Total TTC</span>
                <span className="tnum">{formatAmount(d.total)} DT</span>
              </div>
            </div>
          </div>
        )}

        {d.notes && <p className="mt-6 whitespace-pre-line">{d.notes}</p>}
        {isOrder && settings.data.orderFooter && <p className="mt-3 whitespace-pre-line text-[9.5px] text-neutral-700">{settings.data.orderFooter}</p>}

        <div className="mt-10 grid grid-cols-2 gap-8 text-[9.5px]">
          <div className="h-[24mm] rounded border border-neutral-300 p-2 text-neutral-500">{isReceipt ? "Réceptionné par (nom, date, signature)" : "Cachet et signature"}</div>
        </div>
      </div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex justify-between py-0.5">
      <span className="text-neutral-700">{label}</span>
      <span className="tnum">{formatAmount(value)}</span>
    </div>
  );
}
