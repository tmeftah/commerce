import { useMemo } from "react";
import { useParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { DEFAULT_FODEC_BP, PURCHASE_LABELS, PURCHASE_TYPES, purchasePrintData, type CommercialLine, type PrintKind, type PurchaseType } from "@app/shared";
import { api, type Paged } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { LoadError, loadFailed } from "@/components/load-error";
import type { PrintSource } from "@/components/print/templates";
import { PrintView } from "@/components/print/view";
import { purchasePerm, usePurchaseSettings, type PurchaseDocument, type PurchaseSettings } from "./api";

type Printable = PurchaseDocument & { lines: CommercialLine[] };
const printKind = (type: PurchaseType): PrintKind => `purchases.${type}`;
const toPrint = (d: Printable, company: Record<string, string>, s: PurchaseSettings) => purchasePrintData(d, company, { fodecBp: DEFAULT_FODEC_BP, orderFooter: s.orderFooter });

/** Print view: the order sent to the supplier, and internal copies of the other types. */
export function PrintPurchase() {
  const { id } = useParams();
  const { me } = useAuth();
  const settings = usePurchaseSettings();
  const doc = useQuery({ queryKey: ["/purchases/documents", Number(id)], queryFn: () => api.get<Printable>(`/purchases/documents/${id}`) });
  const failed = [doc, settings].find(loadFailed);
  const d = doc.data;
  const company = me?.company;
  const data = useMemo(() => (d && settings.data && company ? toPrint(d, company, settings.data) : null), [d, settings.data, company]);
  if (failed) return <LoadError query={failed} notFound={failed === doc ? "Document introuvable" : undefined} />;
  return <PrintView kind={d ? printKind(d.type) : null} title={d ? `${PURCHASE_LABELS[d.type].one} ${d.number ?? "brouillon"}` : ""} data={data} />;
}

/** Real documents to try a template on. */
export const purchasePrints: PrintSource[] = PURCHASE_TYPES.map((type) => ({
  kind: printKind(type),
  perm: purchasePerm(type, "view"),
  recent: async () => (await api.get<Paged<{ id: number; number: string | null; supplierName: string }>>("/purchases/documents", { type, pageSize: 15 })).items.map((d) => ({ id: String(d.id), label: `${d.number ?? `Brouillon #${d.id}`} — ${d.supplierName}` })),
  load: async (id, company) => {
    const [d, s] = await Promise.all([api.get<Printable>(`/purchases/documents/${id}`), api.get<PurchaseSettings>("/purchases/settings")]);
    return toPrint(d, company, s);
  },
}));
