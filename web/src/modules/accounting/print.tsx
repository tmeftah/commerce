import { useEffect } from "react";
import { useParams } from "react-router";
import { periodLabel } from "@app/shared";
import { useAuth } from "@/lib/auth";
import { formatDate } from "@/lib/utils";
import { LoadError, loadFailed } from "@/components/load-error";
import { Spinner } from "@/components/ui/button";
import { useDeclaration } from "./api";
import { DeclarationSheet, Information } from "./sheet";

/** Working paper to fill in the official form from: not the form itself. */
export function PrintDeclaration() {
  const { period = "" } = useParams();
  const { me } = useAuth();
  const q = useDeclaration(period);
  const d = q.data;
  const ready = !!d && !!me;
  useEffect(() => {
    if (!ready) return;
    document.title = `Déclaration ${period}`;
    const t = setTimeout(() => window.print(), 300);
    return () => clearTimeout(t);
  }, [ready, period]);
  if (loadFailed(q)) return <LoadError query={q} notFound="Période introuvable" />;
  if (!d || !me) return <div className="flex h-full items-center justify-center"><Spinner /></div>;
  const c = me.company;
  return (
    <div className="h-full overflow-auto bg-muted print:h-auto print:overflow-visible print:bg-white">
      <div className="no-print sticky top-0 flex items-center justify-center gap-3 border-b border-border bg-panel py-2 text-[12.5px]">
        <button className="rounded-md bg-accent px-3 py-1.5 text-accent-fg" onClick={() => window.print()}>Imprimer</button>
        <button className="rounded-md border border-border px-3 py-1.5" onClick={() => window.close()}>Fermer</button>
      </div>
      <div className="mx-auto my-6 min-h-[297mm] w-[210mm] bg-white p-[14mm] text-[10.5px] leading-snug text-black shadow-pop print:m-0 print:w-auto print:p-0 print:shadow-none">
        <div className="mb-5 flex items-start justify-between gap-8">
          <div>
            <div className="text-[16px] font-bold tracking-tight">{c.legalName || c.name}</div>
            {c.matriculeFiscal && <div>MF : {c.matriculeFiscal}</div>}
          </div>
          <div className="text-right">
            <div className="text-[16px] font-semibold">Déclaration mensuelle : {periodLabel(period)}</div>
            <div className="mt-1">{d.status === "filed" ? `Déposée le ${formatDate(d.filedOn)}${d.reference ? ` · n° ${d.reference}` : ""}` : `Provisoire, à déposer avant le ${formatDate(d.deadline)}`}</div>
          </div>
        </div>
        <DeclarationSheet d={d.declaration} period={period} print />
        <div className="mt-5 grid grid-cols-2 gap-x-8 gap-y-1">
          <Information d={d.declaration} wrap={(label, value) => <div key={label} className="flex justify-between border-b border-neutral-200 py-[3px]"><span>{label}</span><span className="tnum">{value}</span></div>} />
        </div>
        {d.inputs.notes && <p className="mt-4 whitespace-pre-wrap">{d.inputs.notes}</p>}
        <p className="mt-6 text-[9px] text-neutral-500">Document de travail pour remplir le formulaire officiel. Montants en dinars.</p>
      </div>
    </div>
  );
}
