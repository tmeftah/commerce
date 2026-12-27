import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { ChevronLeft, ChevronRight, Download } from "lucide-react";
import { amountToInput, formatAmount, formatRate, periodLabel, rateToInput, shiftPeriod } from "@app/shared";
import { download, toCsv } from "@/lib/csv";
import { useHotkey } from "@/lib/hotkeys";
import { formatDate, todayISO } from "@/lib/utils";
import { DataTable, type Column } from "@/components/data-table";
import { LoadError, loadFailed } from "@/components/load-error";
import { Button } from "@/components/ui/button";
import { Badge, EmptyState, PageHeader, Tabs } from "@/components/ui/misc";
import { capital, useJournal, useMayOpen, type JournalKind, type JournalRow, type WithholdingRow } from "./api";

const KINDS: { value: JournalKind; label: string }[] = [
  { value: "sales", label: "Ventes" },
  { value: "purchases", label: "Achats" },
  { value: "withheld", label: "Retenues opérées" },
  { value: "suffered", label: "Retenues subies" },
];

type Cell = string | number | null;
/** A column of the table and of the exported file. */
interface Col<T> extends Column<T> {
  csv: (r: T) => Cell;
  /** Summed at the bottom. */
  sum?: (r: T) => number;
}

/** Monthly journals: the documents behind each figure of the declaration. */
export function JournalsPage() {
  const [params, setParams] = useSearchParams();
  const thisMonth = todayISO().slice(0, 7);
  const kind = KINDS.find((k) => k.value === params.get("kind"))?.value ?? "sales";
  const asked = params.get("period") ?? "";
  const period = /^20\d{2}-(0[1-9]|1[0-2])$/.test(asked) && asked <= thisMonth ? asked : thisMonth;
  const change = (x: { kind?: JournalKind; period?: string }) => setParams({ kind: x.kind ?? kind, period: x.period ?? period }, { replace: true });
  useHotkey("pageup", () => change({ period: shiftPeriod(period, -1) }));
  useHotkey("pagedown", () => change({ period: shiftPeriod(period, 1) }), { enabled: period < thisMonth });
  const nav = {
    period,
    tabs: <Tabs value={kind} onChange={(k) => change({ kind: k })} tabs={KINDS} />,
    months: (
      <>
        <Button size="icon" variant="ghost" onClick={() => change({ period: shiftPeriod(period, -1) })} title="Mois précédent (PgUp)" aria-label="Mois précédent"><ChevronLeft size={15} /></Button>
        <span className="w-[120px] text-center text-[13px] font-medium">{capital(periodLabel(period))}</span>
        <Button size="icon" variant="ghost" disabled={period >= thisMonth} onClick={() => change({ period: shiftPeriod(period, 1) })} title="Mois suivant (PgDn)" aria-label="Mois suivant"><ChevronRight size={15} /></Button>
      </>
    ),
  };
  return kind === "sales" || kind === "purchases" ? <Documents key={kind} kind={kind} {...nav} /> : <Withholdings key={kind} kind={kind} {...nav} />;
}

interface Nav { period: string; tabs: React.ReactNode; months: React.ReactNode }

/** Credit notes count against the invoices. */
const signed = (r: JournalRow, n: number) => (r.type === "credit_note" ? -n || 0 : n);
const mono = (v: string | null) => <span className="font-mono text-[12px] text-fg-muted">{v ?? "—"}</span>;
const money = <T,>(key: string, header: string, of: (r: T) => number, width = "112px"): Col<T> => ({
  key, header, width, align: "right", csv: (r) => amountToInput(of(r)), sum: of, cell: (r) => (of(r) ? formatAmount(of(r)) : <span className="text-fg-subtle">—</span>),
});

function Documents({ kind, ...nav }: { kind: "sales" | "purchases" } & Nav) {
  const navigate = useNavigate();
  const mayOpen = useMayOpen();
  const q = useJournal<JournalRow>(kind, nav.period);
  const rows = q.data?.items ?? [];
  const cols = useMemo(() => {
    const rates = [...new Set(rows.flatMap((r) => r.taxGroups.map((g) => g.rateBp)))].sort((a, b) => a - b);
    const group = (r: JournalRow, bp: number) => r.taxGroups.find((g) => g.rateBp === bp);
    const out: Col<JournalRow>[] = [
      { key: "date", header: "Date", width: "92px", csv: (r) => formatDate(r.date), cell: (r) => <span className="tnum text-fg-muted">{formatDate(r.date)}</span> },
      { key: "number", header: "N°", width: "130px", csv: (r) => r.number, cell: (r) => <span className="flex items-center gap-1.5 font-mono text-[12px]">{r.number}{r.type === "credit_note" && <Badge>Avoir</Badge>}</span> },
      ...(kind === "purchases" ? [{ key: "ref", header: "N° fournisseur", width: "120px", csv: (r: JournalRow) => r.supplierReference, cell: (r: JournalRow) => mono(r.supplierReference) },
        { key: "received", header: "Reçue le", width: "92px", csv: (r: JournalRow) => (r.receivedOn ? formatDate(r.receivedOn) : null), cell: (r: JournalRow) => <span className="tnum text-fg-muted">{r.receivedOn ? formatDate(r.receivedOn) : "—"}</span> }] : []),
      { key: "party", header: kind === "sales" ? "Client" : "Fournisseur", csv: (r) => r.partyName, cell: (r) => <div className="min-w-[130px] py-1 leading-tight"><div className="font-medium">{r.partyName}</div><div className="font-mono text-[11px] text-fg-subtle">{r.matriculeFiscal ?? "sans matricule fiscal"}</div></div> },
      ...rates.flatMap((bp): Col<JournalRow>[] => (bp
        ? [money(`b${bp}`, `HT ${formatRate(bp)}`, (r) => signed(r, group(r, bp)?.base ?? 0)), money(`t${bp}`, `TVA ${formatRate(bp)}`, (r) => signed(r, group(r, bp)?.amount ?? 0), "104px")]
        : [money("b0", "Sans TVA", (r) => signed(r, group(r, 0)?.base ?? 0))])),
      money("stamp", "Timbre", (r) => signed(r, r.stamp), "76px"),
      money("total", "TTC", (r) => signed(r, r.total)),
    ];
    return out;
  }, [rows, kind]);
  const only: Col<JournalRow>[] = [
    { key: "mf", header: "Matricule fiscal", csv: (r) => r.matriculeFiscal, cell: () => null },
    { key: "type", header: "Type", csv: (r) => (r.type === "invoice" ? "Facture" : "Avoir"), cell: () => null },
    ...(kind === "sales" ? [{ key: "att", header: "N° attestation", csv: (r: JournalRow) => (r.vatExempt ? r.exemptionRef : null), cell: () => null }] : []),
  ];
  return <Journal q={q} rows={rows} cols={cols} extra={only} name={kind === "sales" ? "ventes" : "achats"} empty="Aucune facture validée ce mois-ci" onOpen={mayOpen(`/${kind}/`) ? (r) => navigate(`/${kind}/${r.id}`) : undefined} {...nav} />;
}

function Withholdings({ kind, ...nav }: { kind: "withheld" | "suffered" } & Nav) {
  const navigate = useNavigate();
  const mayOpen = useMayOpen();
  const q = useJournal<WithholdingRow>(kind, nav.period);
  const cols: Col<WithholdingRow>[] = [
    { key: "date", header: "Date", width: "92px", csv: (r) => formatDate(r.date), cell: (r) => <span className="tnum text-fg-muted">{formatDate(r.date)}</span> },
    { key: "number", header: "Règlement", width: "120px", csv: (r) => r.number, cell: (r) => <span className="font-mono text-[12px]">{r.number}</span> },
    { key: "party", header: kind === "withheld" ? "Fournisseur" : "Client", csv: (r) => r.partyName, cell: (r) => <div className="py-1 leading-tight"><div className="font-medium">{r.partyName}</div><div className="font-mono text-[11px] text-fg-subtle">{r.matriculeFiscal ?? "sans matricule fiscal"}</div></div> },
    { key: "documents", header: "Factures", width: "170px", csv: (r) => r.documents, cell: (r) => mono(r.documents) },
    { key: "certificate", header: "N° certificat", width: "140px", csv: (r) => r.certificate, cell: (r) => mono(r.certificate) },
    { key: "rate", header: "Taux", width: "70px", align: "right", csv: (r) => rateToInput(r.rateBp), cell: (r) => <span className="text-fg-muted">{formatRate(r.rateBp)}</span> },
    money("base", "Base TTC", (r) => r.base, "130px"),
    money("amount", "Retenue", (r) => r.amount, "120px"),
  ];
  const mf: Col<WithholdingRow> = { key: "mf", header: "Matricule fiscal", csv: (r) => r.matriculeFiscal, cell: () => null };
  return <Journal q={q} rows={q.data?.items ?? []} cols={cols} extra={[mf]} name={kind === "withheld" ? "retenues-operees" : "retenues-subies"} empty="Aucune retenue ce mois-ci" onOpen={mayOpen("/payments/") ? (r) => navigate(`/payments/${r.id}`) : undefined} {...nav} />;
}

function Journal<T extends { id: number }>({ q, rows, cols, extra, name, empty, onOpen, period, tabs, months }: {
  q: ReturnType<typeof useJournal<T>>; rows: T[]; cols: Col<T>[]; /** Only in the file. */ extra: Col<T>[]; name: string; empty: string; onOpen?: (r: T) => void;
} & Nav) {
  const [active, setActive] = useState(0);
  const total = (c: Col<T>) => rows.reduce((s, r) => s + c.sum!(r), 0);
  const exportCsv = () => {
    const all = [...cols, ...extra];
    download(`journal-${name}-${period}.csv`, toCsv([all.map((c) => String(c.header)), ...rows.map((r) => all.map((c) => c.csv(r))), all.map((c, i) => (c.sum ? amountToInput(total(c)) : i ? "" : "Total"))]));
  };
  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Journaux" subtitle="Le détail des montants déclarés, avoirs en négatif" actions={<>{months}<Button icon={<Download size={14} />} disabled={!rows.length} onClick={exportCsv}>Exporter</Button></>}>
        {tabs}
      </PageHeader>
      <div className="min-h-0 flex-1 overflow-auto">
        <DataTable rows={rows} columns={cols} rowKey={(r) => r.id} loading={q.isLoading} active={active} onActiveChange={setActive} onOpen={onOpen} empty={loadFailed(q) ? <LoadError query={q} /> : <EmptyState title={empty} />} />
      </div>
      {rows.length > 0 && (
        <div className="flex min-h-10 flex-wrap items-center justify-end gap-x-6 gap-y-1 border-t border-border bg-panel px-6 py-2 text-[12px] text-fg-muted">
          {cols.filter((c) => c.sum).map((c) => <span key={c.key}>{c.header} : <span className="tnum font-medium text-fg">{formatAmount(total(c))}</span></span>)}
        </div>
      )}
    </div>
  );
}
