import { useEffect, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { CornerDownLeft, Search } from "lucide-react";
import { toast } from "sonner";
import { formatAmount, formatQty, type SupplierOffer } from "@app/shared";
import { api, errorMessage } from "@/lib/api";
import { cn, useDebounced } from "@/lib/utils";
import { Kbd } from "@/components/ui/kbd";
import { Badge } from "@/components/ui/misc";

export interface LookupItem {
  variantId: number;
  productId: number;
  sku: string;
  label: string;
  unit: string | null;
  allowDecimal: boolean | null;
  taxBp: number;
  fodec: boolean;
  priceHt: number | null;
  /** The sale price is a promotion: the usual price it replaces. */
  regularHt?: number | null;
  type: string;
  /** Added by the stock module when enabled (null for services). */
  stock?: { warehouseId: number; onHand: number; available: number } | null;
  /** Added by the purchases module when a supplierId is given (null: not bought from that supplier yet). */
  purchase?: { unitPrice: number; discountBp: number; supplierSku: string | null; minQty: number | null; leadTimeDays: number | null } | null;
  /** Added by the purchases module on request (`offers`): what each supplier asks, the one to order from first. */
  offers?: SupplierOffer[];
}

type LookupResult = { items: LookupItem[]; exact: boolean };
/** Hands a barcode scanned in another field over to the article search of the page. */
export const scanArticle = (code: string) => document.getElementById("line-search")?.dispatchEvent(new CustomEvent("scan", { detail: code }));
/** "3*ref", and "3xref" unless a size follows: "4x40" is a screw, not four articles "40". */
const QTY_PREFIX = /^(\d+(?:[.,]\d+)?)\s*(?:\*|[x×](?!\s*\d{1,4}(?!\d)))\s*(.+)$/i;

/**
 * Article entry for document lines: type a name, reference or barcode, Enter adds it.
 * "3*ref" sets the quantity; a scanner's exact code is resolved without waiting for the debounce.
 */
export function LineSearch({
  priceListId,
  params,
  onPick,
  onFree,
  showPrice = true,
  priceOf: customPrice,
  hintOf,
  noPrice = "sans prix",
  placeholder = "Ajouter un article : nom, référence ou code-barres…   (3*ref pour la quantité)",
  autoFocus,
}: {
  priceListId?: number | null;
  /** Extra lookup parameters (e.g. warehouseId for stock levels). */
  params?: Record<string, string | number | null | undefined>;
  onPick: (i: LookupItem, qty: number) => void;
  /** Shift+Enter adds the text as a free line; omit to disable. */
  onFree?: (text: string) => void;
  showPrice?: boolean;
  /** Price shown in the results (default: the sale price of the chosen price list). */
  priceOf?: (i: LookupItem) => number | null;
  /** Small text before the stock/price columns (e.g. the supplier's reference). */
  hintOf?: (i: LookupItem) => ReactNode;
  /** Said of an article without a price. */
  noPrice?: string;
  placeholder?: string;
  autoFocus?: boolean;
}) {
  const priceOf = customPrice ?? ((i: LookupItem) => i.priceHt);
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const dq = useDebounced(q.trim(), 120);
  const m = dq.match(QTY_PREFIX);
  const qty = m ? Math.round(Number(m[1].replace(",", ".")) * 1000) : 1000;
  const term = m ? m[2] : dq;
  const res = useQuery({
    queryKey: ["/products/lookup", term, qty, priceListId, params],
    queryFn: () => api.get<LookupResult>("/products/lookup", { q: term, qty, priceListId, limit: 12, ...params }),
    enabled: term.length > 0,
    staleTime: 10_000,
  });
  const items = res.data?.items ?? [];
  useEffect(() => setActive(0), [term]);

  const pick = (i: LookupItem, n = qty) => {
    onPick(i, n);
    setQ("");
    setOpen(false);
  };

  /** Adds the only article a text designates; says whether it did. */
  const pickExact = async (raw: string) => {
    const rm = raw.match(QTY_PREFIX);
    const n = rm ? Math.round(Number(rm[1].replace(",", ".")) * 1000) : 1000;
    const r = await api.get<LookupResult>("/products/lookup", { q: rm ? rm[2] : raw, qty: n, priceListId, limit: 2, ...params });
    if (r.items.length !== 1 && !r.exact) return false;
    pick(r.items[0], n);
    return true;
  };
  const input = useRef<HTMLInputElement>(null);
  const onScan = useRef<(code: string) => void>(() => {});
  onScan.current = async (code) => {
    input.current?.focus();
    setQ(code);
    setOpen(true);
    const found = await pickExact(code).catch((e) => void toast.error(`« ${code} » n'a pas été ajouté. ${errorMessage(e)}`));
    if (found === false) toast.error(`Aucun article pour le code « ${code} ».`);
    if (!found) input.current?.select(); // the next scan replaces it
  };
  useEffect(() => {
    const el = input.current;
    const listen = (e: Event) => onScan.current((e as CustomEvent<string>).detail);
    el?.addEventListener("scan", listen);
    return () => el?.removeEventListener("scan", listen);
  }, []);

  return (
    <div className="relative border-t border-transparent p-2">
      <div className="relative">
        <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-fg-subtle" />
        <input
          ref={input}
          id="line-search"
          autoFocus={autoFocus}
          value={q}
          autoComplete="off"
          onChange={(e) => { setQ(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 120)}
          onKeyDown={async (e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, items.length - 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
            else if (e.key === "Escape" && q) { e.preventDefault(); e.stopPropagation(); setQ(""); }
            else if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) {
              e.preventDefault();
              if (e.shiftKey && q.trim() && onFree) { onFree(q.trim()); setQ(""); return; }
              // scanner: the query may not be debounced yet → fetch the exact match now
              const raw = q.trim();
              if (term !== raw && raw && (await pickExact(raw))) return;
              if (items[active]) pick(items[active]);
              else input.current?.select(); // nothing found: the next scan replaces the text
            }
          }}
          placeholder={placeholder}
          className={cn(
            "h-9 w-full rounded-md border border-dashed border-border-strong bg-transparent pl-8 text-[13px] outline-none placeholder:text-fg-subtle focus:border-solid focus:border-mark/50 focus:bg-panel",
            onFree ? "pr-36" : "pr-3",
          )}
        />
        {onFree && (
          <span className="pointer-events-none absolute right-2.5 top-1/2 flex -translate-y-1/2 items-center gap-1.5 text-[11px] text-fg-subtle">
            <Kbd>shift+enter</Kbd> ligne libre
          </span>
        )}
      </div>
      {open && term && (
        <div className="absolute left-2 right-2 top-[calc(100%-4px)] z-30 overflow-hidden rounded-lg border border-border bg-panel shadow-pop animate-pop">
          {res.isLoading && <div className="px-3 py-3 text-[12.5px] text-fg-subtle">Recherche…</div>}
          {res.isError && <div role="alert" className="px-3 py-3 text-[12.5px] text-danger">Recherche impossible. {errorMessage(res.error)}</div>}
          {!res.isLoading && !res.isError && !items.length && (
            <div className="flex items-center gap-2 px-3 py-3 text-[12.5px] text-fg-subtle">
              Aucun article.{onFree && <> <Kbd>shift+enter</Kbd> pour ajouter « {q.trim()} » en ligne libre.</>}
            </div>
          )}
          {items.map((i, k) => (
            <button
              key={i.variantId}
              type="button"
              onMouseDown={(e) => { e.preventDefault(); pick(i); }}
              onMouseMove={() => setActive(k)}
              className={cn("flex h-9 w-full items-center gap-3 px-3 text-left text-[12.5px]", k === active && "bg-hover")}
            >
              <span className="w-[150px] shrink-0 truncate font-mono text-[11.5px] text-fg-muted">{i.sku}</span>
              <span className="truncate">{i.label}</span>
              <span className="ml-auto flex shrink-0 items-center gap-4">
                {hintOf && <span className="max-w-[140px] truncate font-mono text-[11px] text-fg-subtle">{hintOf(i)}</span>}
                {i.stock !== undefined && <StockHint stock={i.stock} unit={i.unit} />}
                {showPrice && !customPrice && i.regularHt != null && <Badge tone="promo">Promo</Badge>}
                {showPrice && <span className="w-[110px] text-right tnum">{priceOf(i) != null ? `${formatAmount(priceOf(i)!)} HT` : <span className="text-fg-subtle">{noPrice}</span>}</span>}
              </span>
              <CornerDownLeft size={13} className={cn("shrink-0 text-fg-subtle", k !== active && "invisible")} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function StockHint({ stock, unit }: { stock: LookupItem["stock"]; unit: string | null }) {
  if (!stock) return <span className="w-[120px] text-right text-[11.5px] text-fg-subtle">non stocké</span>;
  const reserved = stock.onHand - stock.available;
  return (
    <span className="w-[120px] text-right text-[11.5px] tnum" title={reserved ? `${formatQty(stock.onHand)} en stock, ${formatQty(reserved)} réservé(s)` : undefined}>
      <span className={stock.available <= 0 ? "font-medium text-danger" : "text-fg-muted"}>{formatQty(stock.available)}</span>
      <span className="text-fg-subtle"> {unit ?? ""} dispo.</span>
    </span>
  );
}
