import type { ReactNode } from "react";
import { useLocation, useNavigate } from "react-router";
import { PageHeader, Tabs } from "@/components/ui/misc";
import { useHotkey } from "@/lib/hotkeys";
import { APP_VERSION } from "./content/changelog";
import { useHelpState } from "./state";

type Tab = "" | "cas" | "memoire" | "exemples" | "messages" | "nouveautes";

/** Frame of the handbook pages. */
export function HelpShell({ children, wide }: { children: ReactNode; wide?: boolean }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { hasNews } = useHelpState();
  const part = pathname.split("/")[2] ?? "";
  const tab: Tab = part === "cas" || part === "memoire" || part === "exemples" || part === "messages" || part === "nouveautes" ? part : "";
  useHotkey("escape", () => navigate("/help"), { enabled: pathname !== "/help" });
  return (
    <div className="flex h-full flex-col">
      <PageHeader help={false} title="Aide et manuel" subtitle="Posez une question : sur l'application, sur vos chiffres, sur ce qui vous arrive" actions={<span className="text-[12px] text-fg-subtle">Version {APP_VERSION}</span>}>
        <Tabs<Tab> value={tab} onChange={(v) => navigate(v ? `/help/${v}` : "/help")} tabs={[
          { value: "", label: "Demander" },
          { value: "cas", label: "Situations" },
          { value: "memoire", label: "Mémoire" },
          { value: "exemples", label: "S'entraîner" },
          { value: "messages", label: "Messages expliqués" },
          { value: "nouveautes", label: <>Nouveautés{hasNews && <span className="size-1.5 rounded-full bg-promo" aria-label="non lues" />}</> },
        ]} />
      </PageHeader>
      <div key={pathname.startsWith("/help/messages") ? "messages" : pathname} className="min-h-0 flex-1 overflow-y-auto" data-help-scroll>
        <div className={wide ? "mx-auto max-w-[1080px] px-8 py-8" : "mx-auto max-w-[780px] px-8 py-8"}>{children}</div>
      </div>
    </div>
  );
}

export const SectionTitle = ({ children, note, action }: { children: ReactNode; note?: ReactNode; action?: ReactNode }) => (
  <div className="mb-3 flex items-end justify-between gap-4">
    <div><h2 className="text-[16px] font-semibold tracking-[-0.02em]">{children}</h2>{note && <p className="mt-0.5 text-[13px] text-fg-muted">{note}</p>}</div>
    {action}
  </div>
);
