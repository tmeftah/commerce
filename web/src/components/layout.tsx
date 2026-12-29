import { DropdownMenu } from "radix-ui";
import { Link, matchPath, NavLink, Outlet, useLocation, useMatch, useNavigate } from "react-router";
import { ArrowLeft, ArrowRight, BookOpen, ChevronsUpDown, KeyRound, LogOut, Moon, Search } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { hasUnsaved } from "@/lib/unsaved";
import { BACK_KEYS, FORWARD_KEYS, useHistoryNav } from "@/lib/history";
import { shortcutLabel, useHotkey } from "@/lib/hotkeys";
import { useCurrentSection } from "@/lib/nav-section";
import { cn, isMac, modKey } from "@/lib/utils";
import { HelpPanel } from "@/modules/help/panel";
import { useHelpState } from "@/modules/help/state";
import { TourCoach } from "@/modules/help/tour";
import { activeModules } from "@/modules/registry";
import type { CommandDef, NavItem } from "@/modules/types";
import { useConfirm } from "./ui/dialog";
import { CommandPalette } from "./command-palette";
import { ShortcutsHelp } from "./shortcuts-help";
import { Kbd } from "./ui/kbd";
import { toggleTheme } from "./theme";

function NavEntry({ item }: { item: NavItem }) {
  const navigate = useNavigate();
  useHotkey(item.shortcut ?? "__none", () => navigate(item.to), { enabled: !!item.shortcut });
  const matches = !!useMatch({ path: item.to, end: !!item.exact });
  const isActive = useCurrentSection() === item.to || matches;
  return (
    <Link
      to={item.to}
      aria-current={isActive ? "page" : undefined}
      className={cn(
        "group flex h-[30px] items-center gap-2.5 rounded-md px-2 text-[13px] transition-colors",
        isActive ? "bg-panel font-medium text-fg shadow-soft ring-1 ring-border" : "text-fg-muted hover:bg-hover hover:text-fg",
      )}
    >
      <item.icon size={15} strokeWidth={1.75} className="shrink-0" />
      <span className="truncate">{item.label}</span>
      {item.shortcut && <Kbd className="ml-auto opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">{item.shortcut}</Kbd>}
    </Link>
  );
}

/** The handbook, always in the same place whatever the menu holds. */
function HelpEntry() {
  const { hasNews } = useHelpState();
  return (
    <NavLink to="/help" className={({ isActive }) => cn("mb-1 flex h-[30px] items-center gap-2.5 rounded-md px-2 text-[13px] transition-colors", isActive ? "bg-panel font-medium text-fg shadow-soft ring-1 ring-border" : "text-fg-muted hover:bg-hover hover:text-fg")}>
      <BookOpen size={15} strokeWidth={1.75} className="shrink-0" />
      Aide et manuel
      {hasNews && <span className="size-1.5 rounded-full bg-promo" title="Nouveautés à découvrir" aria-label="Nouveautés à découvrir" />}
      <Kbd className="ml-auto">f1</Kbd>
    </NavLink>
  );
}

/** Shortcut of a palette command ("c f"), usable from any screen. */
function CommandHotkey({ command }: { command: CommandDef }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  // already there: keep what is being typed
  useHotkey(command.shortcut!, () => pathname !== command.to && navigate(command.to));
  return null;
}

/** ← → through the pages visited. */
function HistoryButtons() {
  const { canBack, canForward, back, forward } = useHistoryNav();
  // on a Mac the browser handles its own keys, and only it knows when a field needs them
  useHotkey(BACK_KEYS, () => canBack && back(), { enabled: !isMac });
  useHotkey(FORWARD_KEYS, () => canForward && forward(), { enabled: !isMac });
  const button = "flex size-6 items-center justify-center rounded-md text-fg-muted transition-colors hover:bg-hover hover:text-fg disabled:pointer-events-none disabled:opacity-30";
  return (
    <div className="ml-auto flex shrink-0">
      <button className={button} disabled={!canBack} onClick={back} aria-label="Page précédente" title={`Page précédente (${shortcutLabel(BACK_KEYS).join(" ")})`}><ArrowLeft size={14} /></button>
      <button className={button} disabled={!canForward} onClick={forward} aria-label="Page suivante" title={`Page suivante (${shortcutLabel(FORWARD_KEYS).join(" ")})`}><ArrowRight size={14} /></button>
    </div>
  );
}

export function Layout() {
  const { me, can, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const confirm = useConfirm();
  const signOut = async () => {
    if (hasUnsaved() && !(await confirm({ title: "Se déconnecter sans enregistrer ?", message: "Les modifications seront perdues.", danger: true, confirmLabel: "Se déconnecter" }))) return;
    const from = location.pathname;
    await logout();
    navigate("/login", { state: { from } });
  };
  const mods = activeModules(me);
  const visible = (n: NavItem) => !n.perm || can(n.perm);
  const settings = mods.flatMap((m) => m.settings ?? []).filter(visible);
  const commands = mods.flatMap((m) => m.commands ?? []).filter((c) => c.shortcut && (!c.perm || can(c.perm)));
  const focus = mods.some((m) => m.routes.some((r) => r.focus && matchPath(r.path, location.pathname)));
  const initials = me?.user.name.split(" ").map((s) => s[0]).slice(0, 2).join("").toUpperCase();

  return (
    <div className="flex h-full">
      <aside className={cn("no-print w-[248px] shrink-0 flex-col border-r border-border bg-bg", focus ? "hidden" : "flex")}>
        <div className="flex h-[56px] items-center gap-2.5 pl-4 pr-3">
          <div className="flex size-7 items-center justify-center rounded-md bg-accent text-[12px] font-bold text-accent-fg">{(me?.company.name ?? "G")[0]}</div>
          <div className="min-w-0">
            <div className="truncate text-[13px] font-semibold tracking-[-0.01em]">{me?.company.name}</div>
            <div className="text-[11px] text-fg-subtle">Gestion commerciale</div>
          </div>
          <HistoryButtons />
        </div>

        <button
          onClick={() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: modKey === "⌘", ctrlKey: modKey !== "⌘", bubbles: true }))}
          className="mx-3 mb-3 flex h-8 items-center gap-2 rounded-md border border-border bg-panel px-2.5 text-[12.5px] text-fg-subtle shadow-soft transition-colors hover:border-border-strong hover:text-fg-muted"
        >
          <Search size={14} />
          Rechercher…
          <Kbd className="ml-auto">mod+k</Kbd>
        </button>

        <nav className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-3 pb-3">
          {mods.map((m) => {
            const items = m.nav.filter(visible);
            if (!items.length) return null;
            return (
              <div key={m.id} className="flex flex-col gap-0.5">
                {m.id !== "home" && <div className="px-2 pb-1 text-[11px] font-medium uppercase tracking-[0.05em] text-fg-subtle">{m.label}</div>}
                {items.map((n) => <NavEntry key={n.to} item={n} />)}
              </div>
            );
          })}
          {settings.length > 0 && (
            <div className="mt-auto flex flex-col gap-0.5 pt-2">
              <div className="px-2 pb-1 text-[11px] font-medium uppercase tracking-[0.05em] text-fg-subtle">Paramètres</div>
              {settings.map((n) => <NavEntry key={n.to} item={n} />)}
            </div>
          )}
        </nav>

        <div className="border-t border-border p-2">
          <HelpEntry />
          <DropdownMenu.Root>
            <DropdownMenu.Trigger className="flex w-full items-center gap-2.5 rounded-md p-1.5 text-left outline-none hover:bg-hover focus-visible:bg-hover">
              <span className="flex size-7 items-center justify-center rounded-full bg-muted text-[11px] font-semibold text-fg-muted">{initials}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[12.5px] font-medium">{me?.user.name}</span>
                <span className="block truncate text-[11px] text-fg-subtle">@{me?.user.username}</span>
              </span>
              <ChevronsUpDown size={14} className="text-fg-subtle" />
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content side="top" align="start" sideOffset={6} className="z-50 w-[216px] rounded-lg border border-border bg-panel p-1 shadow-pop animate-pop">
                <MenuItem icon={KeyRound} onSelect={() => navigate("/account")}>Mon compte</MenuItem>
                <MenuItem icon={Moon} onSelect={toggleTheme}>Thème clair / sombre</MenuItem>
                <DropdownMenu.Separator className="my-1 h-px bg-border" />
                <MenuItem icon={LogOut} onSelect={signOut}>Se déconnecter</MenuItem>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>
      </aside>

      <main className="min-w-0 flex-1 overflow-hidden bg-bg">
        <Outlet />
      </main>
      {commands.map((c) => <CommandHotkey key={c.id} command={c} />)}
      <CommandPalette />
      <ShortcutsHelp />
      <HelpPanel />
      <TourCoach />
    </div>
  );
}

function MenuItem({ icon: Icon, children, onSelect }: { icon: typeof Moon; children: string; onSelect: () => void }) {
  return (
    <DropdownMenu.Item onSelect={onSelect} className="flex h-8 cursor-default items-center gap-2.5 rounded-md px-2 text-[13px] outline-none data-[highlighted]:bg-hover">
      <Icon size={14} className="text-fg-subtle" />
      {children}
    </DropdownMenu.Item>
  );
}
