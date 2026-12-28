import type { ReactNode } from "react";
import { ArrowLeft, Check, ChevronsUpDown, Search } from "lucide-react";
import { computeDocument, formatAmount, formatQty, formatRate } from "@app/shared";
import { Kbd } from "@/components/ui/kbd";
import { Badge, Dot } from "@/components/ui/misc";
import { cn } from "@/lib/utils";
import { Spot } from "./player";

// Pieces of the application, drawn for the examples: same look, no behaviour of their own.

const NAV: { title?: string; items: string[] }[] = [
  { items: ["Tableau de bord"] },
  { title: "Ventes", items: ["Devis", "Bons de commande", "Bons de livraison", "Factures", "Avoirs"] },
  { title: "Achats", items: ["Commandes", "Réceptions", "Factures fourn."] },
  { title: "Règlements", items: ["Encaissements", "Effets"] },
  { title: "Gestion", items: ["Déclarations", "Produits", "État du stock", "Utilisateurs"] },
];

/** The window: menu, title bar, page, and what comes over it. */
export function Screen({ nav, title, number, status, back, actions, children, over }: {
  nav: string; title: ReactNode; number?: string; status?: "draft" | "validated"; back?: boolean; actions?: ReactNode; children: ReactNode; over?: ReactNode;
}) {
  return (
    <div className="flex h-full w-full overflow-hidden text-[12px]">
      <aside className="flex w-[146px] shrink-0 flex-col gap-2 border-r border-border bg-bg px-2 py-3">
        <div className="flex items-center gap-2 px-1.5 pb-1">
          <span className="flex size-5 items-center justify-center rounded bg-accent text-[10px] font-bold text-accent-fg">E</span>
          <span className="truncate text-[11px] font-semibold">Entreprise Exemple</span>
        </div>
        {NAV.map((g, i) => (
          <div key={i} className="flex flex-col">
            {g.title && <div className="px-1.5 pb-0.5 text-[9px] font-medium uppercase tracking-[0.05em] text-fg-subtle">{g.title}</div>}
            {g.items.map((x) => <div key={x} className={cn("truncate rounded px-1.5 py-[3px] text-[11px]", x === nav ? "bg-panel font-medium text-fg shadow-soft ring-1 ring-border" : "text-fg-muted")}>{x}</div>)}
          </div>
        ))}
      </aside>
      <main className="relative flex min-w-0 flex-1 flex-col bg-bg">
        <header className="flex h-[44px] shrink-0 items-center gap-2 border-b border-border bg-panel px-4">
          {back && <ArrowLeft size={14} className="text-fg-subtle" />}
          <span className="text-[13.5px] font-semibold tracking-[-0.01em]">{title}</span>
          {number && <span className="font-mono text-[12.5px] font-semibold">{number}</span>}
          {status && <span className="flex items-center gap-1.5 text-[11.5px] text-fg-muted"><Dot tone={status === "draft" ? "warn" : "ok"} />{status === "draft" ? "Brouillon" : "Validé"}</span>}
          <div className="ml-auto flex items-center gap-1.5">{actions}</div>
        </header>
        <div className="min-h-0 flex-1 p-4">{children}</div>
        {over}
      </main>
    </div>
  );
}

export function Btn({ children, primary, keys, icon }: { children: ReactNode; primary?: boolean; keys?: string; icon?: ReactNode }) {
  return (
    <span className={cn("inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 text-[12px] font-medium shadow-soft", primary ? "bg-accent text-accent-fg" : "border border-border bg-panel")}>
      {icon}
      {children}
      {keys && <Kbd className={cn(primary && "[&_kbd]:border-white/20 [&_kbd]:bg-white/10 [&_kbd]:text-current dark:[&_kbd]:border-black/20 dark:[&_kbd]:bg-black/10")}>{keys}</Kbd>}
    </span>
  );
}

export function Panel({ title, children, className, flush }: { title?: ReactNode; children: ReactNode; className?: string; flush?: boolean }) {
  return (
    <section className={cn("rounded-lg border border-border bg-panel shadow-soft", className)}>
      {title && <h4 className="border-b border-border px-3 py-2 text-[12px] font-semibold">{title}</h4>}
      <div className={flush ? "" : "p-3"}>{children}</div>
    </section>
  );
}

export function Box({ label, value, placeholder, caret, className, right, picker }: { label?: string; value?: ReactNode; placeholder?: string; caret?: boolean; className?: string; right?: boolean; picker?: boolean }) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1", className)}>
      {label && <span className="text-[11px] font-medium text-fg-muted">{label}</span>}
      <span className={cn("flex h-7 w-full items-center overflow-hidden whitespace-nowrap rounded-md border bg-panel px-2 text-[12px] shadow-soft", caret ? "border-fg/60 ring-2 ring-fg/10" : "border-border", right && "justify-end tnum")}>
        {value || (!caret && <span className="text-fg-subtle">{placeholder}</span>)}
        {caret && <span className="ml-px h-3.5 w-px animate-pulse bg-fg" />}
        {picker && <ChevronsUpDown size={12} className="ml-auto shrink-0 text-fg-subtle" />}
      </span>
    </div>
  );
}

export function Tick({ on, children }: { on: boolean; children?: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2 text-[12px]">
      <span className={cn("flex size-[14px] shrink-0 items-center justify-center rounded-[3px] border", on ? "border-accent bg-accent text-accent-fg" : "border-border-strong bg-panel")}>{on && <Check size={10} strokeWidth={3} />}</span>
      {children}
    </span>
  );
}

/** Choices under a search field. */
export function Options({ items, className }: { items: { a: string; b: string; c?: string; spot?: string }[]; className?: string }) {
  return (
    <div className={cn("absolute z-20 rounded-lg border border-border bg-panel p-1 shadow-pop animate-pop", className)}>
      {items.map((i, k) => {
        const row = (
          <div className={cn("flex h-7 w-full items-center gap-3 rounded-md px-2 text-[12px]", k === 0 && "bg-hover")}>
            <span className="w-[66px] shrink-0 font-mono text-[10.5px] text-fg-subtle">{i.a}</span>
            <span className="truncate">{i.b}</span>
            <span className="ml-auto whitespace-nowrap text-[11px] text-fg-subtle">{i.c}</span>
          </div>
        );
        return i.spot ? <Spot key={k} id={i.spot} block>{row}</Spot> : <div key={k}>{row}</div>;
      })}
    </div>
  );
}

export function Menu({ items, className }: { items: { label: string; spot?: string }[]; className?: string }) {
  return (
    <div className={cn("absolute z-20 w-[180px] rounded-lg border border-border bg-panel p-1 shadow-pop animate-pop", className)}>
      {items.map((i) => {
        const row = <div className={cn("flex h-7 items-center rounded-md px-2 text-[12px]", i.spot && "bg-hover")}>{i.label}</div>;
        return i.spot ? <Spot key={i.label} id={i.spot} block>{row}</Spot> : <div key={i.label}>{row}</div>;
      })}
    </div>
  );
}

export function Modal({ title, children, footer }: { title: string; children?: ReactNode; footer: ReactNode }) {
  return (
    <div className="absolute inset-0 z-30 flex justify-center bg-black/25 pt-[70px] dark:bg-black/50">
      <div className="h-fit w-[380px] rounded-lg border border-border bg-panel shadow-pop animate-pop">
        <div className="border-b border-border px-4 py-2.5 text-[13px] font-semibold">{title}</div>
        <div className="px-4 py-3 text-[12px] leading-relaxed text-fg-muted">{children}</div>
        <div className="flex justify-end gap-2 rounded-b-lg border-t border-border bg-subtle/50 px-4 py-2.5">{footer}</div>
      </div>
    </div>
  );
}

export const Toast = ({ children }: { children: ReactNode }) => (
  <div className="absolute bottom-3 right-3 z-20 flex items-center gap-2 rounded-lg border border-border bg-panel px-3 py-2 text-[12px] font-medium shadow-pop animate-pop"><Check size={13} className="text-ok" />{children}</div>
);

export function SearchLine({ value, caret, hint = "Ajouter un article : nom, référence ou code-barres…" }: { value?: string; caret?: boolean; hint?: string }) {
  return (
    <div className="flex h-9 w-full items-center gap-2 rounded-md border border-dashed border-border-strong/70 px-2.5 text-[12px]">
      <Search size={13} className="text-fg-subtle" />
      {value || (!caret && <span className="text-fg-subtle">{hint}</span>)}
      {caret && <span className="-ml-1.5 h-3.5 w-px animate-pulse bg-fg" />}
    </div>
  );
}

export function Table({ head, rows, widths }: { head: string[]; rows: ReactNode[][]; widths?: (string | undefined)[] }) {
  return (
    <table className="w-full text-[12px]">
      <thead className="text-[10px] uppercase tracking-[0.04em] text-fg-subtle">
        <tr className="border-b border-border">{head.map((h, i) => <th key={i} style={{ width: widths?.[i] }} className={cn("h-7 whitespace-nowrap px-3 font-medium", numeric(h) ? "text-right" : "text-left")}>{h}</th>)}</tr>
      </thead>
      <tbody>
        {rows.map((r, i) => <tr key={i} className="border-b border-border/70 last:border-0">{r.map((c, k) => <td key={k} className={cn("h-8 px-3", numeric(head[k]) && "text-right tnum")}>{c}</td>)}</tr>)}
      </tbody>
    </table>
  );
}
const NUMERIC = new Set(["Qté", "P.U. HT", "TVA", "Total HT", "Montant", "Reste", "Théorique", "Compté", "Écart", "Total TTC", "Prix"]);
const numeric = (h: string) => NUMERIC.has(h);

export interface MockLine { sku: string; name: string; qty: number; unit: string; price: number; taxBp?: number; note?: string }
const input = (l: MockLine) => ({ quantity: l.qty * 1000, unitPrice: l.price, discountBp: 0, taxBp: l.taxBp ?? 1900, fodec: false });
/** The amounts of the application itself, so that an example never shows a wrong total. */
export const totalsOf = (lines: MockLine[], stamp = 0) => computeDocument(lines.map(input), { stamp });

export function Lines({ lines, qty, children }: { lines: MockLine[]; qty?: (l: MockLine, i: number) => ReactNode; children?: ReactNode }) {
  const t = totalsOf(lines);
  return (
    <Panel flush>
      <Table
        head={["Référence", "Désignation", "Qté", "P.U. HT", "TVA", "Total HT"]}
        widths={["92px", undefined, "96px", "82px", "58px", "92px"]}
        rows={lines.map((l, i) => [
          <span className="font-mono text-[10.5px] text-fg-muted">{l.sku}</span>,
          <span>{l.name}{l.note && <span className="block text-[10.5px] text-fg-subtle">{l.note}</span>}</span>,
          qty?.(l, i) ?? <>{formatQty(l.qty * 1000)} <span className="text-fg-subtle">{l.unit}</span></>,
          formatAmount(l.price),
          <span className="text-fg-muted">{formatRate(l.taxBp ?? 1900)}</span>,
          <span className="font-medium">{formatAmount(t.lines[i].net)}</span>,
        ])}
      />
      {children && <div className="p-1.5">{children}</div>}
    </Panel>
  );
}

export function Totals({ lines, stamp = 0, label = "Net à payer TTC" }: { lines: MockLine[]; stamp?: number; label?: string }) {
  const t = totalsOf(lines, stamp);
  const Row = ({ k, v }: { k: string; v: number }) => <div className="flex justify-between text-fg-muted"><span>{k}</span><span className="tnum">{formatAmount(v)}</span></div>;
  return (
    <Panel flush className="w-[250px] self-start text-[12px]">
      <div className="flex flex-col gap-1 p-3">
        <Row k="Total HT" v={t.net} />
        {t.taxGroups.map((g) => <Row key={g.rateBp} k={`TVA ${formatRate(g.rateBp)}`} v={g.amount} />)}
        {stamp > 0 && <Row k="Timbre fiscal" v={stamp} />}
      </div>
      <div className="flex items-baseline justify-between rounded-b-lg border-t border-border bg-subtle/50 px-3 py-2">
        <span className="font-medium">{label}</span>
        <span className="text-[16px] font-semibold tracking-[-0.02em] tnum">{formatAmount(t.total)} <span className="text-[11px] font-normal text-fg-muted">DT</span></span>
      </div>
    </Panel>
  );
}

export { Badge };
