import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { ArrowLeft, FileText, Shuffle, Trash2 } from "lucide-react";
import { DOCUMENT_FLOW, DOCUMENT_LABELS, formatAmount, STATUS_LABELS, type DocumentStatus, type SettlementState, type DocumentType } from "@app/shared";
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
import { Badge, CreatedBy, Dot, EmptyState, Tabs } from "@/components/ui/misc";
import { docPerm, typeFromSlug, type SalesDocument } from "./api";

interface Row {
  id: number;
  type: DocumentType;
  status: DocumentStatus;
  number: string | null;
  date: string;
  dueDate: string | null;
  reference: string | null;
  customerId: number;
  customerName: string;
  customerCode: string;
  net: number;
  tax: number;
  total: number;
  lineCount: number;
  derivedCount: number;
  closed: boolean;
  pendingLines: number;
  createdBy: number | null;
  createdByName: string | null;
  /** Added by the payments module. */
  payment?: { state: SettlementState };
}

export const statusTone = (s: DocumentStatus) => (s === "validated" ? "ok" : s === "draft" ? "warn" : "neutral") as "ok" | "warn" | "neutral";

export function StatusBadge({ status }: { status: DocumentStatus }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[12px] text-fg-muted">
      <Dot tone={statusTone(status)} />
      {STATUS_LABELS[status]}
    </span>
  );
}

export function DocumentsPage() {
  const { type: slug } = useParams();
  const type = typeFromSlug(slug);
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { can, hasModule } = useAuth();
  const status = params.get("status") ?? "";
  const customerId = params.get("customerId");
  // one party's documents are opened from its card or statement: the way back leads there
  const back = useBack(`/sales/t/${slug}`);
  const filter = useListTags({
    path: "/sales/documents/tags",
    params: { type, status },
    kinds: ["customer", "user", "date", "min", "max", ...(hasModule("payments") && type === "invoice" ? ["pay" as const] : [])],
    words: { min: "TTC", max: "TTC" },
  });
  const list = useServerList<Row>("/sales/documents", { type, status, customerId, tags: filter.param }, 50, type, `sales.${type}`);
  const setStatus = (s: string) => {
    const next = new URLSearchParams(params);
    if (s) next.set("status", s);
    else next.delete("status");
    setParams(next, { replace: true });
  };
  const selection = useSelection(list, JSON.stringify([type, status, customerId, filter.param]), 100);
  const selected = selection.rows;
  useHotkey("escape", () => (selected.length ? selection.clear() : back()), { enabled: !!customerId });
  const documentMenu = useDocumentMenu("sales");
  const drafts = useDraftRemoval("sales", selection);

  const convert = useSave((t: DocumentType) => api.post<SalesDocument>("/sales/documents/convert", { type: t, sourceIds: selected.map((r) => r.id), date: todayISO() }), {
    invalidate: [["/sales/documents"]],
    success: (d) => `${DOCUMENT_LABELS[d.type].one} brouillon créé`,
    onSuccess: (d) => navigate(`/sales/${d.id}`),
  });

  if (!type) return <EmptyState title="Type de document inconnu" />;
  if (!can(docPerm(type, "view"))) return <EmptyState title="Accès refusé" />;

  const labels = DOCUMENT_LABELS[type];
  const targets = DOCUMENT_FLOW[type].targets.filter((t) => can(docPerm(t, "edit")));
  const canDelete = can(docPerm(type, "edit"));
  const selectionOk = selected.length > 0 && selected.every((r) => r.status === "validated") && new Set(selected.map((r) => r.customerId)).size === 1;
  const blocked = selectionOk ? undefined : "Documents validés d'un même client uniquement";

  return (
    <ListPage
      key={type}
      tableId={`sales.${type}`}
      totalNote="hors annulés"
      filter={filter}
      rowTags={(r) => [
        { tag: `customer:${r.customerId}`, label: r.customerName },
        ...(r.createdBy ? [{ tag: `user:${r.createdBy}`, label: r.createdByName ?? undefined }] : []),
        { tag: `date:${r.date.slice(0, 7)}` },
        ...(r.type === "invoice" && r.payment ? [{ tag: `pay:${r.payment.state}` }] : []),
      ]}
      title={customerId ? (
        <span className="flex items-center gap-2.5">
          <button type="button" onClick={back} aria-label="Retour" className="rounded p-0.5 text-fg-subtle hover:bg-hover hover:text-fg" title="Retour (Esc)"><ArrowLeft size={16} /></button>
          {labels.many}
        </span>
      ) : labels.many}
      subtitle={customerId ? <>Client : {list.rows[0]?.customerName ?? "—"} · <Link className="hover:text-fg hover:underline" to={`/sales/t/${slug}`}>Voir tous les clients</Link></> : undefined}
      list={list}
      rowKey={(r) => r.id}
      onOpen={(r) => navigate(`/sales/${r.id}`)}
      onCreate={can(docPerm(type, "edit")) ? () => navigate(`/sales/new/${slug}`) : undefined}
      createLabel={labels.create}
      searchPlaceholder="N°, client, référence…"
      emptyIcon={<FileText size={18} />}
      emptyText="Aucun document"
      selection={targets.length || canDelete ? selection : undefined}
      menu={(r) =>
        selected.length > 1 && selection.keys.has(r.id)
          ? selectionMenu("sales", { count: selected.length, targets, blocked, convert: (t) => convert.mutate(t as DocumentType), drafts: canDelete ? drafts : undefined, clear: selection.clear })
          : documentMenu({ ...r, partyId: r.customerId })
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
                {selected.length > 1 ? "Regrouper en" : "Transformer en"} {DOCUMENT_LABELS[t].one.toLowerCase()}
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
        { key: "number", header: "N°", width: "140px", cell: (r) => (r.number ? <span className="whitespace-nowrap font-mono text-[12px] font-medium">{r.number}</span> : <span className="text-fg-subtle">Brouillon #{r.id}</span>) },
        { key: "date", header: "Date", width: "100px", cell: (r) => <span className="tnum text-fg-muted">{formatDate(r.date)}</span> },
        { key: "customer", header: "Client", cell: (r) => <span className="font-medium">{r.customerName}</span> },
        { key: "ref", header: "Réf. client", width: "140px", cell: (r) => <span className="text-fg-muted">{r.reference}</span> },
        { key: "net", header: "Total HT", width: "120px", align: "right", cell: (r) => <span className="text-fg-muted">{formatAmount(r.net)}</span> },
        { key: "total", header: "Total TTC", width: "130px", align: "right", cell: (r) => <span className={r.status === "cancelled" ? "text-fg-subtle line-through" : "font-medium"}>{formatAmount(r.total)}</span> },
        { key: "status", header: "Statut", width: "150px", cell: (r) => <span className="flex flex-wrap items-center gap-x-2 gap-y-1"><StatusBadge status={r.status} />{r.closed ? <Badge>Soldée</Badge> : r.derivedCount > 0 && <Badge>{r.pendingLines > 0 ? "Partiel" : "Transformé"}</Badge>}<Slot name="documents.list.status" module="sales" row={r} /></span> },
        { key: "user", header: "Créé par", width: "108px", cell: (r) => <CreatedBy name={r.createdByName} /> },
      ]}
    />
  );
}
