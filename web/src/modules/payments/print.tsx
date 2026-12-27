import { useEffect, type ReactNode } from "react";
import { useParams, useSearchParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { amountToWords, formatAmount, formatRate, operationOf, PAYMENT_LABELS, PAYMENT_METHOD_LABELS, tejOperation, type PaymentMethod } from "@app/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatDate } from "@/lib/utils";
import { LoadError, loadFailed } from "@/components/load-error";
import { Spinner } from "@/components/ui/button";
import { kindFromSlug, usePaymentSettings, type Payment } from "./api";
import { StatementTable, useStatement } from "./statement";

function useAutoPrint(ready: boolean, title: string) {
  useEffect(() => {
    if (!ready) return;
    document.title = title;
    const t = setTimeout(() => window.print(), 300);
    return () => clearTimeout(t);
  }, [ready, title]);
}

/** A4 sheet with the company header, shared by every print view of the module. */
function Sheet({ title, number, date, children }: { title: string; number?: string; date?: string; children: ReactNode }) {
  const { me } = useAuth();
  const c = me?.company ?? {};
  return (
    <div className="h-full overflow-auto bg-muted print:h-auto print:overflow-visible print:bg-white">
      <div className="no-print sticky top-0 flex items-center justify-center gap-3 border-b border-border bg-panel py-2 text-[12.5px]">
        <button className="rounded-md bg-accent px-3 py-1.5 text-accent-fg" onClick={() => window.print()}>Imprimer</button>
        <button className="rounded-md border border-border px-3 py-1.5" onClick={() => window.close()}>Fermer</button>
      </div>
      <div className="mx-auto my-6 min-h-[297mm] w-[210mm] bg-white p-[14mm] text-[10.5px] leading-snug text-black shadow-pop print:m-0 print:w-auto print:p-0 print:shadow-none">
        <div className="flex items-start justify-between gap-8">
          <div>
            <div className="text-[18px] font-bold tracking-tight">{c.name}</div>
            {c.legalName && <div>{c.legalName}</div>}
            <div className="mt-1 text-[9.5px] text-neutral-600">
              {[c.address, [c.postalCode, c.city].filter(Boolean).join(" ")].filter(Boolean).join(" — ")}
              <br />
              {[c.phone && `Tél. ${c.phone}`, c.email].filter(Boolean).join(" · ")}
              <br />
              {[c.matriculeFiscal && `MF : ${c.matriculeFiscal}`, c.registreCommerce && `RC : ${c.registreCommerce}`].filter(Boolean).join(" · ")}
            </div>
          </div>
          <div className="text-right">
            <div className="text-[18px] font-semibold uppercase tracking-wide">{title}</div>
            {number && <div className="mt-1 font-mono text-[12px]">{number}</div>}
            {date && <div className="mt-1">Date : {formatDate(date)}</div>}
          </div>
        </div>
        {children}
      </div>
    </div>
  );
}

function PartyBox({ label, p }: { label: string; p: { name: string; code?: string; matriculeFiscal: string | null; address: string | null; city: string | null } | null | undefined }) {
  return (
    <div className="w-[85mm] rounded border border-neutral-300 p-3">
      <div className="text-[9px] uppercase tracking-wider text-neutral-500">{label}</div>
      <div className="mt-0.5 text-[12px] font-semibold">{p?.name}</div>
      {p?.address && <div>{p.address}</div>}
      {p?.city && <div>{p.city}</div>}
      {p?.matriculeFiscal && <div className="mt-1">MF : {p.matriculeFiscal}</div>}
    </div>
  );
}

const Signatures = ({ left, right }: { left: string; right: string }) => (
  <div className="mt-16 grid grid-cols-2 gap-10 text-[10px]">
    <div className="h-24 border-t border-neutral-400 pt-1">{left}</div>
    <div className="h-24 border-t border-neutral-400 pt-1">{right}</div>
  </div>
);

/** Reçu de règlement, or certificat de retenue à la source for supplier payments with a withholding. */
export function PrintPayment() {
  const { id } = useParams();
  const { me } = useAuth();
  const settings = usePaymentSettings();
  const q = useQuery({ queryKey: ["/payments/payments", Number(id)], queryFn: () => api.get<Payment>(`/payments/payments/${id}`) });
  const p = q.data;
  const certificate = !!p && p.withholding > 0 && p.partyKind === "supplier";
  useAutoPrint(!!p && !!settings.data && !!me, p ? `${certificate ? "Certificat de retenue" : "Reçu"} ${p.number}` : "");
  const failed = [q, settings].find(loadFailed);
  if (failed) return <LoadError query={failed} notFound={failed === q ? "Règlement introuvable" : undefined} />;
  if (!p || !settings.data) return <div className="flex h-full items-center justify-center"><Spinner /></div>;
  const c = me?.company ?? {};

  if (certificate) {
    const nature = tejOperation(operationOf(p.withholdingCode, p.withholdingBp))?.label ?? settings.data.withholdingRates.find((r) => r.bp === p.withholdingBp && !r.code)?.label;
    return (
      <Sheet title="Certificat de retenue à la source" number={p.withholdingRef ?? p.number} date={p.date}>
        <div className="mt-6 grid grid-cols-2 gap-4">
          <PartyBox label="Payeur (retenue effectuée par)" p={{ name: c.legalName || c.name, matriculeFiscal: c.matriculeFiscal || null, address: c.address || null, city: c.city || null }} />
          <PartyBox label="Bénéficiaire" p={p.party} />
        </div>
        <table className="mt-6 w-full border-collapse text-[10.5px]">
          <thead className="bg-neutral-100 text-[9px] uppercase">
            <tr>
              <th className="border border-neutral-300 px-2 py-1.5 text-left">Nature du paiement</th>
              <th className="border border-neutral-300 px-2 py-1.5 text-right">Montant brut (TTC)</th>
              <th className="border border-neutral-300 px-2 py-1.5 text-right">Taux</th>
              <th className="border border-neutral-300 px-2 py-1.5 text-right">Retenue</th>
              <th className="border border-neutral-300 px-2 py-1.5 text-right">Net servi</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="border border-neutral-300 px-2 py-2">
                {nature ?? "Retenue à la source"}
                {p.allocations.length > 0 && <div className="text-[9px] text-neutral-600">Factures : {p.allocations.map((a) => a.number).join(", ")}</div>}
              </td>
              <td className="border border-neutral-300 px-2 py-2 text-right tnum">{formatAmount(p.withholdingBase)}</td>
              <td className="border border-neutral-300 px-2 py-2 text-right tnum">{formatRate(p.withholdingBp)}</td>
              <td className="border border-neutral-300 px-2 py-2 text-right font-semibold tnum">{formatAmount(p.withholding)}</td>
              <td className="border border-neutral-300 px-2 py-2 text-right tnum">{formatAmount(p.amount)}</td>
            </tr>
          </tbody>
        </table>
        {p.amount + p.withholding > p.withholdingBase && (
          <p className="mt-2 text-[9.5px] text-neutral-600">Net servi, y compris {formatAmount(p.amount + p.withholding - p.withholdingBase)} DT de timbre fiscal, non soumis à la retenue.</p>
        )}
        <p className="mt-4">
          Montant retenu : <span className="font-semibold">{amountToWords(p.withholding)}</span>.
        </p>
        <p className="mt-2 text-[9.5px] text-neutral-600">
          Payé le {formatDate(p.date)} par {PAYMENT_METHOD_LABELS[p.method].toLowerCase()}{p.instrumentNumber ? ` n° ${p.instrumentNumber}` : ""} — règlement {p.number}.
        </p>
        <Signatures left="Cachet et signature du payeur" right="" />
      </Sheet>
    );
  }

  const labels = PAYMENT_LABELS[p.partyKind][p.direction];
  return (
    <Sheet title={p.direction === "in" ? "Reçu de paiement" : labels.one} number={p.number} date={p.date}>
      {p.status === "cancelled" && <div className="mt-4 border border-neutral-400 px-3 py-1.5 text-center text-[10px] font-semibold uppercase tracking-wider text-neutral-600">Règlement annulé — {p.cancelReason}</div>}
      <div className="mt-6 flex justify-end"><PartyBox label={p.partyKind === "customer" ? "Client" : "Fournisseur"} p={p.party} /></div>
      <div className="mt-8 rounded border border-neutral-300 p-4 text-[11.5px]">
        <div>
          {p.direction === "in" ? "Reçu de" : "Payé à"} <span className="font-semibold">{p.party?.name}</span> la somme de{" "}
          <span className="font-semibold">{formatAmount(p.amount)} DT</span>
        </div>
        <div className="mt-1 italic">({amountToWords(p.amount)})</div>
        <div className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1 text-[10.5px]">
          <span>Mode : {PAYMENT_METHOD_LABELS[p.method as PaymentMethod]}{p.instrumentNumber ? ` n° ${p.instrumentNumber}` : ""}</span>
          {p.bank && <span>Banque : {p.bank}</span>}
          {p.dueDate && <span>Échéance : {formatDate(p.dueDate)}</span>}
          {p.withholding > 0 && <span>Retenue à la source : {formatAmount(p.withholding)} ({formatRate(p.withholdingBp)}){p.withholdingRef ? `, certificat ${p.withholdingRef}` : ""}</span>}
        </div>
      </div>
      {p.allocations.length > 0 && (
        <table className="mt-6 w-full border-collapse">
          <thead className="bg-neutral-100 text-[9px] uppercase">
            <tr><th className="px-2 py-1.5 text-left">En règlement de</th><th className="px-2 py-1.5 text-left">Date</th><th className="px-2 py-1.5 text-right">Montant TTC</th><th className="px-2 py-1.5 text-right">Réglé</th></tr>
          </thead>
          <tbody>
            {p.allocations.map((a) => (
              <tr key={a.id} className="border-b border-neutral-200">
                <td className="px-2 py-1 font-mono">{a.number}</td>
                <td className="px-2 py-1">{formatDate(a.date)}</td>
                <td className="px-2 py-1 text-right tnum">{formatAmount(a.total)}</td>
                <td className="px-2 py-1 text-right tnum">{formatAmount(a.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {p.unallocated > 0 && <p className="mt-3">Acompte à valoir : {formatAmount(p.unallocated)} DT.</p>}
      {p.method === "check" || p.method === "draft" ? <p className="mt-3 text-[9.5px] text-neutral-600">Sous réserve d'encaissement.</p> : null}
      <Signatures left={p.direction === "in" ? "Signature et cachet" : "Signature du bénéficiaire"} right="" />
    </Sheet>
  );
}

interface DepositDetail {
  id: number;
  number: string;
  date: string;
  bank: string;
  notes: string | null;
  total: number;
  items: { id: number; number: string; method: PaymentMethod; instrumentNumber: string | null; bank: string | null; drawer: string | null; dueDate: string | null; amount: number; partyName: string }[];
}

/** Bordereau de remise de chèques / traites. */
export function PrintDeposit() {
  const { id } = useParams();
  const { me } = useAuth();
  const q = useQuery({ queryKey: ["/payments/deposits", Number(id)], queryFn: () => api.get<DepositDetail>(`/payments/deposits/${id}`) });
  const d = q.data;
  useAutoPrint(!!d && !!me, d ? `Bordereau ${d.number}` : "");
  if (loadFailed(q)) return <LoadError query={q} notFound="Bordereau introuvable" />;
  if (!d) return <div className="flex h-full items-center justify-center"><Spinner /></div>;
  const c = me?.company ?? {};
  return (
    <Sheet title="Bordereau de remise" number={d.number} date={d.date}>
      <div className="mt-6 grid grid-cols-2 gap-4 text-[11px]">
        <div><span className="text-neutral-500">Banque :</span> <span className="font-semibold">{d.bank}</span></div>
        <div><span className="text-neutral-500">Remettant :</span> {c.legalName || c.name}{c.rib ? ` — RIB ${c.rib}` : ""}</div>
      </div>
      <table className="mt-5 w-full border-collapse">
        <thead className="bg-neutral-100 text-[9px] uppercase">
          <tr>
            <th className="px-2 py-1.5 text-left">#</th>
            <th className="px-2 py-1.5 text-left">Effet</th>
            <th className="px-2 py-1.5 text-left">N°</th>
            <th className="px-2 py-1.5 text-left">Banque tirée</th>
            <th className="px-2 py-1.5 text-left">Tireur</th>
            <th className="px-2 py-1.5 text-left">Échéance</th>
            <th className="px-2 py-1.5 text-right">Montant</th>
          </tr>
        </thead>
        <tbody>
          {d.items.map((i, k) => (
            <tr key={i.id} className="border-b border-neutral-200">
              <td className="px-2 py-1">{k + 1}</td>
              <td className="px-2 py-1">{PAYMENT_METHOD_LABELS[i.method]}</td>
              <td className="px-2 py-1 font-mono">{i.instrumentNumber}</td>
              <td className="px-2 py-1">{i.bank}</td>
              <td className="px-2 py-1">{i.drawer || i.partyName}</td>
              <td className="px-2 py-1">{formatDate(i.dueDate)}</td>
              <td className="px-2 py-1 text-right tnum">{formatAmount(i.amount)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="font-semibold">
            <td className="px-2 py-2" colSpan={6}>{d.items.length} effet(s) — Total</td>
            <td className="px-2 py-2 text-right tnum">{formatAmount(d.total)}</td>
          </tr>
        </tfoot>
      </table>
      <p className="mt-2 italic">{amountToWords(d.total)}</p>
      <Signatures left="Signature du remettant" right="Cachet de la banque" />
    </Sheet>
  );
}

export function PrintStatement() {
  const { kind: slug, id } = useParams();
  const [params] = useSearchParams();
  const kind = kindFromSlug(slug);
  const from = params.get("from") ?? "";
  const to = params.get("to") ?? "";
  const { me } = useAuth();
  const q = useStatement(kind, Number(id), from, to);
  const st = q.data;
  useAutoPrint(!!st && !!me, st ? `Relevé ${st.party.name}` : "");
  if (loadFailed(q)) return <LoadError query={q} notFound="Compte introuvable" />;
  if (!st) return <div className="flex h-full items-center justify-center"><Spinner /></div>;
  return (
    <Sheet title="Relevé de compte" date={new Date().toISOString().slice(0, 10)}>
      <div className="mt-6 flex items-end justify-between">
        <div className="text-[10.5px] text-neutral-600">
          Période : {from ? `du ${formatDate(from)}` : "depuis l'origine"} {to ? `au ${formatDate(to)}` : "à ce jour"}
        </div>
        <PartyBox label={kind === "customer" ? "Client" : "Fournisseur"} p={st.party} />
      </div>
      <div className="mt-6"><StatementTable st={st} print /></div>
      <p className="mt-4 text-[11px]">
        {st.closing >= 0
          ? kind === "customer" ? "Solde en notre faveur" : "Solde en votre faveur"
          : kind === "customer" ? "Solde en votre faveur" : "Solde en notre faveur"}
        {" : "}<span className="font-semibold">{formatAmount(Math.abs(st.closing))} DT</span>
      </p>
      {kind === "customer" && st.summary.pending > 0 && <p className="mt-1 text-[10px] text-neutral-600">Dont effets remis non encore encaissés : {formatAmount(st.summary.pending)} DT.</p>}
    </Sheet>
  );
}
