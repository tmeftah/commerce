import type { ReactNode } from "react";
import { Link } from "react-router";
import { formatAmount, formatRate, type Declaration, type DeclarationLine } from "@app/shared";
import { cn } from "@/lib/utils";

const JOURNALS: Partial<Record<DeclarationLine["source"], string>> = { sales: "sales", purchases: "purchases", withholdings: "withheld" };

/** The declaration as a table, on screen (figures link to their journal) and on paper. */
export function DeclarationSheet({ d, period, print }: { d: Declaration; period: string; print?: boolean }) {
  const cell = print ? "border-b border-neutral-200 px-2 py-[3px]" : "px-4 py-1.5";
  const num = cn(cell, "text-right tnum");
  const faint = print ? "text-neutral-500" : "text-fg-subtle";
  const row = print ? "" : "border-b border-border/60";
  return (
    <table className={cn("w-full", print ? "border-collapse text-[10px]" : "text-[12.5px]")}>
      <thead className={print ? "bg-neutral-100 text-[9px] uppercase" : "text-[11px] uppercase tracking-[0.04em] text-fg-subtle"}>
        <tr className={print ? "" : "border-b border-border"}>
          <th className={cn(cell, "text-left font-medium")}>Rubrique</th>
          <th className={cn(num, "w-[130px] font-medium")}>Base</th>
          <th className={cn(num, "w-[70px] font-medium")}>Taux</th>
          <th className={cn(num, "w-[130px] font-medium")}>Montant</th>
        </tr>
      </thead>
      {d.sections.map((s) => {
        const empty = s.lines.every((l) => !l.amount && !l.base);
        if (print && empty && s.key === "other") return null;
        return (
          <tbody key={s.key}>
            <tr className={cn(row, print ? "font-semibold" : "bg-subtle/60")}>
              <td className={cn(cell, "font-semibold")} colSpan={3}>{s.title}{empty && <span className={cn("ml-2 font-normal", faint)}>Néant</span>}</td>
              <td className={cn(num, "font-semibold")}>{formatAmount(s.due)}</td>
            </tr>
            {!empty && s.lines.map((l) => (
              <tr key={l.key} className={row}>
                <td className={cn(cell, print ? "pl-5" : "pl-8 text-fg-muted")}>
                  {!print && JOURNALS[l.source] ? <Link className="hover:text-fg hover:underline" title="Voir le détail" to={`/accounting/journals?kind=${JOURNALS[l.source]}&period=${period}`}>{l.label}</Link> : l.label}
                  {!print && l.source === "input" && <span className={cn("ml-2 text-[11px]", faint)}>saisi</span>}
                </td>
                <td className={cn(num, faint)}>{l.base == null ? "" : formatAmount(l.base)}</td>
                <td className={cn(num, faint)}>{l.rateBp == null ? "" : formatRate(l.rateBp)}</td>
                <td className={num}>{formatAmount(l.amount)}</td>
              </tr>
            ))}
            {s.key === "vat" && d.vat.credit > 0 && (
              <tr className={row}>
                <td className={cn(cell, print ? "pl-5" : "pl-8", "font-medium")} colSpan={3}>Crédit de TVA à reporter sur le mois suivant</td>
                <td className={cn(num, "font-medium")}>{formatAmount(d.vat.credit)}</td>
              </tr>
            )}
          </tbody>
        );
      })}
      <tfoot className="font-semibold">
        {d.minimumTopUp > 0 && (
          <tr className={cn(row, "font-normal")}>
            <td className={cell} colSpan={3}>Complément pour atteindre le minimum de perception</td>
            <td className={num}>{formatAmount(d.minimumTopUp)}</td>
          </tr>
        )}
        <tr>
          <td className={cn(cell, "py-2.5")} colSpan={3}>Total à payer</td>
          <td className={cn(num, "py-2.5", print ? "text-[12px]" : "text-[14px]")}>{formatAmount(d.total)}</td>
        </tr>
      </tfoot>
    </table>
  );
}

export function Information({ d, wrap }: { d: Declaration; wrap: (label: string, value: string) => ReactNode }) {
  const i = d.information;
  return (
    <>
      {([["Ventes en suspension de TVA", i.suspended], ["Ventes exonérées", i.exempt], ["Exportations", i.exports], ["Achats sans TVA", i.untaxedPurchases], ["Retenues subies (à déduire de l'impôt annuel)", i.suffered]] as const).map(([label, v]) => wrap(label, formatAmount(v)))}
    </>
  );
}
