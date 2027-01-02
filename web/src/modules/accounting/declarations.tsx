import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { formatAmount, periodLabel, type DeclarationStatus } from "@app/shared";
import { formatDate, todayISO } from "@/lib/utils";
import { DataTable } from "@/components/data-table";
import { LoadError, loadFailed } from "@/components/load-error";
import { Select } from "@/components/ui/select";
import { Badge, PageHeader } from "@/components/ui/misc";
import { Slot } from "../slots";
import { capital, DECLARATIONS, useYear, type MonthRow } from "./api";

const STATES: Record<DeclarationStatus, { label: string; tone: "ok" | "danger" | "warn" | "neutral" }> = {
  filed: { label: "Déposée", tone: "ok" },
  running: { label: "En cours", tone: "neutral" },
  due: { label: "À déposer", tone: "warn" },
  late: { label: "Non déposée", tone: "danger" },
};

/** The months of a year: what is filed, what is late, what is coming. */
export function DeclarationsPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const thisYear = todayISO().slice(0, 4);
  const year = params.get("year") ?? thisYear;
  const q = useYear(year);
  const [active, setActive] = useState(0);
  const years = [...new Set([year, ...Array.from({ length: 6 }, (_, i) => String(Number(thisYear) - i))])].sort().reverse();

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title="Déclarations mensuelles"
        subtitle="Calculées à partir des factures, avoirs et règlements validés"
        actions={
          <Select className="w-[92px]" aria-label="Année" value={year} onChange={(e) => { setActive(0); setParams(e.target.value === thisYear ? {} : { year: e.target.value }, { replace: true }); }}>
            {years.map((y) => <option key={y}>{y}</option>)}
          </Select>
        }
      />
      <div className="min-h-0 flex-1 overflow-auto">
        <DataTable
          tableId="accounting.declarations"
          rows={q.data?.items ?? []}
          rowKey={(r) => r.period}
          loading={q.isLoading}
          active={active}
          onActiveChange={setActive}
          onOpen={(r) => navigate(`${DECLARATIONS}/${r.period}`)}
          empty={loadFailed(q) ? <LoadError query={q} /> : undefined}
          columns={[
            { key: "period", header: "Mois", cell: (r) => <span className="whitespace-nowrap font-medium">{capital(periodLabel(r.period))}</span> },
            { key: "state", header: "État", width: "130px", cell: (r) => (r.refile ? <Badge tone="warn">Rectificative</Badge> : <Badge tone={STATES[r.state].tone}>{STATES[r.state].label}</Badge>) },
            { key: "deadline", header: "À déposer avant le", width: "150px", cell: (r) => <span className="tnum text-fg-muted">{formatDate(r.deadline)}</span> },
            { key: "filed", header: "Déposée le", width: "120px", cell: (r) => <span className="tnum text-fg-muted">{r.filedOn ? formatDate(r.filedOn) : "—"}</span> },
            { key: "ref", header: "N° de dépôt", width: "150px", cell: (r) => <span className="font-mono text-[12px] text-fg-muted">{r.reference ?? "—"}</span> },
            { key: "vat", header: "TVA à payer", width: "130px", align: "right", sum: (r) => r.vatDue, cell: (r) => formatAmount(r.vatDue) },
            // no total: the credit of a month is carried into the next one
            { key: "credit", header: "Crédit de TVA", width: "130px", align: "right", cell: (r) => <span className="text-fg-muted">{r.vatCredit ? formatAmount(r.vatCredit) : "—"}</span> },
            { key: "total", header: "Total à payer", width: "140px", align: "right", sum: (r) => r.total, cell: (r) => <span className="font-medium">{formatAmount(r.total)}</span> },
            // only when the accounts are kept here
            ...(q.data?.items.some((r) => r.books) ? [{ key: "payment", header: "Paiement", width: "200px", cell: (r: MonthRow) => (r.books ? <Slot name="declaration.payment" period={r.period} books={r.books} compact /> : <span className="text-fg-subtle">—</span>) }] : []),
          ]}
        />
      </div>
    </div>
  );
}
