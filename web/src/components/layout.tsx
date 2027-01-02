import { Suspense, useEffect, useRef } from "react";
import { DropdownMenu } from "radix-ui";
import { Link, matchPath, NavLink, Outlet, useLocation, useMatch, useNavigate } from "react-router";
import { ArrowLeft, ArrowRight, BookOpen, ChevronsUpDown, KeyRound, LayoutGrid, LogOut, Moon, Search, Settings } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { hasUnsaved } from "@/lib/unsaved";
import { BACK_KEYS, FORWARD_KEYS, useHistoryNav } from "@/lib/history";
import { shortcutLabel, useHotkey } from "@/lib/hotkeys";
import { useCurrentSection } from "@/lib/nav-section";
import { cn, isMac } from "@/lib/utils";
import { PICTURE } from "@/lib/picture";
import { HelpPanel } from "@/modules/help/panel";
import { useHelpState } from "@/modules/help/state";
import { TourCoach } from "@/modules/help/tour";
import { activeModules } from "@/modules/registry";
import { isInSettings, SETTINGS_KEYS, useSettingsMenu } from "@/modules/settings/menu";
import { SETTINGS_GROUPS } from "@/modules/settings/pages";
import type { CommandDef, NavItem } from "@/modules/types";
import { Spinner } from "./ui/button";
import { useConfirm } from "./ui/dialog";
import { CrashGuard } from "./crash";
import { CompanyMark } from "./company-mark";
import { CommandPalette, openCommandPalette } from "./command-palette";
import { ShortcutsHelp } from "./shortcuts-help";
import { Kbd } from "./ui/kbd";
import { toggleTheme } from "./theme";

function NavEntry({ item }: { item: NavItem }) {
  const matches = !!useMatch({ path: item.to, end: !!item.exact });
  const isActive = useCurrentSection() === item.to || matches;
  const link = useRef<HTMLAnchorElement>(null);
  // opened by a shortcut or the search, the entry may be out of sight in a menu longer than the window
  useEffect(() => {
    if (isActive) link.current?.scrollIntoView({ block: "nearest" });
  }, [isActive]);
  return (
    <Link
      ref={link}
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

/** Shortcut of a screen ("g p"): works whichever menu is shown. */
function NavHotkey({ keys, to }: { keys: string; to: string }) {
  const navigate = useNavigate();
  useHotkey(keys, () => navigate(to));
  return null;
}

/** The handbook, always in the same place whatever the menu holds. */
function HelpEntry() {
  const { hasNews } = useHelpState();
  return (
    <NavLink to="/help" className={({ isActive }) => cn("mb-1 flex h-[30px] items-center gap-2.5 rounded-md px-2 text-[13px] transition-colors", isActive ? "bg-panel font-medium text-fg shadow-soft ring-1 ring-border" : "text-fg-muted hover:bg-hover hover:text-fg")}>
      <BookOpen size={15} strokeWidth={1.75} className="shrink-0" />
      Aide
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
  return PICTURE ? <main className="h-full overflow-hidden bg-bg"><Screen /></main> : <FullLayout />;
}

/** The screen of this address. While its file arrives, or when it fails, the menu stays. */
function Screen() {
  return (
    <CrashGuard at={useLocation().pathname}>
      <Suspense fallback={<div className="flex h-full items-center justify-center text-fg-subtle"><Spinner /></div>}><Outlet /></Suspense>
    </CrashGuard>
  );
}

function FullLayout() {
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
  const settings = useSettingsMenu();
  // the menu of the settings takes the place of the main one, which comes back with the screen left behind
  const inSettings = isInSettings(location.pathname, settings);
  const outside = useRef("/");
  useEffect(() => {
    if (!inSettings) outside.current = location.pathname + location.search;
  }, [inSettings, location]);
  const shortcuts = [...mods.flatMap((m) => m.nav).filter(visible), ...settings, ...(settings.length ? [{ shortcut: SETTINGS_KEYS, to: "/settings" }] : [])].flatMap((n) => (n.shortcut ? [{ keys: n.shortcut, to: n.to }] : []));
  const commands = mods.flatMap((m) => m.commands ?? []).filter((c) => c.shortcut && (!c.perm || can(c.perm)));
  const focus = mods.some((m) => m.routes.some((r) => r.focus && matchPath(r.path, location.pathname)));
  const initials = me?.user.name.split(" ").map((s) => s[0]).slice(0, 2).join("").toUpperCase();

  return (
    <div className="flex h-full">
      <aside className={cn("app-menu no-print w-[248px] shrink-0 flex-col border-r border-border bg-bg text-fg", focus ? "hidden" : "flex")}>
        <div className="flex h-[56px] items-center gap-2.5 pl-4 pr-3">
          <CompanyMark logo={me?.appearance.logo} name={me?.company.name} />
          <div className="min-w-0">
            <div className="truncate text-[13px] font-semibold tracking-[-0.01em]">{me?.company.name}</div>
            <div className="text-[11px] text-fg-subtle">Gestion commerciale</div>
          </div>
          <HistoryButtons />
        </div>

        <button
          type="button"
          aria-haspopup="dialog"
          onClick={openCommandPalette}
          className="mx-3 mb-3 flex h-8 items-center gap-2 rounded-md border border-border bg-panel px-2.5 text-[12.5px] text-fg-subtle shadow-soft transition-colors hover:border-border-strong hover:text-fg-muted"
        >
          <Search size={14} />
          Rechercher…
          <Kbd className="ml-auto">mod+k</Kbd>
        </button>

        <nav className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-3 pb-3">
          {inSettings ? <SettingsMenu entries={settings} back={() => navigate(outside.current)} /> : mods.map((m) => {
            const items = m.nav.filter(visible);
            if (!items.length) return null;
            return (
              <div key={m.id} className="flex flex-col gap-0.5">
                {m.id !== "home" && <div className="px-2 pb-1 text-[11px] font-medium uppercase tracking-[0.05em] text-fg-subtle">{m.label}</div>}
                {items.map((n) => <NavEntry key={n.to} item={n} />)}
              </div>
            );
          })}
        </nav>

        <div className="border-t border-border p-2">
          {settings.length > 0 && !inSettings && <NavEntry item={{ to: "/settings", label: "Paramètres", icon: Settings, shortcut: SETTINGS_KEYS }} />}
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
        <Screen />
      </main>
      {shortcuts.map((s) => <NavHotkey key={s.keys} {...s} />)}
      {commands.map((c) => <CommandHotkey key={c.id} command={c} />)}
      <CommandPalette />
      <ShortcutsHelp />
      <HelpPanel />
      <TourCoach />
    </div>
  );
}

/** The settings, grouped, in place of the main menu. */
function SettingsMenu({ entries, back }: { entries: ReturnType<typeof useSettingsMenu>; back: () => void }) {
  return (
    <>
      <div className="flex flex-col gap-0.5">
        <button type="button" onClick={back} className="flex h-[30px] items-center gap-2.5 rounded-md px-2 text-[13px] text-fg-muted transition-colors hover:bg-hover hover:text-fg">
          <ArrowLeft size={15} strokeWidth={1.75} className="shrink-0" />Quitter les paramètres
        </button>
        <NavEntry item={{ to: "/settings", label: "Vue d'ensemble", icon: LayoutGrid, exact: true }} />
      </div>
      {SETTINGS_GROUPS.map((g) => {
        const items = entries.filter((e) => e.group === g.id);
        return items.length > 0 && (
          <div key={g.id} className="flex flex-col gap-0.5">
            <div className="px-2 pb-1 text-[11px] font-medium uppercase tracking-[0.05em] text-fg-subtle">{g.label}</div>
            {items.map((e) => <NavEntry key={e.to} item={e} />)}
          </div>
        );
      })}
    </>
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
