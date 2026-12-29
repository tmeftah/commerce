import { useMemo } from "react";
import { useParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { DOCUMENT_LABELS, DOCUMENT_TYPES, salesPrintData, type CommercialLine, type DocumentType, type PrintKind } from "@app/shared";
import { api, type Paged } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { LoadError, loadFailed } from "@/components/load-error";
import type { PrintSource } from "@/components/print/templates";
import { PrintView } from "@/components/print/view";
import { docPerm, useSalesSettings, type SalesDocument, type SalesSettings } from "./api";

type Printable = SalesDocument & { lines: CommercialLine[] };
const printKind = (type: DocumentType): PrintKind => `sales.${type}`;

/** Print view of a sales document. */
export function PrintDocument() {
  const { id } = useParams();
  const { me } = useAuth();
  const settings = useSalesSettings();
  const doc = useQuery({ queryKey: ["/sales/documents", Number(id)], queryFn: () => api.get<Printable>(`/sales/documents/${id}`) });
  const failed = [doc, settings].find(loadFailed);
  const d = doc.data;
  const company = me?.company;
  const data = useMemo(() => (d && settings.data && company ? salesPrintData(d, company, settings.data) : null), [d, settings.data, company]);
  if (failed) return <LoadError query={failed} notFound={failed === doc ? "Document introuvable" : undefined} />;
  return <PrintView kind={d ? printKind(d.type) : null} title={d ? `${DOCUMENT_LABELS[d.type].one} ${d.number ?? "brouillon"}` : ""} data={data} />;
}

/** Real documents to try a template on. */
export const salesPrints: PrintSource[] = DOCUMENT_TYPES.map((type) => ({
  kind: printKind(type),
  perm: docPerm(type, "view"),
  recent: async () => (await api.get<Paged<{ id: number; number: string | null; customerName: string }>>("/sales/documents", { type, pageSize: 15 })).items.map((d) => ({ id: String(d.id), label: `${d.number ?? `Brouillon #${d.id}`} — ${d.customerName}` })),
  load: async (id, company) => {
    const [d, s] = await Promise.all([api.get<Printable>(`/sales/documents/${id}`), api.get<SalesSettings>("/sales/settings")]);
    return salesPrintData(d, company, s);
  },
}));
