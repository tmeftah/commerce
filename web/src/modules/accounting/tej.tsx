import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { ChevronLeft, ChevronRight, Download, FileCheck2, Trash2, TriangleAlert } from "lucide-react";
import { formatAmount, formatRate, periodLabel, shiftPeriod, tejOperation } from "@app/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { download } from "@/lib/csv";
import { useSave } from "@/lib/form";
import { useHotkey } from "@/lib/hotkeys";
import { useMayOpen } from "@/lib/may-open";
import { cn, formatDate, formatDateTime, todayISO } from "@/lib/utils";
import { DataTable, type Column } from "@/components/data-table";
import { LoadError, loadFailed } from "@/components/load-error";
import { Button } from "@/components/ui/button";
import { Dialog, useConfirm } from "@/components/ui/dialog";
import { DateInput } from "@/components/ui/date-input";
import { Field, Input } from "@/components/ui/input";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui/misc";
import { SupplierFiscalDialog } from "./supplier-fiscal";
import { capital, TEJ, useTejMonth, type TejFile, type TejMonth, type TejRow } from "./api";

const STATES: Record<TejRow["state"], { label: string; tone: "neutral" | "ok" | "warn" | "danger" }> = {
  incomplete: { label: "Incomplet", tone: "danger" },
  new: { label: "À envoyer", tone: "neutral" },
  changed: { label: "À corriger", tone: "warn" },
  prepared: { label: "Dans le fichier", tone: "neutral" },
  declared: { label: "Déclaré", tone: "ok" },
};
const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;
const summary = (c: { add: number; modify: number; cancel: number }) =>
  [c.add && plural(c.add, "ajouté", "ajoutés"), c.modify && plural(c.modify, "corrigé", "corrigés"), c.cancel && plural(c.cancel, "annulé", "annulés")].filter(Boolean).join(", ");

/** Withholding certificates of a month, and the files that carry them to TEJ. */
export function TejPage() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const { can } = useAuth();
  const thisMonth = todayISO().slice(0, 7);
  const asked = params.get("period") ?? "";
  // last month by default: the one that is due
  const period = /^20\d{2}-(0[1-9]|1[0-2])$/.test(asked) && asked <= thisMonth ? asked : shiftPeriod(thisMonth, -1);
  const go = (n: number) => setParams({ period: shiftPeriod(period, n) }, { replace: true });
  const q = useTejMonth(period);
  const d = q.data;
  const [active, setActive] = useState(0);
  const [accepting, setAccepting] = useState<TejFile | null>(null);
  const editable = can("accounting.tej.file");
  const mayOpen = useMayOpen();
  const [fixing, setFixing] = useState<number | null>(null);

  const fetchFile = async (id: number) => {
    const f = await api.get<{ name: string; content: string }>(`${TEJ}/files/${id}`);
    download(f.name, f.content, "application/xml");
  };
  const get = useSave((id: number) => fetchFile(id));
  const prepare = useSave((version: string) => api.post<TejMonth>(`${TEJ}/${period}/prepare`, { version }), {
    once: true, invalidate: [[TEJ]], onStale: () => void q.refetch(), success: "Fichier préparé",
    onSuccess: (m) => get.mutate(m.files[0].id),
  });
  const discard = useSave((id: number) => api.post(`${TEJ}/files/${id}/discard`, {}), { invalidate: [[TEJ]], success: "Fichier retiré" });

  const incomplete = d?.rows.filter((r) => r.state === "incomplete").length ?? 0;
  const running = period === thisMonth;
  const mayPrepare = editable && !!d?.next && !d.pending && !d.declarantIssue;
  const askPrepare = async () => {
    const next = d!.next!;
    const notes = [
      incomplete > 0 && `${plural(incomplete, "certificat incomplet reste", "certificats incomplets restent")} hors du fichier. Une fois complétés, ils partiront dans un fichier rectificatif.`,
      running && "Le mois n'est pas terminé : les paiements à venir demanderont un fichier rectificatif.",
    ].filter(Boolean);
    if (notes.length) {
      const ok = await confirm({ title: "Préparer le fichier maintenant ?", message: <>{notes.map((n) => <p key={String(n)} className="mb-2 last:mb-0">{n}</p>)}</>, confirmLabel: "Préparer" });
      if (ok === false) return;
    }
    prepare.mutate(next.version);
  };
  const askDiscard = async (f: TejFile) => {
    const ok = await confirm(f.status === "accepted"
      ? { title: "Retirer un fichier déposé ?", danger: true, confirmLabel: "Retirer", message: "À faire seulement si TEJ ne l'a pas accepté. L'application considérera que ces certificats n'ont jamais été envoyés." }
      : { title: "Retirer ce fichier ?", confirmLabel: "Retirer", message: "À faire si TEJ l'a refusé ou s'il n'a pas été envoyé. Vous pourrez en préparer un autre." });
    if (ok !== false) discard.mutate(f.id);
  };

  useHotkey("pageup", () => go(-1));
  useHotkey("pagedown", () => go(1), { enabled: period < thisMonth });
  useHotkey("mod+enter", () => void askPrepare(), { enabled: mayPrepare && !accepting && !fixing });

  const cols: Column<TejRow>[] = [
    { key: "date", header: "Date", width: "92px", cell: (r) => <span className="tnum text-fg-muted">{formatDate(r.date)}</span> },
    { key: "number", header: "Certificat", width: "116px", cell: (r) => <span className="font-mono text-[12px]">{r.number}</span> },
    { key: "party", header: "Bénéficiaire", cell: (r) => (
      <div className="py-1.5 leading-tight">
        <div className="font-medium">{r.partyName}</div>
        <div className="font-mono text-[11px] text-fg-subtle">{r.matriculeFiscal ?? "sans matricule fiscal"}</div>
        {r.issues.map((i) => {
          const url = i.fix === "payment" ? `/payments/${r.paymentId}` : `/suppliers/${r.partyId}`;
          const link = "text-left underline decoration-current/40 underline-offset-2 hover:decoration-current";
          return (
            <div key={i.message} className={cn("mt-1 flex items-start gap-1.5 text-[11.5px]", i.level === "block" ? "text-danger" : "text-warn")}>
              <TriangleAlert size={12} className="mt-px shrink-0" />
              {i.fix === "supplier" && can("accounting.suppliers.fiscal")
                ? <button type="button" className={link} onClick={(e) => { e.stopPropagation(); setFixing(r.partyId); }}>{i.message}</button>
                : mayOpen(url) ? <Link to={url} onClick={(e) => e.stopPropagation()} className={link}>{i.message}</Link> : i.message}
            </div>
          );
        })}
      </div>
    ) },
    { key: "nature", header: "Nature", width: "220px", cell: (r) => <span className="text-[12px] text-fg-muted">{tejOperation(r.code)?.label ?? "—"}</span> },
    { key: "rate", header: "Taux", width: "64px", align: "right", cell: (r) => <span className="text-fg-muted">{formatRate(r.rateBp)}</span> },
    { key: "base", header: "Base TTC", width: "120px", align: "right", sum: (r) => r.base, cell: (r) => formatAmount(r.base) },
    { key: "amount", header: "Retenue", width: "104px", align: "right", sum: (r) => r.amount, cell: (r) => formatAmount(r.amount) },
    { key: "state", header: "TEJ", width: "116px", cell: (r) => <Badge tone={STATES[r.state].tone}>{STATES[r.state].label}</Badge> },
  ];

  const pendingFile = d?.files.find((f) => f.status === "prepared");
  const upToDate = !!d && d.rows.length > 0 && !d.next && !d.pending && !incomplete;
  const late = !!d && !upToDate && (d.rows.length > 0 || d.cancelled.length > 0) && d.deadline < todayISO();
  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title="Certificats de retenue (TEJ)"
        subtitle={!d ? " " : upToDate ? "Tout est déclaré pour ce mois" : `À déposer sur TEJ avant le ${formatDate(d.deadline)}`}
        actions={
          <>
            <Button size="icon" variant="ghost" onClick={() => go(-1)} title="Mois précédent (PgUp)" aria-label="Mois précédent"><ChevronLeft size={15} /></Button>
            <span className="w-[120px] text-center text-[13px] font-medium">{capital(periodLabel(period))}</span>
            <Button size="icon" variant="ghost" disabled={period >= thisMonth} onClick={() => go(1)} title="Mois suivant (PgDn)" aria-label="Mois suivant"><ChevronRight size={15} /></Button>
            {editable && !d?.pending && (
              <Button variant="primary" icon={<Download size={14} />} disabled={!mayPrepare} loading={prepare.isPending} onClick={() => void askPrepare()} shortcut="mod+enter">
                {d?.next?.act ? "Préparer le rectificatif" : "Préparer le fichier"}
              </Button>
            )}
          </>
        }
      />
      <div className="min-h-0 flex-1 overflow-auto">
        <div className="flex flex-col gap-3 px-6 py-4 empty:hidden">
          {d?.declarantIssue && <Notice tone="danger">{d.declarantIssue}</Notice>}
          {late && <Notice tone="warn">La date limite est passée. Un certificat établi hors de TEJ ou en retard peut coûter une pénalité : déposez-le au plus vite.</Notice>}
          {d && d.filedTotal != null && d.filedTotal !== d.total && (
            <Notice tone="warn">La déclaration mensuelle déposée compte {formatAmount(d.filedTotal)} DT de retenues sur les fournisseurs, ces certificats {formatAmount(d.total)} DT. <Link className="underline" to={`/accounting/declarations/${period}`}>Voir la déclaration</Link></Notice>
          )}
          {pendingFile && (
            <Card>
              <div className="flex items-center gap-4">
                <div className="min-w-0 flex-1 text-[12.5px]">
                  <div className="font-medium">Fichier prêt : <span className="font-mono">{pendingFile.name}</span> <span className="font-normal text-fg-muted">({summary(pendingFile.counts)})</span></div>
                  {d!.outdated
                    ? <div className="mt-0.5 text-warn">Des règlements ou des fiches ont changé depuis. Pas encore envoyé ? Cliquez sur « Refusé ou non envoyé » et préparez-le de nouveau. Déjà envoyé ? Indiquez-le : un rectificatif suivra.</div>
                    : <div className="mt-0.5 text-fg-muted">Envoyez-le sur la plateforme TEJ, puis indiquez ici s'il a été accepté.</div>}
                </div>
                <Button icon={<Download size={14} />} loading={get.isPending} onClick={() => get.mutate(pendingFile.id)}>Télécharger</Button>
                {editable && <Button variant="ghost" onClick={() => void askDiscard(pendingFile)}>Refusé ou non envoyé</Button>}
                {editable && <Button variant="primary" icon={<FileCheck2 size={14} />} onClick={() => setAccepting(pendingFile)}>Accepté par TEJ</Button>}
              </div>
            </Card>
          )}
          {!!d?.cancelled.length && (
            <Notice tone="warn">
              {plural(d.cancelled.length, "certificat déclaré à annuler", "certificats déclarés à annuler")} : le règlement a été annulé ou est impayé.
              {d.cancelled.map((c) => <div key={c.ref} className="mt-1 text-[12px] text-fg-muted"><span className="font-mono">{c.ref}</span> · {formatDate(c.date)} · {c.name} · {formatAmount(c.amount)}</div>)}
            </Notice>
          )}
        </div>
        <DataTable
          tableId="accounting.tej"
          rows={d?.rows ?? []} columns={cols} rowKey={(r) => r.paymentId} loading={q.isLoading} active={active} onActiveChange={setActive} onOpen={mayOpen("/payments/") ? (r) => navigate(`/payments/${r.paymentId}`) : undefined}
          empty={loadFailed(q) ? <LoadError query={q} /> : <EmptyState title="Aucune retenue ce mois-ci">Il n'y a pas de fichier à déposer.</EmptyState>}
        />
        {!!d?.files.length && (
          <div className="px-6 py-5">
            <Card title="Fichiers de ce mois" bodyClassName="p-0">
              {d.files.map((f, i) => (
                <div key={f.id} className="flex items-center gap-4 border-b border-border/60 px-4 py-2.5 text-[12.5px] last:border-0">
                  <div className="min-w-0 flex-1">
                    <div><span className="font-mono">{f.name}</span> <span className="text-fg-muted">· {f.act ? "rectificatif" : "initial"} · {summary(f.counts)}</span></div>
                    <div className="text-[11.5px] text-fg-subtle">Préparé le {formatDateTime(f.createdAt)}{f.createdByName ? ` par ${f.createdByName}` : ""}{f.reference ? ` · dépôt n° ${f.reference}` : ""}</div>
                  </div>
                  <Badge tone={f.status === "accepted" ? "ok" : "warn"}>{f.status === "accepted" ? `Accepté le ${formatDate(f.acceptedOn)}` : "En attente"}</Badge>
                  <Button size="icon" variant="ghost" title="Télécharger" aria-label={`Télécharger ${f.name}`} onClick={() => get.mutate(f.id)}><Download size={14} /></Button>
                  {editable && i === 0 && <Button size="icon" variant="ghost" title="Retirer" aria-label={`Retirer ${f.name}`} onClick={() => void askDiscard(f)}><Trash2 size={14} /></Button>}
                </div>
              ))}
            </Card>
          </div>
        )}
      </div>
      {!!d?.rows.length && (
        <div className="flex min-h-10 flex-wrap items-center justify-end gap-x-6 gap-y-1 border-t border-border bg-panel px-6 py-2 text-[12px] text-fg-muted">
          <span>{plural(d.rows.length, "certificat", "certificats")}</span>
          {incomplete > 0 && <span className="text-danger">{plural(incomplete, "incomplet", "incomplets")}</span>}
        </div>
      )}
      {accepting && <AcceptDialog file={accepting} onClose={() => setAccepting(null)} />}
      {fixing && <SupplierFiscalDialog id={fixing} onClose={() => setFixing(null)} />}
    </div>
  );
}

const Notice = ({ tone, children }: { tone: "warn" | "danger"; children: React.ReactNode }) => (
  <div className={cn("flex gap-2.5 rounded-md border px-3 py-2 text-[12.5px]", tone === "warn" ? "border-warn/25 bg-warn/10" : "border-danger/25 bg-danger/10")}>
    <TriangleAlert size={14} className={cn("mt-0.5 shrink-0", tone === "warn" ? "text-warn" : "text-danger")} />
    <div>{children}</div>
  </div>
);

function AcceptDialog({ file, onClose }: { file: TejFile; onClose: () => void }) {
  const [acceptedOn, setAcceptedOn] = useState(todayISO());
  const [reference, setReference] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useSave(() => api.post(`${TEJ}/files/${file.id}/accept`, { acceptedOn, reference: reference || null }), { form: { setErrors }, invalidate: [[TEJ]], success: "Dépôt enregistré", onSuccess: onClose });
  return (
    <Dialog
      open onOpenChange={(o) => !o && onClose()} title="Fichier accepté par TEJ" description={file.name} onSubmit={() => save.mutate(undefined)}
      footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="primary" type="submit" loading={save.isPending} shortcut="mod+enter">Enregistrer</Button></>}
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="Date de dépôt" required error={errors.acceptedOn}><DateInput autoFocus value={acceptedOn} max={todayISO()} onValue={(d) => setAcceptedOn(d)} /></Field>
        <Field label="N° de dépôt" error={errors.reference}><Input className="font-mono" value={reference} onChange={(e) => setReference(e.target.value)} /></Field>
      </div>
      <p className="mt-4 text-[12.5px] text-fg-muted">Ces certificats seront considérés comme connus de TEJ. Le prochain fichier du mois ne contiendra que les changements.</p>
    </Dialog>
  );
}
