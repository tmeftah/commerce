import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useLocation, useNavigate, useParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, ArchiveRestore, ArrowLeft, Copy, Plus, Sparkles, Star, Trash2, TriangleAlert, X } from "lucide-react";
import { describeCost, effectiveTaxBp, formatAmount, formatRate, htFromTtc, markupOnCost, priceFromCost, supplierNetCost, ttcFromHt, type UnitCost } from "@app/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useForm, useSave } from "@/lib/form";
import { useBack } from "@/lib/history";
import { useHotkey } from "@/lib/hotkeys";
import { cn, formatDateTime } from "@/lib/utils";
import { LoadError, loadFailed } from "@/components/load-error";
import { Button, Spinner } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { useConfirm } from "@/components/ui/dialog";
import { DateInput } from "@/components/ui/date-input";
import { AmountInput, Checkbox, Field, Input, IntInput, QtyInput, RateInput, Textarea } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Kbd } from "@/components/ui/kbd";
import { Badge, Card, DescList, PageHeader } from "@/components/ui/misc";
import { Slot } from "@/modules/slots";
import {
  categoryPath, useCatalogOptions, type CatalogOptions, type PriceForm, type ProductDetail, type ProductForm, type SupplierLineForm, type VariantForm,
} from "./api";

const SECTIONS = [
  { id: "general", label: "Général" },
  { id: "variants", label: "Variantes" },
  { id: "prices", label: "Prix de vente" },
  { id: "suppliers", label: "Fournisseurs" },
  { id: "specs", label: "Caractéristiques" },
] as const;

const emptyProduct = (o?: CatalogOptions): ProductForm => ({
  sku: "", name: "", description: null, type: "stock", categoryId: null, brandId: null,
  unitId: o?.units.find((u) => u.symbol === "pc")?.id ?? o?.units[0]?.id ?? null,
  taxRateId: o?.taxRates.find((t) => t.isDefault)?.id ?? null,
  fodec: false, specs: {}, tags: [], notes: null, isActive: true, attributes: [], variants: [], prices: [], suppliers: [],
});

const slug = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-zA-Z0-9]/g, "").toUpperCase();

function toForm(p: ProductDetail): ProductForm {
  return {
    sku: p.sku, name: p.name, description: p.description, type: p.type, categoryId: p.categoryId, brandId: p.brandId, unitId: p.unitId,
    taxRateId: p.taxRateId, fodec: p.fodec, specs: p.specs ?? {}, tags: p.tags ?? [], notes: p.notes, isActive: p.isActive,
    attributes: p.attributes.map((a) => ({ attributeId: a.attributeId })),
    variants: p.variants.map((v) => ({ id: v.id, sku: v.sku, name: v.name, isActive: v.isActive, weightGrams: v.weightGrams, valueIds: v.valueIds, barcodes: v.barcodes, cost: v.cost })),
    prices: p.prices.map((x) => ({ priceListId: x.priceListId, variantSku: x.variantSku, price: x.price, minQty: x.minQty, validFrom: x.validFrom, validTo: x.validTo })),
    suppliers: p.suppliers,
  };
}

export function ProductEditor() {
  const { id: idParam } = useParams();
  const id = idParam && idParam !== "new" ? Number(idParam) : null;
  const location = useLocation();
  const copyFrom = (location.state as { copyFrom?: number } | null)?.copyFrom ?? null;
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { can } = useAuth();
  const opts = useCatalogOptions();
  const o = opts.data;

  const canEdit = id ? can("products.items.edit") : can("products.items.create");
  const canPrices = can("products.prices.manage");
  const canCosts = can("products.costs.view");
  const canCatalog = can("products.catalog.manage");

  const sourceId = id ?? copyFrom;
  const detail = useQuery({ queryKey: ["/products/items", sourceId], queryFn: () => api.get<ProductDetail>(`/products/items/${sourceId}`), enabled: !!sourceId });
  // start with real defaults when options are cached, so typing can begin immediately
  const form = useForm<ProductForm>(emptyProduct(o));
  const { values: v, set, errors } = form;
  const [variantMode, setVariantMode] = useState(false);
  const initialized = useRef<string | null>(null);
  /** Id given by the first save, known here before the address changes. */
  const created = useRef<number | null>(null);
  /** Version of the sheet in the form, sent back so that nobody's change is undone. */
  const version = useRef<string | null>(null);

  // initialise the form once per product (or for a fresh/copy form once options are loaded)
  useEffect(() => {
    const key = `${id ?? "new"}:${copyFrom ?? ""}`;
    if (initialized.current === key || !o) return;
    if (sourceId && !detail.data) return;
    initialized.current = key;
    if (detail.data && sourceId) {
      const f = toForm(detail.data);
      if (copyFrom && !id) {
        f.sku = `${f.sku}-COPIE`;
        f.name = `${f.name} (copie)`;
        f.variants = f.variants.map((x) => ({ ...x, id: undefined, sku: `${x.sku}-COPIE`, barcodes: [] }));
        f.prices = f.prices.map((p) => ({ ...p, variantSku: p.variantSku ? `${p.variantSku}-COPIE` : null }));
        f.suppliers = f.suppliers?.map((s) => ({ ...s, variantSku: s.variantSku ? `${s.variantSku}-COPIE` : null }));
      }
      form.reset(f);
      version.current = detail.data.updatedAt;
      setVariantMode(detail.data.hasVariants);
      if (copyFrom && !id) form.setDirty(true);
    } else if (form.dirty) {
      // the user already started typing: only fill defaults that are still empty
      const d = emptyProduct(o);
      form.setValues((f) => ({ ...f, unitId: f.unitId ?? d.unitId, taxRateId: f.taxRateId ?? d.taxRateId }));
    } else {
      form.reset(emptyProduct(o));
      setVariantMode(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [o, detail.data, id, copyFrom]);

  const load = (p: ProductDetail) => {
    version.current = p.updatedAt;
    form.reset(toForm(p));
    setVariantMode(p.hasVariants);
  };

  const save = useSave(
    async (_: void) => {
      const target = id ?? created.current;
      return target ? api.put<ProductDetail>(`/products/items/${target}`, buildPayload()) : api.post<ProductDetail>("/products/items", buildPayload());
    },
    {
      form,
      stays: true,
      invalidate: [["/products/items"]],
      success: id ? "Produit enregistré" : "Produit créé",
      onStale: () => void detail.refetch().then((r) => r.data && load(r.data)),
      onSuccess: (p, edited) => {
        version.current = p.updatedAt;
        qc.setQueryData(["/products/items", p.id], p);
        initialized.current = `${p.id}:`;
        if (!edited) load(p);
        if (!id) {
          created.current = p.id;
          navigate(`/products/${p.id}`, { replace: true });
        }
        // what was typed during the save stays on screen, still to be saved; new variants get their id
        if (edited) form.setValues((f) => ({ ...f, variants: f.variants.map((x, i) => ({ ...x, id: x.id ?? (p.variants.find((y) => y.sku === x.sku) ?? (f.variants.length === p.variants.length ? p.variants[i] : undefined))?.id })) }));
      },
    },
  );

  const buildPayload = (): ProductForm => {
    const variants: VariantForm[] = variantMode
      ? v.variants
      : [{ ...(v.variants[0] ?? { isActive: true, weightGrams: null, barcodes: [], name: null }), sku: v.sku, name: null, valueIds: [] }];
    // back to a simple product: what was said of its first variant is now said of the product, the rest goes with the others
    const first = v.variants[0]?.sku;
    const simple = <T extends { variantSku: string | null }>(rows: T[], same: (a: T, b: T) => boolean) => {
      if (variantMode) return rows;
      const own = rows.filter((r) => r.variantSku && r.variantSku === first);
      return [...own, ...rows.filter((r) => !r.variantSku && !own.some((x) => same(x, r)))].map((r) => ({ ...r, variantSku: null }));
    };
    return {
      ...v,
      updatedAt: id ?? created.current ? version.current : null,
      attributes: variantMode ? v.attributes : [],
      variants: variants.map(({ cost: _c, ...x }) => x),
      prices: canPrices ? simple(v.prices, (a, b) => a.priceListId === b.priceListId && a.minQty === b.minQty && a.validFrom === b.validFrom && a.validTo === b.validTo).filter((p) => p.price != null).map((p) => ({ ...p, minQty: p.minQty ?? 0 })) : (undefined as never),
      suppliers: canCosts ? simple(v.suppliers ?? [], (a, b) => a.supplierId === b.supplierId).filter((s) => s.supplierId).map((s) => ({ ...s, purchasePrice: s.purchasePrice ?? 0, discountBp: s.discountBp ?? 0, minQty: s.minQty ?? 1000 })) : undefined,
    };
  };
  const submit = () => canEdit && save.mutate();

  const leave = useBack("/products");

  useHotkey(["mod+s", "mod+enter"], submit, { inInputs: true });
  useHotkey("escape", leave);
  useHotkey(SECTIONS.map((_, i) => `alt+${i + 1}`), (e) => {
    const i = Number(e.code.replace("Digit", "")) - 1;
    const el = document.getElementById(`section-${SECTIONS[i]?.id}`);
    el?.scrollIntoView({ behavior: "smooth", block: "start" });
    (el?.querySelector("input:not([disabled]), select:not([disabled]), button:not([disabled])") as HTMLElement | null)?.focus({ preventScroll: true });
  }, { inInputs: true });

  const archive = useSave((active: boolean) => api.post(`/products/items/${id}/archive`, { active }), {
    invalidate: [["/products/items"]],
    success: (r) => (r ? "Produit mis à jour" : ""),
    // what was typed and not saved yet stays on screen
    onSuccess: () => void detail.refetch().then((r) => {
      if (!r.data) return;
      if (!form.dirty) load(r.data);
      else {
        version.current = r.data.updatedAt;
        form.setValues((f) => ({ ...f, isActive: r.data!.isActive }));
      }
    }),
  });

  const createRef = (path: string, field: "categoryId" | "brandId") => async (name: string) => {
    try {
      const created = await api.post<{ id: number }>(path, { name });
      await qc.invalidateQueries({ queryKey: ["/products/options"] });
      set(field, created.id);
    } catch (e) {
      form.setErrors({ [field]: (e as Error).message });
    }
  };

  const failed = [detail, opts].find(loadFailed);
  if (failed) return <LoadError query={failed} notFound={failed === detail ? "Produit introuvable" : undefined} />;
  if (!o || (sourceId && detail.isLoading)) {
    return <div className="flex h-full items-center justify-center text-fg-subtle"><Spinner /></div>;
  }

  const tax = o.taxRates.find((t) => t.id === v.taxRateId);
  const unit = o.units.find((u) => u.id === v.unitId);
  const resolved = detail.data && id ? detail.data.resolvedPrices : [];
  const defaultVariantId = detail.data?.variants[0]?.id;
  const effBp = effectiveTaxBp(tax?.rateBp ?? 0, v.fodec);

  /*
   * Cost price of each variant, to flag selling prices below it: the CMP when the stock knows it,
   * else the supplier price as currently typed in the form (so the warnings follow the edits).
   */
  const savedVariants = detail.data && id ? detail.data.variants : [];
  const variantCosts: { id?: number; sku: string; cost: UnitCost | null }[] = !canCosts ? [] : (variantMode
    ? v.variants.map((x) => ({ id: x.id, sku: x.sku }))
    : [{ id: id ? defaultVariantId : undefined, sku: v.sku }]
  ).map((x) => {
    const cmp = x.id != null ? savedVariants.find((s) => s.id === x.id)?.avgCost : null;
    const supplier = supplierNetCost(v.suppliers ?? [], variantMode ? x.sku : null);
    return { ...x, cost: cmp != null ? { cost: cmp, source: "cmp" as const } : supplier != null ? { cost: supplier, source: "supplier" as const } : null };
  });
  /** Highest cost among the variants a price applies to (all of them when no variant is chosen). */
  const costFor = (variantSku: string | null): UnitCost | null =>
    variantCosts
      .filter((x) => !variantSku || x.sku === variantSku)
      .reduce<UnitCost | null>((worst, x) => (x.cost && (!worst || x.cost.cost > worst.cost) ? x.cost : worst), null);
  const toHt = (price: number, includesTax: boolean) => (includesTax ? htFromTtc(price, effBp) : price);

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title={
          <span className="flex items-center gap-2.5">
            <button onClick={leave} className="rounded p-0.5 text-fg-subtle hover:bg-hover hover:text-fg" title="Retour (Esc)"><ArrowLeft size={16} /></button>
            {id ? v.name || "Produit" : copyFrom ? "Copie de produit" : "Nouveau produit"}
            {id && !detail.data?.isActive && <Badge tone="warn">Archivé</Badge>}
            {form.dirty && <span className="size-1.5 rounded-full bg-warn" title="Modifications non enregistrées" />}
          </span>
        }
        subtitle={id ? <span className="font-mono">{detail.data?.sku}</span> : "Remplissez au minimum la référence et la désignation"}
        actions={
          <>
            {id && can("products.items.create") && (
              <Button variant="ghost" icon={<Copy size={14} />} onClick={() => navigate("/products/new", { state: { copyFrom: id } })}>Dupliquer</Button>
            )}
            {id && can("products.items.archive") && (
              detail.data?.isActive
                ? <Button variant="ghost" icon={<Archive size={14} />} onClick={() => archive.mutate(false)}>Archiver</Button>
                : <Button variant="ghost" icon={<ArchiveRestore size={14} />} onClick={() => archive.mutate(true)}>Restaurer</Button>
            )}
            {canEdit && <Button variant="primary" loading={save.isPending} onClick={submit} shortcut="mod+s">Enregistrer</Button>}
          </>
        }
      />

      <div className="min-h-0 flex-1 overflow-auto">
        <div className="mx-auto grid max-w-[1240px] grid-cols-[1fr_260px] gap-6 px-6 py-5">
          <fieldset disabled={!canEdit} className="flex min-w-0 flex-col gap-4">
            {/* ─────────── Général ─────────── */}
            <Section id="general" n={1} title="Général">
              <div className="grid grid-cols-6 gap-3.5">
                <Field label="Désignation" error={errors.name} required className="col-span-4">
                  <Input autoFocus={!id} value={v.name} onChange={(e) => set("name", e.target.value)} invalid={!!errors.name} placeholder="ex. Perceuse à percussion 600 W" />
                </Field>
                <Field label="Référence" error={errors.sku} required className="col-span-2">
                  <Input value={v.sku} onChange={(e) => set("sku", e.target.value.toUpperCase())} invalid={!!errors.sku} className="font-mono" placeholder="PERC-600" />
                </Field>
                <Field label="Catégorie" error={errors.categoryId} className="col-span-2">
                  <Combobox
                    value={v.categoryId}
                    onChange={(x) => set("categoryId", x)}
                    options={o.categories.map((c) => ({ value: c.id, label: categoryPath(o.categories, c.id) }))}
                    onCreate={canCatalog ? createRef("/products/categories", "categoryId") : undefined}
                    createLabel="Créer la catégorie"
                  />
                </Field>
                <Field label="Marque" error={errors.brandId} className="col-span-2">
                  <Combobox
                    value={v.brandId}
                    onChange={(x) => set("brandId", x)}
                    options={o.brands.map((b) => ({ value: b.id, label: b.name }))}
                    onCreate={canCatalog ? createRef("/products/brands", "brandId") : undefined}
                    createLabel="Créer la marque"
                  />
                </Field>
                <Field label="Type" className="col-span-2">
                  <Select value={v.type} onChange={(e) => set("type", e.target.value as ProductForm["type"])}>
                    <option value="stock">Article stocké</option>
                    <option value="consumable">Consommable</option>
                    <option value="service">Service</option>
                  </Select>
                </Field>
                <Field label="Unité" className="col-span-2">
                  <Select value={v.unitId ?? ""} onChange={(e) => set("unitId", Number(e.target.value) || null)}>
                    <option value="">—</option>
                    {o.units.map((u) => <option key={u.id} value={u.id}>{u.name} ({u.symbol})</option>)}
                  </Select>
                </Field>
                <Field label="TVA" className="col-span-2" error={errors.taxRateId}>
                  <Select value={v.taxRateId ?? ""} onChange={(e) => set("taxRateId", Number(e.target.value) || null)}>
                    <option value="">—</option>
                    {o.taxRates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                  </Select>
                </Field>
                <div className="col-span-2 flex items-end pb-1.5">
                  <Checkbox checked={v.fodec} onChange={(c) => set("fodec", c)} label="Soumis au FODEC" hint="1 % sur le HT, avant TVA" />
                </div>
                {!variantMode && (
                  <Field label="Codes-barres" className="col-span-3" hint="Séparés par des espaces — scannez directement ici" error={errors.variants}>
                    <BarcodesInput
                      value={v.variants[0]?.barcodes ?? []}
                      onChange={(b) => set("variants", [{ ...(v.variants[0] ?? { sku: v.sku, name: null, isActive: true, weightGrams: null, valueIds: [] }), barcodes: b }])}
                    />
                  </Field>
                )}
                <Field label="Mots-clés" className={variantMode ? "col-span-6" : "col-span-3"} hint="Aident la recherche (séparés par des virgules)">
                  <TagsInput value={v.tags} onChange={(t) => set("tags", t)} />
                </Field>
                <Field label="Description" className="col-span-6">
                  <Textarea value={v.description ?? ""} onChange={(e) => set("description", e.target.value || null)} rows={3} />
                </Field>
              </div>
            </Section>

            {/* ─────────── Variantes ─────────── */}
            <Section
              id="variants"
              n={2}
              title="Variantes"
              actions={<Checkbox checked={variantMode} onChange={(c) => setVariantMode(c)} label={<span className="text-[12px]">Ce produit a des variantes</span>} />}
            >
              {variantMode ? (
                <VariantsEditor form={v} options={o} setForm={form.setValues} errors={errors} />
              ) : (
                <p className="text-[12.5px] text-fg-muted">
                  Produit simple. Activez les variantes pour gérer des déclinaisons (couleur, taille, dimension…) avec leur propre référence, code-barres, prix et fournisseurs.
                </p>
              )}
            </Section>

            {/* ─────────── Prix ─────────── */}
            <Section id="prices" n={3} title="Prix de vente" actions={tax && <span className="text-[12px] text-fg-subtle">TVA {formatRate(tax.rateBp)}{v.fodec ? " + FODEC 1 %" : ""}</span>}>
              <fieldset disabled={!canPrices} className="min-w-0 flex flex-col gap-4">
                {!canPrices && <p className="text-[12px] text-fg-subtle">Lecture seule : vous n'avez pas la permission de modifier les prix.</p>}
                {o.priceLists.map((pl) => (
                  <PriceListBlock
                    key={pl.id}
                    pl={pl}
                    options={o}
                    rows={v.prices.map((p, i) => ({ p, i })).filter(({ p }) => p.priceListId === pl.id)}
                    variants={variantMode ? v.variants : []}
                    unit={unit?.symbol}
                    resolved={resolved.find((r) => r.priceListId === pl.id && r.variantId === defaultVariantId)}
                    effectiveBp={effBp}
                    showCost={canCosts}
                    costFor={costFor}
                    supplierCost={variantMode ? null : supplierNetCost(v.suppliers ?? [], null)}
                    belowCost={(p) => {
                      const c = p.price != null ? costFor(p.variantSku) : null;
                      return c && toHt(p.price!, pl.pricesIncludeTax) < c.cost ? c : null;
                    }}
                    calculatedBelowCost={(() => {
                      // prices the list computes (no price typed): compared per variant
                      const r = resolved.find((x) => {
                        if (x.priceListId !== pl.id || x.source === "explicit") return false;
                        const c = variantCosts.find((vc) => vc.id === x.variantId)?.cost;
                        return c && x.ht < c.cost;
                      });
                      return r ? variantCosts.find((vc) => vc.id === r.variantId)!.cost : null;
                    })()}
                    onChange={(i, patch) => form.setValues((f) => ({ ...f, prices: f.prices.map((p, k) => (k === i ? { ...p, ...patch } : p)) }))}
                    onRemove={(i) => form.setValues((f) => ({ ...f, prices: f.prices.filter((_, k) => k !== i) }))}
                    onAdd={() => form.setValues((f) => ({ ...f, prices: [...f.prices, { priceListId: pl.id, variantSku: null, price: null, minQty: 0, validFrom: null, validTo: null }] }))}
                  />
                ))}
              </fieldset>
            </Section>

            {/* ─────────── Fournisseurs ─────────── */}
            {canCosts && (
              <Section id="suppliers" n={4} title="Fournisseurs & prix d'achat">
                <SuppliersEditor
                  rows={v.suppliers ?? []}
                  options={o}
                  variants={variantMode ? v.variants : []}
                  onChange={(rows) => set("suppliers", rows)}
                />
              </Section>
            )}

            {/* ─────────── Caractéristiques ─────────── */}
            <Section id="specs" n={5} title="Caractéristiques & notes">
              <SpecsEditor value={v.specs} onChange={(s) => set("specs", s)} />
              <Field label="Notes internes" className="mt-4">
                <Textarea value={v.notes ?? ""} onChange={(e) => set("notes", e.target.value || null)} rows={2} />
              </Field>
            </Section>
          </fieldset>

          {/* ─────────── Side summary ─────────── */}
          <aside className="flex flex-col gap-4">
            <div className="sticky top-0 flex flex-col gap-4">
              <Card title="Résumé">
                <DescList
                  items={[
                    ...o.priceLists.slice(0, 3).map((pl) => {
                      const r = resolved.find((x) => x.priceListId === pl.id && x.variantId === defaultVariantId);
                      return { label: pl.name, value: r ? <span className="tnum font-medium">{formatAmount(pl.pricesIncludeTax ? r.ttc : r.ht)} <span className="text-[11px] font-normal text-fg-subtle">{pl.pricesIncludeTax ? "TTC" : "HT"}</span></span> : null };
                    }),
                    {
                      label: "Coût de revient HT",
                      hidden: !canCosts,
                      value: variantCosts[0]?.cost ? <span className="tnum">{formatAmount(variantCosts[0].cost.cost)} <span className="text-[11px] text-fg-subtle">{variantCosts[0].cost.source === "cmp" ? "CMP" : "fournisseur"}</span></span> : null,
                    },
                    { label: "Variantes", value: variantMode ? v.variants.length : "—" },
                    { label: "Fournisseurs", hidden: !canCosts, value: new Set((v.suppliers ?? []).map((s) => s.supplierId)).size || null },
                    { label: "Modifié", hidden: !id, value: <span className="text-fg-muted">{formatDateTime(detail.data?.updatedAt)}</span> },
                  ]}
                />
              </Card>
              {id && detail.data && <Slot name="products.editor.aside" productId={Number(id)} productType={detail.data.type} />}
              <nav className="flex flex-col gap-0.5 rounded-lg border border-border bg-panel p-2 text-[12.5px]">
                {SECTIONS.filter((s) => s.id !== "suppliers" || canCosts).map((s) => (
                  <a key={s.id} href={`#section-${s.id}`} onClick={(e) => { e.preventDefault(); document.getElementById(`section-${s.id}`)?.scrollIntoView({ behavior: "smooth" }); }} className="flex h-7 items-center justify-between rounded-md px-2 text-fg-muted hover:bg-hover hover:text-fg">
                    {s.label}
                    <Kbd>{`alt+${SECTIONS.indexOf(s) + 1}`}</Kbd>
                  </a>
                ))}
              </nav>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}

function Section({ id, n, title, actions, children }: { id: string; n: number; title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <section id={`section-${id}`} className="scroll-mt-4 rounded-lg border border-border bg-panel shadow-soft">
      <header className="flex h-11 items-center justify-between gap-3 border-b border-border px-4">
        <h3 className="flex items-center gap-2 text-[12.5px] font-semibold">
          <span className="flex size-[18px] items-center justify-center rounded bg-subtle text-[10.5px] font-medium text-fg-subtle tnum">{n}</span>
          {title}
        </h3>
        <div className="flex items-center gap-2">{actions}</div>
      </header>
      <div className="p-4">{children}</div>
    </section>
  );
}

/** Keeps the text as typed (a comma, a space) while the field is in use. */
function TagsInput({ value, onChange }: { value: string[]; onChange: (t: string[]) => void }) {
  const [text, setText] = useState<string | null>(null);
  return (
    <Input
      value={text ?? value.join(", ")}
      onChange={(e) => { setText(e.target.value); onChange(e.target.value.split(",").map((s) => s.trim()).filter(Boolean)); }}
      onBlur={() => setText(null)}
    />
  );
}

function BarcodesInput({ value, onChange }: { value: { code: string; kind: string }[]; onChange: (b: { code: string; kind: string }[]) => void }) {
  const [text, setText] = useState(value.map((b) => b.code).join(" "));
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setText(value.map((b) => b.code).join(" "));
  }, [value, focused]);
  const commit = (t: string) => {
    const codes = [...new Set(t.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean))];
    onChange(codes.map((code) => ({ code, kind: value.find((b) => b.code === code)?.kind ?? (/^\d{13}$/.test(code) ? "EAN13" : /^\d{8}$/.test(code) ? "EAN8" : "CODE128") })));
  };
  return (
    <Input
      aria-label="Codes-barres"
      className="font-mono"
      value={text}
      onFocus={() => setFocused(true)}
      onChange={(e) => { setText(e.target.value); commit(e.target.value); }}
      onBlur={() => setFocused(false)}
      onKeyDown={(e) => {
        // barcode scanners send Enter: turn it into a separator instead of submitting
        if (e.key === "Enter") {
          e.preventDefault();
          setText((t) => (t.endsWith(" ") ? t : t + " "));
        }
      }}
    />
  );
}

/* ───────────────────────────── variants ───────────────────────────── */

/** The form without the prices and suppliers of variants that go away. */
const withoutVariants = (f: ProductForm, skus: string[]): ProductForm => ({
  ...f,
  prices: f.prices.filter((p) => !p.variantSku || !skus.includes(p.variantSku)),
  suppliers: f.suppliers?.filter((s) => !s.variantSku || !skus.includes(s.variantSku)),
});
const renameVariant = (f: ProductForm, from: string, to: string): Partial<ProductForm> => ({
  prices: f.prices.map((p) => (p.variantSku === from ? { ...p, variantSku: to } : p)),
  suppliers: f.suppliers?.map((s) => (s.variantSku === from ? { ...s, variantSku: to } : s)),
});

function VariantsEditor({ form, options, setForm, errors }: { form: ProductForm; options: CatalogOptions; setForm: (fn: (f: ProductForm) => ProductForm) => void; errors: Record<string, string> }) {
  const confirm = useConfirm();
  const valueById = useMemo(() => new Map(options.attributes.flatMap((a) => a.values.map((x) => [x.id, x]))), [options.attributes]);
  // selected values per attribute, derived from existing variants on first render
  const [selected, setSelected] = useState<Record<number, number[]>>(() => {
    const s: Record<number, number[]> = {};
    for (const a of form.attributes) s[a.attributeId] = [];
    for (const variant of form.variants) for (const vid of variant.valueIds) {
      const val = valueById.get(vid);
      if (val) s[val.attributeId] = [...new Set([...(s[val.attributeId] ?? []), vid])];
    }
    return s;
  });

  const activeAttrs = options.attributes.filter((a) => selected[a.id] !== undefined);
  const toggleAttr = (aid: number, on: boolean) => {
    setSelected((s) => {
      const n = { ...s };
      if (on) n[aid] = [];
      else delete n[aid];
      return n;
    });
  };
  const toggleValue = (aid: number, vid: number) =>
    setSelected((s) => ({ ...s, [aid]: s[aid]?.includes(vid) ? s[aid].filter((x) => x !== vid) : [...(s[aid] ?? []), vid] }));

  const generate = async () => {
    const attrs = activeAttrs.filter((a) => selected[a.id]?.length);
    if (!attrs.length) return;
    let combos: number[][] = [[]];
    for (const a of attrs) {
      const vals = a.values.filter((x) => selected[a.id].includes(x.id)).map((x) => x.id);
      combos = combos.flatMap((c) => vals.map((x) => [...c, x]));
    }
    const key = (ids: number[]) => [...ids].sort((a, b) => a - b).join(",");
    const existing = new Map(form.variants.map((x) => [key(x.valueIds), x]));
    const taken = new Set(form.variants.map((x) => x.sku));
    const next: VariantForm[] = combos.map((ids) => {
      const found = existing.get(key(ids));
      if (found) return found;
      const labels = ids.map((x) => valueById.get(x)!.value);
      // four letters each, more when two values start alike ("Rouge vif", "Rouge foncé")
      const refs = [4, 8, 60].map((n) => [form.sku || "REF", ...labels.map((l) => slug(l).slice(0, n))].join("-"));
      const sku = refs.find((r) => !taken.has(r)) ?? `${refs[2]}-${taken.size + 1}`;
      taken.add(sku);
      return { sku, name: labels.join(" / "), isActive: true, weightGrams: null, valueIds: ids, barcodes: [] };
    });
    const out = form.variants.filter((x) => !combos.some((c) => key(c) === key(x.valueIds)));
    // a saved one may have stock and documents: it stays, off sale. The bin deletes it when it was never used.
    const kept = out.filter((x) => x.id).map((x) => ({ ...x, isActive: false }));
    const removed = out.filter((x) => !x.id);
    if (kept.some((k) => out.find((x) => x.id === k.id)!.isActive) && !(await confirm({ title: `Désactiver ${kept.length} variante(s) ?`, message: `${kept.map((r) => r.sku).join(", ")} : plus dans ces combinaisons. Leur stock et leurs documents restent ; supprimez ensuite celles qui n'ont jamais servi.`, confirmLabel: "Continuer" }))) return;
    setForm((f) => ({ ...withoutVariants(f, removed.map((r) => r.sku)), attributes: attrs.map((a) => ({ attributeId: a.id })), variants: [...next, ...kept] }));
  };

  const patch = (i: number, p: Partial<VariantForm>) => setForm((f) => ({
    ...f,
    variants: f.variants.map((x, k) => (k === i ? { ...x, ...p } : x)),
    // prices and suppliers of one variant name it by its reference
    ...(p.sku !== undefined && renameVariant(f, f.variants[i].sku, p.sku)),
  }));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2.5 rounded-lg border border-border bg-subtle/40 p-3">
        {options.attributes.map((a) => (
          <div key={a.id} className="flex items-start gap-3">
            <div className="w-[130px] shrink-0 pt-1"><Checkbox checked={selected[a.id] !== undefined} onChange={(c) => toggleAttr(a.id, c)} label={a.name} /></div>
            {selected[a.id] !== undefined && (
              <div className="flex flex-wrap gap-1.5">
                {a.values.map((x) => {
                  const on = selected[a.id].includes(x.id);
                  return (
                    <button
                      key={x.id}
                      type="button"
                      onClick={() => toggleValue(a.id, x.id)}
                      className={cn("h-7 rounded-md border px-2.5 text-[12px] transition-colors", on ? "border-fg bg-accent text-accent-fg" : "border-border bg-panel text-fg-muted hover:border-border-strong hover:text-fg")}
                    >
                      {x.value}
                    </button>
                  );
                })}
                {!a.values.length && <span className="text-[12px] text-fg-subtle">Aucune valeur — ajoutez-en dans Paramètres › Catalogue.</span>}
              </div>
            )}
          </div>
        ))}
        {!options.attributes.length && <span className="text-[12.5px] text-fg-subtle">Aucun attribut défini (Paramètres › Catalogue › Attributs).</span>}
        <div className="flex justify-end">
          <Button size="sm" icon={<Sparkles size={13} />} onClick={generate} disabled={!activeAttrs.some((a) => selected[a.id]?.length)}>Générer les combinaisons</Button>
        </div>
      </div>

      {errors.variants && <div className="text-[12px] text-danger">{errors.variants}</div>}
      {form.variants.length > 0 && (
        <div className="overflow-hidden rounded-lg border border-border">
          <table className="w-full text-[12.5px]">
            <thead className="bg-subtle/60 text-[11px] uppercase tracking-[0.04em] text-fg-subtle">
              <tr>
                <th className="h-8 px-2 text-left font-medium">Référence</th>
                <th className="px-2 text-left font-medium">Libellé</th>
                <th className="px-2 text-left font-medium">Codes-barres</th>
                <th className="w-[60px] px-2 text-center font-medium">Actif</th>
                <th className="w-[36px]" />
              </tr>
            </thead>
            <tbody>
              {form.variants.map((x, i) => (
                <tr key={x.id ?? `n${i}`} className="border-t border-border">
                  <td className="p-1.5 pl-2"><Input aria-label="Référence" className="h-7 font-mono text-[12px]" value={x.sku} onChange={(e) => patch(i, { sku: e.target.value.toUpperCase() })} /></td>
                  <td className="p-1.5"><Input aria-label="Libellé" className="h-7" value={x.name ?? ""} onChange={(e) => patch(i, { name: e.target.value || null })} /></td>
                  <td className="p-1.5"><BarcodesInput value={x.barcodes} onChange={(b) => patch(i, { barcodes: b })} /></td>
                  <td className="p-1.5 text-center"><input type="checkbox" aria-label="Actif" className="size-4 accent-[var(--accent)]" checked={x.isActive} onChange={(e) => patch(i, { isActive: e.target.checked })} /></td>
                  <td className="p-1.5 pr-2">
                    <Button size="icon" variant="ghost" className="size-7" title="Supprimer" onClick={() => setForm((f) => ({ ...withoutVariants(f, [x.sku]), variants: f.variants.filter((_, k) => k !== i) }))}><Trash2 size={13} /></Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/* ───────────────────────────── prices ───────────────────────────── */

function PriceListBlock({
  pl, options, rows, variants, unit, resolved, effectiveBp, showCost, costFor, supplierCost, belowCost, calculatedBelowCost, onChange, onRemove, onAdd,
}: {
  pl: CatalogOptions["priceLists"][number];
  options: CatalogOptions;
  rows: { p: PriceForm; i: number }[];
  variants: VariantForm[];
  unit?: string;
  resolved?: { ht: number; ttc: number; source?: string; floored?: boolean };
  /** HT → TTC multiplier (TVA, with FODEC when the product is subject to it). */
  effectiveBp: number;
  /** The user may see costs: the price can then be worked out from the cost. */
  showCost: boolean;
  /** Cost price of what a price applies to (the highest one when it covers several variants). */
  costFor: (variantSku: string | null) => UnitCost | null;
  /** Supplier price as typed in the form, shown next to a CMP that differs from it. */
  supplierCost: number | null;
  /** Cost price a typed price falls below, if it does (null when the cost is unknown or not visible). */
  belowCost: (p: PriceForm) => UnitCost | null;
  /** Cost price a price computed by the list's rule falls below, if any. */
  calculatedBelowCost: UnitCost | null;
  onChange: (i: number, patch: Partial<PriceForm>) => void;
  onRemove: (i: number) => void;
  onAdd: () => void;
}) {
  const base = pl.baseListId ? options.priceLists.find((x) => x.id === pl.baseListId) : null;
  const below = rows.map(({ p }) => belowCost(p));
  const belowCount = below.filter(Boolean).length;
  const worst = below.reduce<UnitCost | null>((w, c) => (c && (!w || c.cost > w.cost) ? c : w), null);
  const cost = showCost ? costFor(null) : null;
  const adjustment = pl.adjustmentBp ?? 0;
  const floor = pl.basis !== "manual" && pl.floorAtCost ? `, jamais sous le coût${pl.floorMarginBp ? ` + ${formatRate(pl.floorMarginBp)}` : ""}` : "";
  const rule =
    pl.basis === "list" && base ? `Sinon : ${base.name} ${adjustment >= 0 ? "+" : "−"}${formatRate(Math.abs(adjustment))}${floor}`
    : pl.basis === "cost" ? `Sinon : coût d'achat ${adjustment >= 0 ? "+" : "−"}${formatRate(Math.abs(adjustment))}${floor}`
    : pl.basis === "manual" ? "Prix manuel uniquement"
    : "";
  return (
    <div className="rounded-lg border border-border">
      <div className="flex h-10 items-center gap-3 border-b border-border bg-subtle/40 px-3">
        <span className="text-[12.5px] font-medium">{pl.name}</span>
        <Badge>{pl.pricesIncludeTax ? "TTC" : "HT"}</Badge>
        <span className="text-[11.5px] text-fg-subtle">{rule}</span>
        <span className="ml-auto text-[12px] text-fg-muted">
          {resolved ? (
            <>Prix appliqué : <span className="tnum font-medium text-fg">{formatAmount(pl.pricesIncludeTax ? resolved.ttc : resolved.ht)}</span>{resolved.source && resolved.source !== "explicit" && <span className="text-fg-subtle"> ({resolved.floored ? "relevé au prix plancher" : "calculé"})</span>}</>
          ) : null}
        </span>
      </div>
      {rows.length > 0 && (
        <div className="overflow-x-auto">
        <table className="w-full text-[12.5px]">
          <thead className="text-[11px] uppercase tracking-[0.04em] text-fg-subtle">
            <tr>
              {variants.length > 0 && <th className="h-7 px-2 text-left font-medium">Variante</th>}
              <th className="w-[110px] whitespace-nowrap px-2 text-right font-medium">{variants.length > 0 ? "Dès" : "À partir de"}</th>
              <th className="w-[150px] px-2 text-right font-medium">Prix {pl.pricesIncludeTax ? "TTC" : "HT"}</th>
              {showCost && <th className="w-[96px] whitespace-nowrap px-2 text-right font-medium" title="Tapez un pourcentage : le prix se calcule depuis le coût de revient HT">Coût + %</th>}
              <th className="w-[110px] px-2 text-right font-medium">{pl.pricesIncludeTax ? "Soit HT" : "Soit TTC"}</th>
              <th className="w-[132px] px-2 text-left font-medium">Du</th>
              <th className="w-[132px] px-2 text-left font-medium">Au</th>
              <th className="w-[36px]" />
            </tr>
          </thead>
          <tbody>
            {rows.map(({ p, i }, k) => (
              <tr key={i} className="border-t border-border/70">
                {variants.length > 0 && (
                  <td className="p-1.5 pl-2">
                    <Select aria-label="Variante" className="h-7 min-w-[96px]" value={p.variantSku ?? ""} onChange={(e) => onChange(i, { variantSku: e.target.value || null })}>
                      <option value="">Toutes</option>
                      {variants.map((x) => <option key={x.sku} value={x.sku}>{x.name ?? x.sku}</option>)}
                    </Select>
                  </td>
                )}
                <td className="p-1.5"><QtyInput aria-label="À partir de la quantité" className="h-7 min-w-[64px]" value={p.minQty} onValue={(n) => onChange(i, { minQty: n })} suffix={unit} /></td>
                <td className="p-1.5"><AmountInput aria-label="Prix" autoFocus={p.price == null} className="h-7 min-w-[86px] font-medium" value={p.price} onValue={(n) => onChange(i, { price: n })} /></td>
                {showCost && (
                  <td className="p-1.5">
                    <MarkupInput price={p.price} cost={costFor(p.variantSku)} effectiveBp={effectiveBp} includesTax={pl.pricesIncludeTax} onPrice={(price) => onChange(i, { price })} />
                  </td>
                )}
                <td className="p-1.5 text-right tnum text-fg-muted">
                  {p.price != null && (
                    <span
                      className={cn("inline-flex items-center gap-1", below[k] && "text-warn")}
                      title={below[k] ? `Prix HT sous le coût de revient (${describeCost(below[k], formatAmount)})` : undefined}
                    >
                      {below[k] && <TriangleAlert size={12} aria-label="Sous le coût de revient" />}
                      {formatAmount(pl.pricesIncludeTax ? htFromTtc(p.price, effectiveBp) : ttcFromHt(p.price, effectiveBp))}
                    </span>
                  )}
                </td>
                <td className="p-1.5"><DateInput dense aria-label="Du" value={p.validFrom} onValue={(d) => onChange(i, { validFrom: d || null })} clearable /></td>
                <td className="p-1.5"><DateInput dense aria-label="Au" after={p.validFrom} value={p.validTo} onValue={(d) => onChange(i, { validTo: d || null })} clearable /></td>
                <td className="p-1.5 pr-2"><Button size="icon" variant="ghost" className="size-7" onClick={() => onRemove(i)} title="Supprimer"><X size={13} /></Button></td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      )}
      <div className="flex items-center gap-3 px-2 py-1.5">
        <Button size="sm" variant="ghost" icon={<Plus size={13} />} onClick={onAdd}>
          {rows.length ? "Ajouter un palier / prix" : "Définir un prix"}
        </Button>
        {showCost && rows.length > 0 && (
          <span className="text-[12px] text-fg-subtle">
            {cost
              ? `${variants.length > 1 ? "Coût le plus haut" : "Coût"} : ${describeCost(cost, formatAmount)}${cost.source === "cmp" && supplierCost != null && supplierCost !== cost.cost ? ` · prix fournisseur ${formatAmount(supplierCost)} HT` : ""}`
              : "Pour calculer le prix depuis le coût, indiquez un prix d'achat dans Fournisseurs."}
          </span>
        )}
        {(worst || calculatedBelowCost) && (
          <span className="ml-auto flex items-center gap-1.5 pr-1 text-[12px] text-warn">
            <TriangleAlert size={13} />
            {worst
              ? `${belowCount > 1 ? `${belowCount} prix` : "Prix"} sous le coût de revient : ${describeCost(worst, formatAmount)}`
              : `Prix calculé sous le coût de revient : ${describeCost(calculatedBelowCost!, formatAmount)}`}
          </span>
        )}
      </div>
    </div>
  );
}

/**
 * What the price adds to the cost, in %. Typing it fills in the price, and typing the price updates it.
 * The percentage only helps to find the price: it is not saved, and a later change of cost leaves the price alone.
 */
function MarkupInput({ price, cost, effectiveBp, includesTax, onPrice }: { price: number | null; cost: UnitCost | null; effectiveBp: number; includesTax: boolean; onPrice: (price: number) => void }) {
  // the percentage as typed: worked out again from the rounded price, 33,33 could come back as 33,38
  const [typed, setTyped] = useState<{ bp: number | null; price: number | null; from: string } | null>(null);
  const from = `${cost?.cost}/${effectiveBp}`;
  const usable = cost != null && cost.cost > 0;
  const value = typed && typed.price === price && typed.from === from ? typed.bp
    : usable && price != null ? markupOnCost(price, cost.cost, effectiveBp, includesTax)
    : null;
  return (
    <RateInput
      className="h-7 min-w-[68px]"
      suffix="%"
      aria-label="Coût + %"
      disabled={!usable}
      title={usable ? `Calculé sur : ${describeCost(cost, formatAmount)}` : "Coût inconnu : indiquez un prix d'achat dans Fournisseurs"}
      value={value}
      onValue={(bp) => {
        const next = bp == null || !usable ? price : priceFromCost(cost.cost, bp, effectiveBp, includesTax);
        setTyped({ bp, price: next, from });
        if (next != null && next !== price) onPrice(next);
      }}
      onBlur={() => { if (typed?.bp == null) setTyped(null); }}
    />
  );
}

/* ───────────────────────────── suppliers ───────────────────────────── */

function SuppliersEditor({ rows, options, variants, onChange }: { rows: SupplierLineForm[]; options: CatalogOptions; variants: VariantForm[]; onChange: (r: SupplierLineForm[]) => void }) {
  const patch = (i: number, p: Partial<SupplierLineForm>) => onChange(rows.map((r, k) => (k === i ? { ...r, ...p } : p.isPreferred ? { ...r, isPreferred: false } : r)));
  return (
    <div className="flex flex-col gap-2">
      {rows.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full min-w-[860px] text-[12.5px]">
            <thead className="bg-subtle/60 text-[11px] uppercase tracking-[0.04em] text-fg-subtle">
              <tr>
                <th className="w-[34px]" />
                <th className="h-8 px-2 text-left font-medium">Fournisseur</th>
                {variants.length > 0 && <th className="px-2 text-left font-medium">Variante</th>}
                <th className="w-[130px] px-2 text-left font-medium">Réf. fournisseur</th>
                <th className="w-[120px] px-2 text-right font-medium">Prix achat HT</th>
                <th className="w-[80px] px-2 text-right font-medium">Remise</th>
                <th className="w-[90px] px-2 text-right font-medium">Qté min</th>
                <th className="w-[70px] px-2 text-right font-medium">Délai j</th>
                <th className="w-[36px]" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i} className="border-t border-border">
                  <td className="p-1.5 pl-2 text-center">
                    <button type="button" title={r.isPreferred ? "Fournisseur préféré" : "Définir comme préféré"} onClick={() => patch(i, { isPreferred: !r.isPreferred })} className={cn("rounded p-1", r.isPreferred ? "text-fg" : "text-fg-subtle/50 hover:text-fg-muted")}>
                      <Star size={14} fill={r.isPreferred ? "currentColor" : "none"} />
                    </button>
                  </td>
                  <td className="p-1.5">
                    <Combobox className="h-7" value={r.supplierId} allowClear={false} onChange={(x) => patch(i, { supplierId: x })} options={options.suppliers.map((s) => ({ value: s.id, label: s.name, hint: s.code }))} placeholder="Choisir un fournisseur" />
                  </td>
                  {variants.length > 0 && (
                    <td className="p-1.5">
                      <Select aria-label="Variante" className="h-7" value={r.variantSku ?? ""} onChange={(e) => patch(i, { variantSku: e.target.value || null })}>
                        <option value="">Toutes</option>
                        {variants.map((x) => <option key={x.sku} value={x.sku}>{x.name ?? x.sku}</option>)}
                      </Select>
                    </td>
                  )}
                  <td className="p-1.5"><Input aria-label="Réf. fournisseur" className="h-7 font-mono text-[12px]" value={r.supplierSku ?? ""} onChange={(e) => patch(i, { supplierSku: e.target.value || null })} /></td>
                  <td className="p-1.5"><AmountInput aria-label="Prix achat HT" className="h-7" value={r.purchasePrice} onValue={(n) => patch(i, { purchasePrice: n })} /></td>
                  <td className="p-1.5"><RateInput aria-label="Remise" className="h-7" value={r.discountBp} onValue={(n) => patch(i, { discountBp: n })} suffix="%" /></td>
                  <td className="p-1.5"><QtyInput aria-label="Qté min" className="h-7" value={r.minQty} onValue={(n) => patch(i, { minQty: n })} /></td>
                  <td className="p-1.5"><IntInput aria-label="Délai j" className="h-7" value={r.leadTimeDays} onValue={(n) => patch(i, { leadTimeDays: n })} /></td>
                  <td className="p-1.5 pr-2"><Button size="icon" variant="ghost" className="size-7" onClick={() => onChange(rows.filter((_, k) => k !== i))} title="Retirer"><X size={13} /></Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div>
        <Button
          size="sm"
          variant="ghost"
          icon={<Plus size={13} />}
          onClick={() => onChange([...rows, { supplierId: null, variantSku: null, supplierSku: null, supplierName: null, purchasePrice: null, discountBp: 0, minQty: 1000, leadTimeDays: null, isPreferred: rows.length === 0, notes: null }])}
        >
          Ajouter un fournisseur
        </Button>
        {!options.suppliers.length && <span className="ml-2 text-[12px] text-fg-subtle">Créez d'abord vos fournisseurs (g o).</span>}
      </div>
    </div>
  );
}

/* ───────────────────────────── specs ───────────────────────────── */

function SpecsEditor({ value, onChange }: { value: Record<string, string>; onChange: (v: Record<string, string>) => void }) {
  const [rows, setRows] = useState<[string, string][]>(() => Object.entries(value));
  useEffect(() => {
    const cur = JSON.stringify(Object.fromEntries(rows.filter(([k]) => k.trim())));
    if (cur !== JSON.stringify(value)) setRows(Object.entries(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  const update = (next: [string, string][]) => {
    setRows(next);
    onChange(Object.fromEntries(next.filter(([k]) => k.trim()).map(([k, v]) => [k.trim(), v])));
  };
  return (
    <div className="flex flex-col gap-1.5">
      {rows.map(([k, val], i) => (
        <div key={i} className="grid grid-cols-[220px_1fr_32px] gap-2">
          <Input className="h-7" placeholder="Caractéristique" value={k} onChange={(e) => update(rows.map((r, j) => (j === i ? [e.target.value, r[1]] : r)))} />
          <Input className="h-7" placeholder="Valeur" value={val} onChange={(e) => update(rows.map((r, j) => (j === i ? [r[0], e.target.value] : r)))} />
          <Button size="icon" variant="ghost" className="size-7" onClick={() => update(rows.filter((_, j) => j !== i))} title="Retirer"><X size={13} /></Button>
        </div>
      ))}
      <div>
        <Button size="sm" variant="ghost" icon={<Plus size={13} />} onClick={() => setRows([...rows, ["", ""]])}>Ajouter une caractéristique</Button>
        {!rows.length && <span className="ml-2 text-[12px] text-fg-subtle">ex. Puissance : 600 W, Garantie : 2 ans</span>}
      </div>
    </div>
  );
}
