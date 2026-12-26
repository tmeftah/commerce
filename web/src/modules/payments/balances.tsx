import { useNavigate, useParams, useSearchParams } from "react-router";
import { Scale } from "lucide-react";
import { AGING_BUCKETS, formatAmount } from "@app/shared";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { usePartyMenu } from "@/components/party-menu";
import { ListPage, useServerList } from "@/components/list-page";
import { Badge, EmptyState, Tabs } from "@/components/ui/misc";
import { KIND_SLUGS, kindFromSlug, viewPerms, type BalanceRow } from "./api";

type Totals = { balance: number; pending: number; overdue: number; aging: Record<string, number> };

const Amount = ({ v, strong, danger }: { v: number; strong?: boolean; danger?: boolean }) =>
  v ? <span className={cn("tnum", strong && "font-medium", danger && "text-danger", v < 0 && "text-fg-muted")}>{formatAmount(v)}</span> : <span className="text-fg-subtle">—</span>;

/** Who owes what: balance, effects not cashed yet, and overdue amounts by age. */
export function BalancesPage() {
  const { kind: slug } = useParams();
  const kind = kindFromSlug(slug);
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { can } = useAuth();
  const filter = params.get("filter") ?? "open";
  const list = useServerList<BalanceRow>(`/payments/balances/${kind}`, { filter }, 500, kind);
  const menu = usePartyMenu(kind ?? "customer");
  const totals = (list.query.data as { totals?: Totals } | undefined)?.totals;

  if (!kind) return <EmptyState title="Page introuvable" />;
  if (!viewPerms(kind).some(can)) return <EmptyState title="Accès refusé" />;
  const customer = kind === "customer";

  return (
    <ListPage
      key={kind}
      title={customer ? "Soldes clients" : "Soldes fournisseurs"}
      subtitle={customer ? "Ce que les clients nous doivent, effets en cours et retards" : "Ce que nous devons aux fournisseurs et nos retards"}
      list={list}
      rowKey={(r) => r.id}
      onOpen={(r) => navigate(`/payments/statement/${KIND_SLUGS[kind]}/${r.id}`)}
      menu={(r) => menu(r, `/payments/statement/${KIND_SLUGS[kind]}/${r.id}`)}
      searchPlaceholder={customer ? "Client, code, ville…" : "Fournisseur, code, ville…"}
      emptyIcon={<Scale size={18} />}
      emptyText={filter === "overdue" ? "Aucun retard de paiement" : "Aucun solde ouvert"}
      tabs={
        <Tabs
          value={filter}
          onChange={(f) => setParams(f === "open" ? {} : { filter: f }, { replace: true })}
          tabs={[
            { value: "open", label: "Soldes ouverts" },
            { value: "overdue", label: "En retard" },
            { value: "all", label: "Tous" },
          ]}
        />
      }
      footer={
        totals && list.rows.length > 0 && (
          <div className="flex h-10 items-center gap-6 border-t border-border bg-panel px-6 text-[12px] text-fg-muted">
            <span className="mr-auto text-fg-subtle">Entrée : relevé de compte</span>
            {customer && <span>Effets en cours : <span className="tnum text-fg">{formatAmount(totals.pending)}</span></span>}
            <span>Échu : <span className={cn("tnum", totals.overdue > 0 && "text-danger")}>{formatAmount(totals.overdue)}</span></span>
            <span>Solde total : <span className="tnum font-semibold text-fg">{formatAmount(totals.balance)}</span></span>
          </div>
        )
      }
      columns={[
        { key: "code", header: "Code", width: "90px", cell: (r) => <span className="font-mono text-[12px] text-fg-muted">{r.code}</span> },
        {
          key: "name", header: customer ? "Client" : "Fournisseur",
          cell: (r) => (
            <span className="flex items-center gap-2">
              <span className="font-medium">{r.name}</span>
              {customer && r.creditLimit != null && r.balance + r.pending > r.creditLimit && <Badge tone="danger">Plafond dépassé</Badge>}
              {r.unallocated > 0 && <Badge>Acompte {formatAmount(r.unallocated)}</Badge>}
            </span>
          ),
        },
        ...AGING_BUCKETS.map((b) => ({
          key: b.key, header: b.label, width: "104px", align: "right" as const,
          cell: (r: BalanceRow) => <Amount v={r.aging[b.key]} danger={b.key !== "current" && r.aging[b.key] > 0} />,
        })),
        ...(customer ? [{ key: "pending", header: "Effets en cours", width: "120px", align: "right" as const, cell: (r: BalanceRow) => <Amount v={r.pending} /> }] : []),
        { key: "balance", header: "Solde", width: "130px", align: "right" as const, cell: (r: BalanceRow) => <Amount v={r.balance} strong /> },
      ]}
    />
  );
}
