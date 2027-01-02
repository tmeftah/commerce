import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Ban, Landmark, Link2, RotateCcw, ShieldCheck, XCircle } from "lucide-react";
import {
  BP, formatAmount, formatRate, INSTRUMENT_METHODS, NORMAL_DIRECTION, PAYMENT_LABELS, PAYMENT_METHOD_LABELS, PAYMENT_METHODS, NO_WITHHOLDING, offeredRates, operationOf, roundHalfUp, tejOperation, tejOperationsAt, withholdingBase,
  type PartyKind, type PaymentDirection, type PaymentMethod,
} from "@app/shared";
import { api, ApiError, FormError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useForm, useSave } from "@/lib/form";
import { useBack } from "@/lib/history";
import { useHotkey } from "@/lib/hotkeys";
import { useNavSection } from "@/lib/nav-section";
import { Slot } from "@/modules/slots";
import { cn, formatDate, formatDateTime, todayISO } from "@/lib/utils";
import { LoadError, loadFailed } from "@/components/load-error";
import { PrintButton } from "@/components/print/view";
import { Button, Spinner } from "@/components/ui/button";
import { Dialog, useConfirm } from "@/components/ui/dialog";
import { DateInput } from "@/components/ui/date-input";
import { AmountInput, Checkbox, Field, Input, Textarea } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Kbd } from "@/components/ui/kbd";
import { Card, Badge, DescList, EmptyState, PageHeader } from "@/components/ui/misc";
import { DOC_MODULE, invalidateMoney, KIND_SLUGS, kindFromSlug, payPerm, usePaymentSettings, viewPerms, type OpenDocument, type Payment } from "./api";
import { receiptKind } from "./print-data";
import { AllocationTable, autoAllocate, InstrumentBadge, mapAllocErrors, MethodText, PartyPicker } from "./components";
import { paymentRights, usePaymentActions } from "./payment-actions";

interface FormState {
  partyId: number | null;
  partyName: string;
  direction: PaymentDirection;
  date: string;
  method: PaymentMethod;
  value: number; // what this payment settles (TTC), withholding included
  instrumentNumber: string;
  bank: string;
  drawer: string;
  dueDate: string;
  reference: string;
  notes: string;
  /** null = as proposed from the amount, the invoices paid and the supplier's card. */
  withholding: boolean | null;
  /** Position in the offered rates; null = the one proposed for this party. */
  withholdingRate: number | null;
  withholdingRef: string;
  /** Base typed from the customer's certificate; null = calculated. */
  withholdingBase: number | null;
}

/* ───────────────────────────── new payment ───────────────────────────── */

/** Customer and supplier payments are separate forms: one must not open with the other's content. */
export function PaymentNew() {
  return <NewPayment key={useParams().kind} />;
}

function NewPayment() {
  const { kind: slug } = useParams();
  const kind = kindFromSlug(slug);
  useNavSection(kind ? `/payments/t/${KIND_SLUGS[kind]}` : null);
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const { can } = useAuth();
  const settings = usePaymentSettings();
  const documentId = Number(params.get("documentId")) || null;
  const form = useForm<FormState>({
    partyId: Number(params.get("partyId")) || null, partyName: "", direction: kind ? (params.get("refund") ? (NORMAL_DIRECTION[kind] === "in" ? "out" : "in") : NORMAL_DIRECTION[kind]) : "in",
    date: todayISO(), method: "cash", value: 0, instrumentNumber: "", bank: "", drawer: "", dueDate: "", reference: "", notes: "",
    withholding: null, withholdingRate: null, withholdingRef: "", withholdingBase: null,
  });
  const { values: v, set, errors } = form;
  const [alloc, setAlloc] = useState<Record<number, number>>({});
  const [manual, setManual] = useState(false);
  const preset = useRef(false);

  const party = useQuery({
    queryKey: ["/payments/parties", kind, "one", v.partyId],
    queryFn: () => api.get<{ name: string; balance: number; pending: number; withholdingCode: string | null }>(`/payments/parties/${kind}/${v.partyId}`),
    enabled: !!kind && !!v.partyId,
  });
  const open = useQuery({
    queryKey: ["/payments/open", kind, v.partyId, v.direction],
    queryFn: () => api.get<{ items: OpenDocument[] }>(`/payments/open/${kind}/${v.partyId}`, { direction: v.direction }),
    enabled: !!kind && !!v.partyId,
  });
  const docs = useMemo(() => open.data?.items ?? [], [open.data]);
  const normal = !!kind && v.direction === NORMAL_DIRECTION[kind];
  const withStamp = settings.data?.withholdingOnStamp ?? true;
  const proposedBase = withholdingBase(v.value, docs, alloc, withStamp);
  const base = v.withholdingBase ?? proposedBase;
  const usual = kind === "supplier" ? party.data?.withholdingCode : null;
  const offered = useMemo(() => offeredRates(settings.data?.withholdingRates.length ? settings.data.withholdingRates : [{ label: "Achats", bp: 100 }], usual), [settings.data, usual]);
  const rateIndex = v.withholdingRate ?? offered.proposed;
  const rate = offered.rates[rateIndex];
  const noStamp = (amount: number, stamp: number) => amount - (withStamp ? 0 : stamp);
  // the threshold is reached by the payment, or by an invoice it pays even in part
  const reached = Math.max(proposedBase, ...docs.filter((d) => (alloc[d.id] ?? 0) > 0).map((d) => noStamp(d.total, d.stamp)));
  const withhold = v.withholding ?? (kind === "supplier" && normal && !!settings.data && v.value > 0 && reached >= settings.data.withholdingThreshold && usual !== NO_WITHHOLDING && (settings.data.withholdingRates.length > 0 || !!usual));
  const withholding = normal && withhold ? roundHalfUp((base * rate.bp) / BP) : 0;
  const amount = v.value - withholding;

  // coming from an invoice: settle what is left on it
  useEffect(() => {
    // the supplier's card says what is withheld: wait for it
    if (preset.current || !docs.length || !settings.data || !kind || party.isPending) return;
    preset.current = true;
    const doc = documentId ? docs.find((d) => d.id === documentId) : null;
    if (!doc) return;
    form.setValues((f) => ({ ...f, value: doc.remaining }));
    form.setDirty(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docs, settings.data, party.isPending]);

  useEffect(() => {
    if (!manual) setAlloc(autoAllocate(docs, v.value, documentId ? [documentId] : []));
  }, [docs, v.value, manual, documentId]);

  const save = useSave(
    async (_: void) => {
      if (!v.partyId) {
        throw new FormError({ partyId: kind === "customer" ? "Choisissez un client." : "Choisissez un fournisseur." });
      }
      const allocations = docs.filter((d) => (alloc[d.id] ?? 0) > 0).map((d) => ({ documentId: d.id, amount: alloc[d.id] }));
      const typedBase = normal && withhold && v.withholdingBase != null; // sent even when 0, to be refused
      const body = {
        partyKind: kind, direction: v.direction, partyId: v.partyId, date: v.date, method: v.method, amount,
        withholdingBase: withholding ? base : 0, withholdingBp: withholding || typedBase ? rate.bp : 0, withholdingRef: v.withholdingRef || null, withholdingCode: withholding && kind === "supplier" ? rate.code ?? null : null,
        instrumentNumber: v.instrumentNumber || null, bank: v.bank || null, drawer: v.drawer || null, dueDate: v.dueDate || null,
        reference: v.reference || null, notes: v.notes || null, allocations,
      };
      try {
        return await api.post<Payment>("/payments/payments", body);
      } catch (e) {
        // a number already entered is nearly always the same cheque typed twice
        if (!(e instanceof ApiError) || e.code !== "duplicate") throw e;
        const other = await confirm({ title: "Effet déjà enregistré ?", message: `${e.message} Enregistrer quand même s'il s'agit d'un autre effet ?`, danger: true, confirmLabel: "Enregistrer quand même" });
        if (other === false) throw e;
        return api.post<Payment>("/payments/payments", { ...body, allowDuplicate: true });
      }
    },
    {
      form: { ...form, setErrors: (e) => form.setErrors(mapAllocErrors(e, docs, alloc)) },
      success: (p) => `${PAYMENT_LABELS[p.partyKind][p.direction].one} ${p.number} enregistré`,
      onSuccess: (p) => {
        invalidateMoney(qc);
        navigate(`/payments/${p.id}`, { replace: true });
      },
    },
  );

  const back = useBack(kind ? `/payments/t/${KIND_SLUGS[kind]}` : "/");
  useHotkey(["mod+s", "mod+enter"], () => !save.isPending && save.mutate(), { inInputs: true });
  useHotkey("escape", back);

  if (!kind) return <EmptyState title="Page introuvable" />;
  if (!can(payPerm(kind, "edit"))) return <EmptyState title="Accès refusé" />;
  if (loadFailed(settings)) return <LoadError query={settings} />;
  if (!settings.data) return <div className="flex h-full items-center justify-center text-fg-subtle"><Spinner /></div>;

  const labels = PAYMENT_LABELS[kind][v.direction];
  const instrument = INSTRUMENT_METHODS.includes(v.method);
  const reverse: PaymentDirection = NORMAL_DIRECTION[kind] === "in" ? "out" : "in";
  const allocated = Object.values(alloc).reduce((s, n) => s + n, 0);

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title={
          <span className="flex items-center gap-2.5">
            <button onClick={back} className="rounded p-0.5 text-fg-subtle hover:bg-hover hover:text-fg" title="Retour (Esc)"><ArrowLeft size={16} /></button>
            {labels.one}
            <span className="font-normal text-fg-muted">nouveau</span>
          </span>
        }
        actions={<Button variant="primary" loading={save.isPending} onClick={() => save.mutate()} shortcut="mod+s">Enregistrer</Button>}
      />
      <div className="min-h-0 flex-1 overflow-auto">
        <div className="mx-auto flex max-w-[1100px] flex-col gap-4 px-6 py-5">
          <div className="grid grid-cols-[1.25fr_1fr] gap-4">
            <Card
              title={kind === "customer" ? "Client" : "Fournisseur"}
              actions={
                <label className="flex cursor-pointer items-center gap-1.5 text-[12px] text-fg-muted">
                  <input type="checkbox" className="accent-[var(--accent)]" checked={v.direction === reverse} onChange={(e) => { set("direction", e.target.checked ? reverse : NORMAL_DIRECTION[kind]); setManual(false); }} />
                  Remboursement
                </label>
              }
            >
              <PartyPicker
                kind={kind}
                value={v.partyId}
                label={v.partyName || party.data?.name}
                invalid={!!errors.partyId}
                autoFocus={!v.partyId}
                onChange={(p) => { form.setValues((f) => ({ ...f, partyId: p.id, partyName: p.name, withholding: null, withholdingBase: null, withholdingRate: null })); setManual(false); }}
                onPicked={() => setTimeout(() => document.getElementById("pay-value")?.focus(), 30)}
              />
              {errors.partyId && <div className="mt-1 text-[11.5px] text-danger">{errors.partyId}</div>}
              {party.data && (
                <div className="mt-3 flex gap-6 text-[12px] text-fg-muted">
                  <span>Solde : <span className="tnum font-medium text-fg">{formatAmount(party.data.balance)}</span></span>
                  {party.data.pending > 0 && <span>Effets en cours : <span className="tnum text-fg">{formatAmount(party.data.pending)}</span></span>}
                  <span>{docs.length} document(s) ouvert(s)</span>
                </div>
              )}
            </Card>
            <Card title="Règlement">
              <div className="grid grid-cols-2 gap-3">
                <Field label={normal && withhold ? "Montant réglé (TTC)" : "Montant"} error={errors.amount}>
                  <AmountInput id="pay-value" className="h-9 text-[15px] font-medium" value={v.value || null} onValue={(n) => set("value", n ?? 0)} suffix="DT" autoFocus={!!v.partyId} />
                </Field>
                <Field label="Date" error={errors.date}>
                  <DateInput className="h-9" value={v.date} onValue={(d) => set("date", d)} />
                </Field>
                <div className="col-span-2">
                  <MethodPicker value={v.method} onChange={(m) => set("method", m)} />
                </div>
              </div>
            </Card>
          </div>

          <div className="grid grid-cols-[1.25fr_1fr] gap-4">
            <Card title={instrument ? (v.method === "check" ? "Chèque" : "Traite") : "Détails"}>
              <div className="grid grid-cols-2 gap-3">
                {v.method !== "cash" && (
                  <Field label={instrument ? "Numéro" : "Référence de l'opération"} error={errors.instrumentNumber} required={instrument}>
                    <Input className="font-mono" value={v.instrumentNumber} onChange={(e) => set("instrumentNumber", e.target.value)} />
                  </Field>
                )}
                {v.method !== "cash" && (
                  <Field label="Banque">
                    <Input value={v.bank} onChange={(e) => set("bank", e.target.value)} list="pay-banks" placeholder={kind === "customer" ? "Banque du tireur" : "Notre banque"} />
                    <datalist id="pay-banks">{["ATB", "Attijari", "BH", "BIAT", "BNA", "BT", "UBCI", "UIB", "Amen Bank", "STB", "Zitouna", ...settings.data.banks].map((b) => <option key={b} value={b} />)}</datalist>
                  </Field>
                )}
                {instrument && (
                  <Field label="Échéance" error={errors.dueDate} required={v.method === "draft"} hint={v.dueDate && v.dueDate < v.date ? <span className="text-danger">Échéance avant la date du règlement : vérifiez l'année.</span> : v.method === "check" ? "Chèque post-daté : date d'encaissement" : undefined}>
                    <DateInput after={v.date} terms value={v.dueDate} onValue={(d) => set("dueDate", d)} />
                  </Field>
                )}
                {instrument && kind === "customer" && (
                  <Field label="Tireur" hint="Si différent du client">
                    <Input value={v.drawer} onChange={(e) => set("drawer", e.target.value)} />
                  </Field>
                )}
                {!instrument && v.method !== "cash" && <div />}
                <div className="col-span-2">
                  <Field label="Note">
                    <Input value={v.notes} onChange={(e) => set("notes", e.target.value)} placeholder="Facultatif" />
                  </Field>
                </div>
              </div>
            </Card>
            <Card title="Retenue à la source">
              {normal ? (
                <div className="flex flex-col gap-3">
                  <Checkbox
                    checked={withhold}
                    onChange={(b) => form.setValues((f) => ({ ...f, withholding: b, withholdingBase: null }))}
                    label={kind === "supplier" ? "Retenir à la source" : "Retenue subie (client)"}
                    hint={kind === "supplier"
                      ? usual === NO_WITHHOLDING ? "Aucune retenue d'habitude pour ce fournisseur, d'après sa fiche." : `Proposée à partir de ${formatAmount(settings.data.withholdingThreshold)} DT TTC${withStamp ? "" : ", hors timbre"}.`
                      : "Le client a retenu une part du montant et vous remet un certificat."}
                  />
                  {withhold && (
                    <div className="grid grid-cols-2 gap-3">
                      <Field label="Taux" error={errors.withholdingCode} hint={kind === "supplier" && party.data && !usual ? "Régime du fournisseur non précisé : 1,5 % est le cas général, 1 % vaut pour une société imposée à 20 %. À fixer dans sa fiche." : undefined}>
                        <Select value={rateIndex} onChange={(e) => set("withholdingRate", Number(e.target.value))}>
                          {offered.rates.map((r, i) => <option key={i} value={i}>{formatRate(r.bp)} — {r.label}</option>)}
                        </Select>
                      </Field>
                      <Field label="N° certificat" hint={kind === "customer" ? "Peut être ajouté plus tard." : undefined}>
                        <Input value={v.withholdingRef} onChange={(e) => set("withholdingRef", e.target.value)} />
                      </Field>
                      {kind === "customer" && (
                        <div className="col-span-2">
                          <Field label="Base de la retenue" error={errors.withholdingBase} hint={v.withholdingBase == null ? "Corrigez-la si le certificat du client indique une autre base." : undefined}>
                            <AmountInput value={base} onValue={(n) => set("withholdingBase", n ?? 0)} invalid={!!errors.withholdingBase} suffix="DT" />
                          </Field>
                          {v.withholdingBase != null && v.withholdingBase !== proposedBase && (
                            <button type="button" className="mt-1 text-[11.5px] text-fg-muted underline-offset-2 hover:text-fg hover:underline" onClick={() => set("withholdingBase", null)}>
                              Reprendre la base calculée ({formatAmount(proposedBase)})
                            </button>
                          )}
                        </div>
                      )}
                      <div className="col-span-2 flex flex-col gap-1 rounded-md bg-subtle px-3 py-2 text-[12.5px]">
                        <div className="flex justify-between text-fg-muted"><span>{base === v.value ? "Base (TTC)" : v.withholdingBase == null ? "Base (TTC, hors timbre)" : "Base (certificat)"}</span><span className="tnum">{formatAmount(base)}</span></div>
                        <div className="flex justify-between text-fg-muted"><span>Retenue {formatRate(rate.bp)}</span><span className="tnum">− {formatAmount(withholding)}</span></div>
                        <div className="flex justify-between font-medium"><span>{kind === "supplier" ? "Net à payer" : "Net reçu"}</span><span className="tnum">{formatAmount(amount)}</span></div>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="text-[12.5px] text-fg-subtle">Sans objet pour un remboursement.</div>
              )}
            </Card>
          </div>

          <Card
            title={v.direction === NORMAL_DIRECTION[kind] ? "Lettrage — documents réglés" : "Lettrage — avoirs remboursés"}
            bodyClassName="p-0"
            actions={
              <>
                {manual && <Button variant="ghost" icon={<RotateCcw size={13} />} onClick={() => setManual(false)}>Répartir automatiquement</Button>}
                {docs.length > 0 && allocated < v.value && <span className="text-[11.5px] text-fg-subtle">du plus ancien au plus récent</span>}
              </>
            }
          >
            {!v.partyId ? (
              <div className="px-4 py-6 text-center text-[12.5px] text-fg-subtle">Choisissez d'abord le {kind === "customer" ? "client" : "fournisseur"}.</div>
            ) : loadFailed(open) ? (
              <div className="px-4 py-4"><LoadError query={open} compact /></div>
            ) : open.isLoading ? (
              <div className="flex justify-center py-6"><Spinner /></div>
            ) : (
              <AllocationTable kind={kind} docs={docs} value={v.value} alloc={alloc} errors={errors} onChange={(a) => { setManual(true); setAlloc(a); }} />
            )}
            {errors.allocations && <div className="px-4 pb-3 text-[11.5px] text-danger">{errors.allocations}</div>}
          </Card>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11.5px] text-fg-subtle">
            <span className="flex items-center gap-1.5"><Kbd>space</Kbd> dans une ligne : y affecter le reste</span>
            <span className="flex items-center gap-1.5"><Kbd>mod+s</Kbd> enregistrer</span>
            <span className="flex items-center gap-1.5"><Kbd>escape</Kbd> retour</span>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Segmented control: ←/→ change the method, digits 1–6 jump to one. */
function MethodPicker({ value, onChange }: { value: PaymentMethod; onChange: (m: PaymentMethod) => void }) {
  const move = (d: number) => {
    const i = (PAYMENT_METHODS.indexOf(value) + d + PAYMENT_METHODS.length) % PAYMENT_METHODS.length;
    onChange(PAYMENT_METHODS[i]);
    setTimeout(() => document.querySelector<HTMLButtonElement>(`[data-method="${PAYMENT_METHODS[i]}"]`)?.focus(), 0);
  };
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-[12px] font-medium text-fg-muted">Mode de paiement</span>
      <div role="radiogroup" className="grid grid-cols-6 gap-1 rounded-md bg-subtle p-1">
        {PAYMENT_METHODS.map((m, i) => (
          <button
            key={m}
            type="button"
            role="radio"
            aria-checked={value === m}
            data-method={m}
            tabIndex={value === m ? 0 : -1}
            onClick={() => onChange(m)}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight") { e.preventDefault(); move(1); }
              else if (e.key === "ArrowLeft") { e.preventDefault(); move(-1); }
              else if (/^[1-6]$/.test(e.key)) { e.preventDefault(); onChange(PAYMENT_METHODS[Number(e.key) - 1]); }
            }}
            className={cn(
              "flex h-7 items-center justify-center gap-1 rounded text-[12px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-mark/20",
              value === m ? "bg-panel font-medium text-fg shadow-soft" : "text-fg-muted hover:text-fg",
            )}
            title={`${i + 1}`}
          >
            {PAYMENT_METHOD_LABELS[m]}
          </button>
        ))}
      </div>
    </div>
  );
}

/* ───────────────────────────── existing payment ───────────────────────────── */

export function PaymentView() {
  const { id: idParam } = useParams();
  const id = Number(idParam);
  const { can } = useAuth();
  const q = useQuery({ queryKey: ["/payments/payments", id], queryFn: () => api.get<Payment>(`/payments/payments/${id}`) });
  const back = useBack(q.data ? `/payments/t/${KIND_SLUGS[q.data.partyKind]}` : "/");
  useNavSection(q.data ? `/payments/t/${KIND_SLUGS[q.data.partyKind]}` : null);
  const [relettre, setRelettre] = useState(false);
  const [certificateOpen, setCertificateOpen] = useState(false);

  const actions = usePaymentActions();

  useHotkey("escape", () => (relettre ? setRelettre(false) : back()));
  useHotkey("mod+p", () => window.open(`/payments/${id}/print`, "_blank"), { inInputs: true });
  useHotkey("l", () => setRelettre(true), { enabled: !!q.data && q.data.status === "validated" && q.data.instrumentStatus !== "rejected" && can(payPerm(q.data.partyKind, "edit")) });

  const canCertify = !!q.data && q.data.status === "validated" && q.data.withholding > 0 && can(payPerm(q.data.partyKind, "edit"));
  useHotkey("r", () => setCertificateOpen(true), { enabled: canCertify });

  if (loadFailed(q)) return <LoadError query={q} notFound="Règlement introuvable" />;
  if (q.isLoading) return <div className="flex h-full items-center justify-center text-fg-subtle"><Spinner /></div>;
  const p = q.data;
  if (!p) return <EmptyState title="Règlement introuvable" />;
  if (!viewPerms(p.partyKind).some(can)) return <EmptyState title="Accès refusé" />;

  const labels = PAYMENT_LABELS[p.partyKind][p.direction];
  const isInstrument = INSTRUMENT_METHODS.includes(p.method);
  const active = p.status === "validated";
  const may = paymentRights(p, can);
  const module = DOC_MODULE[p.partyKind];

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title={
          <span className="flex items-center gap-2.5">
            <button onClick={back} className="rounded p-0.5 text-fg-subtle hover:bg-hover hover:text-fg" title="Retour (Esc)"><ArrowLeft size={16} /></button>
            {labels.one}
            <span className="font-mono">{p.number}</span>
            {!active ? <span className="text-[12px] font-normal text-fg-muted">· Annulé</span> : isInstrument && <InstrumentBadge status={p.instrumentStatus} direction={p.direction} />}
          </span>
        }
        subtitle={`Saisi par ${p.createdByName ?? "—"} le ${formatDateTime(p.createdAt)}`}
        actions={
          <>
            <PrintButton kind={receiptKind(p)} url={`/payments/${id}/print`} label={may.print} />
            {may.cancel && !may.atBank && <Button variant="ghost" icon={<Ban size={14} />} onClick={() => void actions.cancel(p)}>Annuler</Button>}
            {may.deposit && <Button icon={<Landmark size={14} />} onClick={() => actions.deposit([p])}>Remettre en banque</Button>}
            {may.paid && <Button icon={<ShieldCheck size={14} />} loading={actions.busy} onClick={() => actions.paid([p])}>{may.paid}</Button>}
            {may.reject && <Button variant="ghost" icon={<XCircle size={14} />} onClick={() => void actions.reject([p])}>Impayé</Button>}
            {may.pending && <Button variant="ghost" icon={<RotateCcw size={14} />} onClick={() => actions.pending([p])}>{may.pending}</Button>}
          </>
        }
      />
      <div className="min-h-0 flex-1 overflow-auto">
        <div className="mx-auto flex max-w-[1100px] flex-col gap-4 px-6 py-5">
          {!active && (
            <div className="rounded-lg border border-border bg-subtle px-4 py-3 text-[12.5px] text-fg-muted">
              <span className="font-medium text-fg">Règlement annulé.</span> Motif : {p.cancelReason}
            </div>
          )}
          {p.instrumentStatus === "rejected" && active && (
            <div className="rounded-lg border border-danger/25 bg-danger/5 px-4 py-3 text-[12.5px] text-danger">
              <span className="font-medium">Impayé le {formatDate(p.rejectedAt)}.</span> {p.rejectReason} — les documents ci-dessous ne sont plus réglés par cet effet.
            </div>
          )}
          <div className="grid grid-cols-[1.25fr_1fr] items-start gap-4">
            <Card title={p.partyKind === "customer" ? "Client" : "Fournisseur"}>
              <div className="text-[14px] font-medium">{p.party?.name}</div>
              <div className="mt-1 text-[12px] text-fg-muted">
                <span className="font-mono">{p.party?.code}</span>{p.party?.city ? ` · ${p.party.city}` : ""}{p.party?.matriculeFiscal ? ` · MF ${p.party.matriculeFiscal}` : ""}
              </div>
              <div className="mt-3 flex gap-3 text-[12px]">
                <Slot name="party.links" kind={p.partyKind} id={p.partyId} from="payment" hotkeys />
              </div>
            </Card>
            <Card bodyClassName="p-0">
              <div className="flex items-baseline justify-between px-4 py-3">
                <span className="text-[12.5px] text-fg-muted">{p.withholding ? (p.partyKind === "supplier" ? "Net payé" : "Net reçu") : "Montant"}</span>
                <span className="text-[20px] font-semibold tracking-[-0.02em] tnum">{formatAmount(p.amount)} <span className="text-[12px] font-normal text-fg-muted">DT</span></span>
              </div>
              {p.withholding > 0 && (
                <div className="flex flex-col gap-1 border-t border-border px-4 py-2.5 text-[12.5px] text-fg-muted">
                  <div className="flex justify-between"><span>Retenue à la source {formatRate(p.withholdingBp)} sur {formatAmount(p.withholdingBase)}</span><span className="tnum">{formatAmount(p.withholding)}</span></div>
                  {p.partyKind === "supplier" && <div className="text-[11.5px] text-fg-subtle">{tejOperation(operationOf(p.withholdingCode, p.withholdingBp))?.label ?? "Nature à préciser pour TEJ"}</div>}
                  <div className="flex justify-between font-medium text-fg"><span>Total réglé</span><span className="tnum">{formatAmount(p.amount + p.withholding)}</span></div>
                  <div className="mt-1 flex min-h-7 items-center justify-between gap-2">
                    <span className="flex items-center gap-2">
                      Certificat
                      {p.withholdingRef ? <span className="font-mono text-fg">{p.withholdingRef}</span> : p.partyKind === "customer" && active ? <Badge tone="warn">Manquant</Badge> : "—"}
                    </span>
                    {canCertify && <Button variant="ghost" onClick={() => setCertificateOpen(true)} shortcut="r">{p.withholdingRef ? "Modifier" : "Ajouter le n°"}</Button>}
                  </div>
                </div>
              )}
            </Card>
          </div>
          <Card title="Détails">
            <DescList
              className="grid-cols-[minmax(110px,auto)_1fr_minmax(110px,auto)_1fr]"
              items={[
                { label: "Date", value: formatDate(p.date) },
                { label: "Mode", value: <MethodText method={p.method} number={p.instrumentNumber} /> },
                { label: "Banque", value: p.bank, hidden: !p.bank },
                { label: "Échéance", value: formatDate(p.dueDate), hidden: !p.dueDate },
                { label: "Tireur", value: p.drawer, hidden: !p.drawer },
                { label: "Bordereau", value: p.deposit ? <Link className="font-mono hover:underline" to={`/payments/deposits/${p.deposit.id}/print`} target="_blank">{p.deposit.number}</Link> : null, hidden: !p.deposit },
                { label: p.direction === "in" ? "Encaissé le" : "Débité le", value: formatDate(p.paidAt), hidden: !p.paidAt || !isInstrument },
                { label: "Référence", value: p.reference, hidden: !p.reference },
                { label: "Note", value: p.notes, hidden: !p.notes },
              ]}
            />
          </Card>
          {relettre ? (
            <Relettrage payment={p} onDone={() => setRelettre(false)} />
          ) : (
            <Card
              title="Lettrage"
              bodyClassName="p-0"
              actions={active && p.instrumentStatus !== "rejected" && can(payPerm(p.partyKind, "edit")) && (
                <Button variant="ghost" icon={<Link2 size={13} />} onClick={() => setRelettre(true)} shortcut="l">Modifier le lettrage</Button>
              )}
            >
              {p.allocations.length ? (
                <table className="w-full text-[12.5px]">
                  <tbody>
                    {p.allocations.map((a) => (
                      <tr key={a.id} className="border-b border-border/70 last:border-0">
                        <td className="px-4 py-2"><Link to={`/${module}/${a.documentId}`} className="font-mono font-medium hover:underline">{a.number}</Link>{a.type === "credit_note" && <span className="ml-2 text-[11px] text-fg-subtle">avoir</span>}</td>
                        <td className="px-2 tnum text-fg-muted">{formatDate(a.date)}</td>
                        <td className="px-2 text-right tnum text-fg-muted">sur {formatAmount(a.total)}</td>
                        <td className="w-[140px] px-4 text-right font-medium tnum">{formatAmount(a.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                  {p.allocations.length > 1 && (
                    <tfoot>
                      <tr className="border-t border-border bg-subtle/50">
                        <td colSpan={2} className="px-4 py-2 text-fg-muted">Total</td>
                        <td className="px-2 text-right tnum text-fg-muted">{formatAmount(p.allocations.reduce((t, a) => t + a.total, 0))}</td>
                        <td className="px-4 text-right font-semibold tnum">{formatAmount(p.allocations.reduce((t, a) => t + a.amount, 0))}</td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              ) : (
                <div className="px-4 py-5 text-center text-[12.5px] text-fg-subtle">Aucun document lettré.</div>
              )}
              {p.refunds.map((r) => (
                <div key={r.id} className="flex justify-between border-t border-border px-4 py-2 text-[12px] text-fg-muted">
                  <span>{p.direction === (p.partyKind === "customer" ? "in" : "out") ? "Remboursé par" : "Rembourse l'acompte"} <Link to={`/payments/${r.id}`} className="font-mono font-medium text-fg hover:underline">{r.number}</Link> du {formatDate(r.date)}</span>
                  <span className="tnum font-medium text-fg">{formatAmount(r.amount)}</span>
                </div>
              ))}
              {p.unallocated > 0 && active && (
                <div className="flex justify-between border-t border-border bg-subtle/50 px-4 py-2 text-[12px] text-fg-muted">
                  <span>Acompte non lettré</span>
                  <span className="tnum font-medium text-fg">{formatAmount(p.unallocated)}</span>
                </div>
              )}
            </Card>
          )}
        </div>
      </div>
      {certificateOpen && <CertificateDialog payment={p} onClose={() => setCertificateOpen(false)} />}
      {actions.dialog}
    </div>
  );
}

/** Number of the certificat de retenue, often received (or issued) after the payment. */
function CertificateDialog({ payment: p, onClose }: { payment: Payment; onClose: () => void }) {
  const qc = useQueryClient();
  const [ref, setRef] = useState(p.withholdingRef ?? "");
  const [code, setCode] = useState(operationOf(p.withholdingCode, p.withholdingBp) ?? "");
  const natures = p.partyKind === "supplier" ? tejOperationsAt(p.withholdingBp) : [];
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useSave(() => api.put<Payment>(`/payments/payments/${p.id}/certificate`, { withholdingRef: ref || null, ...(natures.length ? { withholdingCode: code || null } : {}) }), {
    form: { setErrors },
    success: "Certificat enregistré",
    onSuccess: () => { invalidateMoney(qc); onClose(); },
  });
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Certificat de retenue"
      description={`${p.number} — retenue de ${formatAmount(p.withholding)} DT`}
      onSubmit={() => save.mutate(undefined)}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Annuler</Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate(undefined)} shortcut="mod+enter">Enregistrer</Button>
        </>
      }
    >
      <Field label="N° certificat" error={errors.withholdingRef}>
        <Input autoFocus className="font-mono" value={ref} onChange={(e) => setRef(e.target.value)} />
      </Field>
      {natures.length > 0 && (
        <Field label="Nature du paiement (TEJ)" error={errors.withholdingCode} className="mt-3">
          <Select value={code} onChange={(e) => setCode(e.target.value)}>
            <option value="">À préciser</option>
            {natures.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </Select>
        </Field>
      )}
    </Dialog>
  );
}

function Relettrage({ payment: p, onDone }: { payment: Payment; onDone: () => void }) {
  const qc = useQueryClient();
  // a refund may be moved from advances to credit notes; money given back can't settle anything
  const value = p.amount + p.withholding - (p.direction === (p.partyKind === "customer" ? "in" : "out") ? p.refunded : 0);
  const open = useQuery({
    queryKey: ["/payments/open", p.partyKind, p.partyId, p.direction, "edit", p.id],
    queryFn: () => api.get<{ items: OpenDocument[] }>(`/payments/open/${p.partyKind}/${p.partyId}`, { direction: p.direction, excludePaymentId: p.id, include: p.allocations.map((a) => a.documentId).join(",") }),
  });
  const docs = open.data?.items ?? [];
  const [alloc, setAlloc] = useState<Record<number, number>>(() => Object.fromEntries(p.allocations.map((a) => [a.documentId, a.amount])));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useSave(
    () => api.put<Payment>(`/payments/payments/${p.id}/allocations`, { allocations: docs.filter((d) => (alloc[d.id] ?? 0) > 0).map((d) => ({ documentId: d.id, amount: alloc[d.id] })) }),
    { form: { setErrors: (e) => setErrors(mapAllocErrors(e, docs, alloc)) }, success: "Lettrage enregistré", onSuccess: () => { invalidateMoney(qc); onDone(); } },
  );
  useHotkey(["mod+s", "mod+enter"], () => save.mutate(undefined), { inInputs: true });
  return (
    <Card
      title="Modifier le lettrage"
      bodyClassName="p-0"
      actions={
        <>
          <Button variant="ghost" onClick={() => setAlloc(autoAllocate(docs, value))}>Répartir automatiquement</Button>
          <Button variant="ghost" onClick={onDone}>Annuler</Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate(undefined)} shortcut="mod+s">Enregistrer</Button>
        </>
      }
    >
      {loadFailed(open) ? <div className="px-4 py-4"><LoadError query={open} compact /></div> : open.isLoading ? <div className="flex justify-center py-6"><Spinner /></div> : <AllocationTable kind={p.partyKind} docs={docs} value={value} alloc={alloc} onChange={setAlloc} errors={errors} />}
      {errors.allocations && <div className="px-4 pb-3 text-[11.5px] text-danger">{errors.allocations}</div>}
    </Card>
  );
}

