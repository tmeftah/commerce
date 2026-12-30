import { useVisitState } from "@/lib/history";
import { useNavigate } from "react-router";
import { toast } from "sonner";
import { Archive, ArchiveRestore, Box, Copy, ExternalLink, FileText, FileUp, Hash } from "lucide-react";
import { formatAmount, formatQty, formatRate } from "@app/shared";
import { formatDate } from "@/lib/utils";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { copyText } from "@/lib/clipboard";
import { useSave } from "@/lib/form";
import { useArticleEntries } from "@/components/article-menu";
import { ListPage, useServerList } from "@/components/list-page";
import type { RowMenuDef } from "@/components/row-menu";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { Select } from "@/components/ui/select";
import { Badge } from "@/components/ui/misc";
import { categoryPath, useCatalogOptions } from "./api";

interface Row {
  id: number;
  sku: string;
  name: string;
  type: string;
  isActive: boolean;
  hasVariants: boolean;
  defaultVariantId: number | null;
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

  const articleEntries = useArticleEntries();
  const archive = useSave(({ id, active }: { id: number; active: boolean }) => api.post(`/products/items/${id}/archive`, { active }), {
    invalidate: [["/products/items"], ["/products/lookup"], ["/stock/levels"]],
  });
  const setArchived = async (r: Row, archived: boolean) => {
    const ok = await archive.mutateAsync({ id: r.id, active: !archived }).catch(() => null);
    if (!ok) return;
    if (archived) toast.success(`${r.name} archivé`, { action: { label: "Annuler", onClick: () => void setArchived(r, false) } });
    else toast.success(`${r.name} restauré`);
  };
  const menu = (r: Row): RowMenuDef => ({
    groups: [
      [
        { id: "open", label: "Ouvrir", icon: FileText, shortcut: "enter", run: () => navigate(`/products/${r.id}`) },
        { id: "tab", label: "Ouvrir dans un nouvel onglet", icon: ExternalLink, run: () => void window.open(`/products/${r.id}`, "_blank") },
      ],
      articleEntries({ productId: r.id, name: r.name, variantId: r.hasVariants ? null : r.defaultVariantId, stocked: r.type === "stock" }).filter((e) => e.id !== "card"),
      [
        ...(can("products.items.create") ? [{ id: "duplicate", label: "Dupliquer", icon: Copy, run: () => navigate("/products/new", { state: { copyFrom: r.id } }) }] : []),
        { id: "copy", label: "Copier la référence", icon: Hash, run: () => void copyText(r.sku) },
      ],
      can("products.items.archive")
        ? [r.isActive ? { id: "archive", label: "Archiver", icon: Archive, run: () => void setArchived(r, true) } : { id: "restore", label: "Restaurer", icon: ArchiveRestore, run: () => void setArchived(r, false) }]
        : [],
    ],
  });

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
      tableId="products.items"
      subtitle="Articles, variantes et prix"
      list={list}
      rowKey={(r) => r.id}
      onOpen={(r) => navigate(`/products/${r.id}`)}
      menu={menu}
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
