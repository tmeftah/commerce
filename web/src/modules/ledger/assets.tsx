import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { Boxes, HandCoins, Plus, Trash2 } from "lucide-react";
import { ASSET_KINDS, formatAmount, formatQty, formatRate, writtenOffBefore } from "@app/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useForm, useSave } from "@/lib/form";
import { formatDate, todayISO } from "@/lib/utils";
import { DataTable, type Column } from "@/components/data-table";
import { LoadError, loadFailed } from "@/components/load-error";
import { Button } from "@/components/ui/button";
import { DateInput } from "@/components/ui/date-input";
import { Dialog, useConfirm } from "@/components/ui/dialog";
import { AmountInput, Field, Input, RateInput, Textarea } from "@/components/ui/input";
import { Badge, EmptyState, PageHeader, Tabs } from "@/components/ui/misc";
import { Select } from "@/components/ui/select";
import { LEDGER, REFRESH, RIGHTS, useAssets, type Asset, type ProposedAsset } from "./api";
import { NotAnAssetDialog, PickFromInvoice } from "./purchase-assets";
import { AccountPicker, Money, Started, TreasurySelect, useDefaultYear, YearSelect } from "./ui";

export const AssetsPage = () => <Started title="Immobilisations">{(s) => <Assets start={s.startedOn} />}</Started>;

function Assets({ start }: { start: string }) {
  const { can, hasModule } = useAuth();
  const invoices = hasModule("purchases");
  const manage = can(RIGHTS.assets);
  const [year, setYear] = useState(useDefaultYear());
  const q = useAssets(year);
  const [open, setOpen] = useState<{ asset?: Asset; from?: ProposedAsset } | null>(null);
  const [by, setBy] = useState<"invoice" | "hand">("invoice");
  const [refused, setRefused] = useState<ProposedAsset | null>(null);
  const create = () => { setBy("invoice"); setOpen({}); };
  const money = (key: string, header: string, of: (a: Asset) => number): Column<Asset> => ({ key, header, width: "130px", align: "right", sum: of, cell: (a) => <Money value={of(a)} /> });
  const columns: Column<Asset>[] = [
    { key: "label", header: "Bien", cell: (a) => <span className="flex items-center gap-2 font-medium">{a.label}{a.disposedOn && <Badge>Cédé le {formatDate(a.disposedOn)}</Badge>}</span> },
    { key: "account", header: "Compte", width: "84px", cell: (a) => <span className="font-mono text-[12px] text-fg-muted">{a.account}</span> },
    { key: "start", header: "Mis en service", width: "116px", cell: (a) => <span className="tnum text-fg-muted">{formatDate(a.startDate)}</span> },
    { key: "rate", header: "Taux", width: "76px", align: "right", cell: (a) => formatRate(a.rateBp) },
    money("cost", "Prix HT", (a) => a.cost), money("before", `Amorti avant ${year}`, (a) => a.before), money("amount", `Amorti en ${year}`, (a) => a.amount), money("net", "Valeur restante", (a) => a.net),
  ];
  const proposed = q.data?.proposed ?? [];
  const tabs = <Tabs className="-mt-1 mb-4 border-b border-border px-0" value={by} onChange={setBy} tabs={[{ value: "invoice", label: "Depuis une facture d'achat" }, { value: "hand", label: "Acheté avant, ou sans facture ici" }]} />;
  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Immobilisations" subtitle="Ce qui dure plusieurs années : son prix se répartit en charges, année après année"
        actions={<><YearSelect value={year} onChange={setYear} start={start} />{manage && <Button variant="primary" icon={<Plus size={14} />} onClick={create}>Nouveau bien</Button>}</>} />
      <div className="min-h-0 flex-1 overflow-auto">
        {manage && proposed.length > 0 && (
          <div className="mx-6 my-5 rounded-lg border border-border bg-panel shadow-soft">
            <p className="border-b border-border px-4 py-2.5 text-[12.5px] font-medium">Achetés, mais pas encore dans la liste</p>
            <ul className="divide-y divide-border">
              {proposed.map((p) => (
                <li key={`${p.entryId}-${p.lineId ?? p.account}`} className="flex items-center gap-4 px-4 py-2.5 text-[12.5px]">
                  <span className="tnum text-fg-muted">{formatDate(p.date)}</span>
                  <span className="min-w-0 flex-1 truncate"><span className="font-medium">{p.label}</span>{p.from && <span className="ml-2 text-fg-muted">{p.from}</span>}</span>
                  {p.quantity !== null && p.quantity > 1000 && <span className="tnum text-fg-muted">× {formatQty(p.quantity)}</span>}
                  <span className="tnum">{formatAmount(p.cost)}</span>
                  {p.lineId && <Button size="sm" variant="ghost" onClick={() => setRefused(p)}>Pas un bien durable</Button>}
                  <Button size="sm" onClick={() => setOpen({ from: p })}>Inscrire</Button>
                </li>
              ))}
            </ul>
          </div>
        )}
        <DataTable tableId="ledger.assets" rows={q.data?.items ?? []} columns={columns} rowKey={(a) => a.id} loading={q.isLoading} onOpen={(a) => setOpen({ asset: a })}
          empty={loadFailed(q) ? <LoadError query={q} /> : <EmptyState icon={<Boxes size={18} />} title="Aucune immobilisation">Véhicule, ordinateur, mobilier, travaux de plus de 500 DT hors taxes : inscrivez-les, leur amortissement se calcule tout seul.</EmptyState>} />
      </div>
      {open && (open.from?.lineId ? <PickFromInvoice documentId={open.from.documentId!} lineId={open.from.lineId} onClose={() => setOpen(null)} />
        : invoices && !open.asset && !open.from && by === "invoice" ? <PickFromInvoice tabs={tabs} onClose={() => setOpen(null)} />
        : <AssetDialog key={open.asset?.id ?? open.from?.entryId ?? "new"} {...open} tabs={invoices && !open.asset && !open.from ? tabs : undefined} start={start} manage={manage} onClose={() => setOpen(null)} />)}
      {refused && <NotAnAssetDialog line={refused} onClose={() => setRefused(null)} />}
    </div>
  );
}

function AssetDialog({ asset: a, from, tabs, start, manage, onClose }: { asset?: Asset; from?: ProposedAsset; tabs?: ReactNode; start: string; manage: boolean; onClose: () => void }) {
  const confirm = useConfirm();
  const known = ASSET_KINDS.find((k) => k.account === (a?.account ?? from?.account));
  const f = useForm({
    label: a?.label ?? from?.label ?? "", account: a?.account ?? from?.account ?? null, startDate: a?.startDate ?? from?.date ?? todayISO(), cost: a?.cost ?? from?.cost ?? null,
    rateBp: a?.rateBp ?? known?.rateBp ?? null, openingDepreciation: a?.openingDepreciation ?? 0, entryId: a?.entryId ?? from?.entryId ?? null, notes: a?.notes ?? "",
  });
  const v = f.values;
  const [disposing, setDisposing] = useState(false);
  const before = v.cost && v.rateBp ? writtenOffBefore(v.cost, v.rateBp, v.startDate, start) : 0;
  const done = { form: f, invalidate: REFRESH, onSuccess: onClose };
  const save = useSave(() => { const body = { ...v, rateBp: v.rateBp ?? 0, notes: v.notes || null }; return a ? api.put(`${LEDGER}/assets/${a.id}`, body) : api.post(`${LEDGER}/assets`, body); }, { ...done, success: "Immobilisation enregistrée" });
  const remove = useSave(() => api.del(`${LEDGER}/assets/${a!.id}`), { ...done, success: "Immobilisation supprimée" });
  const back = useSave(() => api.del(`${LEDGER}/assets/${a!.id}/dispose`), { ...done, success: "Cession annulée : le bien est de nouveau dans les livres" });
  const submit = () => {
    if (!manage) return;
    const missing = { ...(!v.account && { account: "Requis." }), ...(!v.cost && { cost: "Montant requis." }) };
    if (Object.keys(missing).length) return f.setErrors(missing);
    save.mutate(undefined);
  };
  const locked = !manage || !!a?.disposedOn;
  // never inside the form of the other: its submit would reach both
  if (disposing && a) return <DisposeDialog asset={a} onClose={() => setDisposing(false)} onDone={onClose} />;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={a ? a.label : "Nouveau bien"} onSubmit={submit} className="w-[min(640px,calc(100vw-32px))]"
      footer={
        <>
          {a && !locked && <span className="mr-auto flex gap-2"><Button icon={<HandCoins size={14} />} onClick={() => setDisposing(true)}>Vendu ou mis au rebut</Button><Button variant="danger" size="icon" aria-label="Supprimer" title="Supprimer" onClick={async () => { if (await confirm({ title: `Supprimer « ${a.label} » ?`, message: `À faire seulement pour une erreur de saisie. ${a.invoice ? "Son prix redevient un achat ordinaire. " : ""}Un bien vendu ou cassé reste dans la liste : choisissez « Vendu ou mis au rebut ».`, danger: true, confirmLabel: "Supprimer" })) remove.mutate(undefined); }}><Trash2 size={14} /></Button></span>}
          {a?.disposedOn && manage && <Button className="mr-auto" loading={back.isPending} onClick={async () => { if (await confirm({ title: `Annuler la cession de « ${a.label} » ?`, message: "Pour une erreur de bien, de date ou de prix. Le bien revient dans la liste et l'écriture de sa sortie disparaît.", confirmLabel: "Annuler la cession" })) back.mutate(undefined); }}>Annuler la cession</Button>}
          <Button variant="ghost" onClick={onClose} shortcut="escape">{locked ? "Fermer" : "Annuler"}</Button>
          {!locked && <Button variant="primary" type="submit" loading={save.isPending} shortcut="mod+enter">Enregistrer</Button>}
        </>
      }>
      {tabs}
      {a?.invoice && <p className="mb-3 text-[12.5px] text-fg-muted">Acheté avec la facture <Link to={`/purchases/${a.invoice.id}`} className="font-medium text-fg hover:underline">{a.invoice.number}</Link></p>}
      <fieldset disabled={locked} className="grid grid-cols-2 gap-x-4 gap-y-3">
        <Field label="Quel bien ?" hint="Remplit le compte et le taux.">
          <Select value={ASSET_KINDS.find((k) => k.account === v.account)?.id ?? ""} disabled={locked} onChange={(e) => { const k = ASSET_KINDS.find((x) => x.id === e.target.value); if (k) { f.set("account", k.account); f.set("rateBp", k.rateBp); } }}>
            <option value="">Autre</option>
            {ASSET_KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
          </Select>
        </Field>
        <Field label="Nom" error={f.errors.label} required><Input autoFocus value={v.label} onChange={(e) => f.set("label", e.target.value)} /></Field>
        <Field label="Compte" error={f.errors.account} required><AccountPicker value={v.account} only={/^2[1-4]/} disabled={locked} onChange={(c) => f.set("account", c)} /></Field>
        <Field label="Taux par an" error={f.errors.rateBp} hint={v.rateBp ? `Soit ${(10_000 / v.rateBp).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} ans` : "0 : ne s'amortit pas (terrain)."}><RateInput value={v.rateBp} suffix="%" onValue={(n) => f.set("rateBp", n)} /></Field>
        <Field label="Prix hors taxes" error={f.errors.cost} hint="TTC si la TVA n'est pas récupérable." required><AmountInput value={v.cost} suffix="DT" onValue={(n) => f.set("cost", n)} /></Field>
        <Field label="Mis en service le" error={f.errors.startDate} required><DateInput value={v.startDate} disabled={locked} onValue={(d) => f.set("startDate", d)} /></Field>
        {v.startDate < start && (
          <Field label={`Déjà amorti avant le ${formatDate(start)}`} error={f.errors.openingDepreciation}
            hint={!locked && before > 0 && before !== v.openingDepreciation ? <button type="button" className="font-medium text-fg underline underline-offset-2" onClick={() => f.set("openingDepreciation", before)}>D'après le taux : {formatAmount(before)}</button> : "À prendre dans l'ancien tableau d'amortissement."}>
            <AmountInput value={v.openingDepreciation} suffix="DT" onValue={(n) => f.set("openingDepreciation", n ?? 0)} />
          </Field>
        )}
        <Field label="Notes" className="col-span-2"><Textarea value={v.notes} onChange={(e) => f.set("notes", e.target.value)} className="min-h-[52px]" /></Field>
      </fieldset>
      {!a && !from && v.startDate >= start && <p className="mt-3 text-[12.5px] leading-relaxed text-warn">Son achat n'est pas encore dans vos livres ? Enregistrez-le d'abord avec « Un achat qui dure » dans l'accueil comptable, ou par une facture d'achat que vous choisirez ici.</p>}
      {a && a.plan.length > 0 && (
        <div className="mt-4">
          <h4 className="mb-1.5 text-[12px] font-medium text-fg-muted">Tableau d'amortissement</h4>
          <div className="grid grid-cols-4 gap-px overflow-hidden rounded-md border border-border bg-border">{a.plan.map((y) => <div key={y.year} className="flex justify-between bg-panel px-2.5 py-1.5 text-[12px]"><span className="text-fg-muted">{y.year}</span><span className="tnum">{formatAmount(y.amount)}</span></div>)}</div>
        </div>
      )}
    </Dialog>
  );
}

function DisposeDialog({ asset, onClose, onDone }: { asset: Asset; onClose: () => void; onDone: () => void }) {
  const f = useForm<{ date: string; price: number | null; treasury: string | null }>({ date: todayISO(), price: null, treasury: null });
  const v = f.values;
  const save = useSave(() => api.post(`${LEDGER}/assets/${asset.id}/dispose`, { date: v.date, price: v.price ?? 0, treasury: v.treasury ?? "541" }), { form: f, invalidate: REFRESH, success: "Sortie enregistrée, avec son gain ou sa perte", onSuccess: onDone });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`${asset.label} : vendu ou mis au rebut`} description="Le bien sort des livres. Le gain ou la perte se calcule tout seul." className="w-[min(460px,calc(100vw-32px))]"
      onSubmit={() => (v.price && !v.treasury ? f.setErrors({ treasury: "Requis." }) : save.mutate(undefined))}
      footer={<><Button variant="ghost" onClick={onClose} shortcut="escape">Annuler</Button><Button variant="primary" type="submit" loading={save.isPending}>Enregistrer</Button></>}>
      <div className="flex flex-col gap-3">
        <Field label="Date" error={f.errors.date} required><DateInput value={v.date} onValue={(d) => f.set("date", d)} /></Field>
        <Field label="Prix de vente hors taxes" error={f.errors.price} hint="Vide : cassé, volé ou jeté. Si la vente porte de la TVA, demandez à votre expert-comptable."><AmountInput value={v.price} suffix="DT" onValue={(n) => f.set("price", n)} /></Field>
        {!!v.price && <Field label="Argent reçu sur" error={f.errors.treasury} required><TreasurySelect value={v.treasury} onChange={(t) => f.set("treasury", t)} /></Field>}
      </div>
    </Dialog>
  );
}
