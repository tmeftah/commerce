import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { Download, Percent, X } from "lucide-react";
import { toast } from "sonner";
import { amountToInput, formatAmount, formatRate, rateToInput, type PartyKind } from "@app/shared";
import { api, type Paged } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { download, toCsv } from "@/lib/csv";
import { formatDate, todayISO } from "@/lib/utils";
import type { Column } from "@/components/data-table";
import { ListPage, useServerList } from "@/components/list-page";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { Badge, Tabs } from "@/components/ui/misc";
import { kindFromSlug, KIND_SLUGS, usePaymentSettings, viewPerms } from "./api";

type GroupBy = "month" | "year" | "party" | "rate";

/** One withholding, or the sum of several when the list is grouped. */
interface Row {
  id?: number;
  number: string;
  date: string;
  amount: number;
  withholdingBase: number;
  withholdingBp: number;
  withholdingRef: string | null;
  documents: string | null;
  key: string;
  count: number;
  base: number;
  net: number;
  withholding: number;
  partyName: string;
  partyCode: string;
  matriculeFiscal: string | null;
}
interface Result extends Paged<Row> {
  groupBy: GroupBy | null;
  totals: { count: number; base: number; withholding: number; net: number };
  years: string[];
  party: { id: number; name: string } | null;
}

const MONTHS = ["Janvier", "Février", "Mars", "Avril", "Mai", "Juin", "Juillet", "Août", "Septembre", "Octobre", "Novembre", "Décembre"];
const PATH = "/payments/withholdings";

/** Retenues à la source: made on suppliers (to declare) or undergone from customers (to deduct). */
export function WithholdingsPage() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { can } = useAuth();
  const settings = usePaymentSettings();
  const [exporting, setExporting] = useState(false);

  const kinds = (["supplier", "customer"] as PartyKind[]).filter((k) => viewPerms(k).some(can));
  const asked = kindFromSlug(params.get("kind") ?? undefined);
  const kind = asked && kinds.includes(asked) ? asked : kinds[0];
  const thisYear = todayISO().slice(0, 4);
  const year = params.get("year") ?? thisYear; // "all": since the beginning
  const month = year === "all" ? "" : params.get("month") ?? "";
  const group = params.get("group") ?? "";
  const partyId = params.get("partyId");
  const rate = params.get("rate");
  const missing = kind === "customer" && params.get("missing") === "1";
  const filters = {
    from: year === "all" ? undefined : `${year}-${month || "01"}-01`,
    to: year === "all" ? undefined : `${year}-${month || "12"}-31`, // compared as text: fine for shorter months
    partyId,
    rate,
    missing: missing ? "1" : undefined,
    groupBy: group,
  };
  const list = useServerList<Row>(`${PATH}/${kind}`, filters, 100, kind);
  const data = list.query.data as Result | undefined;
  // while another grouping loads, the previous rows stay on screen: show them with their own columns
  const shown = data?.groupBy ?? null;
  const party = kind === "customer" ? "Client" : "Fournisseur";

  const change = (values: Record<string, string>, replace = true) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(values)) v ? next.set(k, v) : next.delete(k);
    setParams(next, { replace });
  };
  const open = (r: Row) => {
    if (!shown) return navigate(`/payments/${r.id}`);
    const only: Record<string, string> = { month: { year: r.key.slice(0, 4), month: r.key.slice(5) }, year: { year: r.key, month: "" }, party: { partyId: r.key }, rate: { rate: r.key } }[shown];
    change({ ...only, group: "" }, false);
  };
  const rateLabel = (bp: number) => settings.data?.withholdingRates.find((r) => r.bp === bp)?.label;
  const groupLabel = (r: Row) =>
    shown === "month" ? `${MONTHS[Number(r.key.slice(5)) - 1]} ${r.key.slice(0, 4)}` : shown === "party" ? r.partyName : shown === "rate" ? formatRate(Number(r.key)) : r.key;
  const years = [...new Set([thisYear, ...(year === "all" ? [] : [year]), ...(data?.years ?? [])])].sort().reverse();

  /** Everything selected, not only the page on screen. */
  const exportCsv = async () => {
    setExporting(true);
    try {
      const rows: Row[] = [];
      let res: Result;
      let page = 1;
      do {
        res = await api.get<Result>(`${PATH}/${kind}`, { ...filters, q: list.q, page: page++, pageSize: 500 });
        rows.push(...res.items);
      } while (res.items.length && rows.length < res.total);
      const a = amountToInput;
      const t = res.totals;
      const lines = group
        ? [
            [{ month: "Mois", year: "Année", party, rate: "Taux (%)" }[group as GroupBy], ...(group === "party" ? ["Matricule fiscal"] : []), "Nombre", "Base TTC", "Retenue", "Net"],
            ...rows.map((r) => [group === "party" ? r.partyName : group === "rate" ? rateToInput(Number(r.key)) : r.key, ...(group === "party" ? [r.matriculeFiscal] : []), r.count, a(r.base), a(r.withholding), a(r.net)]),
            ["Total", ...(group === "party" ? [""] : []), t.count, a(t.base), a(t.withholding), a(t.net)],
          ]
        : [
            ["Date", "Règlement", party, "Matricule fiscal", "Factures", "N° certificat", "Taux (%)", "Base TTC", "Retenue", "Net"],
            ...rows.map((r) => [formatDate(r.date), r.number, r.partyName, r.matriculeFiscal, r.documents, r.withholdingRef, rateToInput(r.withholdingBp), a(r.withholdingBase), a(r.withholding), a(r.amount)]),
            ["Total", "", "", "", "", "", "", a(t.base), a(t.withholding), a(t.net)],
          ];
      const period = year === "all" ? "toutes" : month ? `${year}-${month}` : year;
      download(`retenues-${KIND_SLUGS[kind]}-${missing ? "sans-certificat-" : ""}${period}.csv`, toCsv(lines));
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setExporting(false);
    }
  };

  const amounts: Column<Row>[] = [
    { key: "base", header: "Base TTC", width: "130px", align: "right", cell: (r) => formatAmount(shown ? r.base : r.withholdingBase) },
    { key: "withholding", header: "Retenue", width: "120px", align: "right", cell: (r) => <span className="font-medium">{formatAmount(r.withholding)}</span> },
    { key: "net", header: kind === "customer" ? "Net reçu" : "Net payé", width: "130px", align: "right", cell: (r) => <span className="text-fg-muted">{formatAmount(shown ? r.net : r.amount)}</span> },
  ];
  const mf: Column<Row> = { key: "mf", header: "Matricule fiscal", width: "160px", cell: (r) => <span className="font-mono text-[12px] text-fg-muted">{r.matriculeFiscal ?? "—"}</span> };
  const columns: Column<Row>[] = shown
    ? [
        {
          key: "group", header: { month: "Mois", year: "Année", party, rate: "Taux" }[shown],
          cell: (r) => <><span className="font-medium">{groupLabel(r)}</span>{shown === "rate" && <span className="ml-2 text-fg-muted">{rateLabel(Number(r.key))}</span>}</>,
        },
        ...(shown === "party" ? [mf] : []),
        { key: "count", header: "Règlements", width: "110px", align: "right", cell: (r) => <span className="text-fg-muted">{r.count}</span> },
        ...amounts,
      ]
    : [
        { key: "date", header: "Date", width: "100px", cell: (r) => <span className="tnum text-fg-muted">{formatDate(r.date)}</span> },
        { key: "number", header: "Règlement", width: "120px", cell: (r) => <span className="font-mono text-[12px]">{r.number}</span> },
        { key: "party", header: party, cell: (r) => <div className="whitespace-nowrap py-1 leading-tight"><div className="font-medium">{r.partyName}</div><div className="font-mono text-[11px] text-fg-subtle">{r.matriculeFiscal}</div></div> },
        { key: "documents", header: "Factures", width: "150px", cell: (r) => <span className="font-mono text-[12px] text-fg-muted">{r.documents ?? "—"}</span> },
        { key: "ref", header: "N° certificat", width: "130px", cell: (r) => r.withholdingRef ? <span className="font-mono text-[12px] text-fg-muted">{r.withholdingRef}</span> : kind === "customer" ? <Badge tone="warn">Manquant</Badge> : "—" },
        { key: "rate", header: "Taux", width: "70px", align: "right", cell: (r) => <span className="text-fg-muted">{formatRate(r.withholdingBp)}</span> },
        ...amounts,
      ];

  return (
    <ListPage
      key={kind}
      title="Retenues à la source"
      subtitle={kind === "customer" ? "Retenues par les clients sur leurs règlements" : "Retenues opérées sur les règlements fournisseurs"}
      list={list}
      rowKey={(r) => r.id ?? r.key}
      onOpen={open}
      searchPlaceholder={`${party}, n° de règlement ou de certificat…`}
      emptyIcon={<Percent size={18} />}
      emptyText={missing ? "Aucun certificat manquant" : "Aucune retenue sur la période"}
      actions={<Button icon={<Download size={14} />} onClick={exportCsv} disabled={exporting || !list.rows.length}>Exporter</Button>}
      tabs={
        kinds.length > 1 && (
          <Tabs
            value={kind}
            onChange={(k) => change({ kind: k === "supplier" ? "" : KIND_SLUGS[k], partyId: "", rate: "", missing: "" })}
            tabs={[{ value: "supplier", label: "Fournisseurs" }, { value: "customer", label: "Clients" }]}
          />
        )
      }
      filters={
        <>
          <Select className="w-[92px] shrink-0" aria-label="Année" value={year} onChange={(e) => change({ year: e.target.value === thisYear ? "" : e.target.value, ...(e.target.value === "all" ? { month: "" } : {}) })}>
            <option value="all">Toutes</option>
            {years.map((y) => <option key={y} value={y}>{y}</option>)}
          </Select>
          <Select className="w-[126px] shrink-0" aria-label="Mois" value={month} disabled={year === "all"} onChange={(e) => change({ month: e.target.value })}>
            <option value="">Toute l'année</option>
            {MONTHS.map((m, i) => <option key={m} value={String(i + 1).padStart(2, "0")}>{m}</option>)}
          </Select>
          <Select className="w-[166px] shrink-0" aria-label="Regroupement" value={group} onChange={(e) => change({ group: e.target.value, ...(e.target.value === "year" ? { year: "all", month: "" } : {}) })}>
            <option value="">Sans regroupement</option>
            <option value="month">Par mois</option>
            <option value="year">Par année</option>
            <option value="party">Par {party.toLowerCase()}</option>
            <option value="rate">Par taux</option>
          </Select>
          {kind === "customer" && (
            <label className="flex h-8 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap text-[12.5px] text-fg-muted">
              <input type="checkbox" className="accent-[var(--accent)]" checked={missing} onChange={(e) => change({ missing: e.target.checked ? "1" : "" })} />
              Certificat manquant
            </label>
          )}
          {partyId && <FilterChip label={data?.party?.name ?? party} onRemove={() => change({ partyId: "" })} />}
          {rate && <FilterChip label={`Taux ${formatRate(Number(rate))}`} onRemove={() => change({ rate: "" })} />}
        </>
      }
      footer={
        data && list.rows.length > 0 && (
          <div className="flex h-10 items-center justify-end gap-6 border-t border-border bg-panel px-6 text-[12px] text-fg-muted">
            <span>Base TTC : <span className="tnum text-fg">{formatAmount(data.totals.base)}</span></span>
            <span>Net : <span className="tnum text-fg">{formatAmount(data.totals.net)}</span></span>
            <span>Total des retenues : <span className="tnum font-semibold text-fg">{formatAmount(data.totals.withholding)}</span></span>
          </div>
        )
      }
      columns={columns}
    />
  );
}

function FilterChip({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <button type="button" onClick={onRemove} title="Retirer ce filtre" className="flex h-7 max-w-[220px] shrink-0 items-center gap-1.5 rounded-md border border-border bg-subtle px-2 text-[12px] text-fg-muted hover:text-fg">
      <span className="truncate">{label}</span>
      <X size={12} className="shrink-0" />
    </button>
  );
}
