import { useState } from "react";
import { AlertTriangle } from "lucide-react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { WithSettings, type SettingsSource, type SettingsValues } from "./form";
import { SettingRow } from "./ui";

interface Numbered { numberFormat: string; prefixes: Record<string, string> }

const YEAR = String(new Date().getFullYear());
/** The first number of the year with this format. */
export const exampleNumber = (format: string, prefix: string) =>
  format.replace("{PREFIX}", prefix).replace("{YYYY}", YEAR).replace("{YY}", YEAR.slice(2)).replace(/\{SEQ(\d)?\}/, (_, n) => "1".padStart(n ? Number(n) : 1, "0"));

const FORMATS = ["{PREFIX}{YY}-{SEQ5}", "{PREFIX}-{YYYY}-{SEQ5}", "{PREFIX}{YYYY}{SEQ5}", "{PREFIX}{SEQ4}/{YY}"];
const PARTS = [["{PREFIX}", "Préfixe"], ["{YYYY}", `Année (${YEAR})`], ["{YY}", `Année (${YEAR.slice(2)})`], ["{SEQ5}", "Compteur (00001)"], ["{SEQ4}", "Compteur (0001)"], ["{SEQ}", "Compteur (1)"]];

/** `ids`: the rows of the format and of the prefixes, declared with the section. */
export function NumberingSettings<T extends Numbered>({ source, ids, types }: { source: SettingsSource<T>; ids: [string, string]; types: { key: string; label: string }[] }) {
  // every module keeps its numbering in the same shape
  return <WithSettings source={source as unknown as SettingsSource<Numbered>}>{(s) => <Rows s={s} ids={ids} types={types} />}</WithSettings>;
}

function Rows({ s: { v, set, errors, changed }, ids, types }: { s: SettingsValues<Numbered>; ids: [string, string]; types: { key: string; label: string }[] }) {
  const [free, setFree] = useState(false);
  const own = free || !FORMATS.includes(v.numberFormat);
  const sample = v.prefixes[types[0].key] ?? "";
  const used = types.map((t) => (v.prefixes[t.key] ?? "").trim());
  const twice = types.filter((_, i) => used[i] && used.indexOf(used[i]) !== used.lastIndexOf(used[i]));
  const card = (on: boolean) => cn("flex h-9 cursor-pointer items-center rounded-md border px-3 text-[12.5px] transition-colors peer-focus-visible:outline-2 peer-focus-visible:outline-ring", on ? "border-fg bg-panel font-medium ring-1 ring-fg" : "border-border text-fg-muted hover:border-border-strong hover:text-fg");
  return (
    <>
      <SettingRow id={ids[0]} hint="Le compteur repart à 1 en janvier et ne laisse aucun trou. Changer de forme en cours d'année ne le remet pas à zéro." error={errors.numberFormat} changed={changed("numberFormat")} wide group>
        <span role="radiogroup" aria-label="Forme du numéro" className="flex flex-wrap gap-2">
          {FORMATS.map((f) => (
            <label key={f}>
              <input type="radio" name={ids[0]} className="peer sr-only" checked={!own && v.numberFormat === f} onChange={() => { setFree(false); set("numberFormat", f); }} />
              <span className={cn(card(!own && v.numberFormat === f), "font-mono")}>{exampleNumber(f, sample)}</span>
            </label>
          ))}
          <label>
            <input type="radio" name={ids[0]} className="peer sr-only" checked={own} onChange={() => setFree(true)} />
            <span className={card(own)}>Autre forme…</span>
          </label>
        </span>
        {own && (
          <span className="mt-3 block rounded-md bg-subtle p-3">
            <span className="flex items-center gap-3">
              <Input aria-label="Format" className="max-w-[320px] font-mono" value={v.numberFormat} invalid={!!errors.numberFormat} onChange={(e) => set("numberFormat", e.target.value)} />
              <span className="font-mono text-[12.5px]">{exampleNumber(v.numberFormat, sample)}</span>
            </span>
            <span className="mt-2 flex flex-wrap items-center gap-1.5 text-[12px] text-fg-muted">
              Ajouter à la fin :
              {PARTS.map(([part, label]) => <button key={part} type="button" onClick={() => set("numberFormat", v.numberFormat + part)} className="h-6 rounded border border-border bg-panel px-2 text-[11.5px] text-fg hover:border-border-strong">{label}</button>)}
            </span>
            <span className="mt-2 block text-[12px] text-fg-muted">L'année et le compteur sont obligatoires.</span>
          </span>
        )}
      </SettingRow>
      <SettingRow id={ids[1]} hint="Quelques lettres qui disent de quel document il s'agit." changed={changed("prefixes")} wide group>
        <span className="grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-x-8 gap-y-2">
          {types.map((t) => (
            <label key={t.key} className="flex items-center gap-3">
              <span className="min-w-0 flex-1 truncate text-[12.5px]" title={t.label}>{t.label}</span>
              <Input className="w-[64px] font-mono" maxLength={10} value={v.prefixes[t.key] ?? ""} onChange={(e) => set("prefixes", { ...v.prefixes, [t.key]: e.target.value.toUpperCase() })} />
              <span className="w-[112px] truncate font-mono text-[12px] text-fg-muted">{exampleNumber(v.numberFormat, v.prefixes[t.key] ?? "")}</span>
            </label>
          ))}
        </span>
        {twice.length > 0 && (
          <span role="status" className="mt-3 flex items-start gap-2 text-[12px] text-warn">
            <AlertTriangle size={14} className="mt-px shrink-0" />
            {twice.map((t) => t.label).join(", ")} : même préfixe. Deux documents différents risquent de porter le même numéro.
          </span>
        )}
      </SettingRow>
    </>
  );
}
