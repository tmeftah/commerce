import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { Boxes, ClipboardCheck, Hash, SlidersHorizontal } from "lucide-react";
import { formatAmount, formatQty } from "@app/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { copyText } from "@/lib/clipboard";
import { useSave } from "@/lib/form";
import { cn } from "@/lib/utils";
import { useArticleEntries } from "@/components/article-menu";
import type { RowMenuDef } from "@/components/row-menu";
import { ListPage, useServerList } from "@/components/list-page";
import { Button } from "@/components/ui/button";
import { QtyInput, Select } from "@/components/ui/input";
import { Badge, Tabs } from "@/components/ui/misc";
import { Slot } from "@/modules/slots";
import { useWarehouses, type LevelRow } from "./api";

type Filter = "" | "instock" | "low" | "empty" | "negative";

export function StockPage() {
  const navigate = useNavigate();
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const warehouses = useWarehouses();
  const warehouseId = Number(params.get("warehouseId")) || null;
  const filter = (params.get("filter") ?? "") as Filter;
  const list = useServerList<LevelRow>("/stock/levels", { warehouseId, filter });
  const data = list.query.data as { value?: number; low?: number } | undefined;
  const canCosts = can("products.costs.view");
  const canMin = can("stock.adjustments.manage") && !!warehouseId;

  const articleEntries = useArticleEntries();
  const menu = (r: LevelRow): RowMenuDef => {
    const entries = articleEntries({ productId: r.productId, name: r.label, variantId: r.variantId, stocked: true, warehouseId });
    return {
      groups: [
        entries.filter((e) => e.id !== "card").map((e) => (e.id === "movements" ? { ...e, shortcut: "enter" } : e)),
        [...entries.filter((e) => e.id === "card"), { id: "copy", label: "Copier la référence", icon: Hash, run: () => void copyText(r.sku) }],
      ],
    };
  };

  const setParam = (k: string, v: string | null) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };

  return (
    <ListPage
      title="État du stock"
      subtitle={warehouseId ? warehouses.data?.find((w) => w.id === warehouseId)?.name : "Tous les dépôts"}
      list={list}
      rowKey={(r) => r.variantId}
      onOpen={(r) => navigate(`/stock/movements?variantId=${r.variantId}${warehouseId ? `&warehouseId=${warehouseId}` : ""}`)}
      menu={menu}
      searchPlaceholder="Article, référence, code-barres…"
      emptyIcon={<Boxes size={18} />}
      emptyText="Aucun article"
      actions={
        <div className="flex items-center gap-2">
          <Slot name="stock.levels.actions" warehouseId={warehouseId} />
          {can("stock.adjustments.manage") && <Button icon={<SlidersHorizontal size={13} />} onClick={() => navigate("/stock/operations/new/adjustment")}>Ajustement</Button>}
          {can("stock.counts.manage") && <Button icon={<ClipboardCheck size={13} />} onClick={() => navigate("/stock/operations/new/count")}>Inventaire</Button>}
        </div>
      }
      filters={
        <Select className="w-[200px]" value={warehouseId ?? ""} onChange={(e) => setParam("warehouseId", e.target.value || null)} aria-label="Dépôt">
          <option value="">Tous les dépôts</option>
          {warehouses.data?.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
        </Select>
      }
      tabs={
        <Tabs
          value={filter}
          onChange={(f) => setParam("filter", f || null)}
          tabs={[
            { value: "", label: "Tous" },
            { value: "instock", label: "En stock" },
            { value: "low", label: "Sous le seuil", count: filter === "low" ? undefined : data?.low || undefined },
            { value: "empty", label: "Rupture" },
            { value: "negative", label: "Négatif" },
          ]}
        />
      }
      footer={
        list.rows.length > 0 && (
          <div className="flex h-9 items-center justify-end gap-6 border-t border-border bg-panel px-6 text-[12px] text-fg-muted">
            <span className="mr-auto text-fg-subtle">Entrée : mouvements de l'article · réservé = commandes validées non livrées</span>
            {canCosts && data?.value != null && (
              <span>Valeur du stock (coût d'achat) : <span className="tnum font-medium text-fg">{formatAmount(data.value)}</span> DT</span>
            )}
          </div>
        )
      }
      columns={[
        { key: "sku", header: "Référence", width: "170px", cell: (r) => <span className="font-mono text-[12px] text-fg-muted">{r.sku}</span> },
        { key: "label", header: "Article", cell: (r) => <span className="font-medium">{r.label}</span> },
        { key: "onHand", header: "En stock", width: "120px", align: "right", cell: (r) => <Qty value={r.onHand} unit={r.unit} className={r.onHand < 0 ? "text-danger" : ""} /> },
        { key: "reserved", header: "Réservé", width: "100px", align: "right", cell: (r) => (r.reserved ? <Qty value={r.reserved} className="text-fg-muted" /> : <span className="text-fg-subtle">—</span>) },
        { key: "available", header: "Disponible", width: "110px", align: "right", cell: (r) => <Qty value={r.available} className={r.available <= 0 ? "font-medium text-danger" : "font-medium"} /> },
        {
          key: "min", header: "Seuil", width: canMin ? "130px" : "110px", align: "right",
          cell: (r) => (canMin ? <MinQtyCell row={r} warehouseId={warehouseId!} /> : (
            <span className="inline-flex items-center gap-2">
              {r.minQty != null && r.onHand < r.minQty && <Badge tone="warn">bas</Badge>}
              <span className="tnum text-fg-muted">{r.minQty != null ? formatQty(r.minQty) : "—"}</span>
            </span>
          )),
        },
        ...(canCosts
          ? [{ key: "value", header: "Valeur", width: "120px", align: "right" as const, cell: (r: LevelRow) => <span className="tnum text-fg-muted">{r.value != null ? formatAmount(r.value) : "—"}</span> }]
          : []),
      ]}
    />
  );
}

function Qty({ value, unit, className }: { value: number; unit?: string | null; className?: string }) {
  return (
    <span className={cn("tnum", className)}>
      {formatQty(value)}
      {unit && <span className="ml-1 text-[11px] font-normal text-fg-subtle">{unit}</span>}
    </span>
  );
}

/** Inline reorder threshold for one warehouse; saved on blur or Enter. */
function MinQtyCell({ row, warehouseId }: { row: LevelRow; warehouseId: number }) {
  const qc = useQueryClient();
  const save = useSave((minQty: number | null) => api.put("/stock/levels/min", { variantId: row.variantId, warehouseId, minQty }), {
    onSuccess: () => qc.invalidateQueries({ queryKey: ["/stock/levels"] }),
  });
  const [draft, setDraft] = useState<number | null>(row.minQty);
  useEffect(() => setDraft(row.minQty), [row.minQty]);
  const low = row.minQty != null && row.onHand < row.minQty;
  return (
    <span className="inline-flex items-center justify-end gap-2" onClick={(e) => e.stopPropagation()}>
      {low && <Badge tone="warn">bas</Badge>}
      <QtyInput
        className="h-7 w-[76px]"
        value={draft}
        placeholder="—"
        onValue={setDraft}
        onBlur={() => draft !== row.minQty && save.mutate(draft == null ? null : Math.max(0, draft))}
        onKeyDown={(e) => {
          if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); (e.target as HTMLInputElement).blur(); }
        }}
      />
    </span>
  );
}
