import { createContext, useContext, useEffect, useId, useRef, type ReactNode } from "react";
import { useLocation } from "react-router";
import { cn } from "@/lib/utils";

/** Name of each setting, declared once with its section: the search and the row read it there. */
export interface SettingItem {
  id: string;
  label: string;
  keywords?: string;
  /** Kept on a screen of its own. */
  to?: string;
}

const Labels = createContext<SettingItem[]>([]);

export function SectionCard({ title, hint, items, children }: { title: string; hint?: ReactNode; items: SettingItem[]; children: ReactNode }) {
  return (
    <section>
      <h2 className="text-[13.5px] font-semibold tracking-[-0.01em]">{title}</h2>
      {hint && <p className="mt-0.5 max-w-[640px] text-[12.5px] text-fg-muted">{hint}</p>}
      <Labels.Provider value={items}>
        <div className="mt-2.5 divide-y divide-border rounded-lg border border-border bg-panel shadow-soft">{children}</div>
      </Labels.Provider>
    </section>
  );
}

/**
 * One setting: what it does on the left, its value on the right (or below, `wide`). `#id` in the address leads to it.
 * `group`: the value is made of several controls, which name themselves.
 */
export function SettingRow({ id, hint, error, changed, wide, group, children }: {
  id: string; hint?: ReactNode; error?: string; changed?: boolean; wide?: boolean; group?: boolean; children: ReactNode;
}) {
  const label = useContext(Labels).find((i) => i.id === id)?.label ?? id;
  const { hash, key } = useLocation();
  const box = useRef<HTMLDivElement>(null);
  const found = hash === `#${id}`;
  useEffect(() => {
    if (!found) return;
    box.current?.scrollIntoView({ block: "center" });
    box.current?.querySelector<HTMLElement>("input:checked, input:not([type=radio]), textarea, button")?.focus({ preventScroll: true });
  }, [found, key]);
  const labelId = useId();
  const Tag = group ? "div" : "label";
  return (
    <div ref={box} data-setting={id} className={cn("relative px-4 py-3.5", found && "setting-found")} key={found ? key : undefined}>
      <Tag {...(group && { role: "group", "aria-labelledby": labelId })} className={cn("flex", wide ? "flex-col gap-2.5" : "items-start justify-between gap-8")}>
        <span className={cn("min-w-0", !wide && "max-w-[520px] flex-1")}>
          <span id={labelId} className="text-[13px] font-medium">{label}{changed && <Changed />}</span>
          {hint && <span className="mt-0.5 block text-[12px] leading-relaxed text-fg-muted">{hint}</span>}
          {error && <span role="alert" className="mt-1 block text-[12px] text-danger">{error}</span>}
        </span>
        <span className={cn("block", wide ? "w-full" : "shrink-0")}>{children}</span>
      </Tag>
    </div>
  );
}

const Changed = () => <span role="img" aria-label="Pas encore enregistré" title="Pas encore enregistré" className="ml-1.5 inline-block size-1.5 rounded-full bg-warn align-middle" />;

/** On or off. The label of the row belongs to it. */
export function Switch({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <span className="relative mt-0.5 inline-flex cursor-pointer">
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} className="peer sr-only" />
      <span className="h-5 w-9 rounded-full bg-border-strong transition-colors peer-checked:bg-accent peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring" />
      <span className="absolute left-0.5 top-0.5 size-4 rounded-full bg-panel shadow-soft transition-transform peer-checked:translate-x-4" />
    </span>
  );
}

/** A few choices side by side: ← → move between them. */
export function Choices<T extends string>({ value, onChange, options, label, className }: { value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode }[]; label: string; className?: string }) {
  const name = useId();
  return (
    <span role="radiogroup" aria-label={label} className={cn("inline-flex rounded-md bg-subtle p-0.5 ring-1 ring-border", className)}>
      {options.map((o) => (
        <label key={o.value} className="cursor-pointer">
          <input type="radio" name={name} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} className="peer sr-only" />
          <span className="flex h-7 items-center rounded-[5px] px-3 text-[12.5px] font-medium text-fg-muted transition-colors hover:text-fg peer-checked:bg-panel peer-checked:text-fg peer-checked:shadow-soft peer-checked:ring-1 peer-checked:ring-border peer-focus-visible:outline-2 peer-focus-visible:outline-ring">{o.label}</span>
        </label>
      ))}
    </span>
  );
}

export type ControlMode = "off" | "warn" | "block";
const MODES: { value: ControlMode; label: string }[] = [{ value: "off", label: "Ne rien faire" }, { value: "warn", label: "Avertir" }, { value: "block", label: "Bloquer" }];
export const MODE_FACT: Record<ControlMode, string> = { off: "ignoré", warn: "averti", block: "bloqué" };

/** Ignore, warn or block, with what the choice means for the person who validates. `right`: who may go on when it blocks. */
export function ModeRow({ id, hint, mode, onMode, right, changed }: { id: string; hint: ReactNode; mode: ControlMode; onMode: (m: ControlMode) => void; right: string; changed: boolean }) {
  const label = useContext(Labels).find((i) => i.id === id)?.label ?? id;
  return (
    <SettingRow id={id} hint={hint} changed={changed} wide group>
      <span className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Choices label={label} value={mode} onChange={onMode} options={MODES} />
        <span aria-live="polite" className="min-w-[260px] flex-1 text-[12px] leading-relaxed text-fg-muted">
          {mode === "off" ? "La validation passe sans rien signaler."
            : mode === "warn" ? "Un avertissement s'affiche. Tout le monde peut confirmer et valider."
            : <>La validation est refusée. Seules les personnes qui ont le droit « {right} » peuvent confirmer.</>}
        </span>
      </span>
    </SettingRow>
  );
}

/** What a page is set to, in a few words, for the overview. */
export interface Fact { label: string; value: ReactNode; tone?: "warn" }
