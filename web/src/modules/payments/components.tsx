import { useState } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import {
  formatAmount, INSTRUMENT_STATUS_LABELS, OUT_INSTRUMENT_STATUS_LABELS, PAYMENT_METHOD_LABELS, SETTLEMENT_LABELS,
  type InstrumentStatus, type PartyKind, type PaymentDirection, type PaymentMethod, type SettlementState,
} from "@app/shared";
import { api } from "@/lib/api";
import { cn, formatDate, narrowStale, useDebounced } from "@/lib/utils";
import { Autocomplete } from "@/components/ui/combobox";
import { AmountInput } from "@/components/ui/input";
import { Badge, Dot } from "@/components/ui/misc";
import { DOC_MODULE, type BalanceRow, type OpenDocument } from "./api";

export function PartyPicker({ kind, value, label, onChange, invalid, autoFocus, onPicked }: {
  kind: PartyKind;
  value: number | null;
  label?: string;
  onChange: (p: BalanceRow) => void;
  invalid?: boolean;
  autoFocus?: boolean;
  onPicked?: () => void;
}) {
  const [q, setQ] = useState("");
  const dq = useDebounced(q, 120);
  const res = useQuery({
    queryKey: ["/payments/parties", kind, dq],
    queryFn: () => api.get<{ items: BalanceRow[] }>(`/payments/parties/${kind}`, { q: dq, pageSize: 20 }),
    placeholderData: (prev) => prev,
  });
  const stale = dq !== q || res.isPlaceholderData;
  const rows = narrowStale(res.data?.items ?? [], q, stale, (s) => `${s.code} ${s.name} ${s.city ?? ""}`);
  return (
    <Autocomplete
      className="h-9 text-[14px]"
      autoFocus={autoFocus}
      selectedLabel={value ? label ?? "…" : undefined}
      selectedValue={value}
      items={rows.map((s) => ({ value: s.id, label: s.name, hint: s.balance ? formatAmount(s.balance) : undefined, keywords: s.code }))}
      query={q}
      onQuery={setQ}
      loading={res.isFetching}
      invalid={invalid}
      allowClear={false}
      placeholder={kind === "customer" ? "Rechercher un client (nom, code, ville…)" : "Rechercher un fournisseur (nom, code, ville…)"}
      emptyLabel={res.isError ? "Recherche impossible : le serveur ne répond pas." : kind === "customer" ? "Aucun client" : "Aucun fournisseur"}
      onSelect={(o) => {
        const row = o && rows.find((r) => r.id === Number(o.value));
        if (!row) return;
        onChange(row);
        onPicked?.();
      }}
      renderItem={(o) => (
        <>
          <span className="w-[64px] shrink-0 font-mono text-[11.5px] text-fg-subtle">{o.keywords}</span>
          <span className="truncate">{o.label}</span>
          <span className="ml-auto truncate pl-3 text-[11.5px] tnum text-fg-subtle">{o.hint ? `solde ${o.hint}` : ""}</span>
        </>
      )}
    />
  );
}

export function MethodText({ method, number }: { method: PaymentMethod; number?: string | null }) {
  return (
    <span>
      {PAYMENT_METHOD_LABELS[method]}
      {number && <span className="ml-1.5 font-mono text-[11.5px] text-fg-muted">{number}</span>}
    </span>
  );
}

export function InstrumentBadge({ status, direction }: { status: InstrumentStatus; direction: PaymentDirection }) {
  const label = (direction === "in" ? INSTRUMENT_STATUS_LABELS : OUT_INSTRUMENT_STATUS_LABELS)[status];
  const tone = status === "paid" ? "ok" : status === "rejected" ? "danger" : status === "deposited" ? "neutral" : "warn";
  return (
    <span className="inline-flex items-center gap-1.5 text-[12px] text-fg-muted">
      <Dot tone={tone} />
      {label}
    </span>
  );
}

export function SettlementBadge({ state, remaining }: { state: SettlementState; remaining?: number }) {
  const tone = state === "paid" ? "ok" : state === "overdue" ? "danger" : state === "partial" ? "warn" : "neutral";
  return (
    <Badge tone={tone} className="tnum">
      {SETTLEMENT_LABELS[state]}
      {state !== "paid" && remaining != null && state !== "unpaid" && <span className="font-normal opacity-80">· {formatAmount(remaining)}</span>}
    </Badge>
  );
}

/** Spreads `value` over the documents in order (preferred ones first). */
export function autoAllocate(docs: OpenDocument[], value: number, preferred: number[] = []): Record<number, number> {
  const order = [...docs.filter((d) => preferred.includes(d.id)), ...docs.filter((d) => !preferred.includes(d.id))];
  const out: Record<number, number> = {};
  let left = value;
  for (const d of order) {
    const a = Math.min(left, d.remaining);
    if (a > 0) out[d.id] = a;
    left -= Math.max(a, 0);
    if (left <= 0) break;
  }
  return out;
}

/** Lettrage: how much of the payment goes to each open document. */
export function AllocationTable({ kind, docs, value, alloc, onChange, errors }: {
  kind: PartyKind;
  docs: OpenDocument[];
  value: number;
  alloc: Record<number, number>;
  onChange: (a: Record<number, number>) => void;
  errors?: Record<string, string>;
}) {
  const allocated = Object.values(alloc).reduce((s, n) => s + n, 0);
  const today = new Date().toISOString().slice(0, 10);
  const module = DOC_MODULE[kind];
  if (!docs.length) return <div className="px-4 py-6 text-center text-[12.5px] text-fg-subtle">Aucun document à régler : le montant restera en acompte sur le compte.</div>;
  return (
    <div>
      <table className="w-full text-[12.5px]">
        <thead className="text-[11px] uppercase tracking-[0.04em] text-fg-subtle">
          <tr className="border-b border-border">
            <th className="h-8 px-4 text-left font-medium">Document</th>
            <th className="w-[100px] px-2 text-left font-medium">Date</th>
            <th className="w-[100px] px-2 text-left font-medium">Échéance</th>
            <th className="w-[120px] px-2 text-right font-medium">Total TTC</th>
            <th className="w-[120px] px-2 text-right font-medium">Reste dû</th>
            <th className="w-[150px] px-2 text-right font-medium">Affecté</th>
            <th className="w-[60px] pr-3" />
          </tr>
        </thead>
        <tbody>
          {docs.map((d, i) => {
            const a = alloc[d.id] ?? 0;
            const overdue = d.dueDate && d.dueDate < today;
            return (
              <tr key={d.id} className="border-b border-border/70 last:border-0 focus-within:bg-subtle/60">
                <td className="px-4 py-1.5">
                  <Link to={`/${module}/${d.id}`} tabIndex={-1} className="font-mono text-[12px] font-medium hover:underline">{d.number}</Link>
                  {d.type === "credit_note" && <span className="ml-2 text-[11px] text-fg-subtle">avoir</span>}
                </td>
                <td className="px-2 tnum text-fg-muted">{formatDate(d.date)}</td>
                <td className={cn("px-2 tnum", overdue ? "text-danger" : "text-fg-muted")}>{formatDate(d.dueDate)}</td>
                <td className="px-2 text-right tnum text-fg-muted">{formatAmount(d.total)}</td>
                <td className="px-2 text-right tnum">{formatAmount(d.remaining)}</td>
                <td className="px-1 py-1">
                  <AmountInput
                    data-alloc={i}
                    className="h-7"
                    value={a || null}
                    invalid={!!errors?.[`allocations.${i}.amount`]}
                    placeholder="0,000"
                    onValue={(n) => onChange({ ...alloc, [d.id]: Math.max(0, n ?? 0) })}
                    onKeyDown={(e) => {
                      // Space fills the row with what is left (on the document and on the payment)
                      if (e.key === " ") {
                        e.preventDefault();
                        const free = value - allocated + a;
                        onChange({ ...alloc, [d.id]: Math.max(0, Math.min(d.remaining, free)) });
                      } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                        e.preventDefault();
                        document.querySelector<HTMLInputElement>(`[data-alloc="${i + (e.key === "ArrowDown" ? 1 : -1)}"]`)?.focus();
                      }
                    }}
                  />
                </td>
                <td className="pr-3 text-right">
                  {a >= d.remaining ? <span className="text-[11px] text-ok">soldé</span> : a > 0 ? <span className="text-[11px] text-fg-subtle">partiel</span> : null}
                </td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr className="border-t border-border bg-subtle/50">
            <td colSpan={3} className="px-4 py-2 text-fg-muted">Total</td>
            <td className="px-2 text-right tnum text-fg-muted">{formatAmount(docs.reduce((s, d) => s + d.total, 0))}</td>
            <td className="px-2 text-right tnum">{formatAmount(docs.reduce((s, d) => s + d.remaining, 0))}</td>
            <td className="px-3 text-right font-semibold tnum">{formatAmount(allocated)}</td>
            <td />
          </tr>
        </tfoot>
      </table>
      <div className="flex items-center justify-end gap-6 border-t border-border bg-subtle/50 px-4 py-2 text-[12px] text-fg-muted">
        <span className={cn(value - allocated < 0 && "text-danger")}>
          {value - allocated < 0 ? "Dépassement" : "Acompte non lettré"} : <span className="tnum font-medium">{formatAmount(Math.abs(value - allocated))}</span>
        </span>
      </div>
    </div>
  );
}

/** The API indexes allocation errors on the rows sent (non-zero ones): map them back to the table rows. */
export function mapAllocErrors(e: Record<string, string>, docs: OpenDocument[], alloc: Record<number, number>) {
  const sent = docs.filter((d) => (alloc[d.id] ?? 0) > 0);
  const out: Record<string, string> = {};
  for (const [k, msg] of Object.entries(e)) {
    const m = /^allocations\.(\d+)\.(\w+)$/.exec(k);
    out[m ? `allocations.${docs.indexOf(sent[Number(m[1])])}.${m[2]}` : k] = msg;
  }
  return out;
}
