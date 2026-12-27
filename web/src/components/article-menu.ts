import { useNavigate } from "react-router";
import { useAuth } from "@/lib/auth";
import { activeModules } from "@/modules/registry";
import type { MenuArticle } from "@/modules/types";
import type { MenuEntry } from "./row-menu";

/**
 * What the modules offer about an article (card, stock movements, adjustment), as menu entries.
 * With `newTab`, the pages open beside the current one, and the entries say so.
 */
export function useArticleEntries() {
  const navigate = useNavigate();
  const { me, can } = useAuth();
  return (article: MenuArticle, { newTab = false } = {}): MenuEntry[] =>
    activeModules(me)
      .flatMap((m) => m.articleMenu?.({ article, can }) ?? [])
      .map(({ to, ...e }) => ({ ...e, label: newTab ? `${e.label} (nouvel onglet)` : e.label, run: () => (newTab ? void window.open(to, "_blank") : void navigate(to)) }));
}
