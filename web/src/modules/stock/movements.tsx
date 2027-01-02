import { Link, useNavigate, useSearchParams } from "react-router";
import { ArrowLeft, ArrowLeftRight, X } from "lucide-react";
import { formatQty } from "@app/shared";
import { useBack } from "@/lib/history";
import { useHotkey } from "@/lib/hotkeys";
import { formatDate } from "@/lib/utils";
import { cn } from "@/lib/utils";
import { ListPage, useServerList } from "@/components/list-page";
import { Select } from "@/components/ui/select";
import { MOVEMENT_LABELS, useWarehouses, type MovementKind } from "./api";

interface Movement {
  id: number;
  date: string;
  kind: MovementKind;
  quantity: number;
  variantId: number;
  sku: string;
  label: string;
  unit: string | null;
  warehouseId: number;
  warehouseName: string;
  sourceType: "sales" | "purchases" | "operation";
  sourceId: number;
  reference: string | null;
  userName: string | null;
  balance: number | null;
}

const KIND_FILTERS: { value: string; label: string }[] = [
  { value: "", label: "Tous les types" },
  { value: "sale,sale_cancel", label: "Ventes" },
  { value: "return,return_cancel", label: "Retours clients" },
  { value: "receipt,receipt_cancel", label: "Réceptions" },
  { value: "purchase_return,purchase_return_cancel", label: "Retours fournisseurs" },
  { value: "adjustment", label: "Ajustements" },
  { value: "transfer_out,transfer_in", label: "Transferts" },
  { value: "count", label: "Inventaires" },
];

const originUrl = (m: Movement) => (m.sourceType === "operation" ? `/stock/operations/${m.sourceId}` : `/${m.sourceType}/${m.sourceId}`);

export function MovementsPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const warehouses = useWarehouses();
  const variantId = Number(params.get("variantId")) || null;
  const warehouseId = Number(params.get("warehouseId")) || null;
  const kind = params.get("kind") ?? "";
  const list = useServerList<Movement>("/stock/movements", { variantId, warehouseId, kind }, 50, "", "stock.movements");
  const article = variantId ? list.rows[0] : null;

  // the movements of one article are opened from a list or a sheet: back to it as it was, selection included
  const back = useBack(`/stock${warehouseId ? `?warehouseId=${warehouseId}` : ""}`);
  useHotkey("escape", back, { enabled: !!variantId });

  const setParam = (k: string, v: string | null) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };

  return (
    <ListPage
      title={variantId ? (
        <span className="flex items-center gap-2.5">
          <button type="button" onClick={back} aria-label="Retour" className="rounded p-0.5 text-fg-subtle hover:bg-hover hover:text-fg" title="Retour (Esc)"><ArrowLeft size={16} /></button>
          Mouvements de stock
        </span>
      ) : "Mouvements de stock"}
      tableId="stock.movements"
      subtitle={
        variantId ? (
          <span className="inline-flex items-center gap-2">
            {article ? <><span className="font-mono">{article.sku}</span> · {article.label}</> : "Article filtré"}
            <button className="rounded p-0.5 text-fg-subtle hover:bg-hover hover:text-fg" onClick={() => setParam("variantId", null)} title="Tous les articles"><X size={12} /></button>
          </span>
        ) : undefined
      }
      list={list}
      rowKey={(r) => r.id}
      onOpen={(r) => navigate(originUrl(r))}
      searchPlaceholder="Article ou n° de document…"
      emptyIcon={<ArrowLeftRight size={18} />}
      emptyText="Aucun mouvement"
      filters={
        <div className="flex items-center gap-2">
          <Select className="w-[190px]" value={warehouseId ?? ""} onChange={(e) => setParam("warehouseId", e.target.value || null)} aria-label="Dépôt">
            <option value="">Tous les dépôts</option>
            {warehouses.data?.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </Select>
          <Select className="w-[170px]" value={kind} onChange={(e) => setParam("kind", e.target.value || null)} aria-label="Type">
            {KIND_FILTERS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
          </Select>
        </div>
      }
      columns={[
        { key: "date", header: "Date", width: "100px", cell: (r) => <span className="tnum text-fg-muted">{formatDate(r.date)}</span> },
        { key: "kind", header: "Type", width: "150px", cell: (r) => <span className="text-fg-muted">{MOVEMENT_LABELS[r.kind]}</span> },
        {
          key: "ref", header: "Origine", width: "140px",
          cell: (r) => (
            <Link to={originUrl(r)} onClick={(e) => e.stopPropagation()} className="font-mono text-[12px] hover:underline">
              {r.reference ?? `#${r.sourceId}`}
            </Link>
          ),
        },
        ...(variantId ? [] : [{ key: "article", header: "Article", cell: (r: Movement) => <span><span className="mr-2 font-mono text-[11.5px] text-fg-muted">{r.sku}</span>{r.label}</span> }]),
        { key: "wh", header: "Dépôt", width: "160px", cell: (r) => <span className="text-fg-muted">{r.warehouseName}</span> },
        {
          key: "qty", header: "Quantité", width: "120px", align: "right",
          cell: (r) => (
            <span className={cn("tnum font-medium", r.quantity < 0 && "text-fg-muted")}>
              {r.quantity > 0 ? "+" : "−"}{formatQty(Math.abs(r.quantity))}
              {r.unit && <span className="ml-1 text-[11px] font-normal text-fg-subtle">{r.unit}</span>}
            </span>
          ),
        },
        ...(variantId ? [{ key: "balance", header: "Solde", width: "110px", align: "right" as const, cell: (r: Movement) => <span className="tnum">{r.balance != null ? formatQty(r.balance) : ""}</span> }] : []),
        { key: "user", header: "Par", width: "140px", cell: (r) => <span className="text-fg-subtle">{r.userName ?? "—"}</span> },
      ]}
    />
  );
}
