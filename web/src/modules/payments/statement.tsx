import { Link, useNavigate, useParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Plus, Printer } from "lucide-react";
import { formatAmount, type PartyKind } from "@app/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useBack, useVisitState } from "@/lib/history";
import { useHotkey } from "@/lib/hotkeys";
import { useNavSection } from "@/lib/nav-section";
import { Slot } from "@/modules/slots";
import { cn, formatDate } from "@/lib/utils";
import { LoadError, loadFailed } from "@/components/load-error";
import { Button, Spinner } from "@/components/ui/button";
import { inputClass } from "@/components/ui/input";
import { Card, EmptyState, PageHeader } from "@/components/ui/misc";
import { KIND_SLUGS, kindFromSlug, payPerm, viewPerms, type PartySummary } from "./api";

export interface Statement {
  party: { id: number; code: string; name: string; matriculeFiscal: string | null; address: string | null; city: string | null };
  summary: PartySummary;
  opening: number;
  closing: number;
  lines: { date: string; kind: string; label: string; number: string | null; link: string | null; debit: number; credit: number; balance: number }[];
}

export const useStatement = (kind: PartyKind | null, id: number, from: string, to: string) =>
  useQuery({
    queryKey: ["/payments/statement", kind, id, from, to],
    queryFn: () => api.get<Statement>(`/payments/statement/${kind}/${id}`, { from, to }),
    enabled: !!kind && !!id,
  });

/** Relevé de compte: every invoice, credit note and payment with the running balance. */
export function StatementPage() {
  const { kind: slug, id } = useParams();
  const kind = kindFromSlug(slug);
  const navigate = useNavigate();
  const { can } = useAuth();
  const back = useBack(kind ? `/payments/balances/${KIND_SLUGS[kind]}` : "/");
  useNavSection(kind ? `/payments/balances/${KIND_SLUGS[kind]}` : null);
  const [from, setFrom] = useVisitState("from", `${new Date().getFullYear()}-01-01`);
  const [to, setTo] = useVisitState("to", "");
  const st = useStatement(kind, Number(id), from, to);
  const printUrl = `/payments/statement/${slug}/${id}/print?from=${from}&to=${to}`;
  useHotkey("escape", back);
  useHotkey("mod+p", () => window.open(printUrl, "_blank"), { inInputs: true });
  useHotkey("e", () => kind && navigate(`/payments/new/${KIND_SLUGS[kind]}?partyId=${id}`), { enabled: !!kind && can(payPerm(kind, "edit")) });

  if (!kind) return <EmptyState title="Page introuvable" />;
  if (!viewPerms(kind).some(can)) return <EmptyState title="Accès refusé" />;
  if (loadFailed(st)) return <LoadError query={st} notFound="Compte introuvable" />;
  if (st.isLoading) return <div className="flex h-full items-center justify-center text-fg-subtle"><Spinner /></div>;
  const d = st.data;
  if (!d) return <EmptyState title="Compte introuvable" />;
  const s = d.summary;

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title={
          <span className="flex items-center gap-2.5">
            <button onClick={back} className="rounded p-0.5 text-fg-subtle hover:bg-hover hover:text-fg" title="Retour (Esc)"><ArrowLeft size={16} /></button>
            Relevé de compte
            <span className="font-normal text-fg-muted">{d.party.name}</span>
          </span>
        }
        subtitle={`${d.party.code}${d.party.city ? ` · ${d.party.city}` : ""}`}
        actions={
          <>
            <div className="mr-2 flex items-center gap-4"><Slot name="party.links" kind={kind} id={Number(id)} from="statement" hotkeys /></div>
            <Button variant="ghost" icon={<Printer size={14} />} onClick={() => window.open(printUrl, "_blank")} shortcut="mod+p">Imprimer</Button>
            {can(payPerm(kind, "edit")) && (
              <Button variant="primary" icon={<Plus size={14} />} onClick={() => navigate(`/payments/new/${KIND_SLUGS[kind]}?partyId=${id}`)} shortcut="e">
                {kind === "customer" ? "Encaisser" : "Régler"}
              </Button>
            )}
          </>
        }
      />
      <div className="min-h-0 flex-1 overflow-auto">
        <div className="mx-auto flex max-w-[1100px] flex-col gap-4 px-6 py-5">
          <div className="grid grid-cols-4 gap-3">
            <Kpi label="Solde" value={s.balance} strong />
            <Kpi label="Échu" value={s.overdue} danger={s.overdue > 0} />
            {kind === "customer" ? <Kpi label="Effets en cours" value={s.pending} /> : <Kpi label="Effets émis non débités" value={s.pending} />}
            {kind === "customer" && s.creditLimit != null ? (
              <Kpi label={`Encours / plafond ${formatAmount(s.creditLimit)}`} value={s.exposure} danger={s.exposure > s.creditLimit} />
            ) : (
              <Kpi label="Acomptes non lettrés" value={s.unallocated} />
            )}
          </div>
          <Card
            bodyClassName="p-0"
            title="Mouvements"
            actions={
              <div className="flex items-center gap-2 text-[12px] text-fg-muted">
                Du <input type="date" className={cn(inputClass, "h-7 w-[140px]")} value={from} onChange={(e) => setFrom(e.target.value)} />
                au <input type="date" className={cn(inputClass, "h-7 w-[140px]")} value={to} onChange={(e) => setTo(e.target.value)} />
              </div>
            }
          >
            <StatementTable st={d} />
          </Card>
          <div className="flex gap-4 text-[12px]">
            <Link className="text-fg-muted hover:text-fg hover:underline" to={`/payments/t/${KIND_SLUGS[kind]}?partyId=${id}`}>Tous les règlements de ce compte</Link>
          </div>
        </div>
      </div>
    </div>
  );
}

function Kpi({ label, value, strong, danger }: { label: string; value: number; strong?: boolean; danger?: boolean }) {
  return (
    <div className="rounded-lg border border-border bg-panel px-4 py-3 shadow-soft">
      <div className="text-[11.5px] text-fg-muted">{label}</div>
      <div className={cn("mt-1 text-[17px] tracking-[-0.02em] tnum", strong && "font-semibold", danger && "text-danger")}>{formatAmount(value)}</div>
    </div>
  );
}

export function StatementTable({ st, print }: { st: Statement; print?: boolean }) {
  const cell = print ? "border-b border-neutral-200 px-2 py-1" : "px-3 py-1.5";
  return (
    <table className={cn("w-full", print ? "border-collapse text-[10px]" : "text-[12.5px]")}>
      <thead className={print ? "bg-neutral-100 text-[9px] uppercase" : "text-[11px] uppercase tracking-[0.04em] text-fg-subtle"}>
        <tr className={print ? "" : "border-b border-border"}>
          <th className={cn(cell, "w-[90px] text-left font-medium")}>Date</th>
          <th className={cn(cell, "text-left font-medium")}>Libellé</th>
          <th className={cn(cell, "w-[120px] text-left font-medium")}>N°</th>
          <th className={cn(cell, "w-[110px] text-right font-medium")}>Débit</th>
          <th className={cn(cell, "w-[110px] text-right font-medium")}>Crédit</th>
          <th className={cn(cell, "w-[120px] text-right font-medium")}>Solde</th>
        </tr>
      </thead>
      <tbody>
        <tr className={print ? "" : "border-b border-border/70 text-fg-muted"}>
          <td className={cell} />
          <td className={cn(cell, "italic")}>Solde antérieur</td>
          <td className={cell} colSpan={3} />
          <td className={cn(cell, "text-right tnum")}>{formatAmount(st.opening)}</td>
        </tr>
        {st.lines.map((l, i) => (
          <tr key={i} className={print ? "" : cn("border-b border-border/70", l.kind === "rejected" && "text-danger")}>
            <td className={cn(cell, "tnum")}>{formatDate(l.date)}</td>
            <td className={cell}>{l.label}</td>
            <td className={cn(cell, "font-mono", print ? "" : "text-[11.5px]")}>
              {!print && l.link ? <Link to={l.link} className="hover:underline">{l.number}</Link> : l.number}
            </td>
            <td className={cn(cell, "text-right tnum")}>{l.debit ? formatAmount(l.debit) : ""}</td>
            <td className={cn(cell, "text-right tnum")}>{l.credit ? formatAmount(l.credit) : ""}</td>
            <td className={cn(cell, "text-right font-medium tnum")}>{formatAmount(l.balance)}</td>
          </tr>
        ))}
        {!st.lines.length && (
          <tr><td colSpan={6} className={cn(cell, "py-6 text-center", !print && "text-fg-subtle")}>Aucun mouvement sur la période</td></tr>
        )}
      </tbody>
      <tfoot>
        <tr className={print ? "font-semibold" : "bg-subtle/50 font-medium"}>
          <td className={cell} colSpan={3}>Solde au {formatDate(st.lines[st.lines.length - 1]?.date ?? new Date())}</td>
          <td className={cn(cell, "text-right tnum")}>{formatAmount(st.lines.reduce((s, l) => s + l.debit, 0))}</td>
          <td className={cn(cell, "text-right tnum")}>{formatAmount(st.lines.reduce((s, l) => s + l.credit, 0))}</td>
          <td className={cn(cell, "text-right tnum")}>{formatAmount(st.closing)}</td>
        </tr>
      </tfoot>
    </table>
  );
}
