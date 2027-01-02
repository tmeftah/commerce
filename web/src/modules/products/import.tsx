import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Check, Download, FileSpreadsheet, RotateCcw, Upload } from "lucide-react";
import {
  guessImportField, IMPORT_MODE_LABELS, IMPORT_MODES, normalizeSearch, PRODUCT_IMPORT_FIELDS,
  type ImportField, type ImportJob, type ImportMode, type ImportResult, type ImportRowResult,
} from "@app/shared";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useSave } from "@/lib/form";
import { useBack } from "@/lib/history";
import { useHotkey } from "@/lib/hotkeys";
import { cn } from "@/lib/utils";
import { LoadError, loadFailed } from "@/components/load-error";
import { DataTable } from "@/components/data-table";
import { Button, Spinner } from "@/components/ui/button";
import { Checkbox, inputClass } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Kbd } from "@/components/ui/kbd";
import { Badge, Card, EmptyState, PageHeader, Tabs } from "@/components/ui/misc";
import { useCatalogOptions } from "./api";
import { download, toCsv } from "@/lib/csv";
import { FileFormatError, isEmptyRow, readImportFile, type Cell, type Sheet } from "./import-file";

type Step = 1 | 2 | 3 | 4;
const STEPS = ["Fichier", "Correspondance", "Vérification", "Import"];
const ACTION_LABEL: Record<ImportRowResult["action"], string> = { create: "Créé", update: "Mis à jour", skip: "Ignoré", error: "Erreur" };
const ACTION_TONE: Record<ImportRowResult["action"], "ok" | "neutral" | "warn" | "danger"> = { create: "ok", update: "neutral", skip: "warn", error: "danger" };

/** 19998 → « 19 998 » */
const fmt = (n: number) => new Intl.NumberFormat("fr-FR").format(n);
const cellText = (c: Cell) => (c == null ? "" : typeof c === "number" ? String(c).replace(".", ",") : String(c));
/** Name of each column in the remembered mapping: two columns may have the same title. */
const columnNames = (headers: string[]) => headers.map((h, i) => { const before = headers.slice(0, i).filter((x) => x === h).length; return before ? `${h} (${before + 1})` : h; });
/** The titles come under a logo or an address at times: the first row with two names of fields, else the first that holds something. */
const titleRow = (s: Sheet | undefined) => {
  const named = (r: Sheet["rows"][number]) => r.filter((h) => guessImportField(String(h ?? ""), PRODUCT_IMPORT_FIELDS, new Set())).length >= 2;
  const rows = s?.rows ?? [];
  const found = rows.slice(0, 30).findIndex(named);
  return Math.max(0, found >= 0 ? found : rows.findIndex((r) => !isEmptyRow(r))) + 1;
};
const memoryKey = (headers: string[]) => `product-import:${normalizeSearch(headers.join("|"))}`;

export function ProductImportPage() {
  const back = useBack("/products");
  const qc = useQueryClient();
  const { can } = useAuth();
  const opts = useCatalogOptions();
  const [step, setStep] = useState<Step>(1);
  const [fileName, setFileName] = useState("");
  const [sheets, setSheets] = useState<Sheet[]>([]);
  const [sheetIdx, setSheetIdx] = useState(0);
  const [headerRow, setHeaderRow] = useState(1);
  const [mapping, setMapping] = useState<Record<number, string>>({});
  const [mode, setMode] = useState<ImportMode>(can("products.items.create") ? "upsert" : "update");
  const [createMissing, setCreateMissing] = useState(true);
  const [preview, setPreview] = useState<ImportResult | null>(null);
  const [done, setDone] = useState<ImportResult | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [progress, setProgress] = useState<ImportJob | null>(null);

  const sheet = sheets[sheetIdx];
  const headers = useMemo(() => (sheet?.rows[headerRow - 1] ?? []).map((c, i) => cellText(c).trim() || `Colonne ${i + 1}`), [sheet, headerRow]);
  const dataRows = useMemo(
    () => (sheet ? sheet.rows.slice(headerRow).map((cells, i) => ({ line: headerRow + 1 + i, cells })).filter((r) => !isEmptyRow(r.cells)) : []),
    [sheet, headerRow],
  );

  /** Every field a column can go to, according to the catalogue and the user's rights. */
  const fields = useMemo<ImportField[]>(() => {
    const base = PRODUCT_IMPORT_FIELDS.filter((f) => f.group !== "Fournisseur" || can("products.costs.view"));
    const prices: ImportField[] = can("products.prices.manage")
      ? (opts.data?.priceLists ?? []).filter((p) => p.isActive).map((p) => ({ key: `price:${p.id}`, label: `Prix ${p.name}`, group: "Prix", synonyms: [`prix ${p.name}`, `prix ${p.code}`, `pv ${p.name}`], hint: p.pricesIncludeTax ? "TTC" : "HT" }))
      : [];
    const attrs: ImportField[] = (opts.data?.attributes ?? []).map((a) => ({ key: `attr:${a.name}`, label: a.name, group: "Attributs", synonyms: [a.name] }));
    return [...base, ...prices, ...attrs];
  }, [opts.data, can]);

  // automatic mapping (or the one used last time for the same columns)
  useEffect(() => {
    if (!sheet || !headers.length || !opts.data) return;
    const saved = localStorage.getItem(memoryKey(headers));
    if (saved) {
      try {
        const m = JSON.parse(saved) as Record<string, string>;
        const used = new Set<string>();
        setMapping(Object.fromEntries(columnNames(headers).map((h, i) => [i, m[h] ?? ""] as const).filter(([, k]) => k && !used.has(k) && used.add(k))));
        return;
      } catch { /* fall back to guessing */ }
    }
    const taken = new Set<string>();
    const m: Record<number, string> = {};
    headers.forEach((h, i) => {
      const k = guessImportField(h, fields, taken);
      if (k) {
        m[i] = k;
        taken.add(k);
      }
    });
    setMapping(m);
  }, [sheet, headers, fields, opts.data]);

  const mapped = new Set(Object.values(mapping).filter(Boolean));
  const canCreate = can("products.items.create") && mode !== "update";
  const mappingIssues = [
    !mapped.has("sku") && "Associez une colonne à « Référence » : elle identifie chaque article.",
    canCreate && !mapped.has("name") && "Sans colonne « Désignation », seuls les articles existants pourront être mis à jour.",
  ].filter(Boolean) as string[];

  const buildRows = () =>
    dataRows.map((r) => ({
      line: r.line,
      values: Object.fromEntries(
        Object.entries(mapping)
          .filter(([, k]) => k)
          .map(([i, k]) => {
            const c = r.cells[Number(i)];
            return [k, typeof c === "string" ? c.trim() || null : c ?? null];
          }),
      ),
    }));

  /** Posts the rows, then follows the server-side job (run in slices) until it is done. */
  const runImport = useSave(
    async (dryRun: boolean): Promise<ImportResult> => {
      setProgress(null);
      try {
        let job = await api.post<ImportJob>("/products/import", { fileName, rows: buildRows(), options: { mode, createMissing, dryRun } });
        while (job.status === "running") {
          setProgress(job);
          await new Promise((r) => setTimeout(r, 400));
          job = await api.get<ImportJob>(`/products/import/${job.id}`);
        }
        if (job.status === "failed" || !job.result) throw new ApiError(500, "import_failed", job.error ?? "L'import a échoué.");
        return job.result;
      } finally {
        setProgress(null);
      }
    },
    {
      onSuccess: (r) => {
        if (r.dryRun) {
          setPreview(r);
          setStep(3);
          localStorage.setItem(memoryKey(headers), JSON.stringify(Object.fromEntries(Object.entries(mapping).map(([i, k]) => [columnNames(headers)[Number(i)], k]))));
        } else {
          setDone(r);
          setStep(4);
          qc.invalidateQueries({ queryKey: ["/products/items"] });
          qc.invalidateQueries({ queryKey: ["/products/options"] });
          qc.invalidateQueries({ queryKey: ["/products/lookup"] });
        }
      },
    },
  );

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setReading(true);
    setFileError(null);
    try {
      const s = await readImportFile(file);
      setSheets(s);
      setSheetIdx(0);
      setHeaderRow(titleRow(s[0]));
      setFileName(file.name);
      setPreview(null);
    } catch (e) {
      setFileError(e instanceof FileFormatError ? e.message : "Impossible de lire ce fichier.");
    } finally {
      setReading(false);
    }
  };

  const errorReport = (res: ImportResult) => {
    const byLine = new Map(res.rows.map((r) => [r.line, r]));
    const rows = dataRows.filter((r) => byLine.get(r.line)?.action === "error");
    download(
      `${fileName.replace(/\.[^.]+$/, "")}-erreurs.csv`,
      toCsv([["Ligne", ...headers, "Erreur"], ...rows.map((r) => [r.line, ...headers.map((_, i) => cellText(r.cells[i] ?? null)), byLine.get(r.line)!.messages.join(" · ")])]),
    );
  };

  const template = () => {
    const cols = ["Référence", "Désignation", "Catégorie", "Marque", "Unité", "TVA", "FODEC", "Code-barres"];
    if (can("products.costs.view")) cols.push("Fournisseur", "Réf. fournisseur", "Prix d'achat HT");
    if (can("products.prices.manage")) for (const p of opts.data?.priceLists.filter((x) => x.isActive) ?? []) cols.push(`Prix ${p.name}`);
    const sample = ["PERC-001", "Perceuse 600 W", "Outillage > Électroportatif", "Bosch", "pc", "19", "oui", "6191234567890"];
    if (can("products.costs.view")) sample.push("F001", "GSB-13", "145,000");
    download("modele-import-produits.csv", toCsv([cols, sample]));
  };

  const next = () => {
    if (step === 1 && sheet && dataRows.length) setStep(2);
    else if (step === 2 && mapped.has("sku") && !runImport.isPending) runImport.mutate(true);
    else if (step === 3 && preview && preview.summary.create + preview.summary.update > 0 && !runImport.isPending) runImport.mutate(false);
  };
  useHotkey("mod+enter", next, { inInputs: true });
  useHotkey("escape", () => (step === 2 || step === 3 ? setStep((step - 1) as Step) : back()), { enabled: !runImport.isPending });

  if (!can("products.items.create") && !can("products.items.edit")) return <EmptyState title="Accès refusé" />;
  if (loadFailed(opts)) return <LoadError query={opts} />;
  if (!opts.data) return <div className="flex h-full items-center justify-center text-fg-subtle"><Spinner /></div>;

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title={
          <span className="flex items-center gap-2.5">
            <button onClick={() => back()} className="rounded p-0.5 text-fg-subtle hover:bg-hover hover:text-fg" title="Retour (Esc)"><ArrowLeft size={16} /></button>
            Importer des produits
            {fileName && <span className="font-normal text-fg-muted">{fileName}</span>}
          </span>
        }
        actions={<Stepper step={step} />}
      />
      <div className="min-h-0 flex-1 overflow-auto">
        <div className="mx-auto flex max-w-[1100px] flex-col gap-4 px-6 py-5">
          {step === 1 && (
            <>
              <DropZone onFile={onFile} reading={reading} error={fileError} />
              {sheet && (
                <Card
                  title={<span className="flex items-center gap-2"><FileSpreadsheet size={14} className="text-fg-subtle" />{fmt(dataRows.length)} ligne(s) de données</span>}
                  actions={
                    <div className="flex items-center gap-3 text-[12px] text-fg-muted">
                      {sheets.length > 1 && (
                        <label className="flex items-center gap-2">Feuille
                          <Select className="h-7 w-[180px]" value={sheetIdx} onChange={(e) => { setSheetIdx(Number(e.target.value)); setHeaderRow(titleRow(sheets[Number(e.target.value)])); }}>
                            {sheets.map((s, i) => <option key={i} value={i}>{s.name}</option>)}
                          </Select>
                        </label>
                      )}
                      <label className="flex items-center gap-2">Ligne d'en-tête
                        <input type="number" min={1} max={Math.max(1, sheet.rows.length)} className={cn(inputClass, "h-7 w-[70px]")} value={headerRow} onChange={(e) => setHeaderRow(Math.max(1, Number(e.target.value) || 1))} />
                      </label>
                    </div>
                  }
                  bodyClassName="p-0 overflow-x-auto"
                >
                  <RawPreview rows={sheet.rows} headerRow={headerRow} />
                </Card>
              )}
              <div className="flex items-center justify-between">
                <button onClick={template} className="flex items-center gap-1.5 text-[12.5px] text-fg-muted hover:text-fg hover:underline"><Download size={13} /> Télécharger un modèle CSV</button>
                <Button variant="primary" disabled={!sheet || !dataRows.length} onClick={next} shortcut="mod+enter">Continuer</Button>
              </div>
            </>
          )}

          {step === 2 && sheet && (
            <>
              <Card title="Correspondance des colonnes" bodyClassName="p-0">
                <table className="w-full text-[12.5px]">
                  <thead className="text-[11px] uppercase tracking-[0.04em] text-fg-subtle">
                    <tr className="border-b border-border">
                      <th className="h-8 w-[220px] px-4 text-left font-medium">Colonne du fichier</th>
                      <th className="px-2 text-left font-medium">Exemples</th>
                      <th className="w-[300px] px-4 text-left font-medium">Champ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {headers.map((h, i) => {
                      const samples = dataRows.map((r) => cellText(r.cells[i] ?? null)).filter(Boolean).slice(0, 3);
                      const value = mapping[i] ?? "";
                      const field = fields.find((f) => f.key === value);
                      return (
                        <tr key={i} className={cn("border-b border-border/70 last:border-0", !value && "text-fg-muted")}>
                          <td className="px-4 py-1.5 font-medium">{h}</td>
                          <td className="max-w-0 truncate px-2 text-fg-muted" title={samples.join(" · ")}>{samples.join(" · ") || <span className="text-fg-subtle">vide</span>}</td>
                          <td className="px-4 py-1.5">
                            <Select autoFocus={i === 0} className={cn("h-8", value && "font-medium text-fg")} value={value} onChange={(e) => setMapping((m) => ({ ...m, [i]: e.target.value }))}>
                              <option value="">— Ignorer —</option>
                              {groupFields(fields, h).map(([group, list]) => (
                                <optgroup key={group} label={group}>
                                  {list.map((f) => (
                                    <option key={f.key} value={f.key} disabled={mapped.has(f.key) && value !== f.key}>
                                      {f.label}{f.hint && f.group === "Prix" ? ` (${f.hint})` : ""}
                                    </option>
                                  ))}
                                </optgroup>
                              ))}
                            </Select>
                            {field?.hint && field.group !== "Prix" && <div className="mt-0.5 text-[11px] text-fg-subtle">{field.hint}</div>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </Card>
              <Card title="Options">
                <div className="flex flex-col gap-3">
                  <div className="flex flex-col gap-1.5">
                    {IMPORT_MODES.filter((m) => (m === "update" ? can("products.items.edit") : can("products.items.create") && (m === "create" || can("products.items.edit")))).map((m) => (
                      <label key={m} className="flex cursor-pointer items-center gap-2.5 text-[13px]">
                        <input type="radio" name="mode" className="accent-[var(--accent)]" checked={mode === m} onChange={() => setMode(m)} />
                        {IMPORT_MODE_LABELS[m]}
                      </label>
                    ))}
                  </div>
                  <Checkbox
                    checked={createMissing}
                    onChange={setCreateMissing}
                    label="Créer les catégories, marques, fournisseurs et attributs inconnus"
                    hint="Sinon, une ligne qui en cite un inconnu est signalée en erreur. Les unités et taux de TVA doivent toujours exister."
                  />
                  <div className="text-[11.5px] text-fg-subtle">Une cellule vide ne modifie jamais la valeur existante d'un article.</div>
                </div>
              </Card>
              {mappingIssues.length > 0 && (
                <div className="flex flex-col gap-1 rounded-lg border border-warn/30 bg-warn/5 px-4 py-3 text-[12.5px] text-warn">
                  {mappingIssues.map((m) => <span key={m}>{m}</span>)}
                </div>
              )}
              {progress && <Progress job={progress} dryRun />}
              <div className="flex items-center justify-between">
                <Button variant="ghost" icon={<ArrowLeft size={14} />} disabled={runImport.isPending} onClick={() => setStep(1)}>Fichier</Button>
                <Button variant="primary" disabled={!mapped.has("sku")} loading={runImport.isPending} onClick={next} shortcut="mod+enter">Vérifier {fmt(dataRows.length)} ligne(s)</Button>
              </div>
            </>
          )}

          {step === 3 && preview && (
            <>
              <ResultView result={preview} dataRows={dataRows} mapping={mapping} />
              {progress && <Progress job={progress} />}
              <div className="flex items-center justify-between">
                <div className="flex gap-2">
                  <Button variant="ghost" icon={<ArrowLeft size={14} />} disabled={runImport.isPending} onClick={() => setStep(2)}>Correspondance</Button>
                  {preview.summary.error > 0 && <Button variant="ghost" icon={<Download size={14} />} onClick={() => errorReport(preview)}>Rapport des erreurs</Button>}
                </div>
                <Button variant="primary" icon={<Upload size={14} />} disabled={!(preview.summary.create + preview.summary.update)} loading={runImport.isPending} onClick={next} shortcut="mod+enter">
                  Importer {fmt(preview.summary.create + preview.summary.update)} ligne(s)
                </Button>
              </div>
            </>
          )}

          {step === 4 && done && (
            <>
              <div className="flex items-center gap-3 rounded-lg border border-ok/25 bg-ok/5 px-4 py-3 text-[13px]">
                <Check size={16} className="text-ok" />
                <span><span className="font-medium">Import terminé.</span> {fmt(done.summary.create)} article(s) créé(s), {fmt(done.summary.update)} mis à jour{done.summary.error ? `, ${fmt(done.summary.error)} ligne(s) en erreur non importée(s)` : ""}.</span>
              </div>
              <ResultView result={done} dataRows={dataRows} mapping={mapping} />
              <div className="flex items-center justify-between">
                <div className="flex gap-2">
                  <Button variant="ghost" icon={<RotateCcw size={14} />} onClick={() => { setSheets([]); setFileName(""); setPreview(null); setDone(null); setStep(1); }}>Importer un autre fichier</Button>
                  {done.summary.error > 0 && <Button variant="ghost" icon={<Download size={14} />} onClick={() => errorReport(done)}>Rapport des erreurs</Button>}
                </div>
                <Link to="/products"><Button variant="primary">Voir les produits</Button></Link>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function groupFields(fields: ImportField[], header: string): [string, ImportField[]][] {
  const groups = new Map<string, ImportField[]>();
  for (const f of fields) groups.set(f.group, [...(groups.get(f.group) ?? []), f]);
  // a column can also become a new variant attribute named after it
  const attrs = groups.get("Attributs") ?? [];
  if (!attrs.some((a) => normalizeSearch(a.label) === normalizeSearch(header))) {
    attrs.push({ key: `attr:${header}`, label: `Nouvel attribut « ${header} »`, group: "Attributs", synonyms: [] });
  }
  groups.set("Attributs", attrs);
  const label: Record<string, string> = { Attributs: "Attributs de variante", Prix: "Prix de vente" };
  return [...groups.entries()].map(([g, l]) => [label[g] ?? g, l]);
}

function Stepper({ step }: { step: Step }) {
  return (
    <ol className="flex items-center gap-1 text-[12px]">
      {STEPS.map((s, i) => (
        <li key={s} className="flex items-center gap-1">
          {i > 0 && <span className="mx-1 h-px w-5 bg-border" />}
          <span className={cn("flex size-5 items-center justify-center rounded-full border text-[10.5px] tnum", i + 1 < step ? "border-transparent bg-fg text-panel" : i + 1 === step ? "border-fg text-fg" : "border-border text-fg-subtle")}>
            {i + 1 < step ? <Check size={11} /> : i + 1}
          </span>
          <span className={i + 1 === step ? "font-medium text-fg" : "text-fg-subtle"}>{s}</span>
        </li>
      ))}
    </ol>
  );
}

function DropZone({ onFile, reading, error }: { onFile: (f: File | undefined) => void; reading: boolean; error: string | null }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <div>
      <button
        type="button"
        autoFocus
        onClick={() => input.current?.click()}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); onFile(e.dataTransfer.files[0]); }}
        className={cn(
          "flex w-full flex-col items-center justify-center gap-2 rounded-lg border border-dashed bg-panel px-6 py-10 text-center outline-none transition-colors focus-visible:border-mark/50 focus-visible:ring-2 focus-visible:ring-mark/10",
          over ? "border-fg/60 bg-subtle" : "border-border-strong hover:border-fg/40",
        )}
      >
        {reading ? <Spinner /> : <Upload size={20} className="text-fg-subtle" />}
        <span className="text-[13.5px] font-medium">Choisir un fichier ou le déposer ici</span>
        <span className="text-[12px] text-fg-muted">CSV (séparateur ; ou ,) ou Excel .xlsx — une ligne par article, première ligne = en-têtes</span>
        <span className="mt-1 text-[11.5px] text-fg-subtle"><Kbd>enter</Kbd> pour parcourir</span>
      </button>
      <input ref={input} type="file" accept=".csv,.txt,.tsv,.xlsx,.xlsm" className="hidden" onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ""; }} />
      {error && <div className="mt-2 text-[12.5px] text-danger">{error}</div>}
    </div>
  );
}

function RawPreview({ rows, headerRow }: { rows: Cell[][]; headerRow: number }) {
  const shown = rows.slice(0, headerRow + 6);
  const width = Math.max(...shown.map((r) => r.length), 0);
  return (
    <table className="w-full text-[12px]">
      <tbody>
        {shown.map((r, i) => (
          <tr key={i} className={cn("border-b border-border/70 last:border-0", i + 1 === headerRow && "bg-subtle font-medium", i + 1 < headerRow && "text-fg-subtle")}>
            <td className="w-[44px] px-3 py-1.5 text-right text-[11px] tnum text-fg-subtle">{i + 1}</td>
            {Array.from({ length: width }, (_, j) => (
              <td key={j} className="max-w-[200px] truncate whitespace-nowrap px-2 py-1.5">{cellText(r[j] ?? null)}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Where a background import stands: checking rows, then writing products. */
function Progress({ job, dryRun }: { job: ImportJob; dryRun?: boolean }) {
  const label = job.phase === "parse" ? "Analyse des lignes" : dryRun ? "Simulation de l'import" : "Enregistrement des articles";
  const pct = job.total ? Math.min(100, Math.round((job.done / job.total) * 100)) : 0;
  return (
    <div className="rounded-lg border border-border bg-panel px-4 py-3 shadow-soft" role="status" aria-live="polite">
      <div className="flex items-center justify-between text-[12.5px]">
        <span className="flex items-center gap-2 font-medium"><Spinner />{label}…</span>
        <span className="tnum text-fg-muted">{fmt(job.done)} / {fmt(job.total)} lignes · {pct} %</span>
      </div>
      <div className="mt-2.5 h-1 overflow-hidden rounded-full bg-hover">
        <div className="h-full rounded-full bg-mark transition-[width] duration-300" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

type Filter = "" | ImportRowResult["action"];
const PAGE = 200;
/** A long list of created names is cut short. */
const listShort = (l: string[], max = 12) => (l.length > max ? `${l.slice(0, max).join(", ")}… (+${fmt(l.length - max)})` : l.join(", "));

function ResultView({ result, dataRows, mapping }: { result: ImportResult; dataRows: { line: number; cells: Cell[] }[]; mapping: Record<number, string> }) {
  const [filter, setFilter] = useState<Filter>(result.summary.error ? "error" : "");
  const [limit, setLimit] = useState(PAGE);
  useEffect(() => setLimit(PAGE), [filter, result]);
  const nameCol = Number(Object.entries(mapping).find(([, k]) => k === "name")?.[0] ?? -1);
  const names = useMemo(() => new Map(dataRows.map((r) => [r.line, nameCol >= 0 ? cellText(r.cells[nameCol] ?? null) : ""])), [dataRows, nameCol]);
  const filtered = useMemo(() => result.rows.filter((r) => !filter || r.action === filter), [result, filter]);
  // thousands of rows would freeze the page: show them a page at a time
  const rows = filtered.slice(0, limit);
  const s = result.summary;
  const created = Object.entries(result.created).filter(([, l]) => l.length);
  const createdLabel: Record<string, string> = { categories: "Catégories", brands: "Marques", suppliers: "Fournisseurs", attributes: "Attributs" };
  return (
    <>
      <div className="grid grid-cols-4 gap-3">
        <Tile label={result.dryRun ? "À créer" : "Créés"} value={s.create} />
        <Tile label={result.dryRun ? "À mettre à jour" : "Mis à jour"} value={s.update} />
        <Tile label="Ignorées" value={s.skip} />
        <Tile label="En erreur" value={s.error} danger={s.error > 0} />
      </div>
      {created.length > 0 && (
        <div className="rounded-lg border border-border bg-panel px-4 py-3 text-[12.5px] text-fg-muted">
          <span className="font-medium text-fg">{result.dryRun ? "Seront aussi créés :" : "Créés aussi :"}</span>{" "}
          {created.map(([k, l]) => `${createdLabel[k]} : ${listShort(l)}`).join(" — ")}
        </div>
      )}
      <Card bodyClassName="p-0">
        <div className="border-b border-border px-2">
          <Tabs
            value={filter}
            onChange={setFilter}
            tabs={[
              { value: "", label: "Toutes", count: result.rows.length },
              { value: "error", label: "Erreurs", count: s.error, hidden: !s.error },
              { value: "create", label: result.dryRun ? "À créer" : "Créées", count: s.create, hidden: !s.create },
              { value: "update", label: result.dryRun ? "À mettre à jour" : "Mises à jour", count: s.update, hidden: !s.update },
              { value: "skip", label: "Ignorées", count: s.skip, hidden: !s.skip },
            ]}
          />
        </div>
        <div className="max-h-[50vh] overflow-auto">
          <DataTable
            dense
            rows={rows}
            rowKey={(r) => r.line}
            hotkeysEnabled={false}
            columns={[
              { key: "line", header: "Ligne", width: "70px", align: "right", cell: (r) => <span className="tnum text-fg-subtle">{r.line}</span> },
              { key: "sku", header: "Référence", width: "170px", cell: (r) => <span className="font-mono text-[12px]">{r.sku || "—"}</span> },
              { key: "name", header: "Désignation", cell: (r) => <span className="truncate">{names.get(r.line)}</span> },
              { key: "action", header: "Résultat", width: "120px", cell: (r) => <Badge tone={ACTION_TONE[r.action]}>{result.dryRun && r.action === "create" ? "À créer" : result.dryRun && r.action === "update" ? "À mettre à jour" : ACTION_LABEL[r.action]}</Badge> },
              { key: "msg", header: "Détail", width: "40%", cell: (r) => <span className={r.action === "error" ? "text-danger" : "text-fg-muted"}>{r.messages.join(" · ")}</span> },
            ]}
            empty={<div className="py-8 text-center text-[12.5px] text-fg-subtle">Aucune ligne</div>}
          />
          {filtered.length > rows.length && (
            <div className="flex items-center justify-center gap-3 border-t border-border py-2.5 text-[12px] text-fg-muted">
              <span className="tnum">{fmt(rows.length)} sur {fmt(filtered.length)} lignes</span>
              <Button variant="ghost" size="sm" onClick={() => setLimit((l) => l + PAGE * 5)}>Afficher plus</Button>
            </div>
          )}
        </div>
      </Card>
    </>
  );
}

function Tile({ label, value, danger }: { label: string; value: number; danger?: boolean }) {
  return (
    <div className="rounded-lg border border-border bg-panel px-4 py-3 shadow-soft">
      <div className="text-[11.5px] text-fg-muted">{label}</div>
      <div className={cn("mt-1 text-[20px] font-semibold tracking-[-0.02em] tnum", danger && "text-danger")}>{fmt(value)}</div>
    </div>
  );
}
