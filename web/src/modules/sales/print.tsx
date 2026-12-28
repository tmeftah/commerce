import { useEffect } from "react";
import { useParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { amountToWords, DOCUMENT_FLOW, DOCUMENT_LABELS, formatAmount, formatQty, formatRate } from "@app/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatDate } from "@/lib/utils";
import { LoadError, loadFailed } from "@/components/load-error";
import { Spinner } from "@/components/ui/button";
import { useSalesSettings, type SalesDocument } from "./api";

/** A4 print view. Opens the print dialog automatically. */
export function PrintDocument() {
  const { id } = useParams();
  const { me } = useAuth();
  const settings = useSalesSettings();
  const doc = useQuery({ queryKey: ["/sales/documents", Number(id)], queryFn: () => api.get<SalesDocument>(`/sales/documents/${id}`) });

  useEffect(() => {
    if (doc.data && settings.data) {
      document.title = `${DOCUMENT_LABELS[doc.data.type].one} ${doc.data.number ?? "brouillon"}`;
      const t = setTimeout(() => window.print(), 300);
      return () => clearTimeout(t);
    }
  }, [doc.data, settings.data]);

  const failed = [doc, settings].find(loadFailed);
  if (failed) return <LoadError query={failed} notFound={failed === doc ? "Document introuvable" : undefined} />;
  if (!doc.data || !settings.data || !me) return <div className="flex h-full items-center justify-center"><Spinner /></div>;
  const d = doc.data;
  const c = me.company;
  const cust = d.customer;
  const flow = DOCUMENT_FLOW[d.type];
  const isInvoice = d.type === "invoice" || d.type === "credit_note";

  return (
    <div className="h-full overflow-auto bg-muted print:h-auto print:overflow-visible print:bg-white">
      <div className="no-print sticky top-0 flex items-center justify-center gap-3 border-b border-border bg-panel py-2 text-[12.5px]">
        <button className="rounded-md bg-accent px-3 py-1.5 text-accent-fg" onClick={() => window.print()}>Imprimer</button>
        <button className="rounded-md border border-border px-3 py-1.5" onClick={() => window.close()}>Fermer</button>
      </div>
      <div className="mx-auto my-6 min-h-[297mm] w-[210mm] bg-white p-[14mm] text-[10.5px] leading-snug text-black shadow-pop print:m-0 print:w-auto print:p-0 print:shadow-none">
        {/* header */}
        <div className="flex items-start justify-between gap-8">
          <div>
            <div className="text-[18px] font-bold tracking-tight">{c.name}</div>
            {c.legalName && <div>{c.legalName}</div>}
            <div className="mt-1 text-[9.5px] text-neutral-600">
              {[c.address, [c.postalCode, c.city].filter(Boolean).join(" ")].filter(Boolean).join(" — ")}
              <br />
              {[c.phone && `Tél. ${c.phone}`, c.email, c.website].filter(Boolean).join(" · ")}
              <br />
              {[c.matriculeFiscal && `MF : ${c.matriculeFiscal}`, c.registreCommerce && `RC : ${c.registreCommerce}`].filter(Boolean).join(" · ")}
            </div>
          </div>
          <div className="text-right">
            <div className="text-[20px] font-semibold uppercase tracking-wide">{DOCUMENT_LABELS[d.type].one}</div>
            <div className="mt-1 font-mono text-[12px]">{d.number ?? `BROUILLON #${d.id}`}</div>
            <div className="mt-1">Date : {formatDate(d.date)}</div>
            {flow.hasDueDate && d.dueDate && <div>{flow.dueDateLabel} : {formatDate(d.dueDate)}</div>}
            {d.reference && <div>{d.type === "credit_note" && !d.sources.length ? "Facture d'origine" : "Réf. client"} : {d.reference}</div>}
          </div>
        </div>

        {d.status !== "validated" && (
          <div className="mt-4 border border-neutral-400 px-3 py-1.5 text-center text-[10px] font-semibold uppercase tracking-wider text-neutral-600">
            {d.status === "draft" ? "Brouillon — document sans valeur" : `Document annulé — ${d.cancelReason ?? ""}`}
          </div>
        )}

        {/* customer */}
        <div className="mt-6 flex justify-end">
          <div className="w-[85mm] rounded border border-neutral-300 p-3">
            <div className="text-[9px] uppercase tracking-wider text-neutral-500">Client</div>
            <div className="mt-0.5 text-[12px] font-semibold">{cust?.name}</div>
            {cust?.address && <div>{cust.address}</div>}
            {(cust?.postalCode || cust?.city) && <div>{[cust.postalCode, cust.city].filter(Boolean).join(" ")}</div>}
            {cust?.matriculeFiscal && <div className="mt-1">MF : {cust.matriculeFiscal}</div>}
            {cust?.vatExempt && d.tax === 0 && <div className="mt-1">Exonéré de TVA{cust.exemptionRef ? ` — ${cust.exemptionRef}` : ""}</div>}
            <div className="mt-1 text-[9px] text-neutral-500">Code client : {cust?.code}</div>
          </div>
        </div>

        {/* lines */}
        <table className="mt-6 w-full border-collapse">
          <thead>
            <tr className="border-y border-black text-[9px] uppercase tracking-wider">
              <th className="py-1.5 pr-2 text-left font-semibold">Réf.</th>
              <th className="py-1.5 pr-2 text-left font-semibold">Désignation</th>
              <th className="py-1.5 pr-2 text-right font-semibold">Qté</th>
              <th className="py-1.5 pr-2 text-right font-semibold">P.U. HT</th>
              <th className="py-1.5 pr-2 text-right font-semibold">Rem.</th>
              <th className="py-1.5 pr-2 text-right font-semibold">TVA</th>
              <th className="py-1.5 text-right font-semibold">Total HT</th>
            </tr>
          </thead>
          <tbody>
            {d.lines.map((l) => (
              <tr key={l.id} className="border-b border-neutral-200 align-top">
                <td className="py-1.5 pr-2 font-mono text-[9.5px]">{l.sku}</td>
                <td className="py-1.5 pr-2">
                  {l.description}
                  {l.regularPrice != null && <div className="text-[9px] text-neutral-600">Promotion : au lieu de {formatAmount(l.regularPrice)} HT</div>}
                </td>
                <td className="py-1.5 pr-2 text-right tnum whitespace-nowrap">{formatQty(l.quantity)} {l.unit}</td>
                <td className="py-1.5 pr-2 text-right tnum">
                  {formatAmount(l.unitPrice)}
                  {l.priceTtc != null && <div className="text-[9px] text-neutral-600">{formatAmount(l.priceTtc)} TTC</div>}
                </td>
                <td className="py-1.5 pr-2 text-right tnum">{l.discountBp ? formatRate(l.discountBp) : ""}</td>
                <td className="py-1.5 pr-2 text-right tnum">{formatRate(l.taxBp)}</td>
                <td className="py-1.5 text-right tnum">{formatAmount((l as unknown as { net: number }).net)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        {/* totals */}
        <div className="mt-5 flex items-start justify-between gap-8">
          <table className="border-collapse text-[9.5px]">
            <thead>
              <tr className="border-b border-neutral-400 text-neutral-600">
                <th className="py-1 pr-4 text-left font-medium">Taux TVA</th>
                <th className="py-1 pr-4 text-right font-medium">Base</th>
                <th className="py-1 text-right font-medium">Montant</th>
              </tr>
            </thead>
            <tbody>
              {d.taxGroups.map((g) => (
                <tr key={g.rateBp}>
                  <td className="py-0.5 pr-4">{formatRate(g.rateBp)}</td>
                  <td className="py-0.5 pr-4 text-right tnum">{formatAmount(g.base)}</td>
                  <td className="py-0.5 text-right tnum">{formatAmount(g.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="w-[75mm]">
            {d.discount > 0 && <Row label="Total brut HT" value={d.gross} />}
            {d.discount > 0 && <Row label="Remises" value={-d.discount} />}
            <Row label="Total HT" value={d.net} />
            {d.fodec > 0 && <Row label={`FODEC ${formatRate(settings.data.fodecBp)}`} value={d.fodec} />}
            <Row label="Total TVA" value={d.tax} />
            {d.stamp > 0 && <Row label="Timbre fiscal" value={d.stamp} />}
            <div className="mt-1 flex justify-between border-t border-black pt-1.5 text-[12.5px] font-bold">
              <span>{isInvoice ? "Net à payer" : "Total TTC"}</span>
              <span className="tnum">{formatAmount(d.total)} DT</span>
            </div>
          </div>
        </div>

        {isInvoice && (
          <p className="mt-6 text-[10px]">
            Arrêté{d.type === "invoice" ? "e la présente facture" : " le présent avoir"} à la somme de : <span className="font-semibold">{amountToWords(d.total)}</span>.
          </p>
        )}
        {d.notes && <p className="mt-4 whitespace-pre-line">{d.notes}</p>}
        {d.type === "invoice" && settings.data.invoiceTerms && <p className="mt-3 whitespace-pre-line text-[9.5px] text-neutral-700">{settings.data.invoiceTerms}</p>}

        <div className="mt-10 grid grid-cols-2 gap-8 text-[9.5px]">
          <div className="h-[24mm] rounded border border-neutral-300 p-2 text-neutral-500">Cachet et signature</div>
          {d.type === "delivery" && <div className="h-[24mm] rounded border border-neutral-300 p-2 text-neutral-500">Reçu par (nom, date, signature)</div>}
        </div>

        <div className="mt-8 border-t border-neutral-300 pt-2 text-center text-[8.5px] text-neutral-500">
          {settings.data.footer || [c.legalName || c.name, c.matriculeFiscal && `MF ${c.matriculeFiscal}`, c.bank && c.rib && `${c.bank} — RIB ${c.rib}`].filter(Boolean).join(" · ")}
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
