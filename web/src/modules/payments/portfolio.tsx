import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { FileStack, Landmark, Printer, RotateCcw, ShieldCheck, XCircle } from "lucide-react";
import { formatAmount } from "@app/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useSave } from "@/lib/form";
import { cn, formatDate, todayISO } from "@/lib/utils";
import { ListPage, useServerList } from "@/components/list-page";
import { Button } from "@/components/ui/button";
import { Dialog, useConfirm } from "@/components/ui/dialog";
import { Field, Input, inputClass } from "@/components/ui/input";
import { EmptyState, Tabs } from "@/components/ui/misc";
import { invalidateMoney, usePaymentSettings, viewPerms, type PaymentRow } from "./api";
import { InstrumentBadge, MethodText } from "./components";

type Tab = "receivable" | "deposited" | "payable" | "rejected" | "paid" | "deposits";

interface DepositRow { id: number; number: string; date: string; bank: string; count: number; total: number; pending: number }

/** Cheques and traites: what to deposit, what is at the bank, what we owe on our own effects, what bounced. */
export function PortfolioPage() {
  const [params, setParams] = useSearchParams();
  const { can } = useAuth();
  const canCustomers = viewPerms("customer").some(can);
  const canSuppliers = viewPerms("supplier").some(can);
  const tab = (params.get("tab") as Tab) ?? (canCustomers ? "receivable" : "payable");
  if (!canCustomers && !canSuppliers) return <EmptyState title="Accès refusé" />;
  const tabs = (
    <Tabs
      value={tab}
      onChange={(t) => setParams({ tab: t }, { replace: true })}
      tabs={[
        { value: "receivable", label: "À remettre", hidden: !canCustomers },
        { value: "deposited", label: "Remis en banque", hidden: !canCustomers },
        { value: "payable", label: "Effets émis", hidden: !canSuppliers },
        { value: "rejected", label: "Impayés" },
        { value: "paid", label: "Encaissés / débités" },
        { value: "deposits", label: "Bordereaux", hidden: !canCustomers },
      ]}
    />
  );
  return tab === "deposits" ? <DepositsList tabs={tabs} /> : <EffectsList key={tab} tab={tab} tabs={tabs} />;
}

function EffectsList({ tab, tabs }: { tab: Exclude<Tab, "deposits">; tabs: React.ReactNode }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const { can } = useAuth();
  const filters: Record<string, string | undefined> = {
    method: "check,draft",
    dateField: "due",
    ...{
      receivable: { direction: "in", instrumentStatus: "pending" },
      deposited: { direction: "in", instrumentStatus: "deposited" },
      payable: { direction: "out", instrumentStatus: "pending" },
      rejected: { instrumentStatus: "rejected" },
      paid: { instrumentStatus: "paid" },
    }[tab],
  };
  const list = useServerList<PaymentRow & { sum?: number }>("/payments/payments", filters, 100);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [depositOpen, setDepositOpen] = useState(false);
  useEffect(() => setSelected(new Set()), [list.rows.length]);
  const manage = can("payments.instruments.manage");
  const rows = list.rows.filter((r) => selected.has(r.id));
  const sum = rows.reduce((s, r) => s + r.amount, 0);
  const today = todayISO();

  const act = useSave(
    (body: Record<string, unknown>) => api.post<{ depositId: number | null }>("/payments/instruments", { ids: [...selected], date: todayISO(), ...body }),
    { success: "Portefeuille mis à jour", onSuccess: () => { invalidateMoney(qc); setSelected(new Set()); } },
  );

  return (
    <>
      <ListPage
        title="Effets — chèques et traites"
        list={list}
        tabs={tabs}
        rowKey={(r) => r.id}
        onOpen={(r) => navigate(`/payments/${r.id}`)}
        searchPlaceholder="N° de chèque, tiers, banque…"
        emptyIcon={<FileStack size={18} />}
        emptyText="Aucun effet"
        selected={manage ? selected : undefined}
        onToggleSelect={manage ? (r) => setSelected((s) => { const n = new Set(s); if (n.has(r.id)) n.delete(r.id); else n.add(r.id); return n; }) : undefined}
        actions={
          selected.size > 0 && (
            <div className="flex items-center gap-2">
              <span className="text-[12px] text-fg-muted">{selected.size} effet(s) · <span className="tnum font-medium text-fg">{formatAmount(sum)}</span></span>
              {tab === "receivable" && <Button icon={<Landmark size={13} />} onClick={() => setDepositOpen(true)}>Remettre en banque</Button>}
              {(tab === "receivable" || tab === "deposited" || tab === "payable") && (
                <Button icon={<ShieldCheck size={13} />} loading={act.isPending} onClick={() => act.mutate({ action: "paid" })}>{tab === "payable" ? "Débités" : "Encaissés"}</Button>
              )}
              {tab !== "rejected" && (
                <Button variant="ghost" icon={<XCircle size={13} />} onClick={async () => {
                  const reason = await confirm({ title: `Déclarer ${selected.size} effet(s) impayé(s) ?`, message: "Les documents qu'ils réglaient redeviennent dus.", prompt: { label: "Motif", required: true }, danger: true, confirmLabel: "Impayé" });
                  if (reason) act.mutate({ action: "rejected", reason });
                }}>Impayé</Button>
              )}
              {(tab === "deposited" || tab === "rejected") && (
                <Button variant="ghost" icon={<RotateCcw size={13} />} onClick={() => act.mutate({ action: "pending" })}>{tab === "rejected" ? "Représenter" : "Retirer du bordereau"}</Button>
              )}
            </div>
          )
        }
        footer={
          list.rows.length > 0 && (
            <div className="flex h-9 items-center justify-end gap-6 border-t border-border bg-panel px-6 text-[12px] text-fg-muted">
              {manage && <span className="mr-auto text-fg-subtle">x pour sélectionner · classés par échéance</span>}
              <span>Total : <span className="tnum font-medium text-fg">{formatAmount((list.query.data as { sum?: number } | undefined)?.sum ?? 0)}</span></span>
            </div>
          )
        }
        columns={[
          { key: "due", header: "Échéance", width: "110px", cell: (r) => <span className={cn("tnum", r.dueDate && r.dueDate <= today && (tab === "receivable" || tab === "payable") ? "font-medium text-fg" : "text-fg-muted")}>{formatDate(r.dueDate)}</span> },
          { key: "method", header: "Effet", width: "190px", cell: (r) => <MethodText method={r.method} number={r.instrumentNumber} /> },
          { key: "bank", header: "Banque", width: "130px", cell: (r) => <span className="text-fg-muted">{r.bank}</span> },
          { key: "party", header: "Tiers", cell: (r) => <span className="font-medium">{r.partyName}</span> },
          { key: "number", header: "Règlement", width: "120px", cell: (r) => <span className="font-mono text-[11.5px] text-fg-muted">{r.number}</span> },
          { key: "state", header: "État", width: "140px", cell: (r) => <InstrumentBadge status={r.instrumentStatus} direction={r.direction} /> },
          { key: "amount", header: "Montant", width: "130px", align: "right", cell: (r) => <span className="font-medium">{formatAmount(r.amount)}</span> },
        ]}
      />
      {depositOpen && <DepositDialog ids={[...selected]} total={sum} onClose={() => { setDepositOpen(false); setSelected(new Set()); }} />}
    </>
  );
}

/** Creates a bordereau de remise for the chosen effects, then opens it for printing. */
export function DepositDialog({ ids, total, onClose }: { ids: number[]; total: number; onClose: () => void }) {
  const qc = useQueryClient();
  const settings = usePaymentSettings();
  const [bank, setBank] = useState("");
  const [date, setDate] = useState(todayISO());
  const [errors, setErrors] = useState<Record<string, string>>({});
  useEffect(() => {
    if (settings.data?.banks[0] && !bank) setBank(settings.data.banks[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.data]);
  const save = useSave(() => api.post<{ depositId: number }>("/payments/instruments", { ids, action: "deposit", date, bank: bank || null }), {
    form: { setErrors },
    success: "Bordereau de remise créé",
    onSuccess: (r) => {
      invalidateMoney(qc);
      window.open(`/payments/deposits/${r.depositId}/print`, "_blank");
      onClose();
    },
  });
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Remise en banque"
      description={`${ids.length} effet(s) pour ${formatAmount(total)} DT`}
      onSubmit={() => save.mutate(undefined)}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Annuler</Button>
          <Button variant="primary" icon={<Printer size={14} />} loading={save.isPending} onClick={() => save.mutate(undefined)} shortcut="mod+enter">Créer et imprimer le bordereau</Button>
        </>
      }
    >
      <div className="grid grid-cols-[1fr_160px] gap-3">
        <Field label="Banque (compte de remise)" error={errors.bank} required>
          <Input autoFocus value={bank} onChange={(e) => setBank(e.target.value)} list="deposit-banks" placeholder="ex. BIAT — agence Lac" />
          <datalist id="deposit-banks">{settings.data?.banks.map((b) => <option key={b} value={b} />)}</datalist>
        </Field>
        <Field label="Date de remise">
          <input type="date" className={inputClass} value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}

function DepositsList({ tabs }: { tabs: React.ReactNode }) {
  const list = useServerList<DepositRow>("/payments/deposits");
  return (
    <ListPage
      title="Effets — chèques et traites"
      list={list}
      tabs={tabs}
      rowKey={(r) => r.id}
      onOpen={(r) => window.open(`/payments/deposits/${r.id}/print`, "_blank")}
      searchPlaceholder="N° de bordereau, banque…"
      emptyIcon={<Landmark size={18} />}
      emptyText="Aucun bordereau de remise"
      columns={[
        { key: "number", header: "Bordereau", width: "140px", cell: (r) => <span className="font-mono text-[12px] font-medium">{r.number}</span> },
        { key: "date", header: "Date", width: "110px", cell: (r) => <span className="tnum text-fg-muted">{formatDate(r.date)}</span> },
        { key: "bank", header: "Banque", cell: (r) => r.bank },
        { key: "count", header: "Effets", width: "90px", align: "right", cell: (r) => <span className="tnum text-fg-muted">{r.count}</span> },
        { key: "pending", header: "En attente", width: "110px", align: "right", cell: (r) => (r.pending ? <span className="tnum">{r.pending}</span> : <span className="text-[12px] text-fg-subtle">soldé</span>) },
        { key: "total", header: "Montant", width: "130px", align: "right", cell: (r) => <span className="font-medium">{formatAmount(r.total)}</span> },
      ]}
    />
  );
}

