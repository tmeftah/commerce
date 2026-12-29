import { useState } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { BarChart3, Table2 } from "lucide-react";
import { DOCUMENT_LABELS, formatAmount, formatQty, type DocumentType } from "@app/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { LoadError, loadFailed } from "@/components/load-error";
import { Card, EmptyState, PageHeader } from "@/components/ui/misc";
import { Kbd } from "@/components/ui/kbd";
import { TYPE_SLUGS } from "../sales/api";
import { RadarStrip } from "./radar";

interface Stats {
  month?: { net: number; total: number; n: number };
  series?: { month: string; net: number }[];
  topProducts?: { description: string; qty: number; net: number }[];
  drafts?: { type: DocumentType; n: number }[];
}

const monthLabel = (m: string) => new Intl.DateTimeFormat("fr-FR", { month: "short" }).format(new Date(`${m}-01T00:00:00`)).replace(".", "");
const monthLong = (m: string) => new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric" }).format(new Date(`${m}-01T00:00:00`));

export function Dashboard() {
  const { me, hasModule } = useAuth();
  const stats = useQuery({ queryKey: ["/sales/stats"], queryFn: () => api.get<Stats>("/sales/stats"), enabled: hasModule("sales") });
  const s = stats.data;
  const hour = new Date().getHours();

  return (
    <div className="flex h-full flex-col">
      <PageHeader title={`${hour < 18 ? "Bonjour" : "Bonsoir"}, ${me?.user.name.split(" ")[0]}`} subtitle={new Intl.DateTimeFormat("fr-FR", { dateStyle: "full" }).format(new Date())} />
      <div className="min-h-0 flex-1 overflow-auto px-6 py-5">
        <div className="mx-auto flex max-w-[1240px] flex-col gap-4">
          <RadarStrip />
          {loadFailed(stats) && <LoadError query={stats} />}
          {s?.month && (
            <div className="grid grid-cols-3 gap-4">
              <Kpi label="Chiffre d'affaires HT du mois" value={formatAmount(s.month.net)} unit="DT" />
              <Kpi label="Facturé TTC du mois" value={formatAmount(s.month.total)} unit="DT" />
              <Kpi label="Factures validées ce mois" value={String(s.month.n)} />
            </div>
          )}
          {s && <div className="grid grid-cols-[1fr_340px] gap-4">
            {s.series ? <RevenueChart series={s.series} /> : <div />}
            <Card title="Brouillons en cours">
              {s.drafts?.length ? (
                <div className="flex flex-col">
                  {s.drafts.map((d) => (
                    <Link key={d.type} to={`/sales/t/${TYPE_SLUGS[d.type]}?status=draft`} className="flex h-9 items-center justify-between border-b border-border/70 text-[12.5px] last:border-0 hover:text-fg">
                      <span className="text-fg-muted">{DOCUMENT_LABELS[d.type].many}</span>
                      <span className="tnum font-medium">{d.n}</span>
                    </Link>
                  ))}
                </div>
              ) : (
                <p className="text-[12.5px] text-fg-subtle">Aucun brouillon.</p>
              )}
            </Card>
          </div>}
          {s?.topProducts && s.topProducts.length > 0 && (
            <Card title="Meilleures ventes du mois (HT)" bodyClassName="p-0">
              <table className="w-full text-[12.5px]">
                <tbody>
                  {s.topProducts.map((p, i) => (
                    <tr key={i} className="border-b border-border/70 last:border-0">
                      <td className="h-9 w-[40px] pl-4 text-fg-subtle tnum">{i + 1}</td>
                      <td>{p.description}</td>
                      <td className="w-[120px] text-right text-fg-muted tnum">{formatQty(p.qty)}</td>
                      <td className="w-[150px] pr-4 text-right font-medium tnum">{formatAmount(p.net)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}
          {!hasModule("sales") && <EmptyState title="Bienvenue">Utilisez <Kbd>mod+k</Kbd> pour naviguer.</EmptyState>}
          <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-1 pt-4 text-[11.5px] text-fg-subtle">
            <span className="flex items-center gap-1.5"><Kbd>mod+k</Kbd> tout rechercher</span>
            <span className="flex items-center gap-1.5"><Kbd>g p</Kbd> produits</span>
            <span className="flex items-center gap-1.5"><Kbd>g f</Kbd> factures</span>
            <span className="flex items-center gap-1.5"><Kbd>shift+?</Kbd> tous les raccourcis</span>
          </div>
        </div>
      </div>
    </div>
  );
}

function Kpi({ label, value, unit }: { label: string; value: string; unit?: string }) {
  return (
    <div className="rounded-lg border border-border bg-panel px-4 py-3.5 shadow-soft">
      <div className="text-[12px] text-fg-muted">{label}</div>
      <div className="mt-1 text-[24px] font-semibold tracking-[-0.025em] tnum">
        {value}
        {unit && <span className="ml-1 text-[13px] font-normal text-fg-subtle">{unit}</span>}
      </div>
    </div>
  );
}

/** Single-series monthly bars (last 12 months), hover tooltip, table alternative. */
function RevenueChart({ series }: { series: { month: string; net: number }[] }) {
  const [view, setView] = useState<"chart" | "table">("chart");
  const [hover, setHover] = useState<number | null>(null);
  // fill the 12-month window so empty months show as gaps
  const now = new Date();
  const months = Array.from({ length: 12 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - 11 + i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    return { month: key, net: series.find((x) => x.month === key)?.net ?? 0 };
  });
  const max = Math.max(...months.map((m) => m.net), 1);
  const H = 180;

  return (
    <Card
      title="Chiffre d'affaires HT — 12 mois"
      actions={
        <div className="flex rounded-md border border-border p-0.5">
          {(["chart", "table"] as const).map((v) => (
            <button key={v} onClick={() => setView(v)} aria-pressed={view === v} title={v === "chart" ? "Graphique" : "Tableau"} className={cn("rounded px-1.5 py-0.5 text-fg-subtle", view === v && "bg-subtle text-fg")}>
              {v === "chart" ? <BarChart3 size={13} /> : <Table2 size={13} />}
            </button>
          ))}
        </div>
      }
    >
      {view === "chart" ? (
        <div className="relative">
          <div className="flex items-end gap-[2px] border-b border-border" style={{ height: H }} onMouseLeave={() => setHover(null)}>
            {months.map((m, i) => {
              const h = m.net ? Math.max(3, (m.net / max) * (H - 24)) : 0;
              return (
                <div key={m.month} className="relative flex h-full flex-1 items-end justify-center" onMouseEnter={() => setHover(i)}>
                  <div
                    className={cn("w-[62%] max-w-[28px] rounded-t-[4px] transition-opacity", hover !== null && hover !== i ? "bg-fg/25" : "bg-fg/80")}
                    style={{ height: h }}
                  />
                  {hover === i && (
                    <div className="pointer-events-none absolute bottom-full z-10 mb-1 whitespace-nowrap rounded-md border border-border bg-panel px-2.5 py-1.5 text-[11.5px] shadow-pop" style={{ bottom: h + 6 }}>
                      <div className="text-fg-muted">{monthLong(m.month)}</div>
                      <div className="font-medium tnum">{formatAmount(m.net)} DT</div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <div className="mt-1.5 flex gap-[2px]">
            {months.map((m) => (
              <div key={m.month} className="flex-1 text-center text-[10.5px] text-fg-subtle">{monthLabel(m.month)}</div>
            ))}
          </div>
        </div>
      ) : (
        <table className="w-full text-[12.5px]">
          <tbody>
            {months.map((m) => (
              <tr key={m.month} className="border-b border-border/70 last:border-0">
                <td className="h-7 capitalize text-fg-muted">{monthLong(m.month)}</td>
                <td className="text-right tnum">{formatAmount(m.net)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t border-border">
              <td className="h-8 text-fg-muted">Total</td>
              <td className="text-right font-semibold tnum">{formatAmount(months.reduce((s, m) => s + m.net, 0))}</td>
            </tr>
          </tfoot>
        </table>
      )}
    </Card>
  );
}
