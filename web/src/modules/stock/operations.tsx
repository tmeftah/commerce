import { useNavigate, useSearchParams } from "react-router";
import { ArrowRight, ClipboardCheck } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { formatDate } from "@/lib/utils";
import { ListPage, useServerList } from "@/components/list-page";
import { Select } from "@/components/ui/input";
import { Dot, Tabs } from "@/components/ui/misc";
import { editPerm, OPERATION_LABELS, OPERATION_TYPES, type OperationType } from "./api";

interface Row {
  id: number;
  type: OperationType;
  status: "draft" | "validated";
  number: string | null;
  date: string;
  reason: string | null;
  warehouseName: string;
  targetWarehouseName: string | null;
  lineCount: number;
  userName: string | null;
}

export function OperationStatus({ status }: { status: "draft" | "validated" }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[12px] text-fg-muted">
      <Dot tone={status === "validated" ? "ok" : "warn"} />
      {status === "validated" ? "Validé" : "Brouillon"}
    </span>
  );
}

export function OperationsPage() {
  const navigate = useNavigate();
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const type = (params.get("type") ?? "") as OperationType | "";
  const status = params.get("status") ?? "";
  const list = useServerList<Row>("/stock/operations", { type, status });
  // "n" creates an operation of the selected tab (an adjustment from "Tous")
  const createType: OperationType = type || "adjustment";

  const setParam = (k: string, v: string | null) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };

  return (
    <ListPage
      title="Opérations de stock"
      tableId="stock.operations"
      filtersId="stock.operations"
      list={list}
      rowKey={(r) => r.id}
      onOpen={(r) => navigate(`/stock/operations/${r.id}`)}
      onCreate={can(editPerm(createType)) ? () => navigate(`/stock/operations/new/${createType}`) : undefined}
      createLabel={OPERATION_LABELS[createType].newLabel}
      searchPlaceholder="N° ou motif…"
      emptyIcon={<ClipboardCheck size={18} />}
      emptyText="Aucune opération"
      filters={
        <Select className="w-[150px]" value={status} onChange={(e) => setParam("status", e.target.value || null)} aria-label="Statut">
          <option value="">Tous les statuts</option>
          <option value="draft">Brouillons</option>
          <option value="validated">Validées</option>
        </Select>
      }
      tabs={
        <Tabs
          value={type}
          onChange={(t) => setParam("type", t || null)}
          tabs={[{ value: "" as const, label: "Toutes" }, ...OPERATION_TYPES.map((t) => ({ value: t, label: OPERATION_LABELS[t].many }))]}
        />
      }
      columns={[
        { key: "number", header: "N°", width: "130px", cell: (r) => (r.number ? <span className="font-mono text-[12px] font-medium">{r.number}</span> : <span className="text-fg-subtle">Brouillon #{r.id}</span>) },
        { key: "type", header: "Type", width: "120px", cell: (r) => OPERATION_LABELS[r.type].one },
        { key: "date", header: "Date", width: "100px", cell: (r) => <span className="tnum text-fg-muted">{formatDate(r.date)}</span> },
        {
          key: "wh", header: "Dépôt", width: "260px",
          cell: (r) => (
            <span className="inline-flex items-center gap-1.5 text-fg-muted">
              {r.warehouseName}
              {r.targetWarehouseName && <><ArrowRight size={12} className="text-fg-subtle" />{r.targetWarehouseName}</>}
            </span>
          ),
        },
        { key: "reason", header: "Motif", cell: (r) => <span className="text-fg-muted">{r.reason}</span> },
        { key: "lines", header: "Lignes", width: "80px", align: "right", cell: (r) => <span className="tnum text-fg-muted">{r.lineCount}</span> },
        { key: "status", header: "Statut", width: "110px", cell: (r) => <OperationStatus status={r.status} /> },
        { key: "user", header: "Créé par", width: "140px", cell: (r) => <span className="text-fg-subtle">{r.userName ?? "—"}</span> },
      ]}
    />
  );
}
