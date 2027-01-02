import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { DropdownMenu } from "radix-ui";
import { ArrowLeft, Ban, PencilLine, CheckCircle2, ChevronDown, Copy, GripVertical, PackageCheck, PackageOpen, Percent, Shuffle, Tag, Trash2, TriangleAlert } from "lucide-react";
import {
  computeDocument, describeCost, DOCUMENT_FLOW, DOCUMENT_LABELS, exactTtc, formatAmount, formatQty, formatRate, lossBelowCost, STATUS_LABELS,
  type DocumentType, type UnitCost,
} from "@app/shared";
import { api, errorMessage, FormError, type Paged } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useValidationConfirm } from "@/lib/document-check";
import { runDocumentAction, useDocumentQuestions, type DocumentAction } from "@/lib/document-actions";
import { toastRefusal, useForm, useSave } from "@/lib/form";
import { LoadError, loadFailed } from "@/components/load-error";
import { LinkBanner } from "@/components/link-banner";
import { useBack, useFreshKey } from "@/lib/history";
import { useHotkey } from "@/lib/hotkeys";
import { useNavSection } from "@/lib/nav-section";
import { cn, formatDate, formatDateTime, narrowStale, todayISO, useDebounced } from "@/lib/utils";
import { useCatalogOptions } from "@/modules/products/api";
import { LineButtons, useLineMenu, type LineEdit } from "@/components/line-menu";
import { LineSearch, scanArticle, type LookupItem } from "@/modules/products/line-search";
import { Slot } from "@/modules/slots";
import { PrintButton } from "@/components/print/view";
import { Button, Spinner } from "@/components/ui/button";
import { Autocomplete } from "@/components/ui/combobox";
import { useConfirm } from "@/components/ui/dialog";
import { DateInput } from "@/components/ui/date-input";
import { AmountInput, Field, Input, QtyInput, RateInput, Textarea } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Kbd } from "@/components/ui/kbd";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui/misc";
import { docPerm, TYPE_SLUGS, typeFromSlug, useSalesSettings, type CustomerRow, type DocLine, type SalesDocument } from "./api";
import { CustomerDialog } from "./customers";
import { StatusBadge } from "./documents";

interface CustomerDetail {
  id: number;
  code: string;
  name: string;
  priceListId: number | null;
  discountBp: number;
  vatExempt: boolean;
  stampExempt: boolean;
  paymentTermsDays: number;
  city: string | null;
  matriculeFiscal: string | null;
  kind: "company" | "individual";
}

type Line = DocLine & { key: string };
let keySeq = 0;
const newKey = () => `l${++keySeq}`;

interface Header {
  customerId: number | null;
  date: string;
  dueDate: string | null;
  reference: string;
  priceListId: number | null;
  notes: string;
  internalNotes: string;
  lines: Line[];
  /** Other modules' data (warehouse…), edited through the header slot. */
  ext: Record<string, unknown>;
}

const loadKey = (d: SalesDocument) => `${d.id}:${d.status}:${d.updatedAt}`;

export function DocumentEditor() {
  const { id, type } = useParams();
  return <Editor key={useFreshKey(id, type)} />;
}

function Editor() {
  const { id: idParam, type: typeSlug } = useParams();
  const id = idParam ? Number(idParam) : null;
  const navigate = useNavigate();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const { can } = useAuth();
  const [params] = useSearchParams(); // a new document may be started from its customer
  const settings = useSalesSettings();
  const catalog = useCatalogOptions();

  const doc = useQuery({ queryKey: ["/sales/documents", id], queryFn: () => api.get<SalesDocument>(`/sales/documents/${id}`), enabled: !!id });
  const type: DocumentType | null = id ? doc.data?.type ?? null : typeFromSlug(typeSlug);
  useNavSection(type ? `/sales/t/${TYPE_SLUGS[type]}` : null);
  const form = useForm<Header>({ customerId: (!idParam && Number(params.get("customerId"))) || null, date: todayISO(), dueDate: null, reference: "", priceListId: null, notes: "", internalNotes: "", lines: [], ext: {} });
  const { values: v, set, errors } = form;
  const loadedFor = useRef<string | null>(null);
  /** `updatedAt` of what is on screen: the server refuses to overwrite a more recent save. */
  const version = useRef<string | null>(null);
  /** Id given by the first save, known here before the address changes. */
  const created = useRef<number | null>(null);
  /** Lines whose quantity changed, with the quantity their price was set for (see quantity breaks). */
  const qtyBasis = useRef(new Map<string, number>());
  const confirmValidation = useValidationConfirm();
  const ask = useDocumentQuestions("sales");

  useEffect(() => {
    const d = doc.data;
    if (!d || loadedFor.current === loadKey(d)) return;
    // a save made by someone else and refetched meanwhile must not wipe what is being typed
    if (form.dirty && loadedFor.current?.startsWith(`${d.id}:`)) return;
    load(d);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.data]);
  const load = (d: SalesDocument) => {
    loadedFor.current = loadKey(d);
    version.current = d.updatedAt;
    qtyBasis.current.clear();
    form.reset({
      customerId: d.customerId, date: d.date, dueDate: d.dueDate, reference: d.reference ?? "", priceListId: d.priceListId,
      notes: d.notes ?? "", internalNotes: d.internalNotes ?? "", lines: d.lines.map((l) => ({ ...l, key: newKey() })), ext: d.ext ?? {},
    });
  };
  /** Gives up the changes for the version someone else saved. */
  const reload = async () => {
    const r = await doc.refetch();
    if (r.data) load(r.data);
  };

  const customer = useQuery({ queryKey: ["/sales/customers", v.customerId], queryFn: () => api.get<CustomerDetail>(`/sales/customers/${v.customerId}`), enabled: !!v.customerId });

  const status = id ? doc.data?.status : "draft";
  /** Correcting a validated invoice that the customer never received: same number, nothing saved before the end. */
  const [correcting, setCorrecting] = useState(false);
  useEffect(() => setCorrecting(false), [id]);
  const editable = correcting || (!!type && status === "draft" && can(docPerm(type, "edit")));
  /** Goods that a BL already took out: only prices can be corrected. */
  const goodsLocked = correcting && !!doc.data?.sources.some((s) => s.type === "delivery");
  const canOverride = correcting || can("sales.prices.override");
  const flow = type ? DOCUMENT_FLOW[type] : null;
  const cust = customer.data;
  const defaultPriceList = catalog.data?.priceLists.find((p) => p.isDefault)?.id ?? catalog.data?.priceLists[0]?.id ?? null;
  const effectivePriceList = v.priceListId ?? cust?.priceListId ?? defaultPriceList;

  /* ─────────── price list and customer terms on existing lines ─────────── */

  const repriceSeq = useRef(0);
  /**
   * Applies new terms to the catalogue lines already entered (free lines keep theirs):
   * - `listId`: each line gets its price in that list, at its own quantity;
   * - `discountBp`: each line gets that discount (the customer's).
   * A toast tells what changed and can put the previous prices and discounts back.
   */
  const applyTerms = async (o: { lines: Line[]; date: string; listId?: number | null; discountBp?: number; customerName?: string }) => {
    const items = o.lines.filter((l) => l.variantId);
    if (!items.length || (!o.listId && o.discountBp === undefined)) return;
    const seq = ++repriceSeq.current;
    let prices: { ht: number | null }[] | null = null;
    if (o.listId) {
      try {
        prices = await api.post<{ ht: number | null }[]>("/products/prices/resolve", {
          priceListId: o.listId, date: o.date, items: items.map((l) => ({ variantId: l.variantId, qty: l.quantity })),
        });
      } catch {
        toast.error("Impossible de recalculer les prix de la nouvelle liste.");
        if (o.discountBp === undefined) return;
      }
    }
    if (seq !== repriceSeq.current) return; // a later change won
    type Terms = { unitPrice: number; discountBp: number };
    const before = new Map<string, Terms>(items.map((l) => [l.key, { unitPrice: l.unitPrice, discountBp: l.discountBp }]));
    const after = new Map<string, Terms>(items.map((l, i) => [l.key, { unitPrice: prices ? prices[i]?.ht ?? 0 : l.unitPrice, discountBp: o.discountBp ?? l.discountBp }]));
    const priceChanged = items.filter((l) => after.get(l.key)!.unitPrice !== l.unitPrice).length;
    const discountChanged = items.filter((l) => after.get(l.key)!.discountBp !== l.discountBp).length;
    const missing = prices?.filter((p) => p.ht == null).length ?? 0;
    const put = (m: Map<string, Terms>) => form.setValues((f) => ({ ...f, lines: f.lines.map((l) => (m.has(l.key) ? { ...l, ...m.get(l.key)! } : l)) }));
    put(after);

    const listName = catalog.data?.priceLists.find((p) => p.id === o.listId)?.name ?? "";
    const forCustomer = o.customerName != null;
    if (forCustomer && !priceChanged && !discountChanged && !missing) return; // nothing to tell
    const title = forCustomer
      ? `Conditions client appliquées : ${o.customerName}`
      : priceChanged ? `Prix recalculés : liste « ${listName} »` : `Liste « ${listName} » : prix inchangés`;
    const description = [
      priceChanged && (forCustomer ? `liste « ${listName} » : ${priceChanged} prix modifié(s)` : `${priceChanged} ligne(s) modifiée(s)`),
      discountChanged && `remise ${formatRate(o.discountBp!)} sur ${discountChanged} ligne(s)`,
      missing && `${missing} article(s) sans prix dans cette liste`,
    ].filter(Boolean).join(" · ");
    toast(title, {
      description: description ? description.charAt(0).toUpperCase() + description.slice(1) : undefined,
      action: priceChanged || discountChanged
        ? { label: "Rétablir", onClick: () => put(before) }
        : undefined,
    });
  };

  const changePriceList = (listId: number | null) => {
    set("priceListId", listId);
    const next = listId ?? cust?.priceListId ?? defaultPriceList;
    if (next !== effectivePriceList) void applyTerms({ lines: v.lines, date: v.date, listId: next });
  };

  /** Lines saved at 0 % for an exempt customer take back the TVA of their article (free lines: the usual rate). */
  const restoreTax = async (lines: Line[], listId: number | null, wasExempt: boolean) => {
    const bare = lines.filter((l) => !l.taxBp && (l.variantId || wasExempt));
    const articles = bare.filter((l) => l.variantId);
    try {
      const rates = articles.length && listId
        ? await api.post<{ taxBp: number }[]>("/products/prices/resolve", { priceListId: listId, date: v.date, items: articles.map((l) => ({ variantId: l.variantId, qty: l.quantity })) })
        : [];
      const usual = catalog.data?.taxRates.find((t) => t.isDefault)?.rateBp ?? 1900;
      const tax = new Map(bare.map((l) => [l.key, l.variantId ? rates[articles.indexOf(l)]?.taxBp ?? 0 : usual]));
      const changed = [...tax.values()].filter(Boolean).length;
      if (!changed) return;
      form.setValues((f) => ({ ...f, lines: f.lines.map((l) => (tax.get(l.key) ? { ...l, taxBp: tax.get(l.key)! } : l)) }));
      toast(`TVA remise sur ${changed} ligne(s)`, { description: "Ce client n'est pas exonéré." });
    } catch {
      toast.error("Impossible de retrouver la TVA des articles : vérifiez le taux de chaque ligne.");
    }
  };

  /** A new customer brings their terms: their price list (when it differs) and their discount. */
  const changeCustomer = async (cid: number | null) => {
    const prevList = effectivePriceList;
    const lines = v.lines;
    set("customerId", cid);
    form.setValues((f) => ({ ...f, priceListId: null }));
    const wasExempt = !!cust?.vatExempt;
    if (!cid || !lines.some((l) => l.variantId || (wasExempt && !l.taxBp))) return;
    const c = await qc.fetchQuery({ queryKey: ["/sales/customers", cid], queryFn: () => api.get<CustomerDetail>(`/sales/customers/${cid}`) });
    const next = c.priceListId ?? defaultPriceList;
    if (!c.vatExempt) await restoreTax(lines, next, wasExempt);
    void applyTerms({ lines, date: v.date, listId: next !== prevList ? next : null, discountBp: c.discountBp, customerName: c.name });
  };

  /** TVA at 0 for an exempt customer, except on an avoir: it gives back what was invoiced. */
  const exemptLine = (l: Line) => editable && !!cust?.vatExempt && !(type === "credit_note" && l.sourceLineId);
  const taxOf = (l: Line) => (exemptLine(l) ? 0 : l.taxBp);
  /* ─────────── promotions and TTC prices ─────────── */

  // Same rule as the server when saving: the line has the promotional price of the list, at its quantity and date.
  const promoItems = useMemo(
    () => v.lines.filter((l) => l.variantId && !l.sourceLineId && l.quantity > 0).map((l) => ({ variantId: l.variantId!, qty: l.quantity })),
    [v.lines],
  );
  const promoKey = (variantId: number, qty: number) => `${variantId}:${qty}`;
  const promos = useQuery({
    queryKey: ["/products/prices/resolve", effectivePriceList, v.date, promoItems.map((i) => promoKey(i.variantId, i.qty)).join(",")],
    queryFn: async () => {
      const r = await api.post<{ variantId: number; qty: number; ht: number | null; regularHt: number | null; exactTtc: number | null }[]>("/products/prices/resolve", {
        priceListId: effectivePriceList, date: v.date, items: promoItems,
      });
      return new Map(r.map((p) => [promoKey(p.variantId, p.qty), p]));
    },
    enabled: editable && !!effectivePriceList && !!v.date && promoItems.length > 0,
    placeholderData: (prev) => prev,
    staleTime: 60_000,
  });
  /** The usual price of a line sold at a promotional price, or null. */
  const regularPriceOf = (l: Line): number | null => {
    if (!editable || l.sourceLineId || !l.variantId) return l.regularPrice ?? null;
    const p = promos.data?.get(promoKey(l.variantId, l.quantity));
    return p && p.ht === l.unitPrice ? p.regularHt : null;
  };
  /** The TTC price to keep exact, as the server will decide it when saving. */
  const priceTtcOf = (l: Line): number | null => {
    const p = editable && !l.sourceLineId && l.variantId ? promos.data?.get(promoKey(l.variantId, l.quantity)) : undefined;
    const priceTtc = p && p.ht === l.unitPrice ? (settings.data?.exactTtc ? p.exactTtc : null) : l.variantId || l.sourceLineId ? l.priceTtc : null;
    return exactTtc({ ...l, taxBp: taxOf(l), priceTtc }, settings.data?.fodecBp);
  };

  // The exact TTC prices have their own column, there from the first line with a TTC list so that it does not come and go.
  const ttcPrices = v.lines.map((l) => (editable ? priceTtcOf(l) : l.priceTtc));
  const showTtc = ttcPrices.some((p) => p != null)
    || (editable && !!settings.data?.exactTtc && !!catalog.data?.priceLists.find((p) => p.id === effectivePriceList)?.pricesIncludeTax);

  const totals = useMemo(() => {
    const stamp = flow?.stamped && !cust?.stampExempt ? (correcting && doc.data?.stamp) || (settings.data?.stampMillimes ?? 1000) : 0;
    const d = id && !editable ? doc.data : undefined;
    const computed = computeDocument(v.lines.map((l) => ({ ...l, taxBp: d ? l.taxBp : taxOf(l), priceTtc: d ? l.priceTtc : priceTtcOf(l) })), { fodecBp: settings.data?.fodecBp, stamp: d ? d.stamp : stamp });
    // a validated document shows what was recorded, whatever the settings and the customer have become
    return d ? { ...computed, gross: d.gross, discount: d.discount, net: d.net, fodec: d.fodec, taxGroups: d.taxGroups, tax: d.tax, total: d.total } : computed;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v.lines, cust, flow, settings.data, id, editable, doc.data, promos.data]);

  /* ─────────── lines sold below cost price ─────────── */

  // Only for users who may see costs; a credit note gives money back, so a loss means nothing there.
  const checkCosts = can("products.costs.view") && type !== "credit_note";
  const costIds = useMemo(() => [...new Set(v.lines.map((l) => l.variantId).filter((x): x is number => !!x))].sort((a, b) => a - b), [v.lines]);
  const costs = useQuery({
    queryKey: ["/products/costs", costIds.join(",")],
    queryFn: async () => new Map((await api.post<({ variantId: number } & UnitCost)[]>("/products/costs", { variantIds: costIds })).map((c) => [c.variantId, c])),
    enabled: checkCosts && costIds.length > 0,
    placeholderData: (prev) => prev,
    staleTime: 60_000,
  });
  /** Per line: the cost price it falls below and the loss, or null. */
  const belowCost = useMemo(
    () =>
      v.lines.map((l, i) => {
        const c = checkCosts && l.variantId ? costs.data?.get(l.variantId) : undefined;
        const loss = c && totals.lines[i] ? lossBelowCost({ quantity: l.quantity, net: totals.lines[i].net }, c.cost) : 0;
        return c && loss > 0 ? { ...c, loss } : null;
      }),
    [v.lines, totals, costs.data, checkCosts],
  );
  const lossCount = belowCost.filter(Boolean).length;
  const lossTotal = belowCost.reduce((s, b) => s + (b?.loss ?? 0), 0);

  /* ─────────── persistence ─────────── */

  const payload = (lines: Line[]) => ({
    type, customerId: v.customerId, date: v.date, dueDate: v.dueDate, reference: v.reference || null, priceListId: v.priceListId,
    notes: v.notes || null, internalNotes: v.internalNotes || null,
    lines: lines.map(({ key: _k, transformed: _t, id: _id, ...l }) => l),
    ext: v.ext, updatedAt: id ?? created.current ? version.current : undefined,
  });

  const back = useBack(type ? `/sales/t/${TYPE_SLUGS[type]}` : "/");

  const save = useSave(
    async (_: void) => {
      if (!v.customerId) {
        throw new FormError({ customerId: "Choisissez un client." });
      }
      // saving right after typing a quantity: apply its price break first
      const prices = await breakPrices(v.lines);
      const body = payload(v.lines.map((l) => (prices.has(l.key) ? { ...l, unitPrice: prices.get(l.key)! } : l)));
      const target = id ?? created.current;
      return target ? api.put<SalesDocument>(`/sales/documents/${target}`, body) : api.post<SalesDocument>("/sales/documents", body);
    },
    {
      form,
      stays: true,
      invalidate: [["/sales/documents"]],
      success: id ? "Document enregistré" : "Brouillon créé",
      onStale: reload,
      onSuccess: (d, edited) => {
        if (!id) created.current = d.id;
        version.current = d.updatedAt;
        qc.setQueryData(["/sales/documents", d.id], d);
        // what was typed during the save stays on screen, still to be saved
        loadedFor.current = edited ? loadKey(d) : null;
        if (!id) navigate(`/sales/${d.id}`, { replace: true });
        if (edited) form.setDirty(true);
      },
    },
  );

  const action = useSave(
    (a: DocumentAction) => runDocumentAction<SalesDocument>("sales", id, a),
    {
      once: true,
      // validation/cancellation may change stock figures shown during line entry
      invalidate: [["/sales/documents"], ["/products/lookup"], ["/payments/parties"]],
      onStale: reload,
      onSuccess: (d) => {
        loadedFor.current = null;
        if (d && "id" in d && d.id !== id) navigate(`/sales/${d.id}`);
        else if (d && "id" in d) qc.setQueryData(["/sales/documents", d.id], d);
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
  const askAndValidate = async (type: DocumentType) => {
    // the checks run on the server: save first, so that they see what is on screen
    if (form.dirty && !(await save.mutateAsync().catch(() => null))) return;
    if (form.unsaved()) return void toast.info("Des modifications ont été faites pendant l'enregistrement : enregistrez-les, puis validez.");
    const ok = await ask.validate(id!, type);
    if (ok) action.mutate({ kind: "validate", body: { updatedAt: version.current } });
  };

  /* ─────────── invoice already validated: correct, cancel or avoir ─────────── */

  const canAvoir = !!doc.data?.targets.includes("credit_note") && can(docPerm("credit_note", "edit"));
  const makeAvoir = () => {
    if (canAvoir) action.mutate({ kind: "convert", body: { type: "credit_note", sourceIds: [id], date: todayISO() } });
    else toast.info("Il faut un avoir : demandez-le à une personne qui a ce droit.");
  };
  const canCorrect = type === "invoice" && status === "validated" && !correcting && can("sales.invoice.correct");
  const startCorrection = async () => {
    const received = await ask.received("corrigée", canAvoir);
    if (received === "yes") makeAvoir();
    else if (received === "no") setCorrecting(true);
  };
  const stopCorrection = async () => {
    if (form.dirty && !(await confirm({ title: "Abandonner la correction ?", message: "La facture reste comme elle était.", danger: true, confirmLabel: "Abandonner" }))) return;
    setCorrecting(false);
    if (doc.data) load(doc.data);
  };
  const correct = useSave((body: object) => api.post<SalesDocument>(`/sales/documents/${id}/correct`, body), {
    form,
    invalidate: [["/sales/documents"], ["/products/lookup"], ["/payments/parties"], ["/payments/documents"]],
    success: "Facture corrigée",
    onStale: () => { setCorrecting(false); void reload(); },
    onSuccess: (d) => {
      qc.setQueryData(["/sales/documents", d.id], d);
      load(d);
      setCorrecting(false);
    },
  });
  const saveCorrection = async () => {
    if (checking.current || correct.isPending) return;
    if (!form.dirty) return void toast.info("Rien n'a été changé.");
    if (!v.customerId) return form.setErrors({ customerId: "Choisissez un client." });
    checking.current = true;
    try {
      const prices = await breakPrices(v.lines);
      const body = { ...payload(v.lines.map((l) => (prices.has(l.key) ? { ...l, unitPrice: prices.get(l.key)! } : l))), received: false };
      const reason = await confirmValidation(`/sales/documents/${id}/correct`, {
        title: `Corriger la facture ${doc.data?.number} ?`,
        message: "Le numéro et la date ne changent pas. L'ancienne version reste dans le journal.",
        body, confirmLabel: "Corriger", prompt: { label: "Motif de la correction", required: true },
      });
      if (reason) correct.mutate({ ...body, reason });
    } finally {
      checking.current = false;
    }
  };

  useHotkey(["mod+s"], () => (correcting ? void saveCorrection() : editable && save.mutate()), { inInputs: true });
  useHotkey("escape", () => (correcting ? void stopCorrection() : back()));
  useHotkey("m", () => void startCorrection(), { enabled: canCorrect });
  useHotkey("mod+p", () => id && window.open(`/sales/${id}/print`, "_blank"), { inInputs: true });
  const canValidate = editable && !correcting && !!type && can(docPerm(type, "validate"));
  // on a new document, the first press saves the draft
  useHotkey("mod+shift+enter", () => void saveCorrection(), { inInputs: true, enabled: correcting });
  useHotkey("mod+shift+enter", () => (id ? void validate() : !save.isPending && save.mutate()), { inInputs: true, enabled: canValidate });
  const [transformOpen, setTransformOpen] = useState(false);
  const targets = (doc.data?.targets ?? []).filter((t) => can(docPerm(t, "edit")));
  useHotkey("t", () => setTransformOpen(true), { enabled: targets.length > 0 && !correcting });
  useHotkey("mod+enter", () => document.getElementById("line-search")?.focus(), { inInputs: true, enabled: editable });

  /* ─────────── lines ─────────── */

  const [customerCard, setCustomerCard] = useState<number | null>(null);
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const addItem = (item: LookupItem, qty = 1000) => {
    const existing = v.lines.find((l) => l.variantId === item.variantId && !l.sourceLineId);
    if (existing && qty === 1000 && v.lines[v.lines.length - 1]?.key === existing.key) {
      // repeated scan of the same article: increment
      changeQuantity(existing, existing.quantity + 1000);
      return;
    }
    const line: Line = {
      key: newKey(), sourceLineId: null, variantId: item.variantId, sku: item.sku, description: item.label, unit: item.unit, quantity: qty,
      unitPrice: item.priceHt ?? 0, discountBp: cust?.discountBp ?? 0, taxBp: item.taxBp, fodec: item.fodec, // shown and saved at 0 while the customer is exempt
    };
    form.setValues((f) => ({ ...f, lines: [...f.lines, line] }));
    setFocusKey(line.key);
  };
  const addFree = (text: string) => {
    const line: Line = { key: newKey(), sourceLineId: null, variantId: null, sku: null, description: text, unit: null, quantity: 1000, unitPrice: 0, discountBp: 0, taxBp: catalog.data?.taxRates.find((t) => t.isDefault)?.rateBp ?? 1900, fodec: false };
    form.setValues((f) => ({ ...f, lines: [...f.lines, line] }));
    setFocusKey(line.key);
  };
  /**
   * Quantity breaks: when a quantity changes, the line follows the price list, unless its price was
   * typed by hand (it then differs from the list price of the quantity it had).
   */
  const breakPrices = async (lines: Line[]): Promise<Map<string, number>> => {
    const out = new Map<string, number>();
    const todo = lines.filter((l) => qtyBasis.current.has(l.key) && l.variantId && !l.sourceLineId && l.quantity > 0);
    if (!todo.length || !effectivePriceList) return out;
    try {
      const r = await api.post<{ ht: number | null }[]>("/products/prices/resolve", {
        priceListId: effectivePriceList, date: v.date,
        items: todo.flatMap((l) => [{ variantId: l.variantId, qty: qtyBasis.current.get(l.key)! }, { variantId: l.variantId, qty: l.quantity }]),
      });
      todo.forEach((l, i) => {
        const [was, now] = [r[2 * i]?.ht, r[2 * i + 1]?.ht];
        if (now != null && was === l.unitPrice && now !== was) out.set(l.key, now);
      });
    } catch {
      // keep the prices on screen
    }
    return out;
  };
  const linesRef = useRef(v.lines);
  linesRef.current = v.lines;
  const breakTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(breakTimer.current), []);
  const changeQuantity = (l: Line, quantity: number) => {
    if (!qtyBasis.current.has(l.key)) qtyBasis.current.set(l.key, l.quantity);
    patchLine(l.key, { quantity });
    clearTimeout(breakTimer.current);
    breakTimer.current = setTimeout(async () => {
      const asked = linesRef.current;
      const prices = await breakPrices(asked);
      // lines edited again meanwhile are left to the next round
      const settled = new Map(asked.filter((a) => linesRef.current.find((x) => x.key === a.key)?.quantity === a.quantity).map((a) => [a.key, a.unitPrice]));
      for (const [key] of settled) if (asked.find((a) => a.key === key)!.quantity > 0) qtyBasis.current.delete(key);
      if ([...prices.keys()].some((k) => settled.has(k))) {
        form.setValues((f) => ({ ...f, lines: f.lines.map((x) => (prices.has(x.key) && settled.get(x.key) === x.unitPrice ? { ...x, unitPrice: prices.get(x.key)! } : x)) }));
      }
    }, 250);
  };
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
  /** Gives up a price typed by hand. */
  const listPrice = async (l: Line) => {
    try {
      const [p] = await api.post<{ ht: number | null }[]>("/products/prices/resolve", { priceListId: effectivePriceList, date: v.date, items: [{ variantId: l.variantId, qty: l.quantity > 0 ? l.quantity : 1000 }] });
      if (p?.ht == null) return void toast.info("Cet article n'a pas de prix dans cette liste.");
      const { ht } = p;
      if (ht === l.unitPrice) return void toast.info(`Déjà au prix de la liste : ${formatAmount(ht)} HT`);
      patchLine(l.key, { unitPrice: ht, regularPrice: null });
      toast.success(`Prix de la liste : ${formatAmount(ht)} HT`, { action: { label: "Rétablir", onClick: () => patchLine(l.key, { unitPrice: l.unitPrice, regularPrice: l.regularPrice }) } });
    } catch (e) {
      toastRefusal(errorMessage(e));
    }
  };
  const lineMenu = useLineMenu({ variantIds: useMemo(() => v.lines.map((l) => l.variantId), [v.lines]), warehouseId: (v.ext.stock as { warehouseId?: number } | undefined)?.warehouseId });
  const lineEdit = (l: Line, i: number): LineEdit => {
    if (!editable) return {};
    const terms: LineEdit["terms"] = [];
    if (canOverride && l.variantId && !l.sourceLineId && effectivePriceList) terms.push({ id: "line-price", label: "Remettre le prix de la liste", icon: Tag, run: () => void listPrice(l) });
    if (canOverride && l.discountBp && v.lines.some((x) => x.discountBp !== l.discountBp)) terms.push({ id: "line-discount", label: `Remise ${formatRate(l.discountBp)} sur toutes les lignes`, icon: Percent, run: () => sameDiscount(l.discountBp) });
    if (goodsLocked) return { terms };
    return {
      terms,
      duplicate: () => duplicateLine(l),
      up: i > 0 ? () => { moveLine(l.key, -1); setFocusKey(l.key); } : undefined,
      down: i < v.lines.length - 1 ? () => { moveLine(l.key, 1); setFocusKey(l.key); } : undefined,
      remove: () => removeLine(l.key),
    };
  };

  useEffect(() => {
    if (!focusKey) return;
    const el = document.querySelector<HTMLInputElement>(`[data-line="${focusKey}"] [data-col=qty]`);
    el?.focus();
    setFocusKey(null);
  }, [focusKey, v.lines]);

  /* ─────────── render ─────────── */

  const failed = [doc, catalog, settings].find(loadFailed);
  if (failed) return <LoadError query={failed} notFound={failed === doc ? "Document introuvable" : undefined} />;
  if ((id && doc.isLoading) || !catalog.data || !settings.data) return <div className="flex h-full items-center justify-center text-fg-subtle"><Spinner /></div>;
  if (!type) return <EmptyState title="Document introuvable" />;
  if (!can(docPerm(type, id ? "view" : "edit"))) return <EmptyState title="Accès refusé" />;

  const d = doc.data;
  const labels = DOCUMENT_LABELS[type];
  const freeCredit = type === "credit_note" && !d?.sources.some((s) => s.type === "invoice");
  const transformedInto = (l: Line) => Object.entries(l.transformed ?? {}).filter(([, q]) => q);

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
        subtitle={d ? `Créé par ${d.createdByName ?? "—"} le ${formatDateTime(d.createdAt)}${d.validatedAt ? ` · validé par ${d.validatedByName} le ${formatDateTime(d.validatedAt)}` : ""}` : undefined}
        actions={
          <>
            {id && <PrintButton kind={`sales.${type}`} url={`/sales/${id}/print`} />}
            {id && !correcting && (
              <DropdownMenu.Root>
                <DropdownMenu.Trigger asChild><Button variant="ghost" icon={<ChevronDown size={14} />}>Plus</Button></DropdownMenu.Trigger>
                <DropdownMenu.Portal>
                  <DropdownMenu.Content align="end" sideOffset={4} className="z-50 w-[230px] rounded-lg border border-border bg-panel p-1 shadow-pop animate-pop">
                    {can(docPerm(type, "edit")) && <MenuItem icon={Copy} onSelect={() => action.mutate({ kind: "duplicate" })}>Dupliquer</MenuItem>}
                    {d?.status === "validated" && type === "order" && can(docPerm(type, "validate")) && (d.closedAt
                      ? <MenuItem icon={PackageOpen} onSelect={() => action.mutate({ kind: "reopen" })}>Rouvrir la commande</MenuItem>
                      : (
                        <MenuItem icon={PackageCheck} onSelect={async () => {
                          const reason = await ask.close();
                          if (reason) action.mutate({ kind: "close", body: { reason } });
                        }}>Solder le reste</MenuItem>
                      ))}
                    {canCorrect && <MenuItem icon={PencilLine} shortcut="m" onSelect={() => void startCorrection()}>Corriger la facture</MenuItem>}
                    {d?.status === "validated" && can("sales.documents.cancel") && (
                      <MenuItem icon={Ban} danger onSelect={async () => {
                        const answer = await ask.cancel(type, canAvoir);
                        if (answer === "received") makeAvoir();
                        else if (answer) action.mutate({ kind: "cancel", body: answer });
                      }}>Annuler le document</MenuItem>
                    )}
                    {d?.status === "draft" && can(docPerm(type, "edit")) && (
                      <MenuItem icon={Trash2} danger onSelect={async () => (await ask.remove()) && action.mutate({ kind: "delete" })}>Supprimer le brouillon</MenuItem>
                    )}
                  </DropdownMenu.Content>
                </DropdownMenu.Portal>
              </DropdownMenu.Root>
            )}
            {targets.length > 0 && !correcting && (
              <DropdownMenu.Root open={transformOpen} onOpenChange={setTransformOpen}>
                <DropdownMenu.Trigger asChild><Button icon={<Shuffle size={14} />} shortcut="t">Transformer en…</Button></DropdownMenu.Trigger>
                <DropdownMenu.Portal>
                  <DropdownMenu.Content align="end" sideOffset={4} className="z-50 w-[220px] rounded-lg border border-border bg-panel p-1 shadow-pop animate-pop">
                    {targets.map((t) => (
                      <MenuItem key={t} icon={Shuffle} onSelect={() => action.mutate({ kind: "convert", body: { type: t, sourceIds: [id], date: todayISO() } })}>
                        {DOCUMENT_LABELS[t].one}
                      </MenuItem>
                    ))}
                  </DropdownMenu.Content>
                </DropdownMenu.Portal>
              </DropdownMenu.Root>
            )}
            {correcting && (
              <>
                <Button variant="ghost" onClick={() => void stopCorrection()} shortcut="escape">Abandonner</Button>
                <Button variant="primary" icon={<CheckCircle2 size={14} />} loading={correct.isPending} onClick={() => void saveCorrection()} shortcut="mod+s">Enregistrer la correction</Button>
              </>
            )}
            {editable && !correcting && <Button variant={id ? "secondary" : "primary"} loading={save.isPending} onClick={() => save.mutate()} shortcut="mod+s">Enregistrer</Button>}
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
          {correcting && (
            <div className="rounded-lg border border-border bg-subtle px-4 py-3 text-[12.5px] text-fg-muted" role="status">
              <span className="font-medium text-fg">Correction en cours.</span> Le numéro et la date ne changent pas.
              {goodsLocked && " La facture vient d'un bon de livraison : seuls les prix peuvent changer."}
            </div>
          )}
          {!correcting && d?.correctedAt && (
            <div className="rounded-lg border border-border bg-subtle px-4 py-3 text-[12.5px] text-fg-muted">
              <span className="font-medium text-fg">Facture corrigée le {formatDateTime(d.correctedAt)}</span> par {d.correctedByName ?? "—"}. Motif : {d.correctReason}
            </div>
          )}
          {freeCredit && editable && (
            <div className="rounded-lg border border-border bg-subtle px-4 py-3 text-[12.5px] text-fg-muted">
              {can("sales.credit_note.free")
                ? "Avoir sans facture dans l'application : indiquez le numéro de l'ancienne facture. Sinon, ouvrez la facture et choisissez « Transformer en… »."
                : "Un avoir se fait depuis sa facture : ouvrez la facture, puis « Transformer en… » → « Avoir ». Celui-ci ne pourra pas être validé."}
            </div>
          )}
          {id && d && editable && !correcting && <LinkBanner path={`/sales/documents/${id}`} version={d.updatedAt} labels={DOCUMENT_LABELS} loading={action.isPending || save.isPending} onLink={link} />}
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
            <Card title="Client" actions={v.customerId && <div className="flex items-center gap-4"><Slot name="party.links" kind="customer" id={v.customerId} from="document" hotkeys /></div>}>
              <CustomerPicker
                disabled={goodsLocked}
                value={v.customerId}
                label={d?.customer && d.customerId === v.customerId ? d.customer.name : cust?.name}
                invalid={!!errors.customerId}
                onChange={(cid) => void changeCustomer(cid)}
                autoFocus={!id && !v.customerId}
              />
              {errors.customerId && <div className="mt-1 text-[11.5px] text-danger">{errors.customerId}</div>}
              {(d?.customer || cust) && (
                <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-[12px] text-fg-muted">
                  {(() => {
                    const c = d && !editable && d.customer ? d.customer : cust;
                    if (!c) return null;
                    return (
                      <>
                        <span>Code : <span className="font-mono text-fg">{c.code}</span></span>
                        <span>MF : <span className="font-mono text-fg">{c.matriculeFiscal ?? "—"}</span></span>
                        <span>{c.city}</span>
                        <span className="flex gap-1.5">
                          {cust?.vatExempt && <Badge tone="warn">Exonéré TVA</Badge>}
                          {cust?.discountBp ? <Badge>Remise {formatRate(cust.discountBp)}</Badge> : null}
                        </span>
                      </>
                    );
                  })()}
                </div>
              )}
              {type === "invoice" && editable && v.customerId && cust && cust.kind === "company" && !cust.matriculeFiscal && (
                <div className="mt-3 flex items-center justify-between gap-3 rounded-md bg-danger/8 px-2.5 py-1.5 text-[12px] text-danger" role="status">
                  Matricule fiscal obligatoire pour une société.
                  {can("sales.customers.manage") && <Button variant="secondary" onClick={() => setCustomerCard(v.customerId)}>Compléter la fiche</Button>}
                </div>
              )}
              {customerCard && <CustomerDialog id={customerCard} readOnly={false} onClose={() => setCustomerCard(null)} />}
              <Slot name="sales.document.customer" customerId={v.customerId} total={d?.sources.length && d.sources.every((s) => s.type === "delivery") ? 0 : totals.total} editable={editable && !correcting} />
            </Card>
            <Card title="Document">
              <div className="grid grid-cols-2 gap-3">
                <Field label="Date" error={errors.date}>
                  <DateInput disabled={correcting} value={v.date} onValue={(d) => set("date", d)} />
                </Field>
                {flow?.hasDueDate ? (
                  <Field label={flow.dueDateLabel} error={errors.dueDate} hint={!v.dueDate ? "Calculée automatiquement" : undefined}>
                    <DateInput after={v.date} terms value={v.dueDate} onValue={(d) => set("dueDate", d || null)} clearable />
                  </Field>
                ) : <div />}
                <Field label={freeCredit ? "N° de l'ancienne facture" : "Référence client"}>
                  <Input value={v.reference} onChange={(e) => set("reference", e.target.value)} placeholder={freeCredit ? "FA…" : "N° bon de commande…"} />
                </Field>
                <Field label="Liste de prix">
                  <Select value={v.priceListId ?? ""} onChange={(e) => changePriceList(Number(e.target.value) || null)}>
                    <option value="">Celle du client</option>
                    {catalog.data.priceLists.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </Select>
                </Field>
                <Slot name="sales.document.header" type={type} status={status ?? "draft"} ext={v.ext} onExt={(ext) => set("ext", ext)} editable={editable} />
              </div>
            </Card>
          </fieldset>

          {/* ─────────── lines ─────────── */}
          <section className="rounded-lg border border-border bg-panel shadow-soft">
            <table className="w-full text-[12.5px]">
              <thead className="text-[11px] uppercase tracking-[0.04em] text-fg-subtle">
                <tr className="border-b border-border">
                  <th className="h-9 w-[34px]" />
                  <th className="w-[150px] px-2 text-left font-medium">Référence</th>
                  <th className="px-2 text-left font-medium">Désignation</th>
                  <th className="w-[110px] px-2 text-right font-medium">Qté</th>
                  <th className="w-[130px] px-2 text-right font-medium">P.U. HT</th>
                  {showTtc && <th className="w-[100px] px-2 text-right font-medium" title="Prix de la liste TTC, avant remise, exact dans le total">P.U. TTC</th>}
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
                  const priceRo = ro || (!canOverride && !!l.variantId);
                  const bc = belowCost[i];
                  const subject = { variantId: l.variantId, sku: l.sku, label: l.description };
                  const regular = regularPriceOf(l);
                  const ttc = ttcPrices[i];
                  const promo = regular != null && (
                    <span className="shrink-0" title={`Prix en promotion · prix habituel ${formatAmount(regular)} HT`}>
                      <Badge tone="promo">Promo</Badge>
                    </span>
                  );
                  const warn = bc && (
                    <span
                      className="shrink-0 text-warn"
                      title={`Vendu sous le coût de revient (${describeCost(bc, formatAmount)}) · perte ${formatAmount(bc.loss)} HT`}
                      aria-label="Vendu sous le coût de revient"
                    >
                      <TriangleAlert size={13} />
                    </span>
                  );
                  return (
                    <tr
                      key={l.key}
                      data-line={l.key}
                      className="group border-b border-border/70 focus-within:bg-subtle/60"
                      onContextMenu={(e) => lineMenu.onContextMenu(e, subject, lineEdit(l, i))}
                      onKeyDown={(e) => {
                        lineMenu.onKeyDown(e, subject, lineEdit(l, i));
                        if (ro || goodsLocked) return;
                        if ((e.metaKey || e.ctrlKey) && e.key === "Backspace") { e.preventDefault(); removeLine(l.key); }
                        else if (e.altKey && e.key === "ArrowUp") { e.preventDefault(); moveLine(l.key, -1); }
                        else if (e.altKey && e.key === "ArrowDown") { e.preventDefault(); moveLine(l.key, 1); }
                      }}
                    >
                      <td className="pl-2 text-center text-[11px] text-fg-subtle tnum">
                        <span className="group-hover:hidden">{i + 1}</span>
                        <GripVertical size={12} className="mx-auto hidden text-fg-subtle group-hover:block" />
                      </td>
                      <td className="px-2 py-1.5 font-mono text-[11.5px] text-fg-muted">{l.sku ?? <span className="font-sans text-fg-subtle">libre</span>}</td>
                      <td className="px-2 py-1.5">
                        {ro ? (
                          <div>
                            <div className="flex items-center gap-2">{l.description}{promo}</div>
                            {transformedInto(l).length > 0 && (
                              <div className="mt-0.5 text-[11px] text-fg-subtle">
                                {transformedInto(l).map(([tt, q]) => `${formatQty(q)} en ${DOCUMENT_LABELS[tt as DocumentType].one.toLowerCase()}`).join(" · ")}
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="flex items-center gap-2">
                            <input aria-label="Désignation" className="h-7 w-full min-w-0 flex-1 rounded border border-transparent bg-transparent px-1.5 outline-none hover:border-border focus:border-mark/50 focus:bg-panel" value={l.description} onChange={(e) => patchLine(l.key, { description: e.target.value })} />
                            {promo}
                          </div>
                        )}
                      </td>
                      <td className="px-1 py-1.5">
                        {ro || goodsLocked ? <div className="text-right tnum">{formatQty(l.quantity)} <span className="text-fg-subtle">{l.unit}</span></div> : (
                          <QtyInput
                            data-col="qty"
                            aria-label="Quantité"
                            className="h-7"
                            invalid={!!errors[`lines.${i}.quantity`]}
                            title={errors[`lines.${i}.quantity`]}
                            value={l.quantity}
                            suffix={l.unit ?? undefined}
                            onScan={scanArticle}
                            onValue={(n) => changeQuantity(l, n ?? 0)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) { e.preventDefault(); document.getElementById("line-search")?.focus(); }
                            }}
                          />
                        )}
                      </td>
                      <td className="px-1 py-1.5">
                        {priceRo ? (
                          <div className="flex items-center justify-end gap-1 px-1.5 tnum">{warn}{formatAmount(l.unitPrice)}</div>
                        ) : (
                          <div className="flex items-center gap-1">{warn}<AmountInput aria-label="Prix unitaire HT" className="h-7 min-w-0 flex-1" value={l.unitPrice} onValue={(n) => patchLine(l.key, { unitPrice: n ?? 0, ...((n ?? 0) !== l.unitPrice ? { regularPrice: null } : {}) })} /></div>
                        )}
                      </td>
                      {showTtc && <td className="px-2 py-1.5 text-right text-fg-muted tnum">{ttc != null ? formatAmount(ttc) : <span className="text-fg-subtle" title="Prix hors liste TTC : le total est calculé depuis le P.U. HT">—</span>}</td>}
                      <td className="px-1 py-1.5">
                        {priceRo ? <div className="px-1.5 text-right tnum text-fg-muted">{l.discountBp ? formatRate(l.discountBp) : ""}</div> : <RateInput aria-label="Remise" className="h-7" value={l.discountBp} onValue={(n) => patchLine(l.key, { discountBp: n ?? 0 })} suffix="%" />}
                      </td>
                      <td className="px-1 py-1.5">
                        {priceRo || exemptLine(l) ? <div className="px-1.5 text-right tnum text-fg-muted">{formatRate(taxOf(l))}{l.fodec ? <span className="ml-1 text-[10px] text-fg-subtle">+F</span> : null}</div> : (
                          <Select aria-label="TVA" className="h-7 pl-1 pr-6 text-right" value={l.taxBp} onChange={(e) => patchLine(l.key, { taxBp: Number(e.target.value) })}>
                            {catalog.data.taxRates.map((tr) => <option key={tr.id} value={tr.rateBp}>{formatRate(tr.rateBp)}</option>)}
                          </Select>
                        )}
                      </td>
                      <td className={cn("px-2 py-1.5 text-right font-medium tnum", bc && "text-warn")}>{formatAmount(t?.net)}</td>
                      <td className="pr-2 text-center">
                        <LineButtons onRemove={ro || goodsLocked ? undefined : () => removeLine(l.key)} onMenu={(b) => lineMenu.onDots(b, subject, lineEdit(l, i))} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {goodsLocked ? null : editable ? (
              <LineSearch autoFocus={!id && !!v.customerId} priceListId={effectivePriceList} params={{ date: v.date, warehouseId: (v.ext.stock as { warehouseId?: number } | undefined)?.warehouseId }} onPick={addItem} onFree={addFree} />
            ) : !v.lines.length ? (
              <div className="py-8 text-center text-fg-subtle">Aucune ligne</div>
            ) : null}
          </section>

          {/* ─────────── footer: notes + totals ─────────── */}
          <div className="grid grid-cols-[1fr_340px] gap-4">
            <div className="flex flex-col gap-4">
            <fieldset disabled={!editable} className="flex flex-col gap-3">
              <Field label="Notes (imprimées sur le document)">
                <Textarea rows={3} value={v.notes} onChange={(e) => set("notes", e.target.value)} />
              </Field>
              <Field label="Notes internes">
                <Textarea rows={2} value={v.internalNotes} onChange={(e) => set("internalNotes", e.target.value)} />
              </Field>
              {editable && !goodsLocked && (
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11.5px] text-fg-subtle">
                  <span className="flex items-center gap-1.5"><Kbd>mod+enter</Kbd> ajouter une ligne</span>
                  <span className="flex items-center gap-1.5"><Kbd>mod+backspace</Kbd> supprimer la ligne</span>
                  <span className="flex items-center gap-1.5"><Kbd>alt+arrowup</Kbd><Kbd>alt+arrowdown</Kbd> déplacer</span>
                  <span className="flex items-center gap-1.5"><Kbd>mod+s</Kbd> enregistrer</span>
                </div>
              )}
            </fieldset>
              {id && d && !correcting && <Slot name="documents.editor.footer" module="sales" documentId={id} type={type} status={d.status} />}
            </div>
            <Card className="self-start" bodyClassName="p-0">
              {lossCount > 0 && (
                <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-2.5 text-[12px] text-warn" role="status">
                  <span className="flex items-center gap-1.5">
                    <TriangleAlert size={13} />
                    {lossCount > 1 ? `${lossCount} lignes vendues` : "1 ligne vendue"} sous le coût de revient
                  </span>
                  <span className="tnum" title="Perte estimée HT">−{formatAmount(lossTotal)}</span>
                </div>
              )}
              <div className="flex flex-col gap-1.5 p-4 text-[12.5px]">
                <TotalRow label="Total brut HT" value={totals.gross} muted />
                {totals.discount > 0 && <TotalRow label="Remises" value={-totals.discount} muted />}
                <TotalRow label="Total HT" value={totals.net} strong />
                {totals.fodec > 0 && <TotalRow label={`FODEC ${formatRate(settings.data.fodecBp)}`} value={totals.fodec} muted />}
                {totals.taxGroups.map((g) => (
                  <TotalRow key={g.rateBp} label={<>TVA {formatRate(g.rateBp)} <span className="text-fg-subtle">sur {formatAmount(g.base)}</span></>} value={g.amount} muted />
                ))}
                {totals.stamp > 0 && <TotalRow label="Timbre fiscal" value={totals.stamp} muted />}
              </div>
              <div className="flex items-baseline justify-between border-t border-border bg-subtle/50 px-4 py-3 rounded-b-lg">
                <span className="text-[12.5px] font-medium">Net à payer TTC</span>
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

function DocChip({ doc }: { doc: { id: number; type: DocumentType; number: string | null; status: string } }) {
  return (
    <Link to={`/sales/${doc.id}`} className="inline-flex h-6 items-center gap-1.5 rounded-md border border-border bg-panel px-2 text-[12px] text-fg hover:border-border-strong">
      {DOCUMENT_LABELS[doc.type].one}
      <span className="font-mono">{doc.number ?? `#${doc.id}`}</span>
      {doc.status !== "validated" && <span className="text-fg-subtle">· {STATUS_LABELS[doc.status as "draft"]}</span>}
    </Link>
  );
}

function MenuItem({ icon: Icon, children, onSelect, danger, shortcut }: { icon: typeof Copy; children: React.ReactNode; onSelect: () => void; danger?: boolean; shortcut?: string }) {
  return (
    <DropdownMenu.Item onSelect={onSelect} className={cn("group flex h-8 cursor-default items-center gap-2.5 rounded-md px-2 text-[13px] outline-none data-[highlighted]:bg-hover", danger && "text-danger")}>
      <Icon size={14} className={danger ? "" : "text-fg-subtle"} />
      {children}
      {shortcut && <Kbd className="ml-auto hidden group-data-[highlighted]:inline-flex">{shortcut}</Kbd>}
    </DropdownMenu.Item>
  );
}

/* ───────────────────────────── customer picker ───────────────────────────── */

function CustomerPicker({ value, label, onChange, invalid, autoFocus, disabled }: { disabled?: boolean; value: number | null; label?: string; onChange: (id: number) => void; invalid?: boolean; autoFocus?: boolean }) {
  const { can } = useAuth();
  const [creating, setCreating] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const dq = useDebounced(q, 120);
  const res = useQuery({
    queryKey: ["/sales/customers", "pick", dq],
    queryFn: () => api.get<Paged<CustomerRow>>("/sales/customers", { q: dq, pageSize: 20 }),
    placeholderData: (prev) => prev,
  });
  // while the debounce is pending, keep showing the previous results (narrowed to what is typed)
  const stale = dq !== q || res.isPlaceholderData;
  const items = narrowStale(res.data?.items ?? [], q, stale, (c) => `${c.code} ${c.name} ${c.city ?? ""} ${c.matriculeFiscal ?? ""} ${c.phone ?? ""}`).map((c) => ({ value: c.id, label: c.name, hint: c.city ?? undefined, keywords: c.code, code: c.code }));
  const pick = (id: number) => {
    onChange(id);
    setTimeout(() => document.getElementById("line-search")?.focus(), 30);
  };
  return (
    <>
    <Autocomplete
      className="h-9 text-[14px]"
      autoFocus={autoFocus}
      disabled={disabled}
      selectedLabel={value ? label ?? "…" : undefined}
      selectedValue={value}
      items={items}
      query={q}
      onQuery={setQ}
      loading={res.isFetching}
      invalid={invalid}
      allowClear={false}
      placeholder="Rechercher un client (nom, code, ville, matricule…)"
      emptyLabel={res.isError ? "Recherche impossible : le serveur ne répond pas." : "Aucun client"}
      onSelect={(o) => {
        if (o) pick(Number(o.value));
      }}
      // only once the search has answered, so that a fast Enter can't create an existing customer
      onCreate={can("sales.customers.manage") && !stale && !res.isFetching && !res.isError ? setCreating : undefined}
      createLabel="Créer le client"
      renderItem={(o) => (
        <>
          <span className="w-[64px] shrink-0 font-mono text-[11.5px] text-fg-subtle">{o.keywords}</span>
          <span className="truncate">{o.label}</span>
          <span className="ml-auto truncate pl-3 text-[11.5px] text-fg-subtle">{o.hint}</span>
        </>
      )}
    />
    {creating !== null && (
      <CustomerDialog id={null} initialName={creating} readOnly={false} onClose={() => setCreating(null)} onSaved={(c) => { setCreating(null); pick(c.id); }} />
    )}
    </>
  );
}
