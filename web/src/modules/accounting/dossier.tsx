import { Link, useSearchParams } from "react-router";
import { ChevronLeft, ChevronRight, Download } from "lucide-react";
import { formatAmount, periodLabel, shiftPeriod } from "@app/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useSave } from "@/lib/form";
import { useHotkey } from "@/lib/hotkeys";
import { useMayOpen } from "@/lib/may-open";
import { cn, formatDate, todayISO } from "@/lib/utils";
import { LoadError, loadFailed } from "@/components/load-error";
import { Button } from "@/components/ui/button";
import { Badge, Card, Dot, PageHeader } from "@/components/ui/misc";
import { capital, DOSSIER, useDossier } from "./api";

const SPANS = { month: { label: "Mois", months: 1 }, quarter: { label: "Trimestre", months: 3 }, year: { label: "Année", months: 12 } };
type Span = keyof typeof SPANS;

/** First month of the span that holds this one. */
function startOf(span: Span, period: string) {
  const { months } = SPANS[span];
  const m = Number(period.slice(5)) - 1;
  return shiftPeriod(period, -(m % months));
}
const title = (span: Span, from: string) =>
  span === "month" ? capital(periodLabel(from)) : span === "year" ? from.slice(0, 4) : `${Math.floor((Number(from.slice(5)) - 1) / 3) + 1}ᵉ trimestre ${from.slice(0, 4)}`.replace("1ᵉ ", "1ᵉʳ ");

const TONE = { block: "danger", warn: "warn", info: "neutral" } as const;

/** One Excel file with what an accountant needs to prepare or check the taxes. */
export function DossierPage() {
  const [params, setParams] = useSearchParams();
  const { can } = useAuth();
  const mayOpen = useMayOpen();
  const thisMonth = todayISO().slice(0, 7);
  const span = (Object.keys(SPANS) as Span[]).find((s) => s === params.get("span")) ?? "month";
  const asked = params.get("from") ?? "";
  // last month by default: the one to declare
  const from = startOf(span, /^20\d{2}-(0[1-9]|1[0-2])$/.test(asked) && asked <= thisMonth ? asked : shiftPeriod(thisMonth, -1));
  const end = shiftPeriod(from, SPANS[span].months - 1);
  const to = end > thisMonth ? thisMonth : end;
  const change = (s: Span, f: string) => setParams({ span: s, from: f }, { replace: true });
  const go = (n: number) => change(span, shiftPeriod(from, n * SPANS[span].months));
  const next = shiftPeriod(from, SPANS[span].months) <= thisMonth;
  const q = useDossier(from, to);
  const d = q.data;
  const file = useSave(() => api.download(`${DOSSIER}/file`, { from, to }), { once: true, success: "Dossier téléchargé" });
  const view = can("accounting.declaration.view");

  useHotkey("pageup", () => go(-1));
  useHotkey("pagedown", () => go(1), { enabled: next });
  useHotkey("mod+enter", () => file.mutate(undefined), { enabled: !!d });

  const open = d?.months.filter((m) => m.status !== "filed").length ?? 0;
  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title="Dossier fiscal"
        subtitle="Les chiffres et leurs justificatifs dans un fichier Excel, pour votre expert-comptable"
        actions={
          <>
            <div className="mr-2 flex rounded-md border border-border p-0.5">
              {(Object.keys(SPANS) as Span[]).map((s) => (
                <button key={s} aria-pressed={span === s} onClick={() => change(s, startOf(s, from))} className={cn("rounded px-2 py-1 text-[12px] text-fg-muted", span === s && "bg-subtle font-medium text-fg")}>{SPANS[s].label}</button>
              ))}
            </div>
            <Button size="icon" variant="ghost" onClick={() => go(-1)} title="Période précédente (PgUp)" aria-label="Période précédente"><ChevronLeft size={15} /></Button>
            <span className="w-[130px] text-center text-[13px] font-medium">{title(span, from)}</span>
            <Button size="icon" variant="ghost" disabled={!next} onClick={() => go(1)} title="Période suivante (PgDn)" aria-label="Période suivante"><ChevronRight size={15} /></Button>
            <Button variant="primary" icon={<Download size={14} />} disabled={!d} loading={file.isPending} onClick={() => file.mutate(undefined)} shortcut="mod+enter">Télécharger (Excel)</Button>
          </>
        }
      />
      <div className="min-h-0 flex-1 overflow-auto px-6 py-5">
        {loadFailed(q) ? <LoadError query={q} /> : d && (
          <div className="mx-auto grid max-w-[1180px] grid-cols-[minmax(0,1fr)_minmax(0,420px)] items-start gap-4">
            <div className="flex flex-col gap-4">
              <Card title="Contenu du fichier" bodyClassName="p-0">
                <Row name="Synthèse" text={`Déclaration ${d.months.length > 1 ? "de chaque mois, côte à côte" : "du mois, ligne par ligne"}`} />
                <Row name="Points à vérifier" text={d.checks.length ? `${d.checks.length} ${d.checks.length > 1 ? "points" : "point"}, avec les documents concernés` : "Rien à signaler"} />
                {d.sheets.map((s) => (
                  <Row key={s.name} name={s.name} count={s.rows} totals={s.totals} />
                ))}
              </Card>
              <Card title="Déclarations de la période" bodyClassName="p-0">
                {d.months.map((m) => (
                  <div key={m.period} className="flex h-10 items-center gap-4 border-b border-border/60 px-4 text-[12.5px] last:border-0">
                    <span className="w-[130px] font-medium">{view ? <Link className="hover:underline" to={`/accounting/declarations/${m.period}`}>{capital(periodLabel(m.period))}</Link> : capital(periodLabel(m.period))}</span>
                    <Badge tone={m.status === "filed" ? "ok" : "warn"}>{m.status === "filed" ? `Déposée le ${formatDate(m.filedOn)}` : "Provisoire"}</Badge>
                    <span className="flex-1 text-fg-muted">{m.status === "filed" ? "" : `à déposer avant le ${formatDate(m.deadline)}`}</span>
                    <span className="tnum font-medium">{formatAmount(m.total)}</span>
                  </div>
                ))}
              </Card>
            </div>
            <Card title={`Points à vérifier${d.checks.length ? ` (${d.checks.length})` : ""}`} bodyClassName="p-0">
              {open > 0 && <p className="border-b border-border/60 px-4 py-3 text-[12px] text-fg-muted">{open > 1 ? `${open} mois ne sont pas déclarés : leurs` : "Un mois n'est pas déclaré : ses"} chiffres peuvent encore changer. Le fichier le précise.</p>}
              {!d.checks.length && <p className="p-4 text-[12.5px] text-fg-muted">Rien à signaler.</p>}
              {d.checks.map((c, i) => (
                <div key={i} className="border-b border-border/60 px-4 py-3 text-[12.5px] last:border-0">
                  <div className="flex items-start gap-2 font-medium"><span className="flex h-[18px] items-center"><Dot tone={TONE[c.level]} /></span><span className="flex-1">{c.title}</span>{d.months.length > 1 && <span className="whitespace-nowrap font-normal text-fg-subtle">{periodLabel(c.period)}</span>}</div>
                  <p className="mt-0.5 pl-3.5 text-[12px] text-fg-muted">{c.detail}</p>
                  {c.items.slice(0, 3).map((x) => (
                    <div key={x.url + x.label} className="mt-1 truncate pl-3.5 text-[12px]">{mayOpen(x.url) ? <Link className="text-fg-muted underline decoration-border-strong underline-offset-2 hover:text-fg" to={x.url}>{x.label}</Link> : <span className="text-fg-muted">{x.label}</span>}</div>
                  ))}
                </div>
              ))}
            </Card>
          </div>
        )}
      </div>
    </div>
  );
}

/** One sheet of the workbook. */
function Row({ name, text, count, totals = [] }: { name: string; text?: string; count?: number; totals?: { label: string; amount: number }[] }) {
  return (
    <div className="grid grid-cols-[150px_minmax(0,1fr)] gap-4 border-b border-border/60 px-4 py-2.5 text-[12.5px] last:border-0">
      <span className="font-medium">{name}</span>
      <span className="text-fg-muted">
        {text ?? (count ? `${count} ${count > 1 ? "lignes" : "ligne"}` : "Aucune ligne")}
        {totals.length > 0 && (
          <span className="mt-0.5 flex flex-wrap gap-x-4 gap-y-0.5 text-[12px]">
            {totals.map((t) => <span key={t.label}>{t.label} <span className="tnum font-medium text-fg">{formatAmount(t.amount)}</span></span>)}
          </span>
        )}
      </span>
    </div>
  );
}
