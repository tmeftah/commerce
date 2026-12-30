import { useMemo } from "react";
import type { LucideIcon } from "lucide-react";
import { normalizeSearch } from "@app/shared";
import { useAuth, type Me } from "@/lib/auth";
import { activeModules } from "../registry";
import type { SettingsSection } from "../types";
import { SETTINGS_PAGES, pageDef, pageUrl, type SettingsGroupId, type SettingsPageId } from "./pages";
import type { Fact, SettingItem } from "./ui";

/** One line of the settings menu: a shared page with the sections this user may change, or a screen of a module. */
export interface SettingsEntry {
  to: string;
  label: string;
  hint: string;
  icon: LucideIcon;
  group: SettingsGroupId;
  shortcut?: string;
  page?: SettingsPageId;
  sections: SettingsSection[];
  items: SettingItem[];
  facts: { id: string; use: () => Fact[] | undefined }[];
}
export interface SettingHit { id: string; label: string; to: string; entry: SettingsEntry; section?: string; keywords: string }

/** Opens the settings from any screen. */
export const SETTINGS_KEYS = "g ,";

type Can = (permission: string | string[]) => boolean;

function entriesOf(me: Me | null, can: Can): SettingsEntry[] {
  const mods = activeModules(me);
  // a stable sort: sections without an order keep that of the modules
  const all = mods.flatMap((m) => m.settingsSections ?? []).filter((s) => can(s.perm)).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const pages = (Object.keys(SETTINGS_PAGES) as SettingsPageId[]).flatMap((page): SettingsEntry[] => {
    const sections = all.filter((s) => s.page === page);
    if (!sections.length) return [];
    const { label, hint, icon, group } = pageDef(page);
    return [{ to: pageUrl(page), label, hint, icon, group, page, sections, items: sections.flatMap((s) => s.items), facts: sections.flatMap((s) => (s.useFacts ? [{ id: s.id, use: s.useFacts }] : [])) }];
  });
  const screens = mods.flatMap((m) => m.settings ?? []).filter((s) => !s.perm || can(s.perm)).map((s): SettingsEntry => ({
    to: s.to, label: s.label, hint: s.hint, icon: s.icon, group: s.group, shortcut: s.shortcut, sections: [], items: s.items ?? [], facts: s.useFacts ? [{ id: s.to, use: s.useFacts }] : [],
  }));
  // what completes a group of screens comes after them
  const last = (p: SettingsEntry) => p.page === "banks" || p.page === "protection";
  return [...pages.filter((p) => !last(p)), ...screens, ...pages.filter(last)];
}

/** What this user may set, in the order of the menu within each group. */
export function useSettingsMenu(): SettingsEntry[] {
  const { me, can } = useAuth();
  return useMemo(() => entriesOf(me, can), [me, can]);
}

export const isInSettings = (pathname: string, entries: SettingsEntry[]) =>
  pathname === "/settings" || pathname.startsWith("/settings/") || entries.some((e) => pathname === e.to || pathname.startsWith(`${e.to}/`));

/** Every setting by its name, the pages first. */
export const settingHits = (entries: SettingsEntry[]): SettingHit[] => [
  ...entries.map((e) => ({ id: e.to, label: e.label, to: e.to, entry: e, keywords: e.items.length ? "" : e.hint })),
  ...entries.flatMap((e) => e.items.map((i) => ({
    id: `${e.to}#${i.id}`, label: i.label, to: i.to ?? `${e.to}#${i.id}`, entry: e, section: e.sections.find((s) => s.items.includes(i))?.title, keywords: i.keywords ?? "",
  }))),
];

/** All the words must be there; those whose name says it come before those found by their keywords. */
export function searchSettings(entries: SettingsEntry[], q: string): SettingHit[] {
  const words = normalizeSearch(q).split(" ").filter(Boolean);
  if (!words.length) return [];
  const score = (h: SettingHit) => {
    const name = normalizeSearch(h.label);
    const all = `${name} ${normalizeSearch(`${h.keywords} ${h.section ?? ""} ${h.entry.label}`)}`;
    if (!words.every((w) => all.includes(w))) return 0;
    return name.startsWith(words[0]) ? 3 : words.every((w) => name.includes(w)) ? 2 : 1;
  };
  return settingHits(entries).map((hit) => ({ hit, s: score(hit) })).filter((x) => x.s).sort((a, b) => b.s - a.s).map((x) => x.hit);
}
