import { useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { FileText, Shuffle } from "lucide-react";
import { formatAmount, PURCHASE_FLOW, PURCHASE_LABELS, type DocumentStatus, type SettlementState, type PurchaseType } from "@app/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useSave } from "@/lib/form";
import { useListTags } from "@/lib/list-tags";
import { formatDate, todayISO } from "@/lib/utils";
import { selectionMenu, useDocumentMenu } from "@/components/document-menu";
import { ListPage, useServerList } from "@/components/list-page";
import { Button } from "@/components/ui/button";
import { Slot } from "@/modules/slots";
import { Badge, CreatedBy, EmptyState, Tabs } from "@/components/ui/misc";
import { StatusBadge } from "@/modules/sales/documents";
import { purchasePerm, purchaseTypeFromSlug, type PurchaseDocument } from "./api";

interface Row {
  id: number;
  type: PurchaseType;
  status: DocumentStatus;
  number: string | null;
  date: string;
  dueDate: string | null;
  supplierReference: string | null;
  supplierId: number;
  supplierName: string;
  supplierCode: string;
  net: number;
  tax: number;
  total: number;
  derivedCount: number;
  closed: boolean;
  pendingLines: number;
  createdBy: number | null;
  createdByName: string | null;
  /** Added by the payments module. */
  payment?: { state: SettlementState };
}

export function PurchasesPage() {
  const { type: slug } = useParams();
  const type = purchaseTypeFromSlug(slug);
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { can, hasModule } = useAuth();
  const status = params.get("status") ?? "";
  const supplierId = params.get("supplierId");
  const filter = useListTags({
    path: "/purchases/documents/tags",
    params: { type, status },
    kinds: ["supplier", "user", "date", "min", "max", ...(hasModule("payments") && type === "invoice" ? ["pay" as const] : [])],
    words: { min: "TTC", max: "TTC" },
  });
  const list = useServerList<Row>("/purchases/documents", { type, status, supplierId, tags: filter.param }, 50, type);
  const setStatus = (s: string) => {
    const next = new URLSearchParams(params);
    if (s) next.set("status", s);
    else next.delete("status");
    setParams(next, { replace: true });
  };
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const documentMenu = useDocumentMenu("purchases");
  useEffect(() => setSelected(new Set()), [type, status, filter.param]);

  const convert = useSave((t: PurchaseType) => api.post<PurchaseDocument>("/purchases/documents/convert", { type: t, sourceIds: [...selected], date: todayISO() }), {
    invalidate: [["/purchases/documents"]],
    success: (d) => `${PURCHASE_LABELS[d.type].one} brouillon créé(e)`,
    onSuccess: (d) => navigate(`/purchases/${d.id}`),
  });

  if (!type) return <EmptyState title="Type de document inconnu" />;
  if (!can(purchasePerm(type, "view"))) return <EmptyState title="Accès refusé" />;

  const labels = PURCHASE_LABELS[type];
  const flow = PURCHASE_FLOW[type];
  const targets = flow.targets.filter((t) => can(purchasePerm(t, "edit")));
  const selectedRows = list.rows.filter((r) => selected.has(r.id));
  const selectionOk = selectedRows.length > 0 && selectedRows.every((r) => r.status === "validated") && new Set(selectedRows.map((r) => r.supplierId)).size === 1;
  const blocked = selectionOk ? undefined : "Documents validés d'un même fournisseur uniquement";
  const toggle = (r: Row) => setSelected((s) => { const n = new Set(s); if (n.has(r.id)) n.delete(r.id); else n.add(r.id); return n; });

  return (
    <ListPage
      key={type}
      tableId={`purchases.${type}`}
      filtersId={`purchases.${type}`}
      totalNote="hors annulés"
      filter={filter}
      rowTags={(r) => [
        { tag: `supplier:${r.supplierId}`, label: r.supplierName },
        ...(r.createdBy ? [{ tag: `user:${r.createdBy}`, label: r.createdByName ?? undefined }] : []),
        { tag: `date:${r.date.slice(0, 7)}` },
        ...(r.type === "invoice" && r.payment ? [{ tag: `pay:${r.payment.state}` }] : []),
      ]}
      title={labels.many}
      subtitle={supplierId ? <>Fournisseur : {list.rows[0]?.supplierName ?? "—"} · <Link className="hover:text-fg hover:underline" to={`/purchases/t/${slug}`}>Voir tous les fournisseurs</Link></> : undefined}
      list={list}
      rowKey={(r) => r.id}
      onOpen={(r) => navigate(`/purchases/${r.id}`)}
      onCreate={can(purchasePerm(type, "edit")) ? () => navigate(`/purchases/new/${slug}`) : undefined}
      createLabel={labels.create}
      searchPlaceholder="N°, fournisseur, réf. fournisseur…"
      emptyIcon={<FileText size={18} />}
      emptyText="Aucun document"
      selected={targets.length ? selected : undefined}
      onToggleSelect={targets.length ? toggle : undefined}
      menu={(r) =>
        selected.size > 1 && selected.has(r.id)
          ? selectionMenu("purchases", { count: selected.size, targets, blocked, convert: (t) => convert.mutate(t as PurchaseType), clear: () => setSelected(new Set()) })
          : documentMenu({ ...r, partyId: r.supplierId })
      }
      actions={
        selected.size > 0 && (
          <div className="flex items-center gap-2">
            <span className="text-[12px] text-fg-muted">{selected.size} sélectionné(s)</span>
            {targets.map((t) => (
              <Button
                key={t}
                icon={<Shuffle size={13} />}
                disabled={!selectionOk}
                loading={convert.isPending}
                title={blocked}
                onClick={() => convert.mutate(t)}
              >
                {selected.size > 1 ? "Regrouper en" : "Transformer en"} {PURCHASE_LABELS[t].short.toLowerCase()}
              </Button>
            ))}
          </div>
        )
      }
      tabs={
        <Tabs
          value={status}
          onChange={setStatus}
          tabs={[
            { value: "", label: "Tous" },
            { value: "draft", label: "Brouillons" },
            { value: "validated", label: "Validés" },
            { value: "cancelled", label: "Annulés" },
          ]}
        />
      }
      footer={
        list.rows.length > 0 && targets.length > 0 && (
          <div className="flex h-9 items-center border-t border-border bg-panel px-6 text-[12px] text-fg-subtle">x pour sélectionner · sélection multiple pour regrouper</div>
        )
      }
      columns={[
        { key: "number", header: "N°", width: "140px", cell: (r) => (r.number ? <span className="whitespace-nowrap font-mono text-[12px] font-medium">{r.number}</span> : <span className="text-fg-subtle">Brouillon #{r.id}</span>) },
        { key: "date", header: "Date", width: "100px", cell: (r) => <span className="tnum text-fg-muted">{formatDate(r.date)}</span> },
        { key: "supplier", header: "Fournisseur", cell: (r) => <span className="font-medium">{r.supplierName}</span> },
        { key: "ref", header: flow.supplierRefLabel, width: "160px", cell: (r) => <span className="font-mono text-[12px] text-fg-muted">{r.supplierReference}</span> },
        ...(flow.hasDueDate
          ? [{ key: "due", header: flow.dueDateLabel, width: "120px", cell: (r: Row) => <span className="tnum text-fg-muted">{r.dueDate ? formatDate(r.dueDate) : ""}</span> }]
          : []),
        { key: "net", header: "Total HT", width: "120px", align: "right" as const, cell: (r: Row) => <span className="text-fg-muted">{formatAmount(r.net)}</span> },
        { key: "total", header: "Total TTC", width: "130px", align: "right" as const, cell: (r: Row) => <span className={r.status === "cancelled" ? "text-fg-subtle line-through" : "font-medium"}>{formatAmount(r.total)}</span> },
        {
          key: "status", header: "Statut", width: "150px",
          cell: (r: Row) => <span className="flex items-center gap-2"><StatusBadge status={r.status} />{r.closed ? <Badge>Soldée</Badge> : r.derivedCount > 0 && <Badge>{r.pendingLines > 0 ? "Partiel" : "Transformé"}</Badge>}<Slot name="documents.list.status" module="purchases" row={r} /></span>,
        },
        { key: "user", header: "Créé par", width: "108px", cell: (r: Row) => <CreatedBy name={r.createdByName} /> },
      ]}
    />
  );
}
