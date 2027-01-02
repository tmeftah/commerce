import { Command } from "cmdk";
import { Dialog as D } from "radix-ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Box, FileText, MessageCircleQuestion, Moon, Search, Settings, StickyNote, Truck, User, Users, type LucideIcon } from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useHotkey } from "@/lib/hotkeys";
import { useDebounced } from "@/lib/utils";
import { useFacts } from "@/modules/help/ask";
import { hitKey, HIT_ICON, hitTitle, hitUrl } from "@/modules/help/results";
import { useHelpScope } from "@/modules/help/scope";
import { searchHelp } from "@/modules/help/search";
import { activeModules } from "@/modules/registry";
import { SETTINGS_KEYS, settingHits, useSettingsMenu } from "@/modules/settings/menu";
import type { CommandDef } from "@/modules/types";
import { Kbd } from "./ui/kbd";
import { itemClass } from "./ui/combobox";
import { toggleTheme } from "./theme";

interface Hit {
  type: string;
  id: number;
  title: string;
  subtitle?: string;
  url: string;
}
const HIT_ICONS: Record<string, LucideIcon> = { product: Box, supplier: Truck, customer: Users, user: User, note: StickyNote };
const HIT_GROUPS: Record<string, string> = { product: "Produits", supplier: "Fournisseurs", customer: "Clients", user: "Utilisateurs", note: "Notes" };

const OPEN = "command-palette:open";
export const openCommandPalette = () => void window.dispatchEvent(new Event(OPEN));

/** ⌘K / Ctrl+K: navigate, create and search across every enabled module. */
export function CommandPalette() {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const dq = useDebounced(q.trim(), 140);
  const navigate = useNavigate();
  const { can, me } = useAuth();

  useHotkey("mod+k", () => setOpen((o) => !o), { inInputs: true, global: true });
  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(OPEN, show);
    return () => window.removeEventListener(OPEN, show);
  }, []);
  useEffect(() => {
    if (!open) setQ("");
  }, [open]);

  const settings = useSettingsMenu();
  const hits = useMemo(() => settingHits(settings), [settings]);
  const commands = useMemo(() => {
    const mods = activeModules(me);
    const nav: CommandDef[] = mods.flatMap((m) =>
      m.nav.map((n) => ({ id: `nav:${n.to}`, label: n.paletteLabel ?? n.label, group: "Aller à" as const, icon: n.icon, shortcut: n.shortcut, perm: n.perm, to: n.to })),
    );
    if (settings.length) nav.push({ id: "nav:/settings", label: "Paramètres", group: "Aller à", icon: Settings, shortcut: SETTINGS_KEYS, keywords: "réglages configuration options", to: "/settings" });
    return [...mods.flatMap((m) => m.commands ?? []), ...nav].filter((c) => !c.perm || can(c.perm));
  }, [me, can, settings]);

  const search = useQuery({
    queryKey: ["search", dq],
    queryFn: () => api.get<{ items: Hit[] }>("/search", { q: dq }),
    enabled: open && dq.length > 0,
    staleTime: 10_000,
  });

  // "comment annuler une facture", or a message pasted here
  const { hitInScope } = useHelpScope();
  const facts = useFacts(open ? dq : "");
  const help = useMemo(() => (dq.length > 2 ? searchHelp(dq, 8).filter(hitInScope).slice(0, 3) : []), [dq, hitInScope]);

  const go = (to: string) => {
    setOpen(false);
    navigate(to);
  };
  const groups = new Map<string, Hit[]>();
  for (const h of search.data?.items ?? []) {
    const g = HIT_GROUPS[h.type] ?? "Documents";
    groups.set(g, [...(groups.get(g) ?? []), h]);
  }

  // Results arrive in several times, the last ones often above the others: Enter opens the first row shown,
  // unless another one was chosen meanwhile. cmdk also sorts its rows after the render, so the list itself is watched.
  const [picked, setPicked] = useState("");
  const chosen = useRef(false);
  const [list, setList] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!list) return;
    chosen.current = false;
    let frame = 0;
    const pickFirst = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const first = list.querySelector("[cmdk-item]")?.getAttribute("data-value");
        if (first && !chosen.current) setPicked(first);
      });
    };
    pickFirst();
    const rows = new MutationObserver(pickFirst);
    rows.observe(list, { childList: true, subtree: true });
    return () => { rows.disconnect(); cancelAnimationFrame(frame); };
  }, [list]);

  return (
    <D.Root open={open} onOpenChange={setOpen}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 bg-black/20 animate-in dark:bg-black/50" />
        <D.Content className="fixed left-1/2 top-[14vh] z-50 w-[min(640px,calc(100vw-32px))] -translate-x-1/2 overflow-hidden rounded-xl border border-border bg-panel shadow-pop outline-none animate-pop">
          <D.Title className="sr-only">Palette de commandes</D.Title>
          <D.Description className="sr-only">Rechercher, naviguer ou créer</D.Description>
          <Command value={picked} onValueChange={setPicked} onKeyDown={(e) => { if (/^(ArrowUp|ArrowDown|Home|End)$/.test(e.key)) chosen.current = true; }} shouldFilter={true} filter={(value, search, keywords) => {
            // server hits are already filtered; only filter local commands
            if (value.startsWith("hit:")) return 1;
            const hay = `${value} ${keywords?.join(" ") ?? ""}`.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
            const s = search.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
            return s.split(" ").every((w) => hay.includes(w)) ? 1 : 0;
          }}>
            <div className="flex items-center gap-2.5 border-b border-border px-4">
              <Search size={16} className="text-fg-subtle" />
              <Command.Input
                value={q}
                onValueChange={(v) => { chosen.current = false; setQ(v); }}
                placeholder="Un client, un document, une action… ou une question"
                className="h-12 flex-1 bg-transparent text-[14px] outline-none placeholder:text-fg-subtle"
              />
              {search.isFetching && <span className="size-1.5 animate-pulse rounded-full bg-fg-subtle" />}
              <Kbd>escape</Kbd>
            </div>
            <Command.List ref={setList} onPointerMove={() => { chosen.current = true; }} className="max-h-[min(420px,60vh)] overflow-y-auto p-1.5">
              <Command.Empty className="py-10 text-center text-[12.5px] text-fg-subtle">{search.isFetching ? "Recherche…" : search.isError ? "Recherche impossible : le serveur ne répond pas." : "Aucun résultat"}</Command.Empty>
              {facts.length > 0 && (
                <Command.Group heading="Réponse" className={groupClass}>
                  {facts.map((f) => (
                    <Command.Item key={f.id} value={`hit:fact:${f.id}`} onSelect={() => go(f.url ?? `/help?q=${encodeURIComponent(q.trim())}`)} className={itemClass + " h-auto min-h-9 py-1.5"}>
                      <MessageCircleQuestion size={15} className="shrink-0 text-fg-subtle" />
                      <span className="min-w-0"><span className="block font-medium">{f.title}</span>{f.detail && <span className="block truncate text-[12px] text-fg-subtle">{f.detail}</span>}</span>
                    </Command.Item>
                  ))}
                </Command.Group>
              )}
              {[...groups.entries()].map(([g, hits]) => (
                <Command.Group key={g} heading={g} className={groupClass}>
                  {hits.map((h) => {
                    const Icon = HIT_ICONS[h.type] ?? FileText;
                    return (
                      <Command.Item key={`${h.type}${h.id}`} value={`hit:${h.type}:${h.id}`} onSelect={() => go(h.url)} className={itemClass + " h-9"}>
                        <Icon size={15} className="text-fg-subtle" />
                        <span className="truncate">{h.title}</span>
                        {h.subtitle && <span className="truncate text-[12px] text-fg-subtle">{h.subtitle}</span>}
                        <ArrowRight size={13} className="ml-auto text-fg-subtle opacity-0 [[data-selected=true]_&]:opacity-100" />
                      </Command.Item>
                    );
                  })}
                </Command.Group>
              ))}
              {(["Créer", "Aller à", "Actions"] as const).map((g) => {
                const list = commands.filter((c) => c.group === g);
                if (!list.length && g !== "Actions") return null;
                return (
                  <Command.Group key={g} heading={g} className={groupClass}>
                    {list.map((c) => (
                      <Command.Item key={c.id} value={`${c.group} ${c.label}`} keywords={[c.keywords ?? ""]} onSelect={() => go(c.to)} className={itemClass + " h-9"}>
                        <c.icon size={15} className="text-fg-subtle" />
                        <span>{c.label}</span>
                        {c.shortcut && <Kbd className="ml-auto">{c.shortcut}</Kbd>}
                      </Command.Item>
                    ))}
                    {g === "Actions" && (
                      <Command.Item value="Actions basculer thème sombre clair" onSelect={() => { toggleTheme(); setOpen(false); }} className={itemClass + " h-9"}>
                        <Moon size={15} className="text-fg-subtle" />
                        <span>Basculer thème clair / sombre</span>
                      </Command.Item>
                    )}
                  </Command.Group>
                );
              })}
              {/* every single setting: only for who searches */}
              {q.trim().length > 1 && hits.length > 0 && (
                <Command.Group heading="Paramètres" className={groupClass}>
                  {hits.map((h) => (
                    <Command.Item key={h.id} value={`Paramètres ${h.label} ${h.id}`} keywords={[h.keywords, h.entry.label]} onSelect={() => go(h.to)} className={itemClass + " h-9"}>
                      <h.entry.icon size={15} className="text-fg-subtle" />
                      <span className="truncate">{h.label}</span>
                      {h.id !== h.entry.to && <span className="truncate text-[12px] text-fg-subtle">{h.entry.label}</span>}
                      {h.entry.shortcut && h.id === h.entry.to && <Kbd className="ml-auto">{h.entry.shortcut}</Kbd>}
                    </Command.Item>
                  ))}
                </Command.Group>
              )}
              {dq.length > 2 && (
                <Command.Group heading="Aide" className={groupClass}>
                  {help.map((h) => {
                    const Icon = HIT_ICON[h.type];
                    return (
                      <Command.Item key={hitKey(h)} value={`hit:help:${hitKey(h)}`} onSelect={() => go(hitUrl(h))} className={itemClass + " h-9"}>
                        <Icon size={15} className="text-fg-subtle" />
                        <span className="truncate">{hitTitle(h)}</span>
                      </Command.Item>
                    );
                  })}
                  <Command.Item value="hit:help:ask" onSelect={() => go(`/help?q=${encodeURIComponent(q.trim())}`)} className={itemClass + " h-9"}>
                    <MessageCircleQuestion size={15} className="text-fg-subtle" />
                    <span className="truncate">Chercher « {q.trim()} » dans l'aide</span>
                  </Command.Item>
                </Command.Group>
              )}
            </Command.List>
            <div className="flex items-center gap-4 border-t border-border bg-subtle/60 px-4 py-2 text-[11.5px] text-fg-subtle">
              <span className="flex items-center gap-1.5"><Kbd>arrowup</Kbd><Kbd>arrowdown</Kbd> naviguer</span>
              <span className="flex items-center gap-1.5"><Kbd>enter</Kbd> ouvrir</span>
              <span className="ml-auto flex items-center gap-1.5"><Kbd>shift+?</Kbd> raccourcis</span>
            </div>
          </Command>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

const groupClass =
  "[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-2.5 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-[0.05em] [&_[cmdk-group-heading]]:text-fg-subtle";
