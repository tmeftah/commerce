import { useMemo, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import { ArrowLeft, Link2, Pencil, Plus, Trash2, Unlink } from "lucide-react";
import { ACCOUNT_CLASSES, formatAmount, normalizeSearch } from "@app/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useForm, useSave } from "@/lib/form";
import { useBack } from "@/lib/history";
import { useHotkey } from "@/lib/hotkeys";
import { formatDate } from "@/lib/utils";
import { DataTable, type Column } from "@/components/data-table";
import { LoadError, loadFailed } from "@/components/load-error";
import { Button } from "@/components/ui/button";
import { Dialog, useConfirm } from "@/components/ui/dialog";
import { Checkbox, Field, Input } from "@/components/ui/input";
import { Badge, EmptyState, PageHeader, Tabs } from "@/components/ui/misc";
import { LEDGER, REFRESH, RIGHTS, useAccountLedger, useAccounts, useBalance, type Account, type LedgerLine, type TrialRow } from "./api";
import { EntryDialog } from "./entry";
import { VatByRate } from "./vat";
import { AccountCode, accountUrl, ExportButtons, Money, PeriodPicker, Started, usePeriod } from "./ui";

const D = (n: number) => Math.max(0, n);
const money = <T,>(key: string, header: string, of: (r: T) => number, width = "124px"): Column<T> => ({ key, header, width, align: "right", sum: of, cell: (r) => <Money value={of(r)} /> });
type Tab = "balance" | "parties" | "vat" | "chart";

export const AccountsPage = () => <Started title="Comptes">{(s) => <Accounts start={s.startedOn} />}</Started>;

function Accounts({ start }: { start: string }) {
  const [params, setParams] = useSearchParams();
  const tab = (["balance", "parties", "vat", "chart"] as const).find((t) => t === params.get("tab")) ?? "balance";
  const period = usePeriod();
  const [q, setQ] = useState("");
  const [adding, setAdding] = useState(false);
  const { can } = useAuth();
  const setTab = (t: Tab) => { const next = new URLSearchParams(params); next.set("tab", t); setParams(next, { replace: true }); };
  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Comptes" subtitle="La balance : ce que contient chaque compte. Ouvrez-en un pour voir son détail (grand livre)."
        actions={tab === "chart" ? can(RIGHTS.accounts) && <Button variant="primary" icon={<Plus size={14} />} onClick={() => setAdding(true)}>Nouveau compte</Button> : <><PeriodPicker period={period} start={start} /><ExportButtons from={period.from} to={period.to} /></>}>
        <div className="flex items-center justify-between pr-6">
          <Tabs<Tab> value={tab} onChange={setTab} tabs={[{ value: "balance", label: "Balance" }, { value: "parties", label: "Clients et fournisseurs" }, { value: "vat", label: "TVA" }, { value: "chart", label: "Plan comptable" }]} />
          {tab !== "vat" && <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="N° ou nom…" aria-label="Chercher un compte" className="mb-1.5 h-7 w-[220px]" />}
        </div>
      </PageHeader>
      <div className="min-h-0 flex-1 overflow-auto">{tab === "chart" ? <Chart q={q} /> : tab === "vat" ? <VatByRate from={period.from} to={period.to} /> : <Balance key={tab} parties={tab === "parties"} q={q} from={period.from} to={period.to} />}</div>
      {adding && <AccountDialog onClose={() => setAdding(false)} />}
    </div>
  );
}

const matches = (q: string, text: string) => { const hay = normalizeSearch(text); return normalizeSearch(q).split(" ").filter(Boolean).every((w) => hay.includes(w)); };

function Balance({ parties, q, from, to }: { parties: boolean; q: string; from: string; to: string }) {
  const navigate = useNavigate();
  const query = useBalance(from, to, parties);
  const rows = (query.data?.items ?? []).filter((r) => (!parties || r.partyId) && matches(q, `${r.account} ${r.label} ${r.partyName ?? ""}`));
  const columns: Column<TrialRow>[] = [
    { key: "account", header: "Compte", width: "90px", cell: (r) => <AccountCode code={r.account} link={false} /> },
    { key: "label", header: parties ? "Client ou fournisseur" : "Intitulé", cell: (r) => <span className="font-medium">{r.partyName ?? r.label}</span> },
    money("openDebit", "Départ débit", (r) => D(r.opening)), money("openCredit", "Départ crédit", (r) => D(-r.opening)),
    money("debit", "Débit", (r) => r.debit), money("credit", "Crédit", (r) => r.credit),
    money("closeDebit", "Solde débiteur", (r) => D(r.closing)), money("closeCredit", "Solde créditeur", (r) => D(-r.closing)),
  ];
  return <DataTable dense tableId={parties ? "ledger.balance.parties" : "ledger.balance"} rows={rows} columns={columns} rowKey={(r) => `${r.account}|${r.partyKind}|${r.partyId}`} loading={query.isLoading}
    onOpen={(r) => navigate(`${accountUrl(r.account)}?from=${from}&to=${to}${r.partyId ? `&partyKind=${r.partyKind}&partyId=${r.partyId}` : ""}`)}
    empty={loadFailed(query) ? <LoadError query={query} /> : <EmptyState title={q ? "Aucun compte de ce nom" : "Aucun mouvement sur cette période"} />} />;
}

function Chart({ q }: { q: string }) {
  const navigate = useNavigate();
  const { can } = useAuth();
  const query = useAccounts();
  const [renaming, setRenaming] = useState<Account | null>(null);
  const rows = (query.data ?? []).filter((a) => a.code.length > 1 && matches(q, `${a.code} ${a.label}`));
  const columns: Column<Account>[] = [
    { key: "code", header: "Compte", width: "100px", cell: (a) => <span style={{ paddingLeft: Math.max(0, a.code.length - 2) * 6 }}><AccountCode code={a.code} link={false} /></span> },
    { key: "label", header: "Intitulé", cell: (a) => <span className="flex items-center gap-2"><span className={a.code.length === 2 ? "font-semibold" : undefined}>{a.label}</span>{a.isCustom && <Badge>Ajouté</Badge>}</span> },
    { key: "class", header: "Classe", width: "270px", cell: (a) => <span className="text-fg-muted">{a.code[0]} · {ACCOUNT_CLASSES[a.code[0]]}</span> },
    { key: "used", header: "Utilisé", width: "80px", cell: (a) => (a.used ? "Oui" : <span className="text-fg-subtle">—</span>) },
    ...(can(RIGHTS.accounts) ? [{ key: "edit", header: "", label: "Modifier", width: "56px", cell: (a: Account) => <Button size="icon" variant="ghost" className="size-7" aria-label={`Modifier le compte ${a.code}`} title="Modifier" onClick={(e) => { e.stopPropagation(); setRenaming(a); }}><Pencil size={13} /></Button> }] : []),
  ];
  return (
    <>
      <DataTable dense tableId="ledger.chart" rows={rows} columns={columns} rowKey={(a) => a.code} loading={query.isLoading} onOpen={(a) => navigate(accountUrl(a.code))} empty={loadFailed(query) ? <LoadError query={query} /> : <EmptyState title="Aucun compte de ce nom" />} />
      {renaming && <AccountDialog account={renaming} onClose={() => setRenaming(null)} />}
    </>
  );
}

function AccountDialog({ account, onClose }: { account?: Account; onClose: () => void }) {
  const confirm = useConfirm();
  const accounts = useAccounts().data;
  const f = useForm({ code: account?.code ?? "", label: account?.label ?? "" });
  const { code, label } = f.values;
  const done = { form: f, invalidate: REFRESH, onSuccess: onClose };
  const save = useSave(() => (account ? api.put(`${LEDGER}/accounts/${account.code}`, { label }) : api.post(`${LEDGER}/accounts`, { code, label })), { ...done, success: "Compte enregistré" });
  const remove = useSave(() => api.del(`${LEDGER}/accounts/${account!.code}`), { ...done, success: "Compte supprimé" });
  const parent = !account && [...(accounts ?? [])].reverse().find((a) => a.code.length > 1 && a.code !== code && code.startsWith(a.code));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={account ? `Compte ${account.code}` : "Nouveau compte"} onSubmit={() => save.mutate(undefined)} className="w-[min(460px,calc(100vw-32px))]"
      footer={
        <>
          {account?.isCustom && <Button variant="danger" className="mr-auto" icon={<Trash2 size={14} />} onClick={async () => { if (await confirm({ title: `Supprimer le compte ${account.code} ?`, danger: true, confirmLabel: "Supprimer" })) remove.mutate(undefined); }}>Supprimer</Button>}
          <Button variant="ghost" onClick={onClose} shortcut="escape">Annuler</Button><Button variant="primary" type="submit" loading={save.isPending}>Enregistrer</Button>
        </>
      }>
      <div className="flex flex-col gap-3">
        {!account && <Field label="Numéro" error={f.errors.code} required hint={parent ? `Fera partie de ${parent.code} · ${parent.label}` : "Commencez par le numéro du compte à détailler : 613 → 6131."}><Input autoFocus value={code} inputMode="numeric" className="font-mono" onChange={(e) => f.set("code", e.target.value.replace(/\s/g, ""))} /></Field>}
        <Field label="Intitulé" error={f.errors.label} required><Input autoFocus={!!account} value={label} onChange={(e) => f.set("label", e.target.value)} /></Field>
      </div>
    </Dialog>
  );
}

/* ───────────────────────────── grand livre ───────────────────────────── */

export const AccountPage = () => <Started title="Grand livre">{(s) => <AccountDetail start={s.startedOn} />}</Started>;

function AccountDetail({ start }: { start: string }) {
  const { code = "" } = useParams();
  const [params] = useSearchParams();
  const { can } = useAuth();
  const back = useBack("/ledger/accounts");
  const period = usePeriod();
  const q = useAccountLedger(code, period.from, period.to, params.get("partyKind"), params.get("partyId"));
  const d = q.data;
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [entry, setEntry] = useState<number | null>(null);
  const [picked, setPicked] = useState<Set<string | number>>(new Set());
  const rows = useMemo(() => (d?.lines ?? []).filter((l) => !onlyOpen || !l.letter), [d, onlyOpen]);
  const unlettered = rows.reduce((n, l) => n + l.debit - l.credit, 0);
  const chosen = (d?.lines ?? []).filter((l) => picked.has(l.id));
  const gap = chosen.reduce((n, l) => n + l.debit - l.credit, 0);
  const clear = () => setPicked(new Set());
  useHotkey("escape", () => (picked.size ? clear() : back()));
  const letter = useSave(() => api.post<{ letter: string }>(`${LEDGER}/letter`, { lineIds: chosen.map((l) => l.id) }), { once: true, invalidate: REFRESH, success: "Lignes lettrées", onSuccess: clear });
  const unletter = useSave(() => api.post(`${LEDGER}/unletter/${chosen[0].id}`), { once: true, invalidate: REFRESH, success: "Lettrage retiré", onSuccess: clear });
  // a third party's account, or one in waiting: where a debit answers a credit
  const letters = /^[45]/.test(code);
  const columns: Column<LedgerLine>[] = [
    { key: "date", header: "Date", width: "88px", cell: (l) => <span className="tnum text-fg-muted">{formatDate(l.date)}</span> },
    { key: "journal", header: "Jal", label: "Journal", width: "52px", cell: (l) => <span className="font-mono text-[12px] text-fg-muted">{l.journal}</span> },
    { key: "piece", header: "Pièce", width: "116px", cell: (l) => <span className="block max-w-[116px] truncate font-mono text-[12px]" title={l.piece ?? undefined}>{l.piece ?? "—"}</span> },
    { key: "label", header: "Libellé", cell: (l) => <span className="block min-w-[180px]">{l.label}{l.partyName && !d?.partyName && !l.label.includes(l.partyName) && <span className="text-fg-subtle"> · {l.partyName}</span>}</span> },
    { key: "counterpart", header: "Contrepartie", width: "108px", cell: (l) => <span title={(l.counterpart ?? "").split(",").join(" ")} className="block max-w-[108px] truncate font-mono text-[12px] text-fg-muted">{(l.counterpart ?? "").split(",").join(" ")}</span> },
    ...(letters ? [{ key: "letter", header: "Lettre", width: "60px", cell: (l: LedgerLine) => <span className="font-mono text-[12px] text-fg-muted">{l.letter ?? ""}</span> }] : []),
    money("debit", "Débit", (l) => l.debit, "112px"), money("credit", "Crédit", (l) => l.credit, "112px"),
    // running balance: it means nothing once lines are hidden
    ...(onlyOpen ? [] : [{ key: "balance", header: "Solde", width: "112px", align: "right" as const, cell: (l: LedgerLine) => formatAmount(l.balance) }]),
  ];
  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title={<span className="flex items-center gap-2"><button type="button" onClick={back} aria-label="Retour" className="rounded p-0.5 text-fg-subtle hover:bg-hover hover:text-fg" title="Retour (Esc)"><ArrowLeft size={16} /></button><span className="font-mono">{code}</span> {d?.partyName ?? d?.account.label}</span>}
        subtitle={d?.partyName ? d.account.label : undefined} actions={<PeriodPicker period={period} start={start} />}>
        {d && (
          <div className="flex min-h-10 items-center gap-6 border-t border-border px-6 text-[12.5px]">
            <span><span className="text-fg-muted">Solde de départ </span><span className="tnum">{formatAmount(Math.abs(d.opening))}</span> <span className="text-fg-subtle">{d.opening > 0 ? "débiteur" : d.opening < 0 ? "créditeur" : ""}</span></span>
            <span><span className="text-fg-muted">Solde final </span><span className="font-semibold tnum">{formatAmount(Math.abs(d.closing))}</span> <span className="text-fg-subtle">{d.closing > 0 ? "débiteur" : d.closing < 0 ? "créditeur" : ""}</span></span>
            {onlyOpen && <span><span className="text-fg-muted">Lignes non lettrées </span><span className="font-semibold tnum">{formatAmount(Math.abs(unlettered))}</span> <span className="text-fg-subtle">{unlettered > 0 ? "débiteur" : unlettered < 0 ? "créditeur" : ""}</span></span>}
            {letters && <Checkbox checked={onlyOpen} onChange={setOnlyOpen} label="Seulement les lignes non lettrées" />}
            {chosen.length > 0 && can(RIGHTS.edit) && (
              <span className="ml-auto flex items-center gap-2">
                <span className="text-fg-muted">{chosen.length} ligne{chosen.length > 1 ? "s" : ""}{gap ? `, écart ${formatAmount(gap)}` : ", débit = crédit"}</span>
                {chosen.length === 1 && chosen[0].letter ? <Button size="sm" icon={<Unlink size={13} />} loading={unletter.isPending} onClick={() => unletter.mutate(undefined)}>Délettrer</Button>
                  : <Button size="sm" variant="primary" icon={<Link2 size={13} />} disabled={!!gap || chosen.length < 2} loading={letter.isPending} onClick={() => letter.mutate(undefined)}>Lettrer</Button>}
              </span>
            )}
          </div>
        )}
      </PageHeader>
      <div className="min-h-0 flex-1 overflow-auto">
        <DataTable dense tableId="ledger.account" rows={rows} columns={columns} rowKey={(l) => l.id} loading={q.isLoading} onOpen={(l) => setEntry(l.entryId)}
          {...(letters && can(RIGHTS.edit) && { selected: picked, onSelect: (list: LedgerLine[], on: boolean) => setPicked((s) => { const n = new Set(s); for (const l of list) on ? n.add(l.id) : n.delete(l.id); return n; }) })}
          empty={loadFailed(q) ? <LoadError query={q} notFound="Compte introuvable" /> : <EmptyState title="Aucun mouvement sur cette période" />} />
      </div>
      {entry && <EntryDialog id={entry} onClose={() => setEntry(null)} />}
    </div>
  );
}
