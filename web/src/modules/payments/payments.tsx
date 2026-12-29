import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { Wallet } from "lucide-react";
import { formatAmount, INSTRUMENT_METHODS, NORMAL_DIRECTION } from "@app/shared";
import { useAuth } from "@/lib/auth";
import { useListTags } from "@/lib/list-tags";
import { formatDate } from "@/lib/utils";
import { ListPage, useServerList } from "@/components/list-page";
import { Badge, CreatedBy, EmptyState, Tabs } from "@/components/ui/misc";
import { KIND_SLUGS, kindFromSlug, payPerm, viewPerms, type PaymentRow } from "./api";
import { usePaymentActions, usePaymentMenu } from "./payment-actions";
import { InstrumentBadge, MethodText } from "./components";

export function PaymentsPage() {
  const { kind: slug } = useParams();
  const kind = kindFromSlug(slug);
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { can } = useAuth();
  const tab = params.get("tab") ?? "";
  const partyId = params.get("partyId");
  const only = {
    partyKind: kind,
    status: tab === "cancelled" ? "cancelled" : undefined,
    unallocated: tab === "unallocated" ? "1" : undefined,
    direction: tab === "refunds" && kind ? (NORMAL_DIRECTION[kind] === "in" ? "out" : "in") : undefined,
  };
  const filter = useListTags({ path: "/payments/payments/tags", params: only, kinds: [kind ?? "customer", "user", "date", "min", "max", "method"], words: { user: "Saisi par" } });
  const filters = {
    ...only,
    partyId,
    tags: filter.param,
  };
  const list = useServerList<PaymentRow>("/payments/payments", filters, 50, kind);
  const actions = usePaymentActions();
  const menu = usePaymentMenu(actions);
  const setTab = (s: string) => {
    const next = new URLSearchParams(params);
    if (s) next.set("tab", s);
    else next.delete("tab");
    setParams(next, { replace: true });
  };

  if (!kind) return <EmptyState title="Page introuvable" />;
  if (!viewPerms(kind).some(can)) return <EmptyState title="Accès refusé" />;

  return (
    <>
    <ListPage
      key={kind}
      tableId={`payments.${kind}`}
      filtersId={`payments.${kind}`}
      totalNote="hors annulés"
      filter={filter}
      rowTags={(r) => [
        { tag: `${r.partyKind}:${r.partyId}`, label: r.partyName },
        ...(r.createdBy ? [{ tag: `user:${r.createdBy}`, label: r.createdByName ?? undefined }] : []),
        { tag: `method:${r.method}` },
        { tag: `date:${r.date.slice(0, 7)}` },
      ]}
      menu={menu}
      title={kind === "customer" ? "Encaissements" : "Décaissements"}
      subtitle={partyId ? <>{kind === "customer" ? "Client" : "Fournisseur"} : {list.rows[0]?.partyName ?? "—"} · <Link className="hover:text-fg hover:underline" to={`/payments/t/${KIND_SLUGS[kind]}`}>Voir tous les règlements</Link></> : undefined}
      list={list}
      rowKey={(r) => r.id}
      onOpen={(r) => navigate(`/payments/${r.id}`)}
      onCreate={can(payPerm(kind, "edit")) ? () => navigate(`/payments/new/${KIND_SLUGS[kind]}${partyId ? `?partyId=${partyId}` : ""}`) : undefined}
      createLabel={kind === "customer" ? "Nouvel encaissement" : "Nouveau règlement"}
      searchPlaceholder={`N°, ${kind === "customer" ? "client" : "fournisseur"}, n° de chèque, référence…`}
      emptyIcon={<Wallet size={18} />}
      emptyText="Aucun règlement"
      tabs={
        <Tabs
          value={tab}
          onChange={setTab}
          tabs={[
            { value: "", label: "Tous" },
            { value: "unallocated", label: "Acomptes non lettrés" },
            { value: "refunds", label: "Remboursements" },
            { value: "cancelled", label: "Annulés" },
          ]}
        />
      }
      columns={[
        { key: "number", header: "N°", width: "130px", cell: (r) => <span className="font-mono text-[12px] font-medium">{r.number}</span> },
        { key: "date", header: "Date", width: "100px", cell: (r) => <span className="tnum text-fg-muted">{formatDate(r.date)}</span> },
        {
          key: "party", header: kind === "customer" ? "Client" : "Fournisseur",
          cell: (r) => (
            <span className="flex items-center gap-2">
              <span className="font-medium">{r.partyName}</span>
              {r.direction !== NORMAL_DIRECTION[kind] && <Badge>Remboursement</Badge>}
            </span>
          ),
        },
        { key: "method", header: "Mode", width: "200px", cell: (r) => <span className="text-fg-muted"><MethodText method={r.method} number={r.instrumentNumber ?? r.reference} /></span> },
        {
          key: "state", header: "État", width: "150px",
          cell: (r) => r.status === "cancelled" ? <span className="text-[12px] text-fg-subtle">Annulé</span>
            : INSTRUMENT_METHODS.includes(r.method) ? <span className="flex items-center gap-2"><InstrumentBadge status={r.instrumentStatus} direction={r.direction} />{r.dueDate && <span className="text-[11px] tnum text-fg-subtle">{formatDate(r.dueDate)}</span>}</span>
            : null,
        },
        {
          key: "alloc", header: "Lettrage", width: "120px",
          cell: (r) => r.status === "cancelled" ? null : r.allocated >= r.amount + r.withholding ? <span className="text-[12px] text-fg-subtle">Lettré</span> : <Badge tone="warn">Acompte {formatAmount(r.amount + r.withholding - r.allocated)}</Badge>,
        },
        { key: "amount", header: "Montant", width: "130px", align: "right", cell: (r) => <span className={r.status === "cancelled" ? "text-fg-subtle line-through" : "font-medium"}>{formatAmount(tab !== "refunds" && r.direction !== NORMAL_DIRECTION[kind] ? -r.amount : r.amount)}</span> },
        { key: "user", header: "Saisi par", width: "108px", cell: (r) => <CreatedBy name={r.createdByName} /> },
      ]}
    />
    {actions.dialog}
    </>
  );
}
