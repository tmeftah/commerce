import { Link } from "react-router";
import { FILERS, upcomingObligations, type Obligation } from "@app/shared";
import { useAuth } from "@/lib/auth";
import { useMayOpen } from "@/lib/may-open";
import { formatDate, todayISO } from "@/lib/utils";
import { LoadError, loadFailed } from "@/components/load-error";
import { Badge, PageHeader } from "@/components/ui/misc";
import { useTaxSettings } from "./api";

const COVERAGE: Record<Obligation["coverage"], { label: string; tone: "ok" | "warn" | "neutral" }> = {
  ready: { label: "Prête", tone: "ok" },
  partial: { label: "En partie", tone: "warn" },
  none: { label: "Hors application", tone: "neutral" },
};
const daysTo = (date: string, today: string) => Math.round((Date.parse(date) - Date.parse(today)) / 86_400_000);
const inDays = (n: number) => (n === 0 ? "aujourd'hui" : n === 1 ? "demain" : `dans ${n} jours`);

/** Everything to declare, the nearest deadline first. */
export function ObligationsPage() {
  const q = useTaxSettings();
  const { hasModule } = useAuth();
  const mayOpen = useMayOpen();
  const today = todayISO();
  if (loadFailed(q)) return <LoadError query={q} />;
  if (!q.data) return null;
  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Échéances fiscales" subtitle={`${FILERS[q.data.filer].label} · dates décalées au jour ouvrable suivant ; vérifiez-les autour des fêtes religieuses`} />
      <div className="min-h-0 flex-1 overflow-auto px-6 py-5">
        <ol className="mx-auto max-w-[980px] overflow-hidden rounded-lg border border-border bg-panel shadow-soft">
          {upcomingObligations(today, q.data.filer).map((o) => {
            const days = daysTo(o.date, today);
            // what another module prepares is left to do elsewhere when that module is off
            const here = !o.needs || hasModule(o.needs);
            const coverage = COVERAGE[here ? o.coverage : "none"];
            return (
              <li key={o.id} className="grid grid-cols-[128px_minmax(0,1fr)_230px] gap-5 border-b border-border/70 px-5 py-4 last:border-0">
                <div>
                  <div className="text-[14px] font-semibold tnum">{formatDate(o.date)}</div>
                  <div className={days <= 10 ? "text-[12px] font-medium text-warn" : "text-[12px] text-fg-subtle"}>{inDays(days)}</div>
                </div>
                <div>
                  <div className="text-[13.5px] font-medium">{o.url && mayOpen(o.url) ? <Link to={o.url} className="hover:underline">{o.title}</Link> : o.title}</div>
                  <div className="text-[12px] text-fg-subtle">{o.to} · {o.frequency.toLowerCase()} · {o.rule}{o.toConfirm && " (à confirmer)"}</div>
                  <p className="mt-1.5 text-[12.5px] text-fg-muted">{o.content}</p>
                </div>
                <div>
                  <Badge tone={coverage.tone}>{coverage.label}</Badge>
                  <p className="mt-1.5 text-[12px] text-fg-muted">{here ? o.coverageNote : "À préparer avec votre expert-comptable"}</p>
                </div>
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
