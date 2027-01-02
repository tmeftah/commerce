import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { Boxes, ClipboardCheck, Hash, ListChecks, SlidersHorizontal, X } from "lucide-react";
import { ABC_GROUPS, formatAmount, formatQty, type AbcFilter, type AbcGroup } from "@app/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { copyText } from "@/lib/clipboard";
import { useSave } from "@/lib/form";
import { useSelection } from "@/lib/selection";
import { useHotkey } from "@/lib/hotkeys";
import { cn } from "@/lib/utils";
import { useArticleEntries } from "@/components/article-menu";
import type { RowMenuDef } from "@/components/row-menu";
import { ListPage, useServerList } from "@/components/list-page";
import { Button } from "@/components/ui/button";
import { QtyInput } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { AbcMark } from "@/components/abc-mark";
import { Badge, Tabs } from "@/components/ui/misc";
import { Slot } from "@/modules/slots";
import { useWarehouses, type LevelRow } from "./api";

/** As many as an order takes. */
const MAX = 500;
type Ticked = LevelRow & { id: number };
const isLow = (r: LevelRow) => r.minQty != null && r.onHand < r.minQty;
const movements = (r: LevelRow, warehouseId: number | null) => `/stock/movements?variantId=${r.variantId}${warehouseId ? `&warehouseId=${warehouseId}` : ""}`;
const ticked = (r: LevelRow): Ticked => ({ ...r, id: r.variantId });

type Filter = "" | "instock" | "low" | "empty" | "negative";

export function StockPage() {
  const navigate = useNavigate();
  const { can, hasModule } = useAuth();
  const [params, setParams] = useSearchParams();
  const warehouses = useWarehouses();
  const warehouseId = Number(params.get("warehouseId")) || null;
  const filter = (params.get("filter") ?? "") as Filter;
  const abc = params.get("abc") ?? "";
  const levels = useServerList<LevelRow>("/stock/levels", { warehouseId, filter, abc }, 50, "", "stock.levels");
  const rows = useMemo(() => levels.rows.map(ticked), [levels.rows]);
  const list = { ...levels, rows } as unknown as ReturnType<typeof useServerList<Ticked>>;
  // ticked to be ordered: kept from one tab to another, so that a few more can join those below their threshold
  const canOrder = hasModule("purchases") && can("purchases.order.edit");
  const selection = useSelection(list, String(warehouseId), MAX, true);
  useHotkey("escape", selection.clear, { enabled: selection.rows.length > 0 });
  /** Selects every page of what is listed, or of its articles below their threshold, which are then the ones shown. */
  const selectAll = useSave((state: Filter) => api.get<{ items: LevelRow[] }>("/stock/levels", { q: levels.q, pageSize: MAX, warehouseId, filter: state, abc, sort: levels.sort }), {
    once: true,
    onSuccess: (r) => selection.set(r.items.map(ticked), true),
  });
  const groups = useQuery({ queryKey: ["/stock/levels", "abc", warehouseId], queryFn: () => api.get<AbcGroup[]>("/stock/levels/abc", { warehouseId }), placeholderData: keepPreviousData });
  const data = list.query.data as { low?: number } | undefined;
  /** Counted by the server within what is listed: on the other tabs it isn't the whole. */
  const low = filter === "" || filter === "low" ? data?.low ?? 0 : 0;
  const canCosts = can("products.costs.view");
  const canMin = can("stock.adjustments.manage") && !!warehouseId;

  const lowLeft = low - selection.rows.filter(isLow).length;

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
    <ListPage<Ticked>
      title="État du stock"
      tableId="stock.levels"
      subtitle={warehouseId ? warehouses.data?.find((w) => w.id === warehouseId)?.name : "Tous les dépôts"}
      list={list}
      rowKey={(r) => r.variantId}
      onOpen={(r) => navigate(movements(r, warehouseId))}
      menu={menu}
      selection={canOrder ? selection : undefined}
      clickSelects
      searchPlaceholder="Article, référence, code-barres…"
      emptyIcon={<Boxes size={18} />}
      emptyText="Aucun article"
      actions={
        <div className="flex items-center gap-2">
          {canOrder && lowLeft > 0 && (
            <Button icon={<ListChecks size={13} />} loading={selectAll.isPending} onClick={async () => {
              if (await selectAll.mutateAsync("low").catch(() => null)) setParam("filter", "low");
            }}>{low > 1 ? `Sélectionner les ${low} sous le seuil` : "Sélectionner l'article sous le seuil"}</Button>
          )}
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
      tabs={<>
        {!!groups.data?.length && <Classes groups={groups.data} abc={abc} filter={filter} onPick={(key, low) => {
          const next = new URLSearchParams(params);
          const same = abc === key && (filter === "low") === low;
          if (same) next.delete("abc"); else next.set("abc", key);
          if (low && !same) next.set("filter", "low"); else if (filter === "low" || key === "none") next.delete("filter");
          setParams(next, { replace: true });
        }} />}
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
      </>}
      footer={
        canOrder && selection.rows.length > 0 ? (
          <SelectionBar count={selection.rows.length} elsewhere={selection.elsewhere} total={Math.min(list.total, MAX)} more={selection.rows.length - selection.elsewhere < Math.min(list.total, MAX) && list.total > rows.length} loading={selectAll.isPending} onAll={() => selectAll.mutate(filter)} onClear={selection.clear}>
            <Slot name="stock.levels.selection" warehouseId={warehouseId} variantIds={selection.rows.map((r) => r.variantId)} />
          </SelectionBar>
        ) : list.rows.length > 0 && (canOrder ? (
          <div className="flex h-12 items-center border-t border-border bg-panel px-6 text-[12px] text-fg-subtle">Cliquez sur les articles à commander · un clic sur la quantité en stock montre ses mouvements</div>
        ) : (
          <div className="flex h-9 items-center border-t border-border bg-panel px-6 text-[12px] text-fg-subtle">
            Entrée : mouvements de l'article · réservé = commandes validées non livrées{canCosts && " · valeur au coût d'achat"} · rapide = se vend environ chaque semaine
          </div>
        ))
      }
      columns={[
        { key: "sku", header: "Référence", width: "150px", cell: (r) => <span className="font-mono text-[12px] text-fg-muted">{r.sku}</span> },
        { key: "label", header: "Article", cell: (r) => <span className="font-medium">{r.label}</span> },
        {
          key: "abc", header: "Classe", width: "104px",
          cell: (r) => (
            <span className="inline-flex items-center gap-2" title={`${ABC_GROUPS[r.abc ?? "none"].name}. ${r.sales} ${r.sales > 1 ? "ventes" : "vente"} en 90 jours.`}>
              <AbcMark group={r.abc ?? "none"} />
              {r.fast && <span className="text-[11.5px] text-fg-muted">rapide</span>}
            </span>
          ),
        },
        { key: "onHand", header: "En stock", width: "120px", align: "right", cell: (r) => {
          const qty = <Qty value={r.onHand} unit={r.unit} className={r.onHand < 0 ? "text-danger" : ""} />;
          if (!can("stock.movements.view")) return qty;
          return <Link to={movements(r, warehouseId)} tabIndex={-1} title="Voir ses mouvements" onClick={(e) => e.stopPropagation()} className="-mx-1.5 rounded px-1.5 py-1 underline decoration-border-strong decoration-dotted underline-offset-4 hover:bg-muted hover:decoration-solid">{qty}</Link>;
        } },
        { key: "reserved", header: "Réservé", width: "100px", align: "right", cell: (r) => (r.reserved ? <Qty value={r.reserved} className="text-fg-muted" /> : <span className="text-fg-subtle">—</span>) },
        { key: "available", header: "Disponible", width: "110px", align: "right", cell: (r) => <Qty value={r.available} className={r.available <= 0 ? "font-medium text-danger" : "font-medium"} /> },
        { key: "cover", header: "Stock pour", width: "110px", align: "right", cell: (r) => <span className={cn("tnum", r.cover != null && r.cover <= SOON ? "font-medium text-danger" : "text-fg-muted")} title="Au rythme des ventes des 90 derniers jours">{r.cover == null ? "—" : r.cover > 365 ? "plus d'un an" : `${r.cover} ${r.cover > 1 ? "jours" : "jour"}`}</span> },
        {
          key: "min", header: "Seuil", width: canMin ? "130px" : "110px", align: "right",
          cell: (r) => (canMin ? <MinQtyCell row={r} warehouseId={warehouseId!} /> : (
            <span className="inline-flex items-center gap-2">
              {isLow(r) && <Badge tone="warn">bas</Badge>}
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

/** Takes the place of the hint under the list while articles are selected: nothing on the screen moves. */
function SelectionBar({ count, elsewhere, total, more, loading, onAll, onClear, children }: { count: number; elsewhere: number; total: number; more: boolean; loading: boolean; onAll: () => void; onClear: () => void; children: ReactNode }) {
  return (
    <div role="region" aria-label="Sélection" className="flex h-12 items-center gap-3 border-t border-border-strong bg-panel px-6 text-[12.5px] shadow-pop">
      <span aria-live="polite"><span className="font-semibold tnum">{count}</span> {count > 1 ? "articles sélectionnés" : "article sélectionné"}{elsewhere > 0 && <span className="text-fg-subtle">, dont {elsewhere} hors de cette page</span>}</span>
      {more && <button type="button" disabled={loading} onClick={onAll} className="text-fg-muted underline decoration-border-strong underline-offset-2 hover:text-fg">Tout sélectionner ({total})</button>}
      <span className="ml-auto flex items-center gap-2">
        <Button variant="ghost" icon={<X size={13} />} onClick={onClear} shortcut="escape">Désélectionner</Button>
        {children}
      </span>
    </div>
  );
}

/** Days of stock below which the number is red. */
const SOON = 7;

/** What the letters of the list mean, and a click to keep one of them. A second click shows everything again. */
function Classes({ groups, abc, filter, onPick }: { groups: AbcGroup[]; abc: string; filter: Filter; onPick: (key: AbcFilter, low: boolean) => void }) {
  return (
    <div role="group" aria-label="Classes d'articles" className="grid grid-cols-4 gap-2 px-6 pb-1.5 pt-0.5">
      {groups.map((g) => {
        const on = abc === g.key;
        return (
          <div key={g.key} className={cn("relative flex items-center gap-2.5 rounded-md border px-2.5 py-1.5 transition-colors hover:border-border-strong", on ? "border-fg bg-subtle" : "border-border")}>
            <AbcMark group={g.key} />
            <div className="min-w-0 flex-1 leading-tight">
              <div className="flex items-baseline justify-between gap-2">
                <button type="button" aria-pressed={on} title={ABC_GROUPS[g.key].advice} onClick={() => onPick(g.key, false)} className="truncate text-[12.5px] font-medium after:absolute after:inset-0">{ABC_GROUPS[g.key].name}</button>
                <span className="whitespace-nowrap text-[11.5px] text-fg-subtle tnum">{g.count} {g.count > 1 ? "articles" : "article"}</span>
              </div>
              <div className="flex items-baseline justify-between gap-2 text-[11.5px]">
                <span className="truncate text-fg-subtle tnum">{g.key === "none" ? "À écouler" : `${Math.round(g.sold / 100)} % des ventes`}</span>
                {g.low > 0 && g.key !== "none" && <button type="button" aria-pressed={on && filter === "low"} title="Sous leur seuil" onClick={() => onPick(g.key, true)} className={cn("relative z-10 whitespace-nowrap font-medium hover:underline", g.key === "A" ? "text-danger" : "text-warn")}>{g.low} à commander</button>}
              </div>
            </div>
          </div>
        );
      })}
    </div>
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
  const low = isLow(row);
  return (
    <span className="-mx-3 -my-1.5 inline-flex cursor-default items-center justify-end gap-2 px-3 py-1.5" onClick={(e) => e.stopPropagation()}>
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
