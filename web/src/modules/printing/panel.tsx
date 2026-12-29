import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ArrowLeftRight, Plus, X } from "lucide-react";
import { BANDS, contentWidth, fieldsOf, fitCols, FUNCTIONS, LIMITS, normalizeSearch, PAGE_RULES, PAPER, paperOf, PRINT_FONTS, setRows, sheetWidth, type Band, type PageRule, type PaperId, type PrintField, type PrintFont, type PrintKind, type PrintTemplate, type Range, type Sheet, type TemplateRow } from "@app/shared";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Checkbox, Field, Input, Select } from "@/components/ui/input";
import { Tabs } from "@/components/ui/misc";

export type PanelTab = "fields" | "formulas" | "row" | "page";
type Change = (fn: (t: PrintTemplate) => PrintTemplate, key?: string) => void;

const shown = (n: number) => String(Math.round(n * 100) / 100).replace(".", ",");
/** A size, taken when leaving the field or with Enter. */
function Num({ value, onValue, min, max, suffix = "mm", ...rest }: { value: number | null; onValue: (n: number) => void; min: number; max: number; suffix?: string; "aria-label"?: string }) {
  const [text, setText] = useState<string | null>(null);
  const done = () => {
    const n = text === null ? NaN : Number(text.trim().replace(",", "."));
    if (text?.trim() && Number.isFinite(n)) onValue(Math.max(min, Math.min(max, Math.round(n * 100) / 100)));
    setText(null);
  };
  return (
    <span className="relative block">
      <Input {...rest} inputMode="decimal" className="tnum pr-8 text-right" placeholder={value === null ? "divers" : undefined} value={text ?? (value === null ? "" : shown(value))} onFocus={(e) => e.target.select()} onChange={(e) => setText(e.target.value)} onBlur={done} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); done(); } }} />
      <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[11.5px] text-fg-subtle">{suffix}</span>
    </span>
  );
}

/** A formula typed in the panel: applied when leaving the field. */
function Condition({ value, onValue }: { value: string; onValue: (s: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const done = () => { const s = text.trim().replace(/^=/, ""); if (s !== value) onValue(s); };
  return <Input value={text} maxLength={500} spellCheck={false} placeholder="Totaux.Remise>0" onChange={(e) => setText(e.target.value)} onBlur={done} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); done(); } }} />;
}

export const FIELD_TYPE = "application/x-print-field";

/** The data of the document: each with its name and what it is worth in the document the template is tried on. */
function Fields({ kind, sheet, onField }: { kind: PrintKind; sheet: Sheet; onField: (key: string) => void }) {
  const [q, setQ] = useState("");
  const groups = useMemo(() => {
    const words = normalizeSearch(q).split(" ").filter(Boolean);
    const out = new Map<string, PrintField[]>();
    for (const f of fieldsOf(kind)) {
      const hay = normalizeSearch(`${f.key} ${f.label} ${f.group}`);
      if (words.every((w) => hay.includes(w))) out.set(f.group, [...(out.get(f.group) ?? []), f]);
    }
    return [...out];
  }, [q, kind]);
  return (
    <>
      <div className="sticky top-0 z-10 bg-panel px-3 pb-2 pt-3"><Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Chercher un champ" /></div>
      <div className="px-1.5 pb-4">
        <p className="px-2 pb-2 text-[11.5px] text-fg-subtle">Cliquez pour ajouter à la cellule, ou glissez sur la feuille.</p>
        {groups.map(([name, fields]) => (
          <section key={name} className="mb-2">
            <h4 className="px-2 py-1 text-[11.5px] font-medium text-fg-subtle">{name}{fields[0].line && " (une valeur par ligne)"}</h4>
            {fields.map((f) => {
              const value = sheet.example(f.key).replace(/\n/g, ", ");
              return (
                <button
                  key={f.key} type="button" tabIndex={-1} draggable title={`{${f.key}}`} className="flex w-full cursor-grab flex-col rounded-md px-2 py-1 text-left hover:bg-hover"
                  onMouseDown={(e) => e.button !== 0 && e.preventDefault()} onDragStart={(e) => { e.dataTransfer.setData(FIELD_TYPE, f.key); e.dataTransfer.effectAllowed = "copy"; }} onClick={() => onField(f.key)}
                >
                  <span className="text-[12.5px]">{f.label}</span>
                  <span className="w-full truncate text-[11.5px] text-fg-subtle">{value || "vide dans cet essai"}</span>
                </button>
              );
            })}
          </section>
        ))}
        {!groups.length && <p className="px-2 py-6 text-center text-[12.5px] text-fg-muted">Aucun champ ne correspond.</p>}
      </div>
    </>
  );
}

const FORMULAS: [title: string, names: string[]][] = [
  ["Conditions", ["SI", "ET", "OU", "NON", "VIDE", "AVEC"]],
  ["Calculs", ["SOMME", "MOYENNE", "MIN", "MAX", "NB", "NBVAL", "ARRONDI", "ABS"]],
  ["Textes", ["LETTRES", "JOINDRE", "MAJUSCULE", "MINUSCULE", "GAUCHE", "DROITE", "NBCAR"]],
  ["Dates", ["JOUR", "MOIS", "ANNEE"]],
];
/** To work something out from the fields. Most templates need none. */
function Formulas({ onFunction }: { onFunction: (name: string) => void }) {
  return (
    <div className="px-1.5 pb-4 pt-3">
      <p className="px-2 pb-2 text-[11.5px] leading-snug text-fg-muted">Pour calculer, ou écrire selon une condition. Une formule commence par = et occupe toute la cellule.</p>
      {FORMULAS.map(([title, names]) => (
        <section key={title} className="mb-2">
          <h4 className="px-2 py-1 text-[11.5px] font-medium text-fg-subtle">{title}</h4>
          {names.map((name) => (
            <button key={name} type="button" tabIndex={-1} className="flex w-full flex-col rounded-md px-2 py-1 text-left hover:bg-hover" onClick={() => onFunction(name)}>
              <span className="text-[12.5px]"><span className="font-medium">{name}</span> : {FUNCTIONS[name].help.toLocaleLowerCase("fr")}</span>
              <span className="break-all text-[11.5px] text-fg-subtle">={FUNCTIONS[name].example}</span>
            </button>
          ))}
        </section>
      ))}
    </div>
  );
}

const Section = ({ children }: { children: ReactNode }) => <div className="flex flex-col gap-3 p-4">{children}</div>;

function Row({ t, range: { r1, r2 }, change }: { t: PrintTemplate; range: Range; change: Change }) {
  const rows = t.rows.slice(r1, r2 + 1);
  const first = rows[0];
  const same = <K extends keyof TemplateRow>(k: K) => rows.every((r) => r[k] === first[k]);
  const set = (x: Partial<Omit<TemplateRow, "cells">>, key?: string) => change((now) => setRows(now, r1, r2, x), key);
  const edge = rows.every((r) => r.band === "header" || r.band === "footer");
  return (
    <Section>
      <div className="text-[13px] font-medium">{r1 === r2 ? `Ligne ${r1 + 1}` : `Lignes ${r1 + 1} à ${r2 + 1}`}</div>
      <Field label="Type de ligne" hint={same("band") ? BANDS[first.band].hint : undefined}>
        <Select value={same("band") ? first.band : ""} onChange={(e) => { const band = e.target.value as Band; set({ band, ...(band === "header" || band === "footer" ? {} : { on: undefined }) }); }}>
          {!same("band") && <option value="" disabled>Plusieurs types</option>}
          {(Object.keys(BANDS) as Band[]).map((b) => <option key={b} value={b}>{BANDS[b].label}</option>)}
        </Select>
      </Field>
      {edge && (
        <Field label="Sur quelles pages">
          <Select value={same("on") ? first.on ?? "all" : ""} onChange={(e) => set({ on: e.target.value === "all" ? undefined : (e.target.value as PageRule) })}>
            {!same("on") && <option value="" disabled>Plusieurs choix</option>}
            {(Object.keys(PAGE_RULES) as PageRule[]).map((p) => <option key={p} value={p}>{PAGE_RULES[p]}</option>)}
          </Select>
        </Field>
      )}
      <Field label="Hauteur minimale" hint="Un texte long agrandit la ligne."><Num value={same("h") ? first.h : null} min={1} max={400} onValue={(h) => set({ h })} /></Field>
      <Checkbox checked={rows.every((r) => !!r.hideEmpty)} onChange={(v) => set({ hideEmpty: v || undefined })} label="Masquer si vide" hint="La ligne ne s'imprime pas quand tous ses champs sont vides." />
      <Checkbox checked={rows.every((r) => !!r.keep)} onChange={(v) => set({ keep: v || undefined })} label="Garder avec la suivante" hint="Jamais séparées par un saut de page." />
      <Field label="Imprimer seulement si" hint="Une formule, par exemple Totaux.Remise>0. Vide : toujours."><Condition value={same("if") ? first.if ?? "" : ""} onValue={(s) => set({ if: s || undefined })} /></Field>
    </Section>
  );
}

const MARGINS = ["Haut", "Droite", "Bas", "Gauche"];
function Page({ t, change }: { t: PrintTemplate; change: Change }) {
  const paper = paperOf(t.page);
  const page = (x: Partial<PrintTemplate["page"]>) => change((now) => ({ ...now, page: { ...now.page, ...x } }));
  const [w, max] = [sheetWidth(t), contentWidth(t)];
  return (
    <Section>
      <Field label="Papier"><Select value={t.page.size} onChange={(e) => page({ size: e.target.value as PaperId, ...(PAPER[e.target.value as PaperId].h === null ? { landscape: false } : {}) })}>{(Object.keys(PAPER) as PaperId[]).map((p) => <option key={p} value={p}>{PAPER[p].label}</option>)}</Select></Field>
      {paper.h !== null && <Field label="Orientation"><Select value={t.page.landscape ? "l" : "p"} onChange={(e) => page({ landscape: e.target.value === "l" })}><option value="p">Portrait</option><option value="l">Paysage</option></Select></Field>}
      <div>
        <div className="mb-1 text-[12px] font-medium text-fg-muted">Marges</div>
        <div className="grid grid-cols-2 gap-2">
          {[0, 2, 3, 1].map((i) => (
            <label key={i} className="flex flex-col gap-0.5 text-[11.5px] text-fg-subtle">{MARGINS[i]}
              <Num aria-label={`Marge ${MARGINS[i].toLowerCase()}`} value={t.page.margins[i]} min={0} max={80} onValue={(n) => page({ margins: t.page.margins.map((m, k) => (k === i ? n : m)) as PrintTemplate["page"]["margins"] })} />
            </label>
          ))}
        </div>
      </div>
      {Math.abs(w - max) > 0.6 && (
        <div className="rounded-md border border-border bg-subtle px-3 py-2 text-[12px] text-fg-muted">
          Les colonnes font {shown(Math.round(w))} mm, la page {shown(Math.round(max))} mm.
          <Button size="sm" className="mt-2" icon={<ArrowLeftRight size={13} />} disabled={max < t.cols.length * 1.5} onClick={() => change(fitCols)}>Ajuster à la page</Button>
        </div>
      )}
      <div className="grid grid-cols-[1fr_88px] gap-2">
        <Field label="Police"><Select value={t.font} onChange={(e) => change((now) => ({ ...now, font: e.target.value as PrintFont }))}>{(Object.keys(PRINT_FONTS) as PrintFont[]).map((f) => <option key={f} value={f}>{PRINT_FONTS[f].label}</option>)}</Select></Field>
        <Field label="Taille"><Num value={t.size} min={4} max={48} suffix="pt" onValue={(size) => change((now) => ({ ...now, size }))} /></Field>
      </div>
      {paper.h !== null && <Checkbox checked={!!t.fill} onChange={(v) => change((now) => ({ ...now, fill: v || undefined }))} label="Étirer le tableau" hint="Il descend jusqu'en bas de la page, les totaux dessous." />}
      <div>
        <div className="mb-1 text-[12px] font-medium text-fg-muted">Exemplaires</div>
        <div className="flex flex-col gap-1.5">
          {t.copies.map((copy, i) => (
            <div key={i} className="flex gap-1">
              <Input aria-label={`Exemplaire ${i + 1}`} value={copy} maxLength={40} onChange={(e) => change((now) => ({ ...now, copies: now.copies.map((c, k) => (k === i ? e.target.value : c)) }), `copy${i}`)} />
              <Button variant="ghost" size="icon" aria-label="Retirer" title="Retirer" onClick={() => change((now) => ({ ...now, copies: now.copies.filter((_, k) => k !== i) }))}><X size={14} /></Button>
            </div>
          ))}
          <Button size="sm" className="self-start" icon={<Plus size={13} />} disabled={t.copies.length >= LIMITS.copies} onClick={() => change((now) => ({ ...now, copies: now.copies.length ? [...now.copies, "Duplicata"] : ["Original", "Duplicata"] }))}>{t.copies.length ? "Ajouter" : "Original et duplicata"}</Button>
          <span className="text-[11.5px] text-fg-subtle">{t.copies.length ? "Tout s'imprime une fois par exemplaire. Son nom est le champ Impression.Exemplaire." : "Un seul exemplaire, sans nom."}</span>
        </div>
      </div>
    </Section>
  );
}

export function Panel({ tab, onTab, kind, sheet, range, change, onField, onFunction }: {
  tab: PanelTab; onTab: (t: PanelTab) => void; kind: PrintKind; sheet: Sheet; range: Range; change: Change; onField: (key: string) => void; onFunction: (name: string) => void;
}) {
  return (
    <aside className="flex w-[270px] shrink-0 flex-col border-l border-border bg-panel" data-help="print-panel">
      <Tabs value={tab} onChange={onTab} className="border-b border-border px-3" tabs={[{ value: "fields", label: "Champs" }, { value: "formulas", label: "Formules" }, { value: "row", label: "Ligne" }, { value: "page", label: "Page" }]} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        {tab === "fields" ? <Fields kind={kind} sheet={sheet} onField={onField} /> : tab === "formulas" ? <Formulas onFunction={onFunction} /> : tab === "row" ? <Row key={`${range.r1}-${range.r2}`} t={sheet.template} range={range} change={change} /> : <Page t={sheet.template} change={change} />}
      </div>
    </aside>
  );
}
