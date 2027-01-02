import { useEffect, useRef } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router";
import { ArrowLeft, ArrowRight, Check, ShieldOff } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader } from "@/components/ui/misc";
import { useAuth } from "@/lib/auth";
import { useHotkey } from "@/lib/hotkeys";
import { cn } from "@/lib/utils";
import { SettingsForm, useSettingsForm } from "./form";
import { AppearancePreview } from "../core/appearance-preview";
import { useSettingsMenu, type SettingsEntry } from "./menu";
import { pageDef, type SettingsPageId } from "./pages";
import { DocumentPreview } from "./preview";
import { SectionCard } from "./ui";

/** Added to the address of a page opened by the guided setup. */
export const GUIDE = "?guide=1";
export const guideSteps = (entries: SettingsEntry[]) => entries.filter((e) => e.page && pageDef(e.page).question);

export function SettingsPage({ page }: { page: SettingsPageId }) {
  // a form per page: changing page starts another one
  return <SettingsForm key={page}><Page page={page} /></SettingsForm>;
}

function Page({ page }: { page: SettingsPageId }) {
  const entries = useSettingsMenu();
  const entry = entries.find((e) => e.page === page);
  const { hasModule } = useAuth();
  const form = useSettingsForm();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { hash } = useLocation();
  const scroll = useRef<HTMLDivElement>(null);
  const steps = guideSteps(entries);
  const at = params.has("guide") ? steps.findIndex((e) => e.page === page) : -1;
  const guided = at >= 0;
  const def = pageDef(page);

  // in the guided setup, the keyboard starts on the first field (a choice not made must not look made)
  useEffect(() => {
    if (!guided || hash) return;
    const t = setTimeout(() => scroll.current?.querySelector<HTMLElement>("[data-setting] :is(input:checked, input:not([type=radio], [type=file]), textarea)")?.focus({ preventScroll: true }), 150);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guided]);

  const go = async (to: number) => {
    if (form.dirty && !(await form.save())) return;
    if (to < steps.length) return navigate(to < 0 ? "/settings" : steps[to].to + GUIDE);
    toast.success("Configuration terminée");
    navigate("/settings");
  };
  const save = () => void (form.dirty && form.save());
  useHotkey("mod+s", save, { inInputs: true });
  useHotkey("mod+enter", () => (guided ? void go(at + 1) : save()), { inInputs: true });

  if (!entry) {
    return <EmptyState icon={<ShieldOff size={18} />} title="Accès refusé">Votre rôle ne donne pas accès à cette page. Contactez un administrateur.</EmptyState>;
  }
  const changes = form.count === 1 ? "1 modification" : `${form.count} modifications`;
  const preview = page === "appearance" ? <AppearancePreview /> : (page === "company" || page === "texts") && (hasModule("sales") || hasModule("purchases")) && <DocumentPreview key={page} switchable={page === "texts"} />;

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title={guided ? "Configuration guidée" : def.label}
        subtitle={guided ? `Étape ${at + 1} sur ${steps.length} : ${def.label}` : def.hint}
        actions={
          <>
            {form.dirty && <span role="status" className="text-[12px] text-fg-muted">{changes}</span>}
            {form.dirty && <Button variant="ghost" onClick={form.discard}>Annuler</Button>}
            {guided
              ? <Button variant="ghost" onClick={() => void go(-1)}>Quitter le guide</Button>
              : (page !== "protection" || entry.sections.some((s) => s.id === "closing")) && <Button variant="primary" loading={form.saving} disabled={!form.dirty} onClick={save} shortcut="mod+s">Enregistrer</Button>}
          </>
        }
      >
        {guided && (
          <ol className="flex gap-1.5 px-6 pb-3" aria-label="Étapes">
            {steps.map((s, i) => (
              <li key={s.to} className="min-w-0 flex-1">
                <button type="button" aria-current={i === at ? "step" : undefined} onClick={() => i !== at && void go(i)} className="group w-full text-left">
                  <span className={cn("block h-1 rounded-full transition-colors", i <= at ? "bg-mark" : "bg-muted group-hover:bg-border-strong")} />
                  <span className={cn("mt-1.5 block truncate text-[11.5px]", i === at ? "font-medium" : "text-fg-muted group-hover:text-fg")}>{s.label}</span>
                </button>
              </li>
            ))}
          </ol>
        )}
      </PageHeader>
      <div className="flex min-h-0 flex-1">
        <div ref={scroll} className="min-w-0 flex-1 overflow-y-auto px-6 py-6">
          <div className="mx-auto flex max-w-[800px] flex-col gap-7">
            {guided && (
              <div>
                <h2 className="text-[22px] font-semibold tracking-[-0.025em]">{def.question}</h2>
                <p className="mt-1 text-[13px] text-fg-muted">{def.hint} Ce qui vous convient déjà peut rester tel quel.</p>
              </div>
            )}
            {entry.sections.map((s) => <SectionCard key={s.id} title={s.title} hint={s.hint} items={s.items}><s.Component /></SectionCard>)}
          </div>
        </div>
        {preview}
      </div>
      {guided && (
        <div className="flex items-center justify-between border-t border-border bg-panel px-6 py-3">
          <Button variant="ghost" icon={<ArrowLeft size={14} />} onClick={() => void go(at - 1)}>{at ? "Étape précédente" : "Vue d'ensemble"}</Button>
          <Button variant="primary" loading={form.saving} onClick={() => void go(at + 1)} shortcut="mod+enter" icon={at === steps.length - 1 ? <Check size={14} /> : <ArrowRight size={14} />}>
            {at === steps.length - 1 ? (form.dirty ? "Enregistrer et terminer" : "Terminer") : form.dirty ? "Enregistrer et continuer" : "Continuer"}
          </Button>
        </div>
      )}
    </div>
  );
}
