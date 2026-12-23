import { useNavigate, useParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { Plus, X } from "lucide-react";
import { formatRate } from "@app/shared";
import { api, type Paged } from "@/lib/api";
import { SimpleCrud } from "@/components/simple-crud";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge, PageHeader, Tabs } from "@/components/ui/misc";
import { categoryPath, type Attribute, type Brand, type Category, type PriceList, type TaxRate, type Unit } from "./api";

type Tab = "categories" | "brands" | "units" | "attributes" | "taxes" | "price-lists";
const TABS: { value: Tab; label: string }[] = [
  { value: "categories", label: "Catégories" },
  { value: "brands", label: "Marques" },
  { value: "units", label: "Unités" },
  { value: "attributes", label: "Attributs" },
  { value: "taxes", label: "TVA" },
  { value: "price-lists", label: "Listes de prix" },
];

export function CatalogSettingsPage() {
  const { tab = "categories" } = useParams();
  const navigate = useNavigate();
  const categories = useQuery({ queryKey: ["/products/categories"], queryFn: () => api.get<Paged<Category>>("/products/categories", { pageSize: 500 }) });
  const lists = useQuery({ queryKey: ["/products/price-lists"], queryFn: () => api.get<Paged<PriceList>>("/products/price-lists", { pageSize: 500 }) });
  const cats = categories.data?.items ?? [];

  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Catalogue" subtitle="Données de référence utilisées par les produits">
        <Tabs value={tab as Tab} onChange={(t) => navigate(`/catalog/${t}`, { replace: true })} tabs={TABS} />
      </PageHeader>
      <div className="min-h-0 flex-1 overflow-auto">
        {tab === "categories" && (
          <SimpleCrud<Category>
            key="categories"
            path="/products/categories"
            title="Catégorie"
            empty={{ name: "", parentId: null, code: null }}
            columns={[
              { key: "path", header: "Catégorie", cell: (r) => <span className="font-medium">{categoryPath(cats, r.id)}</span> },
              { key: "code", header: "Code", width: "140px", cell: (r) => <span className="font-mono text-fg-muted">{r.code}</span> },
            ]}
            fields={[
              { key: "name", label: "Nom", type: "text", required: true },
              { key: "code", label: "Code", type: "text", upper: true },
              { key: "parentId", label: "Catégorie parente", type: "select", nullable: true, numeric: true, span: 2, options: cats.map((c) => ({ value: c.id, label: categoryPath(cats, c.id) })) },
            ]}
          />
        )}
        {tab === "brands" && (
          <SimpleCrud<Brand>
            key="brands"
            path="/products/brands"
            title="Marque"
            empty={{ name: "" }}
            columns={[{ key: "name", header: "Marque", cell: (r) => <span className="font-medium">{r.name}</span> }]}
            fields={[{ key: "name", label: "Nom", type: "text", required: true, span: 2 }]}
          />
        )}
        {tab === "units" && (
          <SimpleCrud<Unit>
            key="units"
            path="/products/units"
            title="Unité"
            empty={{ name: "", symbol: "", allowDecimal: false }}
            columns={[
              { key: "name", header: "Unité", cell: (r) => <span className="font-medium">{r.name}</span> },
              { key: "symbol", header: "Symbole", width: "120px", cell: (r) => <span className="text-fg-muted">{r.symbol}</span> },
              { key: "dec", header: "Décimales", width: "120px", cell: (r) => (r.allowDecimal ? "Oui" : <span className="text-fg-subtle">Non</span>) },
            ]}
            fields={[
              { key: "name", label: "Nom", type: "text", required: true },
              { key: "symbol", label: "Symbole", type: "text", required: true },
              { key: "allowDecimal", label: "Quantités décimales autorisées", type: "checkbox", hint: "ex. 1,250 kg ou 2,5 m" },
            ]}
          />
        )}
        {tab === "attributes" && (
          <SimpleCrud<Attribute>
            key="attributes"
            path="/products/attributes"
            title="Attribut"
            empty={{ name: "", position: 0, values: [] }}
            columns={[
              { key: "name", header: "Attribut", width: "220px", cell: (r) => <span className="font-medium">{r.name}</span> },
              { key: "values", header: "Valeurs", cell: (r) => <AttributeValuesPreview id={r.id} /> },
            ]}
            fields={[
              { key: "name", label: "Nom", type: "text", required: true },
              { key: "position", label: "Ordre", type: "int" },
              {
                key: "values",
                label: "Valeurs",
                type: "custom",
                render: (values: { id?: number; value: string }[] = [], set) => (
                  <div className="flex flex-col gap-1.5">
                    <span className="text-[12px] font-medium text-fg-muted">Valeurs</span>
                    {values.map((x, i) => (
                      <div key={x.id ?? `n${i}`} className="flex gap-2">
                        <Input
                          className="h-7"
                          value={x.value}
                          autoFocus={!x.id && i === values.length - 1}
                          onChange={(e) => set(values.map((y, j) => (j === i ? { ...y, value: e.target.value } : y)))}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) {
                              e.preventDefault();
                              set([...values, { value: "" }]);
                            }
                          }}
                        />
                        <Button size="icon" variant="ghost" className="size-7" onClick={() => set(values.filter((_, j) => j !== i))}><X size={13} /></Button>
                      </div>
                    ))}
                    <div><Button size="sm" variant="ghost" icon={<Plus size={13} />} onClick={() => set([...values, { value: "" }])}>Ajouter une valeur</Button></div>
                  </div>
                ),
              },
            ]}
            transform={(v) => ({ ...v, values: (v.values ?? []).filter((x: { value: string }) => x.value.trim()).map(({ id, value }: { id?: number; value: string }) => ({ id, value })) })}
          />
        )}
        {tab === "taxes" && (
          <SimpleCrud<TaxRate>
            key="taxes"
            path="/products/tax-rates"
            title="Taux de TVA"
            empty={{ name: "", rateBp: 1900, isDefault: false, isActive: true }}
            columns={[
              { key: "name", header: "Libellé", cell: (r) => <span className="flex items-center gap-2 font-medium">{r.name}{r.isDefault && <Badge>Par défaut</Badge>}</span> },
              { key: "rate", header: "Taux", width: "120px", align: "right", cell: (r) => formatRate(r.rateBp) },
              { key: "active", header: "Actif", width: "100px", cell: (r) => (r.isActive ? "Oui" : <span className="text-fg-subtle">Non</span>) },
            ]}
            fields={[
              { key: "name", label: "Libellé", type: "text", required: true },
              { key: "rateBp", label: "Taux", type: "rate" },
              { key: "isDefault", label: "Taux par défaut des nouveaux produits", type: "checkbox" },
              { key: "isActive", label: "Actif", type: "checkbox" },
            ]}
          />
        )}
        {tab === "price-lists" && (
          <SimpleCrud<PriceList>
            key="price-lists"
            path="/products/price-lists"
            title="Liste de prix"
            empty={{ name: "", code: "", pricesIncludeTax: false, basis: "manual", baseListId: null, adjustmentBp: 0, floorAtCost: true, floorMarginBp: 0, isDefault: false, isActive: true, position: 0 }}
            columns={[
              { key: "name", header: "Liste", cell: (r) => <span className="flex items-center gap-2 font-medium">{r.name}{r.isDefault && <Badge>Par défaut</Badge>}</span> },
              { key: "code", header: "Code", width: "100px", cell: (r) => <span className="font-mono text-fg-muted">{r.code}</span> },
              { key: "tax", header: "Prix saisis", width: "110px", cell: (r) => (r.pricesIncludeTax ? "TTC" : "HT") },
              {
                key: "basis",
                header: "À défaut de prix saisi",
                cell: (r) => {
                  const base = lists.data?.items.find((l) => l.id === r.baseListId);
                  const adj = `${r.adjustmentBp >= 0 ? "+" : "−"} ${formatRate(Math.abs(r.adjustmentBp))}`;
                  const floor = r.basis !== "manual" && r.floorAtCost ? ` · plancher : coût${r.floorMarginBp ? ` + ${formatRate(r.floorMarginBp)}` : ""}` : "";
                  return <span className="text-fg-muted">{r.basis === "manual" ? "Aucun prix" : r.basis === "cost" ? `Coût d'achat ${adj}` : `${base?.name ?? "?"} ${adj}`}{floor}</span>;
                },
              },
            ]}
            fields={[
              { key: "name", label: "Nom", type: "text", required: true },
              { key: "code", label: "Code", type: "text", required: true, upper: true },
              { key: "basis", label: "À défaut de prix saisi", type: "select", span: 2, options: [{ value: "manual", label: "Pas de prix (saisie manuelle uniquement)" }, { value: "list", label: "Calculer depuis une autre liste" }, { value: "cost", label: "Calculer depuis le coût d'achat (fournisseur préféré)" }] },
              { key: "baseListId", label: "Liste de base", type: "select", nullable: true, numeric: true, options: (lists.data?.items ?? []).map((l) => ({ value: l.id, label: l.name })) },
              { key: "adjustmentBp", label: "Ajustement", type: "rate", hint: "Sur le coût d'achat : la marge (ex. 30), jamais négative. Sur une autre liste : ex. -10 pour une remise." },
              { key: "floorAtCost", label: "Ne jamais descendre sous le coût de revient", type: "checkbox", hint: "Un prix calculé plus bas est relevé au coût de revient (CMP, sinon prix fournisseur) + la marge minimum. Les prix saisis à la main ne sont pas modifiés." },
              { key: "floorMarginBp", label: "Marge minimum", type: "rate", hint: "Ajoutée au coût de revient pour le prix plancher (0 = vendre au coût)" },
              { key: "pricesIncludeTax", label: "Les prix de cette liste sont TTC", type: "checkbox", hint: "Typique pour la vente au détail" },
              { key: "isDefault", label: "Liste par défaut", type: "checkbox", hint: "Utilisée quand le client n'a pas de liste attribuée" },
              { key: "isActive", label: "Active", type: "checkbox" },
              { key: "position", label: "Ordre d'affichage", type: "int" },
            ]}
          />
        )}
      </div>
    </div>
  );
}

function AttributeValuesPreview({ id }: { id: number }) {
  const q = useQuery({ queryKey: ["/products/attributes", id], queryFn: () => api.get<Attribute>(`/products/attributes/${id}`) });
  return (
    <span className="flex flex-wrap gap-1">
      {q.data?.values.map((v) => <Badge key={v.id}>{v.value}</Badge>)}
    </span>
  );
}
