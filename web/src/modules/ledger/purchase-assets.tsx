import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { Boxes, Plus } from "lucide-react";
import { ASSET_KINDS, formatAmount, formatQty, formatRate, QTY_SCALE } from "@app/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useForm, useSave } from "@/lib/form";
import { cn, formatDate, useDebounced } from "@/lib/utils";
import type { SlotProps } from "@/modules/slots";
import { LoadError, loadFailed } from "@/components/load-error";
import { Button } from "@/components/ui/button";
import { DateInput } from "@/components/ui/date-input";
import { Dialog } from "@/components/ui/dialog";
import { Checkbox, Field, Input, QtyInput, RateInput } from "@/components/ui/input";
import { Card } from "@/components/ui/misc";
import { Select } from "@/components/ui/select";
import { LEDGER, REFRESH, RIGHTS, usePurchasesForAssets, type ProposedAsset, type PurchaseForAssets, type PurchaseLineForAssets } from "./api";
import { AccountPicker, count } from "./ui";

interface Choice { line: PurchaseLineForAssets; correctedOn: string | null; label: string; kind: string; account: string | null; rateBp: number | null; startDate: string; quantity: number | null; each: boolean }

const whole = (quantity: number | null) => !!quantity && quantity % QTY_SCALE === 0 && quantity > QTY_SCALE && quantity <= 100 * QTY_SCALE;
function choiceOf(line: PurchaseLineForAssets, d: PurchaseForAssets): Choice {
  const k = ASSET_KINDS.find((x) => x.id === line.kind);
  // an article of the stock is bought to be sold: one is kept, not all
  const quantity = line.stocked ? Math.min(line.open, QTY_SCALE) : line.open;
  return { line, correctedOn: d.correctedOn, label: line.description, kind: k?.id ?? "", account: k?.account ?? null, rateBp: k?.rateBp ?? null, startDate: d.date, quantity, each: quantity <= 10 * QTY_SCALE };
}

/** Says which lines of supplier invoices last several years. `documentId`: this invoice only. `lineId`: already ticked. */
export function PickFromInvoice({ documentId, lineId, tabs, onClose }: { documentId?: number; lineId?: number; tabs?: ReactNode; onClose: () => void }) {
  const [search, setSearch] = useState("");
  const q = usePurchasesForAssets({ q: useDebounced(search.trim()), document: documentId });
  const f = useForm<{ chosen: Record<number, Choice> }>({ chosen: {} });
  const items = q.data?.items ?? [];
  const [ticked, setTicked] = useState(false);
  if (lineId && !ticked && items.length) {
    setTicked(true);
    const line = items[0].lines.find((l) => l.id === lineId);
    if (line?.open) f.set("chosen", { [lineId]: { ...choiceOf(line, items[0]), quantity: line.open } });
    f.setDirty(false); // nothing typed yet
  }
  const chosen = Object.values(f.values.chosen);
  const change = (id: number, c: Choice | null) => {
    const { [id]: _, ...rest } = f.values.chosen;
    f.set("chosen", c ? { ...f.values.chosen, [id]: c } : rest);
  };
  const save = useSave(() => api.post<{ ids: number[] }>(`${LEDGER}/assets/from-purchase`, { lines: chosen.map((c) => ({ lineId: c.line.id, label: c.label.trim(), account: c.account, rateBp: c.rateBp ?? 0, startDate: c.startDate, quantity: c.quantity, each: c.each && whole(c.quantity) })) }),
    { form: f, invalidate: REFRESH, success: (r) => `${count(r.ids.length, "bien inscrit", "biens inscrits")}`, onSuccess: onClose });
  const incomplete = chosen.some((c) => !c.label.trim() || !c.account || !c.quantity || !c.startDate);
  const late = chosen.find((c) => c.correctedOn)?.correctedOn;
  const goods = chosen.length ? chosen.reduce((n, c) => n + (c.each && whole(c.quantity) ? c.quantity! / QTY_SCALE : 1), 0) : 0;
  // ticked, then lost by another search: still there
  const shown = new Set(items.flatMap((d) => d.lines.map((l) => l.id)));
  const away = chosen.filter((c) => !shown.has(c.line.id)).length;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} dirty={chosen.length > 0 && f.dirty} title={documentId ? "Biens durables de cette facture" : "Nouveau bien"} className="w-[min(880px,calc(100vw-32px))]"
      onSubmit={() => chosen.length && !incomplete && save.mutate(undefined)}
      footer={<>
        {away > 0 && <span className="mr-auto text-[12px] text-fg-muted">{count(away, "ligne cochée", "lignes cochées")} hors de cette recherche</span>}
        <Button variant="ghost" onClick={onClose} shortcut="escape">Annuler</Button>
        <Button variant="primary" type="submit" disabled={!chosen.length || incomplete} loading={save.isPending} shortcut="mod+enter">{goods > 1 ? `Inscrire ${goods} biens` : "Inscrire"}</Button>
      </>}>
      {tabs}
      {!documentId && <Input autoFocus value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Fournisseur, n° de facture ou article…" aria-label="Chercher une facture d'achat" className="mb-3" />}
      <p className="mb-3 text-[12.5px] leading-relaxed text-fg-muted">Cochez ce que l'entreprise garde pour elle. La facture, son total et ce que vous devez au fournisseur ne changent pas : seul le prix coché passe en immobilisation, avec sa TVA.</p>
      <div className="max-h-[42vh] min-h-[120px] overflow-auto">
        {loadFailed(q) ? <LoadError query={q} compact /> : !items.length && !q.isLoading ? (
          <p className="py-8 text-center text-[12.5px] text-fg-muted">{search ? "Aucune facture d'achat validée ne correspond." : "Aucune facture d'achat validée."}</p>
        ) : items.map((d) => (
          <section key={d.id} className="mb-3 overflow-hidden rounded-md border border-border">
            {!documentId && <header className="flex items-baseline gap-3 border-b border-border bg-subtle/50 px-3 py-1.5 text-[12.5px]"><span className="font-medium">{d.supplier}</span><span className="text-fg-muted">{d.reference ?? d.number}</span><span className="tnum text-fg-muted">{formatDate(d.date)}</span><span className="ml-auto tnum text-fg-muted">{formatAmount(d.total)} TTC</span></header>}
            <ul className="divide-y divide-border">
              {d.lines.map((l) => {
                const c = f.values.chosen[l.id];
                return (
                  <li key={l.id} className={cn("px-3 py-2", c && "bg-subtle/40")}>
                    <div className="flex items-start gap-3">
                      <div className="min-w-0 flex-1">
                        <Checkbox checked={!!c} disabled={!l.open} onChange={(on) => change(l.id, on ? choiceOf(l, d) : null)} label={l.description}
                          hint={l.assets.length ? `Déjà inscrit : ${l.assets.map((a) => a.label).join(", ")}${l.open ? ` · reste ${formatQty(l.open)}` : ""}` : undefined} />
                      </div>
                      <span className="w-[80px] pt-0.5 text-right text-[12.5px] tnum text-fg-muted">× {formatQty(l.quantity)}</span>
                      <span className="w-[120px] pt-0.5 text-right text-[12.5px] tnum">{formatAmount(l.cost)} HT</span>
                    </div>
                    {c && <ChoiceFields c={c} onChange={(x) => change(l.id, { ...c, ...x })} />}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
      {f.errors.lines && <p className="mt-2 text-[12.5px] text-danger">{f.errors.lines}</p>}
      {late && <p className="mt-2 text-[12.5px] text-fg-muted">Le mois de cette facture est validé : l'application l'annule et l'écrit de nouveau au {formatDate(late)}.</p>}
    </Dialog>
  );
}

function ChoiceFields({ c, onChange }: { c: Choice; onChange: (x: Partial<Choice>) => void }) {
  const many = c.line.open > QTY_SCALE;
  const cost = c.quantity ? Math.round((c.line.openCost * c.quantity) / c.line.open) : 0;
  return (
    <div className="mt-2 pl-[26px]">
      <div className="grid grid-cols-[minmax(0,1.3fr)_minmax(0,1.2fr)_140px] gap-x-3 gap-y-2">
        <Field label="Nom" required><Input value={c.label} invalid={!c.label.trim()} maxLength={190} onChange={(e) => onChange({ label: e.target.value })} /></Field>
        <Field label="Quel bien ?" required hint={c.kind && c.rateBp ? `Amorti à ${formatRate(c.rateBp)} par an` : undefined}>
          <Select value={c.kind} invalid={!c.kind} onChange={(e) => { const k = ASSET_KINDS.find((x) => x.id === e.target.value); onChange({ kind: e.target.value, account: k?.account ?? null, rateBp: k?.rateBp ?? null }); }}>
            <option value="">Choisir…</option>
            {ASSET_KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
            <option value="other">Autre</option>
          </Select>
        </Field>
        <Field label="Mis en service le" required><DateInput value={c.startDate} onValue={(d) => onChange({ startDate: d })} /></Field>
        {c.kind === "other" && <>
          <Field label="Compte" required><AccountPicker value={c.account} only={/^2[1-4]/} onChange={(account) => onChange({ account })} /></Field>
          <Field label="Taux par an" hint="0 : ne s'amortit pas."><RateInput value={c.rateBp} suffix="%" onValue={(n) => onChange({ rateBp: n })} /></Field>
        </>}
      </div>
      {many && (
        <div className="mt-2 flex items-end gap-4">
          <Field label="Quantité gardée" className="w-[120px]"><QtyInput value={c.quantity} invalid={!c.quantity || c.quantity > c.line.open} onValue={(n) => onChange({ quantity: n })} /></Field>
          <span className="pb-1.5 text-[12.5px] text-fg-muted">sur {formatQty(c.line.open)}, soit <span className="tnum text-fg">{formatAmount(cost)}</span> DT hors taxes</span>
          {whole(c.quantity) && <span className="pb-1.5"><Checkbox checked={c.each} onChange={(each) => onChange({ each })} label="Un bien par unité, pour pouvoir en céder un seul" /></span>}
        </div>
      )}
      {c.line.small && <p className="mt-2 text-[12px] text-warn">Moins de 500 DT hors taxes pièce : il peut aussi rester une dépense de l'année.</p>}
      {c.kind === "car" && <p className="mt-2 text-[12px] text-warn">La TVA d'une voiture de tourisme n'est en général pas récupérable, et l'application la déduit. Vérifiez avec votre expert-comptable.</p>}
      {c.line.stocked && <p className="mt-2 text-[12px] text-warn">Cet article est aussi dans votre stock. Sortez-en la quantité gardée avec un <Link to="/stock/operations/new/adjustment" target="_blank" className="font-medium underline underline-offset-2">ajustement de stock</Link>, sinon elle compte deux fois.</p>}
    </div>
  );
}

/** A proposed line that does not last: an expense, or goods to sell. */
export function NotAnAssetDialog({ line, onClose }: { line: ProposedAsset; onClose: () => void }) {
  const save = useSave((as: "expense" | "goods") => api.post(`${LEDGER}/assets/purchase-lines/${line.lineId}/not-asset`, { as }), { invalidate: REFRESH, success: "Ligne reclassée", onSuccess: onClose });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`${line.label} : pas un bien durable`} description="L'application ne proposera plus cette ligne." className="w-[min(460px,calc(100vw-32px))]"
      footer={<Button variant="ghost" onClick={onClose} shortcut="escape">Annuler</Button>}>
      <div className="flex flex-col gap-2">
        <Button className="h-auto justify-start py-2.5" loading={save.isPending} onClick={() => save.mutate("expense")}>Une dépense de l'année</Button>
        <Button className="h-auto justify-start py-2.5" loading={save.isPending} onClick={() => save.mutate("goods")}>Une marchandise à revendre</Button>
      </div>
    </Dialog>
  );
}

/** On a validated supplier invoice: what the company keeps for itself, said on the spot. */
export function PurchaseAssets({ module, documentId, type, status }: SlotProps["documents.editor.footer"]) {
  const { can } = useAuth();
  const relevant = module === "purchases" && type === "invoice" && status === "validated" && can(RIGHTS.assets);
  const d = usePurchasesForAssets({ document: documentId, enabled: relevant }).data?.items[0];
  const [open, setOpen] = useState(false);
  if (!relevant || !d?.lines.length) return null;
  const assets = [...new Map(d.lines.flatMap((l) => l.assets).map((a) => [a.id, a])).values()];
  const left = d.lines.some((l) => l.open);
  return (
    <>
      <Card title="Gardé pour l'entreprise" actions={left && <Button icon={<Plus size={13} />} onClick={() => setOpen(true)}>Inscrire un bien durable</Button>}>
        {assets.length ? <ul className="flex flex-col gap-1 text-[12.5px]">{assets.map((a) => <li key={a.id} className="flex items-center gap-2"><Boxes size={13} className="text-fg-subtle" />{can(RIGHTS.view) ? <Link to="/ledger/assets" className="hover:underline">{a.label}</Link> : a.label}</li>)}</ul>
          : <p className="text-[12.5px] text-fg-muted">Un ordinateur ou un meuble que vous ne revendez pas ? Son prix se répartit sur plusieurs années.</p>}
      </Card>
      {open && <PickFromInvoice documentId={documentId} onClose={() => setOpen(false)} />}
    </>
  );
}
