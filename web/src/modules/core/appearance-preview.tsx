import { useEffect, type CSSProperties, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ChartColumn, FileText, Package, Users } from "lucide-react";
import { menuShades, shades, shadeVars, type Look, type Shades } from "@app/shared";
import { CompanyMark } from "@/components/company-mark";
import { showLook } from "@/components/theme";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { useSettings, type SettingsSource } from "../settings/form";

/** `logo`: the picture itself, as a data URL. */
export type AppearanceRecord = Look & { logo: string | null };
export const APPEARANCE: SettingsSource<AppearanceRecord> = { path: "/core/settings/appearance", invalidate: [["me"], ["theme"]] };

const scope = (s: Shades) => {
  const { "color-scheme": colorScheme, ...vars } = shadeVars(s);
  return { ...vars, colorScheme } as CSSProperties;
};

/** A part of the page drawn with another look than the one in use. */
function Scene({ look, dark, className, menu, children }: { look: Look; dark?: boolean; className?: string; menu: ReactNode; children: ReactNode }) {
  const page = shades(look, !!dark);
  return (
    <span aria-hidden className={cn("flex overflow-hidden bg-bg text-fg", className)} style={scope(page)}>
      <span className="flex w-[34%] shrink-0 flex-col border-r border-border bg-bg text-fg" style={scope(menuShades(look, !!dark) ?? page)}>{menu}</span>
      <span className="flex min-w-0 flex-1 flex-col">{children}</span>
    </span>
  );
}

const line = (width: string, tone = "bg-fg-subtle/40") => <span className={cn("block h-1 rounded-full", tone)} style={{ width }} />;

/** The look at a glance, on its card. */
export function LookSketch({ look }: { look: Look }) {
  return (
    <Scene look={look} className="h-[92px] rounded-md ring-1 ring-black/10" menu={
      <span className="flex flex-col gap-1.5 p-2">
        <span className="mb-0.5 size-3 rounded-[3px] bg-accent" />
        <span className="-mx-1 flex h-3 items-center rounded-[3px] bg-panel px-1 ring-1 ring-border">{line("80%", "bg-fg")}</span>
        {line("75%", "bg-fg-muted")}{line("55%", "bg-fg-muted")}
      </span>
    }>
      <span className="flex h-6 items-center justify-between border-b border-border bg-panel px-2">{line("32%", "bg-fg")}<span className="h-3 w-7 rounded-[3px] bg-accent" /></span>
      <span className="flex flex-1 items-end gap-1 px-2 pb-2 pt-2.5">
        {[35, 60, 45, 80, 100].map((h, i) => <span key={i} className={cn("flex-1 rounded-t-[2px]", i === 4 ? "bg-mark/85" : "bg-mark/25")} style={{ height: `${h}%` }} />)}
      </span>
    </Scene>
  );
}

const MENU = [{ icon: ChartColumn, label: "Tableau de bord" }, { icon: FileText, label: "Factures", on: true }, { icon: Package, label: "Produits" }, { icon: Users, label: "Clients" }];

function Sample({ look, dark, logo, name }: { look: Look; dark?: boolean; logo: string | null; name: string }) {
  return (
    <Scene look={look} dark={dark} className="rounded-lg text-[11px] shadow-pop ring-1 ring-black/10" menu={
      <span className="flex flex-col gap-0.5 p-2">
        <span className="mb-2 flex items-center gap-2"><CompanyMark logo={logo} name={name} /><span className="truncate font-semibold">{name}</span></span>
        {MENU.map((m) => (
          <span key={m.label} className={cn("flex h-6 items-center gap-1.5 rounded px-1.5", m.on ? "bg-panel font-medium shadow-soft ring-1 ring-border" : "text-fg-muted")}>
            <m.icon size={12} className="shrink-0" /><span className="truncate">{m.label}</span>
          </span>
        ))}
      </span>
    }>
      <span className="flex h-10 items-center justify-between gap-2 border-b border-border bg-panel px-3">
        <span className="text-[12.5px] font-semibold">Factures</span>
        <span className="rounded-md bg-accent px-2 py-1 font-medium text-accent-fg shadow-soft">Nouvelle facture</span>
      </span>
      <span className="flex flex-col gap-2 p-3">
        <span className="overflow-hidden rounded-md border border-border bg-panel">
          <span className="block border-b border-border bg-subtle px-2 py-1 text-fg-muted">Client</span>
          {["Quincaillerie du Port", "Ben Salah Travaux", "Hôtel Les Palmiers"].map((x, i) => (
            <span key={x} className={cn("relative flex justify-between px-2 py-1", i === 1 && "bg-hover")}>
              {i === 1 && <span className="absolute inset-y-1 left-0 w-[2px] rounded-r bg-mark" />}
              <span className="truncate">{x}</span><span className="tnum text-fg-muted">{["1 240,000", "386,500", "2 915,200"][i]}</span>
            </span>
          ))}
        </span>
        <span className="block h-1.5 overflow-hidden rounded-full bg-muted"><span className="block h-full w-[64%] rounded-full bg-mark" /></span>
      </span>
    </Scene>
  );
}

/** Both displays side by side. Meanwhile the whole application wears the colours being chosen, for this user only. */
export function AppearancePreview() {
  const qc = useQueryClient();
  const { me } = useAuth();
  const v = useSettings(APPEARANCE).values?.v;
  const { color, tint, menu } = v ?? {};
  useEffect(() => {
    if (color && tint && menu) showLook({ color, tint, menu });
  }, [color, tint, menu]);
  // leaving: back to what is saved
  useEffect(() => () => {
    const saved = qc.getQueryData<AppearanceRecord>([APPEARANCE.path]);
    if (saved) showLook(saved);
  }, [qc]);
  return (
    <aside aria-label="Aperçu" className="hidden w-[min(36%,420px)] shrink-0 flex-col border-l border-border min-[1240px]:flex">
      <div className="flex h-11 shrink-0 items-center border-b border-border bg-panel px-4 text-[12.5px] font-medium">Aperçu</div>
      {v && (
        <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto bg-muted p-5">
          {[false, true].map((dark) => (
            <div key={String(dark)} className="flex flex-col gap-2">
              <span className="text-[12px] text-fg-muted">{dark ? "Affichage sombre" : "Affichage clair"}</span>
              <Sample look={v} dark={dark} logo={v.logo} name={me?.company.name || "Votre société"} />
            </div>
          ))}
          <p className="text-[12px] leading-relaxed text-fg-muted">Toute l'application suit votre choix pendant que vous essayez. Vos collègues ne le verront qu'une fois enregistré.</p>
        </div>
      )}
    </aside>
  );
}
