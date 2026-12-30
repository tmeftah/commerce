import { useEffect, useMemo, useRef, useState } from "react";
import { defaultFooter, companyFields, samplePrintData } from "@app/shared";
import { PageStage } from "@/components/print/stage";
import { usePrintTemplate } from "@/components/print/templates";
import { useAuth } from "@/lib/auth";
import { useDebounced } from "@/lib/utils";
import { useSettings, type SettingsSource } from "./form";
import { Choices } from "./ui";

const COMPANY: SettingsSource<Record<string, string>> = { path: "/core/settings/company" };
const SALES: SettingsSource<{ footer: string; invoiceTerms: string }> = { path: "/sales/settings" };
const PURCHASES: SettingsSource<{ orderFooter: string }> = { path: "/purchases/settings" };

type Kind = "sales.invoice" | "purchases.order";

/** An example of the document, printed with the user's own template and with what is being typed. */
export function DocumentPreview({ switchable }: { switchable?: boolean }) {
  const { hasModule } = useAuth();
  const [sales, purchases] = [hasModule("sales"), hasModule("purchases")];
  const [picked, setKind] = useState<Kind>("sales.invoice");
  const kind: Kind = !sales ? "purchases.order" : picked;
  const company = useSettings(COMPANY).values?.v;
  const s = useSettings(SALES, sales).values?.v;
  const p = useSettings(PURCHASES, purchases).values?.v;
  // the page follows the text being typed
  const before = useRef({ order: p?.orderFooter, sale: undefined as string | undefined });
  useEffect(() => {
    const now = { order: p?.orderFooter, sale: s && `${s.invoiceTerms}\n${s.footer}` };
    const was = before.current;
    before.current = now;
    if (was.order !== undefined && now.order !== was.order) setKind("purchases.order");
    else if (was.sale !== undefined && now.sale !== was.sale) setKind("sales.invoice");
  }, [p?.orderFooter, s?.invoiceTerms, s?.footer]); // eslint-disable-line react-hooks/exhaustive-deps
  const { template } = usePrintTemplate(kind, null);
  const typed = JSON.stringify({ company, footer: s?.footer, terms: s?.invoiceTerms, order: p?.orderFooter });
  const settled = useDebounced(typed, 250);
  const data = useMemo(() => {
    const now = JSON.parse(settled) as { company?: Record<string, string>; footer?: string; terms?: string; order?: string };
    if (!now.company) return null;
    const sample = samplePrintData(kind, now.company);
    // what is empty here must look empty: no invented phone number
    Object.assign(sample.fields, companyFields(now.company), {
      "Textes.Conditions": kind === "sales.invoice" ? now.terms : now.order,
      "Textes.PiedDePage": (kind === "sales.invoice" && now.footer) || defaultFooter(now.company),
    });
    return sample;
  }, [settled, kind]);

  return (
    <aside aria-label="Aperçu" className="hidden w-[min(40%,520px)] shrink-0 flex-col border-l border-border min-[1240px]:flex">
      <div className="flex h-11 shrink-0 items-center justify-between gap-3 border-b border-border bg-panel px-4">
        <span className="text-[12.5px] font-medium">Aperçu <span className="font-normal text-fg-muted">sur un exemple</span></span>
        {switchable && sales && purchases && (
          <Choices label="Document de l'aperçu" value={kind} onChange={setKind} options={[{ value: "sales.invoice", label: "Facture" }, { value: "purchases.order", label: "Commande" }]} />
        )}
      </div>
      {template && data ? <PageStage kind={kind} template={template} data={data} fit="page" pad={16} /> : <div className="flex-1 bg-muted" />}
    </aside>
  );
}
