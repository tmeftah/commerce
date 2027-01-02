import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Star } from "lucide-react";
import { cheaperOffer, computeDocument, formatAmount, formatQty, offerNet, type SupplierOffer } from "@app/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { narrowStale, useDebounced } from "@/lib/utils";
import { Autocomplete, type ComboOption } from "@/components/ui/combobox";
import type { PurchaseLine, SupplierOption } from "./api";

/**
 * An order without a supplier is a list for several of them: each line says whom it is ordered from, and saving makes
 * one draft order per supplier. This is what such a list needs; the screen is the one of an order.
 */
export interface SplitFields {
  supplierId?: number | null;
  supplierName?: string;
  offers?: SupplierOffer[];
}
type Line = PurchaseLine & SplitFields & { key: string };

const termsOf = (o: SupplierOffer) => ({ supplierId: o.supplierId, supplierName: o.name, supplierSku: o.supplierSku, unitPrice: o.unitPrice, discountBp: o.discountBp });

/** The line ordered from that supplier: at its price when known, else at the price typed by hand, never at the price of another one. */
export function orderFrom<T extends Line>(l: T, supplier: { id: number; name?: string }): T {
  const before = l.offers?.find((o) => o.supplierId === l.supplierId);
  const offer = l.offers?.find((o) => o.supplierId === supplier.id);
  // a quantity left as proposed is raised to the minimum of the supplier, never lowered: it may be what is needed
  const proposed = l.variantId && l.quantity === Math.max(1000, before?.minQty ?? 0);
  const quantity = proposed ? Math.max(l.quantity, offer?.minQty ?? 0) : l.quantity;
  if (offer) return { ...l, ...termsOf(offer), quantity };
  const typed = !before || before.unitPrice !== l.unitPrice;
  return { ...l, supplierId: supplier.id, supplierName: supplier.name, supplierSku: null, quantity, ...(typed ? {} : { unitPrice: 0, discountBp: 0 }) };
}

/** What a new line of the list starts with: the supplier to order from first. */
export const firstTerms = (offers: SupplierOffer[] | undefined) => (offers?.[0] ? termsOf(offers[0]) : { supplierId: null, supplierSku: null, unitPrice: 0, discountBp: 0 });

/** The orders the list will make, what is left aside, and what the cheapest suppliers would save. */
export function summarize(lines: Line[], nets: number[]) {
  const orders = new Map<number, { id: number; name: string; lines: number; net: number }>();
  let saving = 0;
  const cheapest = new Map<string, SupplierOffer>();
  lines.forEach((l, i) => {
    if (!l.supplierId) return;
    const o = orders.get(l.supplierId) ?? { id: l.supplierId, name: l.supplierName ?? "…", lines: 0, net: 0 };
    orders.set(l.supplierId, { ...o, lines: o.lines + 1, net: o.net + (nets[i] ?? 0) });
    const better = cheaperOffer(l.offers ?? [], l);
    if (!better) return;
    cheapest.set(l.key, better);
    saving += (nets[i] ?? 0) - computeDocument([{ ...l, ...termsOf(better) }], { fodecBp: 0, stamp: 0 }).net;
  });
  return { orders: [...orders.values()], unassigned: lines.filter((l) => !l.supplierId).length, saving, cheapest };
}

export const generateLabel = (orders: number) => (orders > 1 ? `Générer ${orders} commandes` : orders ? "Générer la commande" : "Générer les commandes");

/** Articles below their threshold, to add to the list. */
export interface Need { variantId: number; sku: string; description: string; unit: string | null; quantity: number; taxBp: number; fodec: boolean; offers: SupplierOffer[]; ordered: boolean }
/** Articles ticked elsewhere, handed to a new order with the address. */
export interface OrderRequest { variantIds: number[]; warehouseId: number | null }
export function useNeeds(enabled: boolean, warehouseId: number | undefined) {
  const { hasModule } = useAuth();
  return useQuery({
    queryKey: ["/purchases/needs", warehouseId ?? null],
    queryFn: () => api.get<{ items: Need[] }>("/purchases/needs", { warehouseId }),
    enabled: enabled && hasModule("stock"),
  }).data?.items ?? [];
}

/** Suppliers matching what is typed. */
export function useSupplierSearch(q: string, enabled = true) {
  const dq = useDebounced(q, 120);
  const res = useQuery({
    queryKey: ["/purchases/suppliers", "pick", dq],
    queryFn: () => api.get<{ items: SupplierOption[] }>("/purchases/suppliers", { q: dq, pageSize: 20 }),
    placeholderData: (prev) => prev,
    enabled,
  });
  const stale = dq !== q || res.isPlaceholderData;
  const items = narrowStale(res.data?.items ?? [], q, stale, (s) => `${s.code} ${s.name} ${s.city ?? ""} ${s.matriculeFiscal ?? ""}`);
  return { items, stale, res };
}

/** Supplier of one line: those who sell the article with their net price, and all the others by typing. */
export function LineSupplier({ line, invalid, onPick }: { line: Line; invalid?: boolean; onPick: (s: { id: number; name: string }) => void }) {
  const [q, setQ] = useState("");
  const offers = line.offers ?? [];
  const known = !q.trim() && offers.length > 0;
  const { items, res } = useSupplierSearch(q, !known);
  const offerOf = new Map(offers.map((o) => [o.supplierId, o]));
  const options: ComboOption[] = known ? offers.map((o) => ({ value: o.supplierId, label: o.name })) : items.map((s) => ({ value: s.id, label: s.name, hint: s.city ?? undefined }));
  return (
    <Autocomplete
      className="h-7"
      listClassName="w-[400px]"
      aria-label="Fournisseur"
      selectedLabel={line.supplierId ? line.supplierName ?? "…" : undefined}
      selectedValue={line.supplierId}
      items={options}
      query={q}
      onQuery={setQ}
      loading={!known && res.isFetching}
      invalid={invalid}
      allowClear={false}
      placeholder="Fournisseur…"
      emptyLabel={res.isError ? "Recherche impossible : le serveur ne répond pas." : "Aucun fournisseur"}
      onSelect={(o) => o && onPick({ id: Number(o.value), name: o.label })}
      renderItem={(o) => {
        const offer = offerOf.get(Number(o.value));
        return (
          <>
            <Star size={12} className={offer?.preferred ? "shrink-0 text-fg-muted" : "invisible shrink-0"} fill="currentColor" aria-label={offer?.preferred ? "Fournisseur préféré" : undefined} />
            <span className={o.value === line.supplierId ? "truncate font-medium" : "truncate"}>{o.label}</span>
            <span className="ml-auto flex shrink-0 items-center gap-3 pl-3 text-[11.5px] text-fg-subtle tnum">
              {offer ? (
                <>
                  {offer.minQty > 1000 && <span>min. {formatQty(offer.minQty)}</span>}
                  {offer.leadTimeDays ? <span>{offer.leadTimeDays} j</span> : null}
                  <span className="min-w-[64px] text-right text-[12.5px] text-fg">{offer.unitPrice ? formatAmount(offerNet(offer)) : ""}</span>
                </>
              ) : o.hint}
            </span>
          </>
        );
      }}
    />
  );
}

/** Above the totals: the orders to come, and the one click that makes them cheaper. */
export function SplitSummary({ summary, onCheapest }: { summary: ReturnType<typeof summarize>; onCheapest: () => void }) {
  const { orders, unassigned, saving } = summary;
  if (!orders.length && !unassigned) return null;
  return (
    <div className="flex flex-col gap-1.5 border-b border-border p-4 text-[12.5px]">
      {orders.map((o) => (
        <div key={o.id} className="flex items-baseline gap-2">
          <span className="truncate font-medium">{o.name}</span>
          <span className="shrink-0 text-[11.5px] text-fg-subtle">{o.lines} article{o.lines > 1 ? "s" : ""}</span>
          <span className="ml-auto shrink-0 tnum">{formatAmount(o.net)}</span>
        </div>
      ))}
      {unassigned > 0 && <div className="text-fg-muted">{unassigned} article{unassigned > 1 ? "s" : ""} sans fournisseur</div>}
      {saving > 0 && (
        <button type="button" onClick={onCheapest} className="mt-1 flex items-baseline justify-between text-left text-fg-muted hover:text-fg">
          <span className="underline decoration-border-strong underline-offset-2">Tout au moins cher</span>
          <span className="tnum">−{formatAmount(saving)}</span>
        </button>
      )}
    </div>
  );
}
