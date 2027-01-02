import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { DropdownMenu } from "radix-ui";
import { ArrowLeft, Ban, CheckCircle2, ChevronDown, Copy, GripVertical, PackageCheck, PackageOpen, Percent, Shuffle, Trash2 } from "lucide-react";
import {
  computeDocument, DEFAULT_FODEC_BP, DEFAULT_STAMP_MILLIMES, formatAmount, formatQty, formatRate, offerNet, PURCHASE_FLOW, PURCHASE_LABELS, STATUS_LABELS, type PurchaseType,
} from "@app/shared";
import { api, FormError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { runDocumentAction, useDocumentQuestions, type DocumentAction } from "@/lib/document-actions";
import { useForm, useSave } from "@/lib/form";
import { LoadError, loadFailed } from "@/components/load-error";
import { LinkBanner } from "@/components/link-banner";
import { useBack, useFreshKey } from "@/lib/history";
import { useHotkey } from "@/lib/hotkeys";
import { useNavSection } from "@/lib/nav-section";
import { cn, formatDateTime, todayISO } from "@/lib/utils";
import { useCatalogOptions } from "@/modules/products/api";
import { LineButtons, useLineMenu, type LineEdit } from "@/components/line-menu";
import { LineSearch, scanArticle, type LookupItem } from "@/modules/products/line-search";
import { SupplierDialog } from "@/modules/products/suppliers";
import { Slot } from "@/modules/slots";
import { PrintButton } from "@/components/print/view";
import { Button, Spinner } from "@/components/ui/button";
import { Autocomplete } from "@/components/ui/combobox";
import { DateInput } from "@/components/ui/date-input";
import { AmountInput, Checkbox, Field, Input, QtyInput, RateInput, Textarea } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Kbd } from "@/components/ui/kbd";
import { Card, EmptyState, PageHeader } from "@/components/ui/misc";
import { StatusBadge } from "@/modules/sales/documents";
import { firstTerms, generateLabel, LineSupplier, orderFrom, SplitSummary, summarize, useNeeds, useSupplierSearch, type Need, type OrderRequest, type SplitFields } from "./split";
import { PURCHASE_SLUGS, purchasePerm, purchaseTypeFromSlug, type PurchaseDocument, type PurchaseLine, type SupplierOption } from "./api";

type Line = PurchaseLine & SplitFields & { key: string };
let keySeq = 0;
const newKey = () => `p${++keySeq}`;

interface Header {
  supplierId: number | null;
  date: string;
  dueDate: string | null;
  receivedOn: string | null;
  supplierReference: string;
  notes: string;
  internalNotes: string;
  applyStamp: boolean;
  lines: Line[];
  ext: Record<string, unknown>;
}

type ValidateResult = PurchaseDocument & { pricesUpdated?: number };

/** A line as the API takes it. */
const plainLine = ({ key: _k, transformed: _t, id: _id, net: _n, supplierId: _s, supplierName: _sn, offers: _o, ...l }: Line) => l;

const loadKey = (d: PurchaseDocument) => `${d.id}:${d.status}:${d.updatedAt}`;

export function PurchaseEditor() {
  const { id, type } = useParams();
  return <Editor key={useFreshKey(id, type)} />;
}

function Editor() {
  const { id: idParam, type: typeSlug } = useParams();
  const id = idParam ? Number(idParam) : null;
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { can } = useAuth();
  const [params] = useSearchParams(); // a new document may be started from its supplier
  /** Articles ticked in the stock. */
  const request = (useLocation().state as { order?: OrderRequest } | null)?.order;
  const catalog = useCatalogOptions();

  const doc = useQuery({ queryKey: ["/purchases/documents", id], queryFn: () => api.get<PurchaseDocument>(`/purchases/documents/${id}`), enabled: !!id });
  const type: PurchaseType | null = id ? doc.data?.type ?? null : purchaseTypeFromSlug(typeSlug);
  useNavSection(type ? `/purchases/t/${PURCHASE_SLUGS[type]}` : null);
  const form = useForm<Header>({ supplierId: (!idParam && Number(params.get("supplierId"))) || null, date: todayISO(), dueDate: null, receivedOn: null, supplierReference: "", notes: "", internalNotes: "", applyStamp: true, lines: [], ext: !idParam && request?.warehouseId ? { stock: { warehouseId: request.warehouseId } } : {} });
  const { values: v, set, errors } = form;
  const loadedFor = useRef<string | null>(null);
  /** `updatedAt` of what is on screen: the server refuses to overwrite a more recent save. */
  const version = useRef<string | null>(null);
  /** Id given by the first save, known here before the address changes. */
  const created = useRef<number | null>(null);
  const ask = useDocumentQuestions("purchases");

  useEffect(() => {
    const d = doc.data;
    if (!d || loadedFor.current === loadKey(d)) return;
    // a save made by someone else and refetched meanwhile must not wipe what is being typed
    if (form.dirty && loadedFor.current?.startsWith(`${d.id}:`)) return;
    load(d);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.data]);
  const load = (d: PurchaseDocument) => {
    loadedFor.current = loadKey(d);
    version.current = d.updatedAt;
    form.reset({
      supplierId: d.supplierId, date: d.date, dueDate: d.dueDate, receivedOn: d.receivedOn, supplierReference: d.supplierReference ?? "", notes: d.notes ?? "", internalNotes: d.internalNotes ?? "",
      applyStamp: d.type !== "invoice" || d.stamp > 0, lines: d.lines.map((l) => ({ ...l, key: newKey() })), ext: d.ext ?? {},
    });
  };
  /** Gives up the changes for the version someone else saved. */
  const reload = async () => {
    const r = await doc.refetch();
    if (r.data) load(r.data);
  };

  const supplier = useQuery({ queryKey: ["/purchases/suppliers", v.supplierId], queryFn: () => api.get<SupplierOption>(`/purchases/suppliers/${v.supplierId}`), enabled: !!v.supplierId });

  const status = id ? doc.data?.status : "draft";
  const editable = !!type && status === "draft" && can(purchasePerm(type, "edit"));
  const flow = type ? PURCHASE_FLOW[type] : null;
  /** A new order without a supplier: a list that makes one order per supplier (see split.tsx). */
  const split = type === "order" && !id && !v.supplierId;

  const totals = useMemo(
    () => {
      const d = id && !editable ? doc.data : undefined;
      const computed = computeDocument(v.lines, { fodecBp: DEFAULT_FODEC_BP, stamp: d ? d.stamp : flow?.stamped && v.applyStamp ? DEFAULT_STAMP_MILLIMES : 0 });
      return d ? { ...computed, gross: d.gross, discount: d.discount, net: d.net, fodec: d.fodec, taxGroups: d.taxGroups, tax: d.tax, total: d.total } : computed;
    },
    [v.lines, v.applyStamp, flow, id, editable, doc.data],
  );

  /* ─────────── persistence ─────────── */

  const payload = () => ({
    type, supplierId: v.supplierId, date: v.date, dueDate: v.dueDate, receivedOn: v.receivedOn, supplierReference: v.supplierReference || null,
    notes: v.notes || null, internalNotes: v.internalNotes || null, applyStamp: v.applyStamp,
    lines: v.lines.map(plainLine),
    ext: v.ext, updatedAt: id ?? created.current ? version.current : undefined,
  });

  const back = useBack(type ? `/purchases/t/${PURCHASE_SLUGS[type]}` : "/");

  const save = useSave(
    async (_: void) => {
      if (!v.supplierId) {
        throw new FormError({ supplierId: "Choisissez un fournisseur." });
      }
      const target = id ?? created.current;
      return target ? api.put<PurchaseDocument>(`/purchases/documents/${target}`, payload()) : api.post<PurchaseDocument>("/purchases/documents", payload());
    },
    {
      form,
      stays: true,
      invalidate: [["/purchases/documents"]],
      success: id ? "Document enregistré" : "Brouillon créé",
      onStale: reload,
      onSuccess: (d, edited) => {
        if (!id) created.current = d.id;
        version.current = d.updatedAt;
        qc.setQueryData(["/purchases/documents", d.id], d);
        // what was typed during the save stays on screen, still to be saved
        loadedFor.current = edited ? loadKey(d) : null;
        if (!id) navigate(`/purchases/${d.id}`, { replace: true });
        if (edited) form.setDirty(true);
      },
    },
  );

  /* ─────────── one list, several suppliers ─────────── */

  const summary = useMemo(() => (split ? summarize(v.lines, totals.lines.map((l) => l.net)) : null), [split, v.lines, totals]);
  /** What is on screen once the orders are made: lines may have been added meanwhile. */
  const current = useRef(v);
  current.current = v;
  const sent = useRef<Line[]>([]);
  const generate = useSave(
    async (_: void) => {
      sent.current = v.lines.filter((l) => l.supplierId);
      if (!v.lines.length) throw new FormError({ lines: "Ajoutez au moins un article." });
      if (!sent.current.length) throw new FormError(Object.fromEntries(v.lines.map((_l, i) => [`lines.${i}.supplierId`, "Choisissez le fournisseur d'au moins un article."])));
      return api.post<{ created: { id: number; supplierName: string; lines: number }[] }>("/purchases/orders", {
        date: v.date, dueDate: v.dueDate, notes: v.notes || null, internalNotes: v.internalNotes || null, ext: v.ext,
        lines: sent.current.map((l) => ({ ...plainLine(l), supplierId: l.supplierId })),
      });
    },
    {
      form: {
        ...form,
        // the server counts the lines it received, without those left aside
        setErrors: (e) => form.setErrors(Object.fromEntries(Object.entries(e).map(([k, m]) => [
          k.replace(/^lines\.(\d+)\.(?!supplierId)/, (_x, i) => `lines.${v.lines.findIndex((l) => l.key === sent.current[Number(i)]?.key)}.`), m,
        ]))),
      },
      invalidate: [["/purchases/documents"], ["/purchases/needs"]],
      onSuccess: ({ created }) => {
        const gone = new Set(sent.current.map((l) => l.key));
        const left = current.current.lines.filter((l) => !gone.has(l.key));
        const drafts = `/purchases/t/${PURCHASE_SLUGS.order}?status=draft`;
        const n = created.length;
        toast.success(n > 1 ? `${n} commandes créées en brouillon` : "Commande créée en brouillon", {
          description: created.map((c) => `${c.supplierName} (${c.lines})`).join(" · ") + (left.length ? `. ${left.length} article${left.length > 1 ? "s restent" : " reste"} dans la liste.` : ""),
          ...(left.length && { action: { label: "Voir", onClick: () => navigate(n > 1 ? drafts : `/purchases/${created[0].id}`) } }),
        });
        if (left.length) {
          form.setErrors({});
          return form.setValues((f) => ({ ...f, lines: f.lines.filter((l) => !gone.has(l.key)) }));
        }
        navigate(n > 1 ? drafts : `/purchases/${created[0].id}`, { replace: true });
      },
    },
  );
  const saveDraft = () => (split ? generate.mutate() : save.mutate());

  /** Chosen above the list: everything is ordered from that one, at its prices. */
  const chooseSupplier = (supplier: { id: number; name?: string }) => {
    if (!split || !v.lines.length) return set("supplierId", supplier.id);
    const before = new Map(v.lines.map((l) => [l.key, l]));
    const lines = v.lines.map((l) => orderFrom(l, supplier));
    const unknown = lines.filter((l) => l.variantId && !l.unitPrice).length;
    form.setErrors({});
    form.setValues((f) => ({ ...f, supplierId: supplier.id, lines }));
    toast.success("Toute la liste est commandée à ce fournisseur", {
      description: unknown ? `${unknown} article${unknown > 1 ? "s" : ""} sans prix chez lui` : undefined,
      action: { label: "Rétablir", onClick: () => !created.current && form.setValues((f) => ({ ...f, supplierId: null, lines: f.lines.map((l) => before.get(l.key) ?? orderFrom(l, supplier)) })) },
    });
  };
  const orderCheapest = () => {
    if (!summary) return;
    const before = new Map(v.lines.filter((l) => summary.cheapest.has(l.key)).map((l) => [l.key, l]));
    form.setValues((f) => ({ ...f, lines: f.lines.map((l) => { const o = summary.cheapest.get(l.key); return o ? { ...orderFrom(l, { id: o.supplierId }), quantity: l.quantity } : l; }) }));
    toast.success(`${before.size} article${before.size > 1 ? "s" : ""} au moins cher`, {
      action: {
        label: "Rétablir",
        onClick: () => form.setValues((f) => ({ ...f, lines: f.lines.map((l) => {
          const was = before.get(l.key);
          return was ? { ...l, supplierId: was.supplierId, supplierName: was.supplierName, supplierSku: was.supplierSku, unitPrice: was.unitPrice, discountBp: was.discountBp } : l;
        }) })),
      },
    });
  };

  const action = useSave(
    (a: DocumentAction) => runDocumentAction<ValidateResult>("purchases", id, a),
    {
      // receipts change stock levels, costs and supplier prices shown elsewhere
      form: { setErrors: form.setErrors },
      onStale: reload,
      invalidate: [["/purchases/documents"], ["/products/lookup"], ["/stock/levels"], ["/products/costs"]],
      success: (d) => (d && "pricesUpdated" in d && d.pricesUpdated ? `Validé · ${d.pricesUpdated} prix fournisseur mis à jour` : ""),
      onSuccess: (d) => {
        loadedFor.current = null;
        if (d && "id" in d && d.id !== id) navigate(`/purchases/${d.id}`);
        else if (d && "id" in d) qc.setQueryData(["/purchases/documents", d.id], d);
        else {
          form.release(); // draft deleted
          back();
        }
      },
    },
  );

  const link = async () => {
    // what is on screen first, so that nothing typed is lost
    if (form.dirty && !(await save.mutateAsync().catch(() => null))) return;
    if (form.unsaved()) return;
    action.mutate({ kind: "link" });
  };

  const checking = useRef(false);
  const validate = async () => {
    if (!type || !id || checking.current || action.isPending) return;
    checking.current = true;
    try {
      await askAndValidate(type);
    } finally {
      checking.current = false;
    }
  };
  const askAndValidate = async (type: PurchaseType) => {
    if (type === "invoice" && !v.supplierReference.trim()) {
      form.setErrors({ supplierReference: "Saisissez le numéro de la facture du fournisseur." });
      document.getElementById("supplier-ref")?.focus();
      return;
    }
    if (form.dirty && !(await save.mutateAsync().catch(() => null))) return;
    if (form.unsaved()) return void toast.info("Des modifications ont été faites pendant l'enregistrement : enregistrez-les, puis validez.");
    const ok = await ask.validate(id!, type);
    if (ok) action.mutate({ kind: "validate", body: { updatedAt: version.current } });
  };

  useHotkey(["mod+s"], () => editable && saveDraft(), { inInputs: true });
  useHotkey("escape", back);
  useHotkey("mod+p", () => id && window.open(`/purchases/${id}/print`, "_blank"), { inInputs: true });
  const canValidate = editable && !!type && can(purchasePerm(type, "validate"));
  // on a new document, the first press saves the draft
  useHotkey("mod+shift+enter", () => (id ? void validate() : !save.isPending && !generate.isPending && saveDraft()), { inInputs: true, enabled: canValidate });
  const [transformOpen, setTransformOpen] = useState(false);
  const targets = (doc.data?.targets ?? []).filter((t) => can(purchasePerm(t, "edit")));
  useHotkey("t", () => setTransformOpen(true), { enabled: targets.length > 0 });
  useHotkey("mod+enter", () => document.getElementById("line-search")?.focus(), { inInputs: true, enabled: editable });

  /* ─────────── lines ─────────── */

  const [focusKey, setFocusKey] = useState<string | null>(null);
  const addItem = (item: LookupItem, qty = 1000) => {
    const existing = v.lines.find((l) => l.variantId === item.variantId && !l.sourceLineId);
    if (existing && qty === 1000 && v.lines[v.lines.length - 1]?.key === existing.key) {
      form.setValues((f) => ({ ...f, lines: f.lines.map((l) => (l.key === existing.key ? { ...l, quantity: l.quantity + 1000 } : l)) }));
      return;
    }
    if (split) {
      const first = item.offers?.[0];
      const line: Line = {
        key: newKey(), sourceLineId: null, variantId: item.variantId, sku: item.sku, description: item.label, unit: item.unit, taxBp: item.taxBp, fodec: item.fodec,
        quantity: qty === 1000 ? Math.max(qty, first?.minQty ?? 0) : qty, offers: item.offers ?? [], ...firstTerms(item.offers),
      };
      form.setValues((f) => ({ ...f, lines: [...f.lines, line] }));
      return setFocusKey(line.key);
    }
    const p = item.purchase;
    const line: Line = {
      key: newKey(), sourceLineId: null, variantId: item.variantId, sku: item.sku, supplierSku: p?.supplierSku ?? null, description: item.label, unit: item.unit,
      // the supplier's minimum order quantity, when ordering a single unit by default
      quantity: type === "order" && qty === 1000 && p?.minQty ? Math.max(qty, p.minQty) : qty,
      unitPrice: p?.unitPrice ?? 0, discountBp: p?.discountBp ?? 0, taxBp: item.taxBp, fodec: item.fodec, offers: item.offers,
    };
    form.setValues((f) => ({ ...f, lines: [...f.lines, line] }));
    setFocusKey(line.key);
  };
  const addFree = (text: string) => {
    const line: Line = {
      key: newKey(), sourceLineId: null, variantId: null, sku: null, supplierSku: null, description: text, unit: null, quantity: 1000, unitPrice: 0, discountBp: 0,
      taxBp: catalog.data?.taxRates.find((t) => t.isDefault)?.rateBp ?? 1900, fodec: false,
    };
    form.setValues((f) => ({ ...f, lines: [...f.lines, line] }));
    setFocusKey(line.key);
  };
  const addNeeds = (items: Need[]) =>
    form.setValues((f) => ({ ...f, lines: [...f.lines, ...items.map(({ ordered: _, ...n }): Line => ({ ...n, key: newKey(), sourceLineId: null, ...firstTerms(n.offers) }))] }));
  const asked = useQuery({
    queryKey: ["/purchases/needs", "asked", request],
    queryFn: () => api.get<{ items: Need[] }>("/purchases/needs", { warehouseId: request!.warehouseId, variantIds: request!.variantIds.join(",") }),
    enabled: split && !!request,
    staleTime: Infinity,
    gcTime: 0,
  });
  const added = useRef(false);
  useEffect(() => {
    if (!asked.data || added.current) return;
    added.current = true;
    addNeeds(asked.data.items);
    const twice = asked.data.items.filter((n) => n.ordered);
    if (twice.length) toast.warning(`${twice.length} article${twice.length > 1 ? "s sont" : " est"} déjà en commande ou en brouillon`, { description: `${twice.slice(0, 5).map((n) => n.sku).join(", ")}${twice.length > 5 ? "…" : ""}. Vérifiez avant de commander.`, duration: 9000 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked.data]);
  const patchLine = (key: string, p: Partial<Line>) => form.setValues((f) => ({ ...f, lines: f.lines.map((l) => (l.key === key ? { ...l, ...p } : l)) }));
  const removeLine = (key: string) => {
    const i = v.lines.findIndex((l) => l.key === key);
    form.setValues((f) => ({ ...f, lines: f.lines.filter((l) => l.key !== key) }));
    const prev = v.lines[i - 1] ?? v.lines[i + 1];
    setTimeout(() => (prev ? document.querySelector<HTMLInputElement>(`[data-line="${prev.key}"] [data-col=qty]`)?.focus() : document.getElementById("line-search")?.focus()), 0);
  };
  const moveLine = (key: string, dir: -1 | 1) =>
    form.setValues((f) => {
      const i = f.lines.findIndex((l) => l.key === key);
      const j = i + dir;
      if (j < 0 || j >= f.lines.length) return f;
      const lines = [...f.lines];
      [lines[i], lines[j]] = [lines[j], lines[i]];
      return { ...f, lines };
    });

  /** A copy just below, on its own: it no longer counts against the document the line came from. */
  const duplicateLine = (l: Line) => {
    const copy: Line = { ...l, key: newKey(), id: undefined, sourceLineId: null, transformed: undefined };
    form.setValues((f) => {
      const i = f.lines.findIndex((x) => x.key === l.key);
      return { ...f, lines: [...f.lines.slice(0, i + 1), copy, ...f.lines.slice(i + 1)] };
    });
    setFocusKey(copy.key);
  };
  /** The discount of this line on all the others, which can be put back. */
  const sameDiscount = (discountBp: number) => {
    const before = new Map(v.lines.map((l) => [l.key, l.discountBp]));
    const changed = v.lines.filter((l) => l.discountBp !== discountBp).length;
    form.setValues((f) => ({ ...f, lines: f.lines.map((l) => ({ ...l, discountBp })) }));
    toast.success(`Remise ${formatRate(discountBp)} sur ${changed} autre${changed > 1 ? "s" : ""} ligne${changed > 1 ? "s" : ""}`, {
      action: { label: "Rétablir", onClick: () => form.setValues((f) => ({ ...f, lines: f.lines.map((l) => ({ ...l, discountBp: before.get(l.key) ?? l.discountBp })) })) },
    });
  };
  const warehouseId = (v.ext.stock as { warehouseId?: number } | undefined)?.warehouseId;
  const needs = useNeeds(split && editable, warehouseId).filter((n) => !v.lines.some((l) => l.variantId === n.variantId));
  const lineMenu = useLineMenu({ variantIds: useMemo(() => v.lines.map((l) => l.variantId), [v.lines]), warehouseId });
  const lineEdit = (l: Line, i: number): LineEdit => (!editable ? {} : {
    terms: l.discountBp && v.lines.some((x) => x.discountBp !== l.discountBp)
      ? [{ id: "line-discount", label: `Remise ${formatRate(l.discountBp)} sur toutes les lignes`, icon: Percent, run: () => sameDiscount(l.discountBp) }]
      : [],
    duplicate: () => duplicateLine(l),
    up: i > 0 ? () => { moveLine(l.key, -1); setFocusKey(l.key); } : undefined,
    down: i < v.lines.length - 1 ? () => { moveLine(l.key, 1); setFocusKey(l.key); } : undefined,
    remove: () => removeLine(l.key),
  });

  useEffect(() => {
    if (!focusKey) return;
    document.querySelector<HTMLInputElement>(`[data-line="${focusKey}"] [data-col=qty]`)?.focus();
    setFocusKey(null);
  }, [focusKey, v.lines]);

  /* ─────────── render ─────────── */

  const failed = [doc, catalog, asked].find(loadFailed);
  if (failed) return <LoadError query={failed} notFound={failed === doc ? "Document introuvable" : undefined} />;
  if ((id && doc.isLoading) || asked.isLoading || !catalog.data) return <div className="flex h-full items-center justify-center text-fg-subtle"><Spinner /></div>;
  if (!type) return <EmptyState title="Document introuvable" />;
  if (!can(purchasePerm(type, id ? "view" : "edit"))) return <EmptyState title="Accès refusé" />;

  const d = doc.data;
  const labels = PURCHASE_LABELS[type];
  const transformedInto = (l: Line) => Object.entries(l.transformed ?? {}).filter(([, q]) => q);
  const sup = d && !editable && d.supplier ? d.supplier : supplier.data;

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title={
          <span className="flex items-center gap-2.5">
            <button onClick={back} className="rounded p-0.5 text-fg-subtle hover:bg-hover hover:text-fg" title="Retour (Esc)"><ArrowLeft size={16} /></button>
            {labels.one}
            {d?.number ? <span className="font-mono">{d.number}</span> : <span className="font-normal text-fg-muted">{id ? `brouillon #${id}` : "nouveau"}</span>}
            {d && <StatusBadge status={d.status} />}
            {form.dirty && editable && <span className="size-1.5 rounded-full bg-warn" title="Modifications non enregistrées" />}
          </span>
        }
        subtitle={d ? `Créé par ${d.createdByName ?? "—"} le ${formatDateTime(d.createdAt)}${d.validatedAt ? ` · validé par ${d.validatedByName ?? "—"} le ${formatDateTime(d.validatedAt)}` : ""}` : undefined}
        actions={
          <>
            {id && <PrintButton kind={`purchases.${type}`} url={`/purchases/${id}/print`} />}
            {id && (
              <DropdownMenu.Root>
                <DropdownMenu.Trigger asChild><Button variant="ghost" icon={<ChevronDown size={14} />}>Plus</Button></DropdownMenu.Trigger>
                <DropdownMenu.Portal>
                  <DropdownMenu.Content align="end" sideOffset={4} className="z-50 w-[230px] rounded-lg border border-border bg-panel p-1 shadow-pop animate-pop">
                    {can(purchasePerm(type, "edit")) && <MenuItem icon={Copy} onSelect={() => action.mutate({ kind: "duplicate" })}>Dupliquer</MenuItem>}
                    {d?.status === "validated" && type === "order" && can(purchasePerm(type, "validate")) && (d.closedAt
                      ? <MenuItem icon={PackageOpen} onSelect={() => action.mutate({ kind: "reopen" })}>Rouvrir la commande</MenuItem>
                      : (
                        <MenuItem icon={PackageCheck} onSelect={async () => {
                          const reason = await ask.close();
                          if (reason) action.mutate({ kind: "close", body: { reason } });
                        }}>Solder le reste</MenuItem>
                      ))}
                    {d?.status === "validated" && can("purchases.documents.cancel") && (
                      <MenuItem icon={Ban} danger onSelect={async () => {
                        const answer = await ask.cancel(type, false);
                        if (answer && answer !== "received") action.mutate({ kind: "cancel", body: answer });
                      }}>Annuler le document</MenuItem>
                    )}
                    {d?.status === "draft" && can(purchasePerm(type, "edit")) && (
                      <MenuItem icon={Trash2} danger onSelect={async () => (await ask.remove()) && action.mutate({ kind: "delete" })}>Supprimer le brouillon</MenuItem>
                    )}
                  </DropdownMenu.Content>
                </DropdownMenu.Portal>
              </DropdownMenu.Root>
            )}
            {targets.length > 0 && (
              <DropdownMenu.Root open={transformOpen} onOpenChange={setTransformOpen}>
                <DropdownMenu.Trigger asChild><Button icon={<Shuffle size={14} />} shortcut="t">Transformer en…</Button></DropdownMenu.Trigger>
                <DropdownMenu.Portal>
                  <DropdownMenu.Content align="end" sideOffset={4} className="z-50 w-[220px] rounded-lg border border-border bg-panel p-1 shadow-pop animate-pop">
                    {targets.map((t) => (
                      <MenuItem key={t} icon={Shuffle} onSelect={() => action.mutate({ kind: "convert", body: { type: t, sourceIds: [id], date: todayISO() } })}>
                        {PURCHASE_LABELS[t].one}
                      </MenuItem>
                    ))}
                  </DropdownMenu.Content>
                </DropdownMenu.Portal>
              </DropdownMenu.Root>
            )}
            {editable && (split
              ? <Button variant="primary" loading={generate.isPending} onClick={() => generate.mutate()} shortcut="mod+s">{generateLabel(summary?.orders.length ?? 0)}</Button>
              : <Button variant={id ? "secondary" : "primary"} loading={save.isPending} onClick={() => save.mutate()} shortcut="mod+s">Enregistrer</Button>)}
            {canValidate && id && (
              <Button variant="primary" icon={<CheckCircle2 size={14} />} loading={action.isPending} onClick={validate} shortcut="mod+shift+enter">Valider</Button>
            )}
          </>
        }
      />

      <div className="min-h-0 flex-1 overflow-auto">
        <div className="mx-auto flex max-w-[1240px] flex-col gap-4 px-6 py-5">
          {d?.status === "cancelled" && (
            <div className="rounded-lg border border-border bg-subtle px-4 py-3 text-[12.5px] text-fg-muted">
              <span className="font-medium text-fg">Document annulé.</span> Motif : {d.cancelReason}
            </div>
          )}
          {d?.closedAt && (
            <div className="rounded-lg border border-border bg-subtle px-4 py-3 text-[12.5px] text-fg-muted">
              <span className="font-medium text-fg">Commande soldée le {formatDateTime(d.closedAt)}.</span> Motif : {d.closeReason}
            </div>
          )}
          {id && d && editable && <LinkBanner path={`/purchases/documents/${id}`} version={d.updatedAt} labels={PURCHASE_LABELS} loading={action.isPending || save.isPending} onLink={link} />}
          {(d?.sources.length || d?.derived.length) ? (
            <div className="flex flex-wrap items-center gap-2 text-[12px] text-fg-muted">
              {d.sources.length > 0 && <span>Origine :</span>}
              {d.sources.map((s) => <DocChip key={s.id} doc={s} />)}
              {d.derived.length > 0 && <span className={d.sources.length ? "ml-3" : ""}>Transformé en :</span>}
              {d.derived.map((s) => <DocChip key={s.id} doc={s} />)}
            </div>
          ) : null}

          {/* ─────────── header ─────────── */}
          <fieldset disabled={!editable} className="grid grid-cols-[1.4fr_1fr] gap-4">
            <Card title="Fournisseur" actions={v.supplierId && <div className="flex items-center gap-4"><Slot name="party.links" kind="supplier" id={v.supplierId} from="document" hotkeys /></div>}>
              <SupplierPicker
                value={v.supplierId}
                label={d?.supplier && d.supplierId === v.supplierId ? d.supplier.name : supplier.data?.name}
                invalid={!!errors.supplierId}
                onChange={chooseSupplier}
                placeholder={split ? "Un seul fournisseur ? Choisissez-le ici" : undefined}
                autoFocus={!id && !v.supplierId && !split}
              />
              {errors.supplierId && <div className="mt-1 text-[11.5px] text-danger">{errors.supplierId}</div>}
              {split && <p className="mt-3 text-[12px] text-fg-muted">Facultatif. Sans lui, chaque article va à son fournisseur préféré, sinon au moins cher, et vous obtenez une commande par fournisseur.</p>}
              {sup && (
                <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-[12px] text-fg-muted">
                  <span>Code : <span className="font-mono text-fg">{sup.code}</span></span>
                  <span>MF : <span className="font-mono text-fg">{sup.matriculeFiscal ?? "—"}</span></span>
                  <span>{sup.city}</span>
                  {supplier.data && <span>Paiement : {supplier.data.paymentTermsDays ? `${supplier.data.paymentTermsDays} jours` : "comptant"}</span>}
                </div>
              )}
            </Card>
            <Card title="Document">
              <div className="grid grid-cols-2 gap-3">
                <Field label="Date" error={errors.date}>
                  <DateInput value={v.date} onValue={(d) => set("date", d)} />
                </Field>
                {flow?.hasDueDate ? (
                  <Field label={flow.dueDateLabel} error={errors.dueDate} hint={type === "invoice" && !v.dueDate ? "Calculée selon le fournisseur" : undefined}>
                    <DateInput after={v.date} terms value={v.dueDate} onValue={(d) => set("dueDate", d || null)} clearable />
                  </Field>
                ) : <div />}
                {/* the number of one supplier's offer: a list for several has none */}
                {!split && <Field label={flow?.supplierRefLabel ?? "Référence"} error={errors.supplierReference}>
                  <Input id="supplier-ref" className="font-mono" value={v.supplierReference} onChange={(e) => set("supplierReference", e.target.value)} invalid={!!errors.supplierReference} />
                </Field>}
                {type === "invoice" && (
                  <Field label="Date de réception" error={errors.receivedOn} hint={v.receivedOn ? "La TVA est déduite ce mois-là" : "Si elle est arrivée après sa date"}>
                    <DateInput value={v.receivedOn} onValue={(d) => set("receivedOn", d || null)} clearable />
                  </Field>
                )}
                {flow?.stamped ? (
                  <div className="flex items-end pb-1.5">
                    <Checkbox checked={v.applyStamp} onChange={(b) => set("applyStamp", b)} disabled={!editable} label={`Timbre fiscal (${formatAmount(DEFAULT_STAMP_MILLIMES)} DT)`} />
                  </div>
                ) : <div />}
                <Slot name="purchases.document.header" type={type} status={status ?? "draft"} ext={v.ext} onExt={(ext) => set("ext", ext)} editable={editable} />
              </div>
            </Card>
          </fieldset>

          {/* ─────────── lines ─────────── */}
          <section className="rounded-lg border border-border bg-panel shadow-soft">
            <table className="w-full text-[12.5px]">
              <thead className="text-[11px] uppercase tracking-[0.04em] text-fg-subtle">
                <tr className="border-b border-border">
                  <th className="h-9 w-[34px]" />
                  <th className={cn("px-2 text-left font-medium", split ? "w-[116px]" : "w-[150px]")}>Référence</th>
                  <th className="px-2 text-left font-medium">Désignation</th>
                  {split && <th className="w-[190px] px-2 text-left font-medium">Fournisseur</th>}
                  <th className={cn("px-2 text-right font-medium", split ? "w-[96px]" : "w-[110px]")}>Qté</th>
                  <th className={cn("px-2 text-right font-medium", split ? "w-[104px]" : "w-[130px]")}>P.U. HT</th>
                  <th className="w-[84px] px-2 text-right font-medium">Remise</th>
                  <th className="w-[76px] px-2 text-right font-medium">TVA</th>
                  <th className="w-[120px] px-2 text-right font-medium">Total HT</th>
                  <th className="w-[60px]" />
                </tr>
              </thead>
              <tbody>
                {v.lines.map((l, i) => {
                  const t = totals.lines[i];
                  const ro = !editable;
                  const subject = { variantId: l.variantId, sku: l.sku, label: l.description };
                  return (
                    <tr
                      key={l.key}
                      data-line={l.key}
                      className="group border-b border-border/70 focus-within:bg-subtle/60"
                      onContextMenu={(e) => lineMenu.onContextMenu(e, subject, lineEdit(l, i))}
                      onKeyDown={(e) => {
                        lineMenu.onKeyDown(e, subject, lineEdit(l, i));
                        if (ro) return;
                        if ((e.metaKey || e.ctrlKey) && e.key === "Backspace") { e.preventDefault(); removeLine(l.key); }
                        else if (e.altKey && e.key === "ArrowUp") { e.preventDefault(); moveLine(l.key, -1); }
                        else if (e.altKey && e.key === "ArrowDown") { e.preventDefault(); moveLine(l.key, 1); }
                      }}
                    >
                      <td className="pl-2 text-center text-[11px] text-fg-subtle tnum">
                        <span className="group-hover:hidden">{i + 1}</span>
                        <GripVertical size={12} className="mx-auto hidden text-fg-subtle group-hover:block" />
                      </td>
                      <td className="px-2 py-1.5 font-mono text-[11.5px] text-fg-muted">
                        {l.sku ?? <span className="font-sans text-fg-subtle">libre</span>}
                        {l.supplierSku && <div className="text-[10.5px] text-fg-subtle" title="Référence fournisseur">{l.supplierSku}</div>}
                      </td>
                      <td className="px-2 py-1.5">
                        {ro ? (
                          <div>
                            {l.description}
                            {transformedInto(l).length > 0 && (
                              <div className="mt-0.5 text-[11px] text-fg-subtle">
                                {transformedInto(l).map(([tt, q]) => `${formatQty(q)} en ${PURCHASE_LABELS[tt as PurchaseType].short.toLowerCase()}`).join(" · ")}
                              </div>
                            )}
                          </div>
                        ) : (
                          <input aria-label="Désignation" className="h-7 w-full rounded border border-transparent bg-transparent px-1.5 outline-none hover:border-border focus:border-mark/50 focus:bg-panel" value={l.description} onChange={(e) => patchLine(l.key, { description: e.target.value })} />
                        )}
                      </td>
                      {split && (
                        <td className="px-1 py-1.5">
                          <LineSupplier line={l} invalid={!!errors[`lines.${i}.supplierId`] && !l.supplierId} onPick={(s) => { patchLine(l.key, orderFrom(l, s)); setFocusKey(l.key); }} />
                        </td>
                      )}
                      <td className="px-1 py-1.5">
                        {ro ? <div className="text-right tnum">{formatQty(l.quantity)} <span className="text-fg-subtle">{l.unit}</span></div> : (
                          <QtyInput
                            data-col="qty"
                            aria-label="Quantité"
                            className="h-7"
                            invalid={!!errors[`lines.${i}.quantity`]}
                            title={errors[`lines.${i}.quantity`]}
                            value={l.quantity}
                            suffix={l.unit ?? undefined}
                            onScan={scanArticle}
                            onValue={(n) => patchLine(l.key, { quantity: n ?? 0 })}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) { e.preventDefault(); document.getElementById("line-search")?.focus(); }
                            }}
                          />
                        )}
                      </td>
                      <td className="px-1 py-1.5">
                        {ro ? <div className="px-1.5 text-right tnum">{formatAmount(l.unitPrice)}</div> : <AmountInput aria-label="Prix unitaire HT" className="h-7" value={split && !l.unitPrice ? null : l.unitPrice} onValue={(n) => patchLine(l.key, { unitPrice: n ?? 0 })} />}
                      </td>
                      <td className="px-1 py-1.5">
                        {ro ? <div className="px-1.5 text-right tnum text-fg-muted">{l.discountBp ? formatRate(l.discountBp) : ""}</div> : <RateInput aria-label="Remise" className="h-7" value={l.discountBp} onValue={(n) => patchLine(l.key, { discountBp: n ?? 0 })} suffix="%" />}
                      </td>
                      <td className="px-1 py-1.5">
                        {ro ? <div className="px-1.5 text-right tnum text-fg-muted">{formatRate(l.taxBp)}{l.fodec ? <span className="ml-1 text-[10px] text-fg-subtle">+F</span> : null}</div> : (
                          <Select aria-label="TVA" className="h-7 pl-1 pr-6 text-right" value={l.taxBp} onChange={(e) => patchLine(l.key, { taxBp: Number(e.target.value) })}>
                            {catalog.data.taxRates.map((tr) => <option key={tr.id} value={tr.rateBp}>{formatRate(tr.rateBp)}</option>)}
                          </Select>
                        )}
                      </td>
                      <td className="px-2 py-1.5 text-right font-medium tnum">{split && !l.unitPrice ? "" : formatAmount(t?.net)}</td>
                      <td className="pr-2 text-center">
                        <LineButtons onRemove={ro ? undefined : () => removeLine(l.key)} onMenu={(b) => lineMenu.onDots(b, subject, lineEdit(l, i))} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {editable ? (
              v.supplierId || split ? (
                <>
                  <LineSearch autoFocus={!id}
                    params={{ supplierId: v.supplierId, warehouseId, offers: type === "order" && !id ? 1 : undefined }}
                    priceOf={split ? (i) => (i.offers?.[0]?.unitPrice ? offerNet(i.offers[0]) : null) : (i) => i.purchase?.unitPrice ?? null}
                    hintOf={split ? (i) => <span className="font-sans">{i.offers?.[0]?.name}</span> : (i) => i.purchase?.supplierSku}
                    noPrice={split ? "" : undefined}
                    onPick={addItem}
                    onFree={addFree}
                  />
                  {split && needs.length > 0 && (
                    <button type="button" onClick={() => addNeeds(needs)} className="mx-3 mb-3 text-[12px] text-fg-muted underline decoration-border-strong underline-offset-2 hover:text-fg">
                      {needs.length > 1 ? `Ajouter les ${needs.length} articles sous le seuil` : "Ajouter l'article sous le seuil"}
                    </button>
                  )}
                </>
              ) : (
                <div className="p-4 text-center text-[12.5px] text-fg-subtle">Choisissez d'abord le fournisseur pour saisir les lignes à ses conditions.</div>
              )
            ) : !v.lines.length ? (
              <div className="py-8 text-center text-fg-subtle">Aucune ligne</div>
            ) : null}
          </section>

          {/* ─────────── footer: notes + totals ─────────── */}
          <div className="grid grid-cols-[1fr_340px] gap-4">
            <div className="flex flex-col gap-4">
            <fieldset disabled={!editable} className="flex flex-col gap-3">
              <Field label={type === "order" ? "Notes (imprimées sur la commande)" : "Notes"}>
                <Textarea rows={3} value={v.notes} onChange={(e) => set("notes", e.target.value)} />
              </Field>
              <Field label="Notes internes">
                <Textarea rows={2} value={v.internalNotes} onChange={(e) => set("internalNotes", e.target.value)} />
              </Field>
              {editable && (
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11.5px] text-fg-subtle">
                  <span className="flex items-center gap-1.5"><Kbd>mod+enter</Kbd> ajouter une ligne</span>
                  <span className="flex items-center gap-1.5"><Kbd>mod+backspace</Kbd> supprimer la ligne</span>
                  <span className="flex items-center gap-1.5"><Kbd>alt+arrowup</Kbd><Kbd>alt+arrowdown</Kbd> déplacer</span>
                  <span className="flex items-center gap-1.5"><Kbd>mod+s</Kbd> enregistrer</span>
                </div>
              )}
            </fieldset>
              {id && d && <Slot name="documents.editor.footer" module="purchases" documentId={id} type={type} status={d.status} />}
            </div>
            <Card className="self-start" bodyClassName="p-0">
              {summary && <SplitSummary summary={summary} onCheapest={orderCheapest} />}
              <div className="flex flex-col gap-1.5 p-4 text-[12.5px]">
                <TotalRow label="Total brut HT" value={totals.gross} muted />
                {totals.discount > 0 && <TotalRow label="Remises" value={-totals.discount} muted />}
                <TotalRow label="Total HT" value={totals.net} strong />
                {totals.fodec > 0 && <TotalRow label={`FODEC ${formatRate(DEFAULT_FODEC_BP)}`} value={totals.fodec} muted />}
                {totals.taxGroups.map((g) => (
                  <TotalRow key={g.rateBp} label={<>TVA {formatRate(g.rateBp)} <span className="text-fg-subtle">sur {formatAmount(g.base)}</span></>} value={g.amount} muted />
                ))}
                {totals.stamp > 0 && <TotalRow label="Timbre fiscal" value={totals.stamp} muted />}
              </div>
              <div className="flex items-baseline justify-between rounded-b-lg border-t border-border bg-subtle/50 px-4 py-3">
                <span className="text-[12.5px] font-medium">Total TTC</span>
                <span className="text-[19px] font-semibold tracking-[-0.02em] tnum">{formatAmount(totals.total)} <span className="text-[12px] font-normal text-fg-muted">DT</span></span>
              </div>
            </Card>
          </div>
        </div>
      </div>
    </div>
  );
}

function TotalRow({ label, value, muted, strong }: { label: React.ReactNode; value: number; muted?: boolean; strong?: boolean }) {
  return (
    <div className={cn("flex items-center justify-between", muted && "text-fg-muted", strong && "font-medium text-fg")}>
      <span>{label}</span>
      <span className="tnum">{formatAmount(value)}</span>
    </div>
  );
}

function DocChip({ doc }: { doc: { id: number; type: PurchaseType; number: string | null; status: string } }) {
  return (
    <Link to={`/purchases/${doc.id}`} className="inline-flex h-6 items-center gap-1.5 rounded-md border border-border bg-panel px-2 text-[12px] text-fg hover:border-border-strong">
      {PURCHASE_LABELS[doc.type].short}
      <span className="font-mono">{doc.number ?? `#${doc.id}`}</span>
      {doc.status !== "validated" && <span className="text-fg-subtle">· {STATUS_LABELS[doc.status as "draft"]}</span>}
    </Link>
  );
}

function MenuItem({ icon: Icon, children, onSelect, danger }: { icon: typeof Copy; children: React.ReactNode; onSelect: () => void; danger?: boolean }) {
  return (
    <DropdownMenu.Item onSelect={onSelect} className={cn("flex h-8 cursor-default items-center gap-2.5 rounded-md px-2 text-[13px] outline-none data-[highlighted]:bg-hover", danger && "text-danger")}>
      <Icon size={14} className={danger ? "" : "text-fg-subtle"} />
      {children}
    </DropdownMenu.Item>
  );
}

/* ───────────────────────────── supplier picker ───────────────────────────── */

function SupplierPicker({ value, label, onChange, invalid, autoFocus, placeholder = "Rechercher un fournisseur (nom, code, ville, matricule…)" }: { value: number | null; label?: string; onChange: (s: { id: number; name?: string }) => void; invalid?: boolean; autoFocus?: boolean; placeholder?: string }) {
  const { can } = useAuth();
  const [creating, setCreating] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const { items: found, stale, res } = useSupplierSearch(q);
  const items = found
    .map((s) => ({ value: s.id, label: s.name, hint: s.city ?? undefined, keywords: s.code }));
  const pick = (s: { id: number; name?: string }) => {
    onChange({ id: s.id, name: s.name });
    setTimeout(() => document.getElementById("line-search")?.focus(), 30);
  };
  return (
    <>
    <Autocomplete
      className="h-9 text-[14px]"
      autoFocus={autoFocus}
      selectedLabel={value ? label ?? "…" : undefined}
      selectedValue={value}
      items={items}
      query={q}
      onQuery={setQ}
      loading={res.isFetching}
      invalid={invalid}
      allowClear={false}
      placeholder={placeholder}
      emptyLabel={res.isError ? "Recherche impossible : le serveur ne répond pas." : "Aucun fournisseur"}
      onSelect={(o) => {
        if (o) pick({ id: Number(o.value), name: o.label });
      }}
      // only once the search has answered, so that a fast Enter can't create an existing supplier
      onCreate={can("products.suppliers.manage") && !stale && !res.isFetching && !res.isError ? setCreating : undefined}
      createLabel="Créer le fournisseur"
      renderItem={(o) => (
        <>
          <span className="w-[64px] shrink-0 font-mono text-[11.5px] text-fg-subtle">{o.keywords}</span>
          <span className="truncate">{o.label}</span>
          <span className="ml-auto truncate pl-3 text-[11.5px] text-fg-subtle">{o.hint}</span>
        </>
      )}
    />
    {creating !== null && (
      <SupplierDialog id={null} initialName={creating} readOnly={false} onClose={() => setCreating(null)} onSaved={(s) => { setCreating(null); pick(s); }} />
    )}
    </>
  );
}
