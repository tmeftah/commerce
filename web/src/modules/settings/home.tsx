import { useRef, useState, type KeyboardEvent } from "react";
import { Link, useNavigate } from "react-router";
import { AlertTriangle, ArrowRight, Search, ShieldOff } from "lucide-react";
import { tejMatricule } from "@app/shared";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader } from "@/components/ui/misc";
import { Kbd } from "@/components/ui/kbd";
import { useAuth } from "@/lib/auth";
import { useHotkey } from "@/lib/hotkeys";
import { cn } from "@/lib/utils";
import { searchSettings, useSettingsMenu, type SettingsEntry } from "./menu";
import { GUIDE, guideSteps } from "./page";
import { SETTINGS_GROUPS } from "./pages";
import type { Fact } from "./ui";

/** Everything that can be set and what it is set to now, with a search and a guided setup. */
export function SettingsHome() {
  const entries = useSettingsMenu();
  const [q, setQ] = useState("");
  if (!entries.length) return <EmptyState icon={<ShieldOff size={18} />} title="Accès refusé">Votre rôle ne donne accès à aucun réglage. Contactez un administrateur.</EmptyState>;
  const steps = guideSteps(entries);
  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Paramètres" subtitle="Tout ce qui se règle, et comment c'est réglé aujourd'hui" />
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-6">
        <div className="mx-auto flex max-w-[1080px] flex-col gap-7">
          <SettingSearch entries={entries} q={q} onQ={setQ} />
          {!q.trim() && (
            <>
              <Missing entries={entries} />
              {steps.length > 1 && (
                <section className="flex items-center justify-between gap-6 rounded-lg border border-border bg-panel px-5 py-4 shadow-soft">
                  <div>
                    <h2 className="text-[14px] font-semibold tracking-[-0.01em]">Configuration guidée</h2>
                    <p className="mt-0.5 text-[12.5px] text-fg-muted">{steps.length} questions, dans l'ordre utile : {steps.map((s) => s.label.toLowerCase()).join(", ")}. Vos réglages actuels servent de point de départ.</p>
                  </div>
                  <StartGuide to={steps[0].to + GUIDE} />
                </section>
              )}
              {SETTINGS_GROUPS.map((g) => {
                const list = entries.filter((e) => e.group === g.id);
                return list.length > 0 && (
                  <section key={g.id}>
                    <h2 className="mb-2.5 text-[13.5px] font-semibold tracking-[-0.01em]">{g.label}</h2>
                    <div className="grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-3">{list.map((e) => <EntryCard key={e.to} entry={e} />)}</div>
                  </section>
                );
              })}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function StartGuide({ to }: { to: string }) {
  const navigate = useNavigate();
  return <Button variant="primary" icon={<ArrowRight size={14} />} onClick={() => navigate(to)}>Commencer</Button>;
}

function EntryCard({ entry: e }: { entry: SettingsEntry }) {
  return (
    <Link to={e.to} className="group flex flex-col rounded-lg border border-border bg-panel p-4 shadow-soft transition-colors hover:border-border-strong">
      <span className="flex items-center gap-2.5">
        <e.icon size={16} strokeWidth={1.75} className="shrink-0 text-fg-muted" />
        <span className="text-[13.5px] font-medium">{e.label}</span>
        <ArrowRight size={14} className="ml-auto text-fg-subtle opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" />
      </span>
      {e.facts.length > 0
        ? <span className="mt-3 flex flex-col gap-1">{e.facts.map((f) => <Facts key={f.id} use={f.use} />)}</span>
        : <span className="mt-2 text-[12px] leading-relaxed text-fg-muted">{e.hint}</span>}
    </Link>
  );
}

/** A component of its own: each module reads its settings with its own hook. */
function Facts({ use: useFacts }: { use: () => Fact[] | undefined }) {
  const facts = useFacts();
  if (!facts) return <span className="h-[18px]" />;
  return facts.map((f) => (
    <span key={f.label} className="flex items-baseline justify-between gap-4 text-[12px]">
      <span className="shrink-0 text-fg-muted">{f.label}</span>
      <span className={cn("min-w-0 truncate tnum", f.tone === "warn" && "font-medium text-warn")}>{f.value}</span>
    </span>
  ));
}

/** What the company can't do without. */
function Missing({ entries }: { entries: SettingsEntry[] }) {
  const { me, can, hasModule } = useAuth();
  if (!can("core.settings.manage") || !entries.some((e) => e.page === "company")) return null;
  const c = me?.company ?? {};
  const list = [
    ...(!c.matriculeFiscal ? [{ id: "matriculeFiscal", text: hasModule("sales") ? "Le matricule fiscal manque : aucune facture ne peut être validée." : "Le matricule fiscal manque." }]
      : !tejMatricule(c.matriculeFiscal) ? [{ id: "matriculeFiscal", text: "Le matricule fiscal a une forme inhabituelle : vérifiez-le." }] : []),
    ...(!c.address ? [{ id: "address", text: "L'adresse manque sur vos documents." }] : []),
  ];
  if (!list.length) return null;
  return (
    <section aria-label="À compléter" className="rounded-lg border border-warn/30 bg-warn/5">
      {list.map((x) => (
        <Link key={x.id} to={`/settings/company#${x.id}`} className="flex items-center gap-2.5 px-4 py-2.5 text-[13px] hover:underline">
          <AlertTriangle size={15} className="shrink-0 text-warn" />{x.text}<span className="ml-auto font-medium">Compléter</span>
        </Link>
      ))}
    </section>
  );
}

function SettingSearch({ entries, q, onQ }: { entries: SettingsEntry[]; q: string; onQ: (q: string) => void }) {
  const navigate = useNavigate();
  const input = useRef<HTMLInputElement>(null);
  const [active, setActive] = useState(0);
  useHotkey("/", () => input.current?.focus());
  const hits = searchSettings(entries, q).slice(0, 12);
  const move = (to: number) => {
    setActive(to);
    document.getElementById(`setting-hit-${to}`)?.scrollIntoView({ block: "nearest" });
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape" && q) {
      e.preventDefault();
      onQ("");
    } else if (hits.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      move((active + (e.key === "ArrowDown" ? 1 : hits.length - 1)) % hits.length);
    } else if (e.key === "Enter" && hits[active]) {
      e.preventDefault();
      navigate(hits[active].to);
    }
  };
  return (
    <div>
      <div className="flex h-11 items-center gap-2.5 rounded-lg border border-border bg-panel px-3.5 shadow-soft focus-within:border-fg/60 focus-within:ring-2 focus-within:ring-fg/10">
        <Search size={16} className="shrink-0 text-fg-subtle" />
        <input
          ref={input} autoFocus role="combobox" aria-label="Chercher un réglage" aria-expanded={hits.length > 0} aria-controls="setting-hits" aria-activedescendant={hits.length ? `setting-hit-${active}` : undefined}
          autoComplete="off" spellCheck={false} placeholder="Chercher un réglage : timbre, stock négatif, RIB, préfixe…" className="h-full min-w-0 flex-1 bg-transparent text-[14px] !outline-none"
          value={q} onChange={(e) => { onQ(e.target.value); setActive(0); }} onKeyDown={onKeyDown}
        />
        <Kbd>{q ? "escape" : "/"}</Kbd>
      </div>
      {q.trim() && (hits.length ? (
        <div id="setting-hits" role="listbox" aria-label="Réglages trouvés" className="mt-3 overflow-hidden rounded-lg border border-border bg-panel p-1 shadow-soft">
          {hits.map((h, i) => (
            <Link key={h.id} id={`setting-hit-${i}`} role="option" aria-selected={i === active} tabIndex={-1} to={h.to} onMouseMove={() => i !== active && setActive(i)} className={cn("flex h-10 items-center gap-3 rounded-md px-3", i === active && "bg-hover")}>
              <h.entry.icon size={15} strokeWidth={1.75} className="shrink-0 text-fg-subtle" />
              <span className="truncate text-[13px] font-medium">{h.label}</span>
              {h.id !== h.entry.to && <span className="ml-auto shrink-0 text-[12px] text-fg-muted">{h.entry.label}{h.section && h.section !== h.label ? `, ${h.section}` : ""}</span>}
            </Link>
          ))}
        </div>
      ) : <p className="mt-6 text-center text-[13px] text-fg-muted">Aucun réglage ne correspond à « {q.trim()} ». Essayez un autre mot, ou <button type="button" className="font-medium text-fg underline underline-offset-2" onClick={() => { onQ(""); input.current?.focus(); }}>voyez tous les réglages</button>.</p>)}
    </div>
  );
}
