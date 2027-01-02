import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { formatQty } from "@app/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { LoadError, loadFailed } from "@/components/load-error";
import { Checkbox, Field } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Card } from "@/components/ui/misc";
import type { SlotProps } from "@/modules/slots";
import { useStockSettings, useWarehouses } from "./api";

interface StockExt {
  warehouseId?: number | null;
  restock?: boolean;
  /** Without return: the goods stay where they are and will be invoiced again. */
  kept?: boolean;
}

/** Warehouse of a sales document (and "retour en stock" on credit notes). */
export function SalesDocumentStock({ type, ext, onExt, editable }: SlotProps["sales.document.header"]) {
  const warehouses = useWarehouses();
  const settings = useStockSettings();
  const stock = (ext.stock ?? {}) as StockExt;
  const relevant = type === "order" || type === "delivery" || type === "credit_note" || (type === "invoice" && settings.data?.invoiceMovesStock);
  if (!relevant || !warehouses.data) return null;
  const single = warehouses.data.length <= 1;
  const def = warehouses.data.find((w) => w.isDefault);
  const setStock = (p: StockExt) => onExt({ ...ext, stock: { ...stock, ...p } });
  const restock = stock.restock !== false;

  return (
    <>
      {!single && (
        <Field label={type === "credit_note" ? "Dépôt de retour" : "Dépôt"} hint={type === "order" ? "Où la marchandise est réservée" : undefined}>
          <Select value={stock.warehouseId ?? ""} onChange={(e) => setStock({ warehouseId: Number(e.target.value) || null })} disabled={!editable || (type === "credit_note" && !restock)}>
            <option value="">{def ? `${def.name} (par défaut)` : "Dépôt par défaut"}</option>
            {warehouses.data.filter((w) => !w.isDefault).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </Select>
        </Field>
      )}
      {type === "credit_note" && (
        <div className={cn("flex flex-col justify-end gap-2 pb-1.5", single && "col-span-2")}>
          <Checkbox checked={restock} onChange={(b) => setStock({ restock: b, kept: false })} disabled={!editable} label="Retour en stock" hint="Seulement ce qui était sorti du stock. Décochez pour un avoir sans retour de marchandise. Erreur de prix : mettez seulement la différence comme prix, les pièces pourront encore être rendues." />
          {!restock && <Checkbox checked={!!stock.kept} onChange={(b) => setStock({ kept: b })} disabled={!editable} label="Le client garde la marchandise, à refacturer" hint="Pour remplacer une facture fausse : le BL, la commande ou la facture d'origine pourra être facturé de nouveau, sans nouvelle sortie de stock." />}
        </div>
      )}
    </>
  );
}

/** Receiving warehouse of a purchase document (and "sortie du stock" on supplier credit notes). */
export function PurchaseDocumentStock({ type, ext, onExt, editable }: SlotProps["purchases.document.header"]) {
  const warehouses = useWarehouses();
  const settings = useStockSettings();
  const stock = (ext.stock ?? {}) as StockExt;
  const relevant = type === "order" || type === "receipt" || type === "credit_note" || (type === "invoice" && settings.data?.supplierInvoiceMovesStock);
  if (!relevant || !warehouses.data) return null;
  const single = warehouses.data.length <= 1;
  const def = warehouses.data.find((w) => w.isDefault);
  const setStock = (p: StockExt) => onExt({ ...ext, stock: { ...stock, ...p } });
  const restock = stock.restock !== false;

  return (
    <>
      {!single && (
        <Field label={type === "credit_note" ? "Dépôt de sortie" : "Dépôt de réception"} hint={type === "order" ? "Repris sur la réception" : undefined}>
          <Select value={stock.warehouseId ?? ""} onChange={(e) => setStock({ warehouseId: Number(e.target.value) || null })} disabled={!editable || (type === "credit_note" && !restock)}>
            <option value="">{def ? `${def.name} (par défaut)` : "Dépôt par défaut"}</option>
            {warehouses.data.filter((w) => !w.isDefault).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </Select>
        </Field>
      )}
      {type === "credit_note" && (
        <div className={cn("flex flex-col justify-end gap-2 pb-1.5", single && "col-span-2")}>
          <Checkbox checked={restock} onChange={(b) => setStock({ restock: b, kept: false })} disabled={!editable} label="Retour de marchandise" hint="Seulement ce qui était entré en stock. Décochez pour un avoir sans retour physique. Erreur de prix : mettez seulement la différence comme prix, les pièces pourront encore être rendues." />
          {!restock && <Checkbox checked={!!stock.kept} onChange={(b) => setStock({ kept: b })} disabled={!editable} label="Nous gardons la marchandise, nouvelle facture attendue" hint="Le fournisseur remplace sa facture : la réception ou la commande pourra être facturée de nouveau, sans nouvelle entrée en stock." />}
        </div>
      )}
    </>
  );
}

interface ProductStock {
  warehouses: { id: number; code: string; name: string }[];
  variants: { variantId: number; sku: string; name: string | null; onHand: number; reserved: number; available: number; byWarehouse: Record<string, { quantity: number; minQty: number | null }> }[];
}

/** Quantities of a product per warehouse (and per variant), on the product page. */
export function ProductStockCard({ productId, productType }: SlotProps["products.editor.aside"]) {
  const { can } = useAuth();
  const enabled = productType === "stock" && can("stock.levels.view");
  const q = useQuery({ queryKey: ["/stock/levels", "product", productId], queryFn: () => api.get<ProductStock>(`/stock/levels/product/${productId}`), enabled });
  if (enabled && loadFailed(q)) return <Card title="Stock"><LoadError query={q} compact /></Card>;
  if (!enabled || !q.data) return null;
  const { warehouses, variants } = q.data;
  const total = variants.reduce((s, v) => s + v.onHand, 0);
  const reserved = variants.reduce((s, v) => s + v.reserved, 0);
  const multi = variants.length > 1;
  const byWh = (wid: number) => variants.reduce((s, v) => s + (v.byWarehouse[wid]?.quantity ?? 0), 0);
  const low = variants.some((v) => Object.values(v.byWarehouse).some((l) => l.minQty != null && l.quantity < l.minQty));

  return (
    <Card
      title="Stock"
      actions={can("stock.movements.view") && !multi ? <Link to={`/stock/movements?variantId=${variants[0]?.variantId}`} className="text-[12px] text-fg-muted hover:text-fg hover:underline">Mouvements</Link> : undefined}
    >
      <div className="flex flex-col gap-1.5 text-[12.5px]">
        {warehouses.map((w) => (
          <Row key={w.id} label={w.name} value={byWh(w.id)} />
        ))}
        <div className="my-1 border-t border-border" />
        {reserved > 0 && <Row label="Réservé (commandes)" value={reserved} muted />}
        <Row label="Disponible" value={total - reserved} strong danger={total - reserved <= 0} />
        {low && <div className="text-[11.5px] text-warn">Sous le seuil d'alerte dans au moins un dépôt</div>}
      </div>
      {multi && (
        <div className="mt-3 flex flex-col border-t border-border pt-2 text-[12px]">
          {variants.map((v) => {
            const title = warehouses.map((w) => `${w.name} : ${formatQty(v.byWarehouse[w.id]?.quantity ?? 0)}`).join("\n");
            const line = <><span className="truncate">{v.name ?? v.sku}</span><span className={cn("tnum", v.available <= 0 && "text-danger")}>{formatQty(v.available)}</span></>;
            const look = "flex h-7 items-center justify-between gap-2 rounded px-1 text-fg-muted";
            return can("stock.movements.view")
              ? <Link key={v.variantId} to={`/stock/movements?variantId=${v.variantId}`} title={title} className={cn(look, "hover:bg-hover hover:text-fg")}>{line}</Link>
              : <div key={v.variantId} title={title} className={look}>{line}</div>;
          })}
        </div>
      )}
    </Card>
  );
}

function Row({ label, value, muted, strong, danger }: { label: string; value: number; muted?: boolean; strong?: boolean; danger?: boolean }) {
  return (
    <div className={cn("flex items-center justify-between", muted && "text-fg-muted", strong && "font-medium")}>
      <span className={strong ? "" : "text-fg-muted"}>{label}</span>
      <span className={cn("tnum", danger && "text-danger")}>{formatQty(value)}</span>
    </div>
  );
}
