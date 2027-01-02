import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, CheckCircle2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { formatQty } from "@app/shared";
import { api, errorMessage, type Paged } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useValidationConfirm } from "@/lib/document-check";
import { toastRefusal, useForm, useSave } from "@/lib/form";
import { useBack, useFreshKey } from "@/lib/history";
import { useHotkey } from "@/lib/hotkeys";
import { cn, formatDateTime, todayISO } from "@/lib/utils";
import { LineButtons, useLineMenu, type LineEdit } from "@/components/line-menu";
import { LineSearch, scanArticle, type LookupItem } from "@/modules/products/line-search";
import { LoadError, loadFailed } from "@/components/load-error";
import { Button, Spinner } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/dialog";
import { DateInput } from "@/components/ui/date-input";
import { Checkbox, Field, Input, QtyInput, Textarea } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Kbd } from "@/components/ui/kbd";
import { Card, EmptyState, PageHeader } from "@/components/ui/misc";
import { ADJUSTMENT_REASONS, editPerm, OPERATION_LABELS, OPERATION_TYPES, useWarehouses, type LevelRow, type OperationLine, type OperationType, type StockOperation } from "./api";
import { OperationStatus } from "./operations";

/** `countedAt`: when the quantity was typed, if since the last save (the server remembers the others). */
type Line = OperationLine & { key: string; countedAt?: number };
let keySeq = 0;
const newKey = () => `o${++keySeq}`;

interface OpForm {
  date: string;
  warehouseId: number | null;
  targetWarehouseId: number | null;
  reason: string;
  notes: string;
  fullCount: boolean;
  lines: Line[];
}

const HELP: Record<OperationType, string> = {
  adjustment: "Corrige les quantités d'un dépôt : saisissez une variation positive (entrée) ou négative (sortie).",
  transfer: "Déplace des articles d'un dépôt à un autre. Le stock total ne change pas.",
  count: "Saisissez ou scannez les quantités comptées. À la validation, les écarts avec le stock théorique sont enregistrés.",
};

const loadKey = (d: StockOperation) => `${d.id}:${d.status}:${d.updatedAt}`;

export function OperationEditor() {
  const { id, type } = useParams();
  return <Editor key={useFreshKey(id, type)} />;
}

function Editor() {
  const { id: idParam, type: typeParam } = useParams();
  const id = idParam ? Number(idParam) : null;
  const navigate = useNavigate();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const { can } = useAuth();
  const [params] = useSearchParams();
  const warehouses = useWarehouses();
  const defaultWh = warehouses.data?.find((w) => w.isDefault)?.id ?? warehouses.data?.[0]?.id ?? null;

  const op = useQuery({ queryKey: ["/stock/operations", id], queryFn: () => api.get<StockOperation>(`/stock/operations/${id}`), enabled: !!id });
  const type: OperationType | null = id ? op.data?.type ?? null : OPERATION_TYPES.includes(typeParam as OperationType) ? (typeParam as OperationType) : null;
  const form = useForm<OpForm>({ date: todayISO(), warehouseId: (!idParam && Number(params.get("warehouseId"))) || defaultWh, targetWarehouseId: null, reason: "", notes: "", fullCount: false, lines: [] });
  const { values: v, set, errors } = form;
  const loadedFor = useRef<string | null>(null);
  /** `updatedAt` of what is on screen: the server refuses to overwrite a more recent save. */
  const version = useRef<string | null>(null);
  /** Id given by the first save, known here before the address changes. */
  const created = useRef<number | null>(null);

  // new operation: default warehouse once known, without overwriting a choice already made
  useEffect(() => {
    if (id || !defaultWh || v.warehouseId) return;
    const touched = form.dirty;
    form.setValues((f) => ({ ...f, warehouseId: defaultWh }));
    form.setDirty(touched); // a default is not a change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, defaultWh]);

  useEffect(() => {
    const d = op.data;
    if (!d || loadedFor.current === loadKey(d)) return;
    // a save made by someone else and refetched meanwhile must not wipe what is being typed
    if (form.dirty && loadedFor.current?.startsWith(`${d.id}:`)) return;
    load(d);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [op.data]);
  const load = (d: StockOperation) => {
    loadedFor.current = loadKey(d);
    version.current = d.updatedAt;
    form.reset({
      date: d.date, warehouseId: d.warehouseId, targetWarehouseId: d.targetWarehouseId, reason: d.reason ?? "", notes: d.notes ?? "",
      fullCount: d.fullCount, lines: d.lines.map((l) => ({ ...l, key: newKey() })),
    });
  };
  /** Gives up the changes for the version someone else saved. */
  const reload = async () => {
    const r = await op.refetch();
    if (r.data) load(r.data);
  };

  const status = id ? op.data?.status : "draft";
  const editable = !!type && status === "draft" && can(editPerm(type));

  // live quantities of the lines in the (source) warehouse while it is a draft
  const ids = useMemo(() => [...new Set(v.lines.map((l) => l.variantId))].sort((a, b) => a - b), [v.lines]);
  const levels = useQuery({
    queryKey: ["/stock/levels", "lines", v.warehouseId, ids],
    queryFn: () => api.get<Paged<LevelRow>>("/stock/levels", { warehouseId: v.warehouseId, ids: ids.join(","), pageSize: 500 }),
    enabled: status === "draft" && !!v.warehouseId && ids.length > 0,
    placeholderData: (prev) => prev,
  });
  const current = useMemo(() => new Map((levels.data?.items ?? []).map((r) => [r.variantId, r])), [levels.data]);

  /* ─────────── persistence ─────────── */

  const payload = () => ({
    type, date: v.date, warehouseId: v.warehouseId, targetWarehouseId: v.targetWarehouseId, reason: v.reason || null, notes: v.notes || null,
    fullCount: v.fullCount, lines: v.lines.map((l) => ({ variantId: l.variantId, quantity: l.quantity, countedAgo: l.countedAt ? Math.min(Math.max(0, Date.now() - l.countedAt), 30 * 86_400_000) : undefined })),
    updatedAt: id ?? created.current ? version.current : undefined,
  });
  const back = useBack("/stock/operations");
  const save = useSave(
    async (_: void) => {
      const target = id ?? created.current;
      return target ? api.put<StockOperation>(`/stock/operations/${target}`, payload()) : api.post<StockOperation>("/stock/operations", payload());
    },
    {
      form,
      stays: true,
      invalidate: [["/stock/operations"]],
      success: id ? "Opération enregistrée" : "Brouillon créé",
      onStale: reload,
      onSuccess: (d, edited) => {
        if (!id) created.current = d.id;
        version.current = d.updatedAt;
        qc.setQueryData(["/stock/operations", d.id], d);
        // what was typed during the save stays on screen, still to be saved
        loadedFor.current = edited ? loadKey(d) : null;
        if (!id) navigate(`/stock/operations/${d.id}`, { replace: true });
        if (edited) form.setDirty(true);
      },
    },
  );
  const action = useSave(
    async (kind: "validate" | "delete") => (kind === "delete" ? api.del(`/stock/operations/${id}`) : api.post<StockOperation>(`/stock/operations/${id}/validate`, { updatedAt: version.current })),
    {
      onStale: reload,
      invalidate: [["/stock/operations"], ["/stock/levels"], ["/stock/movements"], ["/products/lookup"]],
      success: (r) => (r && "number" in r ? `${OPERATION_LABELS[r.type].one} ${r.number} validé` : "Brouillon supprimé"),
      onSuccess: (r) => {
        if (r && "id" in r) {
          loadedFor.current = null;
          qc.setQueryData(["/stock/operations", r.id], r);
        } else {
          form.release(); // draft deleted
          back();
        }
      },
    },
  );

  const confirmValidation = useValidationConfirm();
  const checking = useRef(false);
  const validate = async () => {
    if (!type || !id) return;
    const msg =
      type === "count"
        ? v.fullCount
          ? "Les écarts constatés au moment du comptage sont appliqués au stock, et les articles non comptés sont mis à zéro. Les ventes et réceptions faites depuis sont conservées."
          : "Les écarts constatés au moment du comptage sont appliqués au stock. Les ventes et réceptions faites depuis sont conservées."
        : "Les mouvements de stock seront enregistrés et l'opération ne pourra plus être modifiée.";
    if (checking.current || action.isPending) return;
    checking.current = true;
    try {
      // what is on screen is what is checked
      if (form.dirty && !(await save.mutateAsync().catch(() => null))) return;
      if ((await confirmValidation(`/stock/operations/${id}`, { title: `Valider ${OPERATION_LABELS[type].one.toLowerCase()} ?`, message: msg })) === false) return;
      if (form.unsaved()) return void toast.info("Des modifications ont été faites pendant l'enregistrement : enregistrez-les, puis validez.");
      action.mutate("validate");
    } finally {
      checking.current = false;
    }
  };

  useHotkey(["mod+s"], () => editable && save.mutate(), { inInputs: true });
  useHotkey("escape", back);
  const canValidate = editable && can("stock.operations.validate");
  // on a new operation, the first press saves the draft
  useHotkey("mod+shift+enter", () => (id ? !action.isPending && void validate() : !save.isPending && save.mutate()), { inInputs: true, enabled: canValidate });
  useHotkey("mod+enter", () => document.getElementById("line-search")?.focus(), { inInputs: true, enabled: editable });

  /* ─────────── lines ─────────── */

  const [focusKey, setFocusKey] = useState<string | null>(null);
  const addItem = (item: LookupItem, qty: number) => {
    if (item.stock === null) {
      toast.error(`${item.sku} n'est pas géré en stock (service ou consommable).`);
      return;
    }
    const existing = v.lines.find((l) => l.variantId === item.variantId);
    if (existing) {
      // scanned again: add to the same line
      form.setValues((f) => ({ ...f, lines: f.lines.map((l) => (l.key === existing.key ? { ...l, quantity: l.quantity + qty, countedAt: Date.now() } : l)) }));
      setFocusKey(existing.key);
      return;
    }
    const line: Line = { key: newKey(), variantId: item.variantId, sku: item.sku, label: item.label, unit: item.unit, quantity: qty, expectedQty: null, countedAt: Date.now() };
    form.setValues((f) => ({ ...f, lines: [...f.lines, line] }));
    setFocusKey(line.key);
  };
  // started from an article: its line is there, only the quantity is missing
  const variantId = (!idParam && Number(params.get("variantId"))) || null;
  const started = useRef(false);
  useEffect(() => {
    if (!variantId || started.current) return;
    started.current = true;
    api.get<Paged<LevelRow>>("/stock/levels", { ids: variantId }).then(({ items: [r] }) => {
      if (!r) return void toast.info("Cet article n'est plus géré en stock.");
      const touched = form.unsaved();
      const line: Line = { key: newKey(), variantId, sku: r.sku, label: r.label, unit: r.unit, quantity: 0, expectedQty: null, countedAt: Date.now() };
      form.setValues((f) => (f.lines.some((l) => l.variantId === variantId) ? f : { ...f, lines: [...f.lines, line] }));
      form.setDirty(touched); // nothing typed yet
      setFocusKey(line.key);
    }).catch((e) => toastRefusal(errorMessage(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [variantId]);
  const patchLine = (key: string, p: Partial<Line>) => form.setValues((f) => ({ ...f, lines: f.lines.map((l) => (l.key === key ? { ...l, ...p } : l)) }));
  const removeLine = (key: string) => {
    const i = v.lines.findIndex((l) => l.key === key);
    form.setValues((f) => ({ ...f, lines: f.lines.filter((l) => l.key !== key) }));
    const next = v.lines[i - 1] ?? v.lines[i + 1];
    setTimeout(() => (next ? document.querySelector<HTMLInputElement>(`[data-line="${next.key}"] [data-col=qty]`)?.focus() : document.getElementById("line-search")?.focus()), 0);
  };
  const lineMenu = useLineMenu({ variantIds: useMemo(() => v.lines.map((l) => l.variantId), [v.lines]), warehouseId: v.warehouseId });
  // an article has one line only: nothing to duplicate
  const lineEdit = (l: Line): LineEdit => (editable ? { remove: () => removeLine(l.key) } : {});

  useEffect(() => {
    if (!focusKey) return;
    document.querySelector<HTMLInputElement>(`[data-line="${focusKey}"] [data-col=qty]`)?.focus();
    setFocusKey(null);
  }, [focusKey, v.lines]);

  /* ─────────── render ─────────── */

  const failed = [op, warehouses].find(loadFailed);
  if (failed) return <LoadError query={failed} notFound={failed === op ? "Opération introuvable" : undefined} />;
  if ((id && op.isLoading) || !warehouses.data) return <div className="flex h-full items-center justify-center text-fg-subtle"><Spinner /></div>;
  if (!type) return <EmptyState title="Opération introuvable" />;

  const d = op.data;
  const labels = OPERATION_LABELS[type];
  const live = (l: Line) => current.get(l.variantId)?.onHand;
  // a count compares with the stock at the time the article was counted
  const before = (l: Line) => (status !== "draft" ? l.expectedQty ?? undefined : type === "count" && !l.countedAt && l.expectedQty != null ? l.expectedQty : live(l));
  const movedSince = (l: Line) => (type === "count" && status === "draft" && !l.countedAt && l.expectedQty != null && live(l) !== undefined ? live(l)! - l.expectedQty : 0);
  const diffs = type === "count" ? v.lines.filter((l) => before(l) !== undefined && l.quantity !== before(l)).length : 0;

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title={
          <span className="flex items-center gap-2.5">
            <button onClick={back} className="rounded p-0.5 text-fg-subtle hover:bg-hover hover:text-fg" title="Retour (Esc)"><ArrowLeft size={16} /></button>
            {labels.one}
            {d?.number ? <span className="font-mono">{d.number}</span> : <span className="font-normal text-fg-muted">{id ? `brouillon #${id}` : "nouveau"}</span>}
            {d && <OperationStatus status={d.status} />}
            {form.dirty && editable && <span className="size-1.5 rounded-full bg-warn" title="Modifications non enregistrées" />}
          </span>
        }
        subtitle={d ? `Créé par ${d.createdByName ?? "—"} le ${formatDateTime(d.createdAt)}${d.validatedAt ? ` · validé par ${d.validatedByName ?? "—"} le ${formatDateTime(d.validatedAt)}` : ""}` : HELP[type]}
        actions={
          <>
            {d?.status === "validated" && d.number && can("stock.movements.view") && (
              <Link to={`/stock/movements?q=${encodeURIComponent(d.number)}`} className="text-[12.5px] text-fg-muted hover:text-fg hover:underline">Voir les mouvements</Link>
            )}
            {editable && id && (
              <Button variant="ghost" icon={<Trash2 size={14} />} onClick={async () => (await confirm({ title: "Supprimer ce brouillon ?", danger: true, confirmLabel: "Supprimer" })) && action.mutate("delete")}>
                Supprimer
              </Button>
            )}
            {editable && <Button variant={id ? "secondary" : "primary"} loading={save.isPending} onClick={() => save.mutate()} shortcut="mod+s">Enregistrer</Button>}
            {canValidate && id && (
              <Button variant="primary" icon={<CheckCircle2 size={14} />} loading={action.isPending} onClick={validate} shortcut="mod+shift+enter">Valider</Button>
            )}
          </>
        }
      />

      <div className="min-h-0 flex-1 overflow-auto">
        <div className="mx-auto flex max-w-[1100px] flex-col gap-4 px-6 py-5">
          <fieldset disabled={!editable}>
            <Card>
              <div className="grid grid-cols-4 gap-3.5">
                <Field label={type === "transfer" ? "Dépôt d'origine" : "Dépôt"} error={errors.warehouseId}>
                  <Select autoFocus={!id} value={v.warehouseId ?? ""} onChange={(e) => set("warehouseId", Number(e.target.value) || null)} invalid={!!errors.warehouseId}>
                    {warehouses.data.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                  </Select>
                </Field>
                {type === "transfer" && (
                  <Field label="Dépôt de destination" error={errors.targetWarehouseId}>
                    <Select value={v.targetWarehouseId ?? ""} onChange={(e) => set("targetWarehouseId", Number(e.target.value) || null)} invalid={!!errors.targetWarehouseId}>
                      <option value="">Choisir…</option>
                      {warehouses.data.filter((w) => w.id !== v.warehouseId).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                    </Select>
                  </Field>
                )}
                <Field label="Date" error={errors.date}>
                  <DateInput value={v.date} onValue={(d) => set("date", d)} />
                </Field>
                <Field label="Motif" className={type === "transfer" ? undefined : "col-span-2"}>
                  <Input list="stock-reasons" value={v.reason} onChange={(e) => set("reason", e.target.value)} placeholder={type === "count" ? "ex. Inventaire annuel 2026" : type === "transfer" ? "ex. Réassort magasin" : "ex. Casse"} />
                  {type === "adjustment" && <datalist id="stock-reasons">{ADJUSTMENT_REASONS.map((r) => <option key={r} value={r} />)}</datalist>}
                </Field>
                {type === "count" && (
                  <div className="col-span-4">
                    <Checkbox
                      checked={v.fullCount}
                      onChange={(b) => set("fullCount", b)}
                      label="Inventaire complet du dépôt"
                      hint="Les articles du dépôt qui ne figurent pas dans la liste seront mis à zéro à la validation."
                    />
                  </div>
                )}
              </div>
            </Card>
          </fieldset>

          <section className="rounded-lg border border-border bg-panel shadow-soft">
            <table className="w-full text-[12.5px]">
              <thead className="text-[11px] uppercase tracking-[0.04em] text-fg-subtle">
                <tr className="border-b border-border">
                  <th className="h-9 w-[34px]" />
                  <th className="w-[170px] px-2 text-left font-medium">Référence</th>
                  <th className="px-2 text-left font-medium">Article</th>
                  {type === "adjustment" && <><Th>En stock</Th><Th>Variation</Th><Th>Après</Th></>}
                  {type === "transfer" && <><Th>Dispo. origine</Th><Th>Quantité</Th></>}
                  {type === "count" && <><Th>Théorique</Th><Th>Compté</Th><Th>Écart</Th></>}
                  <th className="w-[60px]" />
                </tr>
              </thead>
              <tbody>
                {v.lines.map((l, i) => {
                  const b = before(l);
                  const subject = { variantId: l.variantId, sku: l.sku, label: l.label };
                  const err = errors[`lines.${i}.quantity`] ?? errors[`lines.${i}.variantId`];
                  const qtyCell = editable ? (
                    <QtyInput
                      data-col="qty"
                      className="h-7"
                      invalid={!!err}
                      title={err}
                      value={l.quantity}
                      suffix={l.unit ?? undefined}
                      onScan={scanArticle}
                      onValue={(n) => patchLine(l.key, { quantity: n ?? 0, countedAt: Date.now() })}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) { e.preventDefault(); document.getElementById("line-search")?.focus(); }
                      }}
                    />
                  ) : (
                    <div className="px-1.5 text-right font-medium tnum">{signed(type === "adjustment" ? l.quantity : null) ?? formatQty(l.quantity)}</div>
                  );
                  return (
                    <tr
                      key={l.key}
                      data-line={l.key}
                      className={cn("group border-b border-border/70 focus-within:bg-subtle/60", err && "bg-danger/5")}
                      onContextMenu={(e) => lineMenu.onContextMenu(e, subject, lineEdit(l))}
                      onKeyDown={(e) => {
                        lineMenu.onKeyDown(e, subject, lineEdit(l));
                        if (editable && (e.metaKey || e.ctrlKey) && e.key === "Backspace") { e.preventDefault(); removeLine(l.key); }
                      }}
                    >
                      <td className="pl-2 text-center text-[11px] text-fg-subtle tnum">{i + 1}</td>
                      <td className="px-2 py-1.5 font-mono text-[11.5px] text-fg-muted">{l.sku}</td>
                      <td className="px-2 py-1.5">
                        {l.label}
                        {movedSince(l) !== 0 && (
                          <div className="flex items-center gap-2 text-[11px] text-fg-subtle">
                            <span title="Ces mouvements sont conservés : seul l'écart constaté au comptage sera appliqué.">{signed(movedSince(l))} depuis le comptage</span>
                            {editable && (
                              <button type="button" className="underline hover:text-fg" title="La quantité comptée tient déjà compte de ces mouvements (ex. BL saisi après la sortie)" onClick={() => patchLine(l.key, { countedAt: Date.now() })}>
                                Déjà compris
                              </button>
                            )}
                          </div>
                        )}
                        {err && <div className="text-[11px] text-danger">{err}</div>}
                      </td>
                      {type === "adjustment" && (
                        <>
                          <Num value={b} muted />
                          <td className="w-[130px] px-1 py-1.5">{qtyCell}</td>
                          <Num value={b !== undefined && status === "draft" ? b + l.quantity : undefined} danger={b !== undefined && b + l.quantity < 0} />
                        </>
                      )}
                      {type === "transfer" && (
                        <>
                          <Num value={status === "draft" ? current.get(l.variantId)?.available : undefined} muted danger={status === "draft" && (current.get(l.variantId)?.available ?? 0) < l.quantity} />
                          <td className="w-[130px] px-1 py-1.5">{qtyCell}</td>
                        </>
                      )}
                      {type === "count" && (
                        <>
                          <Num value={b} muted />
                          <td className="w-[130px] px-1 py-1.5">{qtyCell}</td>
                          <td className="w-[120px] px-2 text-right tnum font-medium">
                            {b !== undefined ? <span className={l.quantity === b ? "text-fg-subtle" : ""}>{l.quantity === b ? "=" : signed(l.quantity - b)}</span> : null}
                          </td>
                        </>
                      )}
                      <td className="pr-2 text-center">
                        <LineButtons onRemove={!editable ? undefined : () => removeLine(l.key)} onMenu={(b) => lineMenu.onDots(b, subject, lineEdit(l))} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {editable ? (
              <LineSearch
                params={{ warehouseId: v.warehouseId }}
                showPrice={false}
                onPick={addItem}
                placeholder={type === "count" ? "Scannez ou recherchez un article…   (12*ref pour une quantité)" : "Ajouter un article : nom, référence ou code-barres…   (3*ref pour la quantité)"}
              />
            ) : !v.lines.length ? (
              <div className="py-8 text-center text-fg-subtle">Aucune ligne</div>
            ) : null}
          </section>

          <div className="grid grid-cols-[1fr_280px] gap-4">
            <fieldset disabled={!editable} className="flex flex-col gap-3">
              <Field label="Notes">
                <Textarea rows={2} value={v.notes} onChange={(e) => set("notes", e.target.value)} />
              </Field>
              {editable && (
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11.5px] text-fg-subtle">
                  <span className="flex items-center gap-1.5"><Kbd>mod+enter</Kbd> ajouter un article</span>
                  <span className="flex items-center gap-1.5"><Kbd>enter</Kbd> retour à la recherche</span>
                  <span className="flex items-center gap-1.5"><Kbd>mod+backspace</Kbd> supprimer la ligne</span>
                  <span className="flex items-center gap-1.5"><Kbd>mod+s</Kbd> enregistrer</span>
                </div>
              )}
            </fieldset>
            <Card>
              <div className="flex flex-col gap-1.5 text-[12.5px]">
                <div className="flex justify-between text-fg-muted"><span>Lignes</span><span className="tnum text-fg">{v.lines.length}</span></div>
                {type === "count" && <div className="flex justify-between text-fg-muted"><span>Écarts</span><span className="tnum text-fg">{diffs}</span></div>}
                {type === "count" && v.fullCount && status === "draft" && <div className="text-[11.5px] text-fg-subtle">+ articles non comptés du dépôt mis à zéro</div>}
              </div>
            </Card>
          </div>
        </div>
      </div>
    </div>
  );
}

function Th({ children }: { children: React.ReactNode }) {
  return <th className="w-[120px] px-2 text-right font-medium">{children}</th>;
}

function Num({ value, muted, danger }: { value: number | undefined; muted?: boolean; danger?: boolean }) {
  return (
    <td className={cn("w-[120px] px-2 text-right tnum", muted && "text-fg-muted", danger && "font-medium text-danger")}>
      {value !== undefined ? formatQty(value) : <span className="text-fg-subtle">—</span>}
    </td>
  );
}

const signed = (n: number | null) => (n == null ? null : `${n > 0 ? "+" : n < 0 ? "−" : ""}${formatQty(Math.abs(n))}`);
