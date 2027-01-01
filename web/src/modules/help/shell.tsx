import type { ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { Megaphone, MessageCirclePlus, StickyNote } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/misc";
import { useHotkey } from "@/lib/hotkeys";
import { cn } from "@/lib/utils";
import { useHelpState } from "./state";

/** Frame of the help: no section to choose, only the question, and what the team wrote down. `foot` stays in reach under the page. */
export function HelpShell({ children, foot, width = "max-w-[860px]" }: { children: ReactNode; foot?: ReactNode; width?: string }) {
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const { hasNews } = useHelpState();
  const home = pathname === "/help" && !search;
  useHotkey("escape", () => navigate("/help"), { enabled: !home });
  const quiet = (on: boolean) => cn("flex h-8 items-center gap-1.5 rounded-md px-2.5 text-[13px] hover:bg-hover hover:text-fg", on ? "font-medium text-fg" : "text-fg-muted");
  return (
    <div className="flex h-full flex-col">
      <PageHeader help={false} title="Aide" actions={<>
        {!home && <Button size="sm" icon={<MessageCirclePlus size={13} />} onClick={() => navigate("/help")}>Nouvelle question</Button>}
        <Link to="/help/memoire" className={quiet(pathname === "/help/memoire")}><StickyNote size={14} />Mémoire</Link>
        <Link to="/help/nouveautes" className={quiet(pathname === "/help/nouveautes")}><Megaphone size={14} />Nouveautés{hasNews && <span className="size-1.5 rounded-full bg-promo" aria-label="non lues" />}</Link>
      </>} />
      <div key={`${pathname}${search}`} className="min-h-0 flex-1 overflow-y-auto" data-help-scroll>
        <div className={cn("mx-auto px-8 py-8", width)}>{children}</div>
      </div>
      {foot && <div className="border-t border-border bg-bg py-3"><div className={cn("mx-auto px-8", width)}>{foot}</div></div>}
    </div>
  );
}

export const SectionTitle = ({ children, note, action }: { children: ReactNode; note?: ReactNode; action?: ReactNode }) => (
  <div className="mb-3 flex items-end justify-between gap-4">
    <div><h2 className="text-[16px] font-semibold tracking-[-0.02em]">{children}</h2>{note && <p className="mt-0.5 text-[13px] text-fg-muted">{note}</p>}</div>
    {action}
  </div>
);
