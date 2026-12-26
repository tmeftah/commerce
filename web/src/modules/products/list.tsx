import { useVisitState } from "@/lib/history";
import { useNavigate } from "react-router";
import { Box, FileUp } from "lucide-react";
import { formatAmount, formatQty, formatRate } from "@app/shared";
import { formatDate } from "@/lib/utils";
import { useAuth } from "@/lib/auth";
import { ListPage, useServerList } from "@/components/list-page";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { Select } from "@/components/ui/input";
import { Badge } from "@/components/ui/misc";
import { categoryPath, useCatalogOptions } from "./api";

interface Row {
  id: number;
  sku: string;
  name: string;
  type: string;
  isActive: boolean;
  hasVariants: boolean;
  category: string | null;
  brand: string | null;
  unit: string | null;
  taxBp: number | null;
  variantCount: number;
  supplierCount: number;
  priceHt: number | null;
  priceTtc: number | null;
  /** On promotion today in the list shown: the usual price, the last day, and what it is limited to. */
  promo: { regularHt: number; regularTtc: number; until: string; minQty: number; someVariants: boolean } | null;
  cost?: number | null;
}

export function ProductsPage() {
  const navigate = useNavigate();
  const { can } = useAuth();
  const opts = useCatalogOptions();
  const [categoryId, setCategoryId] = useVisitState<number | null>("category", null);
  const [active, setActive] = useVisitState("active", "true");
  const [priceListId, setPriceListId] = useVisitState<number | null>("priceList", null);
  const list = useServerList<Row>("/products/items", { categoryId, active: active === "promo" ? "true" : active, promo: active === "promo" ? "true" : undefined, priceListId });
  const showCost = can("products.costs.view");
  const pl = opts.data?.priceLists.find((p) => p.id === priceListId) ?? opts.data?.priceLists[0];

  const promoTitle = (p: NonNullable<Row["promo"]>) =>
    [
      `En promotion jusqu'au ${formatDate(p.until)}`,
      `prix habituel ${pl?.pricesIncludeTax ? `${formatAmount(p.regularTtc)} TTC` : `${formatAmount(p.regularHt)} HT`}`,
      p.minQty > 0 && `à partir de ${formatQty(p.minQty)}`,
      p.someVariants && "certaines variantes seulement",
    ].filter(Boolean).join(" · ");

  return (
    <ListPage
      title="Produits"
      subtitle="Articles, variantes et prix"
      list={list}
      rowKey={(r) => r.id}
      onOpen={(r) => navigate(`/products/${r.id}`)}
      onCreate={can("products.items.create") ? () => navigate("/products/new") : undefined}
      createLabel="Nouveau produit"
      actions={(can("products.items.create") || can("products.items.edit")) && <Button variant="ghost" icon={<FileUp size={14} />} onClick={() => navigate("/products/import")}>Importer</Button>}
      searchPlaceholder="Nom, référence, code-barres, réf. fournisseur…"
      emptyIcon={<Box size={18} />}
      emptyText="Aucun produit"
      filters={
        <>
          <Combobox
            className="w-[220px]"
            value={categoryId}
            onChange={setCategoryId}
            placeholder="Toutes catégories"
            options={(opts.data?.categories ?? []).map((c) => ({ value: c.id, label: categoryPath(opts.data!.categories, c.id) }))}
          />
          <Select className="w-[140px]" value={active} onChange={(e) => setActive(e.target.value)}>
            <option value="true">Actifs</option>
            <option value="promo">En promotion</option>
            <option value="false">Archivés</option>
            <option value="all">Tous</option>
          </Select>
          <Select className="w-[150px]" value={priceListId ?? ""} onChange={(e) => setPriceListId(Number(e.target.value) || null)} title="Liste de prix affichée">
            {opts.data?.priceLists.map((p) => <option key={p.id} value={p.id}>Prix : {p.name}</option>)}
          </Select>
        </>
      }
      columns={[
        { key: "sku", header: "Référence", width: "170px", cell: (r) => <span className="font-mono text-[12px] text-fg-muted">{r.sku}</span> },
        {
          key: "name",
          header: "Désignation",
          cell: (r) => (
            <span className="flex items-center gap-2">
              <span className="font-medium">{r.name}</span>
              {r.promo && <span className="shrink-0" title={promoTitle(r.promo)}><Badge tone="promo">Promo</Badge></span>}
              {r.hasVariants && <Badge>{r.variantCount} variantes</Badge>}
              {r.type === "service" && <Badge>Service</Badge>}
              {!r.isActive && <Badge tone="warn">Archivé</Badge>}
            </span>
          ),
        },
        { key: "category", header: "Catégorie", cell: (r) => <span className="text-fg-muted">{r.category}</span> },
        { key: "brand", header: "Marque", width: "120px", cell: (r) => <span className="text-fg-muted">{r.brand}</span> },
        { key: "tva", header: "TVA", width: "70px", align: "right", cell: (r) => <span className="text-fg-muted">{formatRate(r.taxBp)}</span> },
        ...(showCost
          ? [{ key: "cost", header: "Coût HT", width: "110px", align: "right" as const, cell: (r: Row) => <span className="text-fg-muted">{formatAmount(r.cost)}</span> }]
          : []),
        {
          key: "price",
          header: pl?.pricesIncludeTax ? "Prix TTC" : "Prix HT",
          width: "120px",
          align: "right",
          cell: (r) => (r.priceHt == null ? <span className="text-fg-subtle">—</span> : <span className="font-medium">{formatAmount(pl?.pricesIncludeTax ? r.priceTtc : r.priceHt)}</span>),
        },
        ...(showCost
          ? [{
              key: "margin", header: "Marge", width: "80px", align: "right" as const,
              cell: (r: Row) => r.cost && r.priceHt ? <span className="text-fg-muted">{Math.round(((r.priceHt - r.cost) / r.priceHt) * 100)} %</span> : null,
            }]
          : []),
      ]}
    />
  );
}
