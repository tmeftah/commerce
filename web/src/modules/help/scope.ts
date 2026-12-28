import { useMemo } from "react";
import { useAuth } from "@/lib/auth";
import { article, ARTICLES, PATHS } from "./content";
import { TOPICS, type Article, type Path, type TopicId } from "./types";

/** What concerns this company: the topics of the enabled modules. */
export function useHelpScope() {
  const { me, can, hasModule } = useAuth();
  return useMemo(() => {
    const topics = TOPICS.filter((t) => !t.module || t.module === "core" || hasModule(t.module));
    const ids = new Set<TopicId>(topics.map((t) => t.id));
    const has = (a: Article) => ids.has(a.topic);
    const paths: Path[] = PATHS.map((p) => ({ ...p, articles: p.articles.filter((id) => article(id) && has(article(id)!)) })).filter((p) => p.articles.length > 1);
    // the job that fits the rights, until the user picks another
    const guess = can("core.users.manage") ? "admin" : can("accounting.declaration.view") ? (can("sales.invoice.edit") ? "gerant" : "compta") : can("sales.invoice.edit") ? "vente" : can("stock.counts.manage") ? "magasin" : "vente";
    return { topics, inScope: has, articles: ARTICLES.filter(has), hasTopic: (id: TopicId) => ids.has(id), paths, guess };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me]);
}
