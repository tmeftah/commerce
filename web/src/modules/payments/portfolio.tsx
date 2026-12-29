import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { FileStack, Hash, Landmark, Printer, RotateCcw, ShieldCheck, XCircle } from "lucide-react";
import { formatAmount } from "@app/shared";
import { useAuth } from "@/lib/auth";
import { copyText } from "@/lib/clipboard";
import { useListTags } from "@/lib/list-tags";
import { cn, formatDate, todayISO } from "@/lib/utils";
import { ListPage, useServerList } from "@/components/list-page";
import { Button } from "@/components/ui/button";
import { CreatedBy, EmptyState, Tabs } from "@/components/ui/misc";
import { viewPerms, type PaymentRow } from "./api";
import { effectsMenu, usePaymentActions, usePaymentMenu, type BulkAction } from "./payment-actions";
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
      onChange={(t) => {
        const next = new URLSearchParams(params); // the filter tags stay
        next.set("tab", t);
        setParams(next, { replace: true });
      }}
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
  const filter = useListTags({
    path: "/payments/payments/tags",
    params: filters,
    kinds: [...(viewPerms("customer").some(can) ? ["customer" as const] : []), ...(viewPerms("supplier").some(can) ? ["supplier" as const] : []), "user", "date", "min", "max", "method"],
    words: { user: "Saisi par", date: "Échéance", method: "Effet" },
    due: true,
  });
  const list = useServerList<PaymentRow>("/payments/payments", { ...filters, tags: filter.param }, 100);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  useEffect(() => setSelected(new Set()), [list.rows.length, filter.param]);
  const manage = can("payments.instruments.manage");
  const rows = list.rows.filter((r) => selected.has(r.id));
  const sum = rows.reduce((s, r) => s + r.amount, 0);
  const today = todayISO();

  const clear = () => setSelected(new Set());
  const actions = usePaymentActions(clear);
  const menu = usePaymentMenu(actions);
  // of the ticked effects, which are all in the state of this tab
  const bulk: BulkAction[] = [
    ...(tab === "receivable" ? [{ id: "deposit", label: "Remettre en banque", icon: Landmark, run: () => actions.deposit(rows) }] : []),
    ...(tab === "receivable" || tab === "deposited" || tab === "payable" ? [{ id: "paid", label: tab === "payable" ? "Débités" : "Encaissés", icon: ShieldCheck, run: () => actions.paid(rows) }] : []),
    ...(tab !== "rejected" ? [{ id: "reject", label: "Impayés", icon: XCircle, quiet: true, danger: true, run: () => void actions.reject(rows) }] : []),
    ...(tab === "deposited" || tab === "rejected" ? [{ id: "pending", label: tab === "rejected" ? "Représenter" : "Retirer du bordereau", icon: RotateCcw, quiet: true, run: () => actions.pending(rows) }] : []),
  ];

  return (
    <>
      <ListPage
        title="Effets — chèques et traites"
        tableId="payments.effects"
        filtersId="payments.effects"
        filter={filter}
        rowTags={(r) => [
        { tag: `${r.partyKind}:${r.partyId}`, label: r.partyName },
        ...(r.createdBy ? [{ tag: `user:${r.createdBy}`, label: r.createdByName ?? undefined }] : []),
        { tag: `method:${r.method}` },
        ...(r.dueDate ? [{ tag: `date:${r.dueDate.slice(0, 7)}` }] : []),
      ]}
        list={list}
        tabs={tabs}
        rowKey={(r) => r.id}
        onOpen={(r) => navigate(`/payments/${r.id}`)}
        menu={(r) => (selected.size > 1 && selected.has(r.id) ? effectsMenu(selected.size, bulk, clear) : menu(r))}
        searchPlaceholder="N° de chèque, tiers, banque…"
        emptyIcon={<FileStack size={18} />}
        emptyText="Aucun effet"
        selected={manage ? selected : undefined}
        onToggleSelect={manage ? (r) => setSelected((s) => { const n = new Set(s); if (n.has(r.id)) n.delete(r.id); else n.add(r.id); return n; }) : undefined}
        actions={
          selected.size > 0 && (
            <div className="flex items-center gap-2">
              <span className="text-[12px] text-fg-muted">{selected.size} effet(s) · <span className="tnum font-medium text-fg">{formatAmount(sum)}</span></span>
              {bulk.map(({ id, label, icon: Icon, quiet, run }) => (
                <Button key={id} variant={quiet ? "ghost" : undefined} icon={<Icon size={13} />} loading={id === "paid" && actions.busy} onClick={run}>{label}</Button>
              ))}
            </div>
          )
        }
        footer={
          list.rows.length > 0 && manage && (
            <div className="flex h-9 items-center border-t border-border bg-panel px-6 text-[12px] text-fg-subtle">x pour sélectionner · classés par échéance</div>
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
          { key: "user", header: "Saisi par", width: "108px", cell: (r) => <CreatedBy name={r.createdByName} /> },
        ]}
      />
      {actions.dialog}
    </>
  );
}

function DepositsList({ tabs }: { tabs: React.ReactNode }) {
  const list = useServerList<DepositRow>("/payments/deposits");
  return (
    <ListPage
      title="Effets — chèques et traites"
      tableId="payments.deposits"
      list={list}
      tabs={tabs}
      rowKey={(r) => r.id}
      onOpen={(r) => window.open(`/payments/deposits/${r.id}/print`, "_blank")}
      menu={(r) => ({
        groups: [
          [{ id: "open", label: "Ouvrir le bordereau", icon: Printer, shortcut: "enter", run: () => void window.open(`/payments/deposits/${r.id}/print`, "_blank") }],
          [{ id: "copy", label: "Copier le numéro", icon: Hash, run: () => void copyText(r.number) }],
        ],
      })}
      searchPlaceholder="N° de bordereau, banque…"
      emptyIcon={<Landmark size={18} />}
      emptyText="Aucun bordereau de remise"
      columns={[
        { key: "number", header: "Bordereau", width: "140px", cell: (r) => <span className="font-mono text-[12px] font-medium">{r.number}</span> },
        { key: "date", header: "Date", width: "110px", cell: (r) => <span className="tnum text-fg-muted">{formatDate(r.date)}</span> },
        { key: "bank", header: "Banque", cell: (r) => r.bank },
        { key: "count", header: "Effets", width: "90px", align: "right", formatSum: String, cell: (r) => <span className="tnum text-fg-muted">{r.count}</span> },
        { key: "pending", header: "En attente", width: "110px", align: "right", formatSum: String, cell: (r) => (r.pending ? <span className="tnum">{r.pending}</span> : <span className="text-[12px] text-fg-subtle">soldé</span>) },
        { key: "total", header: "Montant", width: "130px", align: "right", cell: (r) => <span className="font-medium">{formatAmount(r.total)}</span> },
      ]}
    />
  );
}

