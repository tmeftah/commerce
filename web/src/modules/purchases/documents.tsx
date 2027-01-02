import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { ArrowLeft, FileText, Shuffle, Trash2 } from "lucide-react";
import { formatAmount, PURCHASE_FLOW, PURCHASE_LABELS, type DocumentStatus, type SettlementState, type PurchaseType } from "@app/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useSave } from "@/lib/form";
import { useBack } from "@/lib/history";
import { useHotkey } from "@/lib/hotkeys";
import { useListTags } from "@/lib/list-tags";
import { useSelection } from "@/lib/selection";
import { formatDate, todayISO } from "@/lib/utils";
import { selectionMenu, useDocumentMenu, useDraftRemoval } from "@/components/document-menu";
import { ListPage, SelectionCount, SelectionHint, useServerList } from "@/components/list-page";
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
  // one party's documents are opened from its card or statement: the way back leads there
  const back = useBack(`/purchases/t/${slug}`);
  const filter = useListTags({
    path: "/purchases/documents/tags",
    params: { type, status },
    kinds: ["supplier", "user", "date", "min", "max", ...(hasModule("payments") && type === "invoice" ? ["pay" as const] : [])],
    words: { min: "TTC", max: "TTC" },
  });
  const list = useServerList<Row>("/purchases/documents", { type, status, supplierId, tags: filter.param }, 50, type, `purchases.${type}`);
  const setStatus = (s: string) => {
    const next = new URLSearchParams(params);
    if (s) next.set("status", s);
    else next.delete("status");
    setParams(next, { replace: true });
  };
  const selection = useSelection(list, JSON.stringify([type, status, supplierId, filter.param]), 100);
  const selected = selection.rows;
  useHotkey("escape", () => (selected.length ? selection.clear() : back()), { enabled: !!supplierId });
  const documentMenu = useDocumentMenu("purchases");
  const drafts = useDraftRemoval("purchases", selection);

  const convert = useSave((t: PurchaseType) => api.post<PurchaseDocument>("/purchases/documents/convert", { type: t, sourceIds: selected.map((r) => r.id), date: todayISO() }), {
    invalidate: [["/purchases/documents"]],
    success: (d) => `${PURCHASE_LABELS[d.type].one} brouillon créé(e)`,
    onSuccess: (d) => navigate(`/purchases/${d.id}`),
  });

  if (!type) return <EmptyState title="Type de document inconnu" />;
  if (!can(purchasePerm(type, "view"))) return <EmptyState title="Accès refusé" />;

  const labels = PURCHASE_LABELS[type];
  const flow = PURCHASE_FLOW[type];
  const targets = flow.targets.filter((t) => can(purchasePerm(t, "edit")));
  const canDelete = can(purchasePerm(type, "edit"));
  const selectionOk = selected.length > 0 && selected.every((r) => r.status === "validated") && new Set(selected.map((r) => r.supplierId)).size === 1;
  const blocked = selectionOk ? undefined : "Documents validés d'un même fournisseur uniquement";

  return (
    <ListPage
      key={type}
      tableId={`purchases.${type}`}
      totalNote="hors annulés"
      filter={filter}
      rowTags={(r) => [
        { tag: `supplier:${r.supplierId}`, label: r.supplierName },
        ...(r.createdBy ? [{ tag: `user:${r.createdBy}`, label: r.createdByName ?? undefined }] : []),
        { tag: `date:${r.date.slice(0, 7)}` },
        ...(r.type === "invoice" && r.payment ? [{ tag: `pay:${r.payment.state}` }] : []),
      ]}
      title={supplierId ? (
        <span className="flex items-center gap-2.5">
          <button type="button" onClick={back} aria-label="Retour" className="rounded p-0.5 text-fg-subtle hover:bg-hover hover:text-fg" title="Retour (Esc)"><ArrowLeft size={16} /></button>
          {labels.many}
        </span>
      ) : labels.many}
      subtitle={supplierId ? <>Fournisseur : {list.rows[0]?.supplierName ?? "—"} · <Link className="hover:text-fg hover:underline" to={`/purchases/t/${slug}`}>Voir tous les fournisseurs</Link></> : undefined}
      list={list}
      rowKey={(r) => r.id}
      onOpen={(r) => navigate(`/purchases/${r.id}`)}
      onCreate={can(purchasePerm(type, "edit")) ? () => navigate(`/purchases/new/${slug}`) : undefined}
      createLabel={labels.create}
      searchPlaceholder="N°, fournisseur, réf. fournisseur…"
      emptyIcon={<FileText size={18} />}
      emptyText="Aucun document"
      selection={targets.length || canDelete ? selection : undefined}
      menu={(r) =>
        selected.length > 1 && selection.keys.has(r.id)
          ? selectionMenu("purchases", { count: selected.length, targets, blocked, convert: (t) => convert.mutate(t as PurchaseType), drafts: canDelete ? drafts : undefined, clear: selection.clear })
          : documentMenu({ ...r, partyId: r.supplierId })
      }
      actions={
        selected.length > 0 && (
          <div className="flex items-center gap-2">
            <SelectionCount selection={selection} />
            {canDelete && drafts.count > 0 && <Button icon={<Trash2 size={13} />} loading={drafts.pending} onClick={() => void drafts.run()}>{drafts.label}</Button>}
            {!(canDelete && drafts.only) && targets.map((t) => (
              <Button
                key={t}
                icon={<Shuffle size={13} />}
                disabled={!selectionOk}
                loading={convert.isPending}
                title={blocked}
                onClick={() => convert.mutate(t)}
              >
                {selected.length > 1 ? "Regrouper en" : "Transformer en"} {PURCHASE_LABELS[t].short.toLowerCase()}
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
        list.rows.length > 0 && (targets.length > 0 || canDelete) && (
          <SelectionHint>{[targets.length > 0 && "cochez-en plusieurs pour les regrouper", canDelete && "cochez des brouillons pour les supprimer"].filter(Boolean).join(" · ")}</SelectionHint>
        )
      }
      columns={[
        { key: "number", header: "N°", width: "120px", cell: (r) => (r.number ? <span className="whitespace-nowrap font-mono text-[12px] font-medium">{r.number}</span> : <span className="text-fg-subtle">Brouillon #{r.id}</span>) },
        { key: "date", header: "Date", width: "100px", cell: (r) => <span className="tnum text-fg-muted">{formatDate(r.date)}</span> },
        { key: "supplier", header: "Fournisseur", cell: (r) => <span className="font-medium">{r.supplierName}</span> },
        { key: "ref", header: "Réf. fournisseur", width: "130px", cell: (r) => <span className="font-mono text-[12px] text-fg-muted">{r.supplierReference}</span> },
        ...(flow.hasDueDate
          ? [{ key: "due", header: flow.dueDateLabel, width: "100px", cell: (r: Row) => <span className="tnum text-fg-muted">{r.dueDate ? formatDate(r.dueDate) : ""}</span> }]
          : []),
        { key: "net", header: "Total HT", width: "105px", align: "right" as const, cell: (r: Row) => <span className="text-fg-muted">{formatAmount(r.net)}</span> },
        { key: "total", header: "Total TTC", width: "110px", align: "right" as const, cell: (r: Row) => <span className={r.status === "cancelled" ? "text-fg-subtle line-through" : "font-medium"}>{formatAmount(r.total)}</span> },
        {
          key: "status", header: "Statut", width: "150px",
          cell: (r: Row) => <span className="flex flex-wrap items-center gap-x-2 gap-y-1"><StatusBadge status={r.status} />{r.closed ? <Badge>Soldée</Badge> : r.derivedCount > 0 && <Badge>{r.pendingLines > 0 ? "Partiel" : "Transformé"}</Badge>}<Slot name="documents.list.status" module="purchases" row={r} /></span>,
        },
        { key: "user", header: "Créé par", width: "108px", cell: (r: Row) => <CreatedBy name={r.createdByName} /> },
      ]}
    />
  );
}
