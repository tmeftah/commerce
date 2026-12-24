import type { ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { useAuth } from "@/lib/auth";
import { useHotkey } from "@/lib/hotkeys";
import { Kbd } from "./ui/kbd";

/** Link to another screen about the same customer or supplier (see the "party.links" slot). */
export function PartyLink({ to, perm, shortcut, hotkeys = false, children }: { to: string; perm: string | string[]; shortcut?: string; hotkeys?: boolean; children: ReactNode }) {
  const navigate = useNavigate();
  const { can } = useAuth();
  const active = hotkeys && !!shortcut && can(perm);
  useHotkey(shortcut ?? "__none", () => navigate(to), { enabled: active });
  if (!can(perm)) return null;
  return (
    // out of the Tab order: these sit in the middle of forms, and have their keys
    <Link to={to} tabIndex={active ? -1 : undefined} className="inline-flex items-center gap-1.5 whitespace-nowrap text-[12px] text-fg-muted underline-offset-2 hover:text-fg hover:underline">
      {children}
      {active && <Kbd>{shortcut!}</Kbd>}
    </Link>
  );
}
