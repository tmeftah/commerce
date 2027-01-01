import { useMemo } from "react";
import { useAuth } from "@/lib/auth";
import { caseOf, CASES } from "./cases/content";
import { article, ARTICLES, PATHS } from "./content";
import type { HelpHit } from "./search";
import { TOPICS, type Article, type Path, type TopicId } from "./types";

/** First part of an address, and the module it belongs to when they differ. */
const OWNER: Record<string, string> = { customers: "sales", suppliers: "products", catalog: "products", admin: "core", settings: "core", printing: "printing" };
/** A button never leads to a screen of a module that is off. */
const screenOn = (to: string, hasModule: (id: string) => boolean) => {
  const first = to.split(/[/?]/)[1] ?? "";
  return !first || first === "help" || first === "account" || hasModule(OWNER[first] ?? first);
};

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
    const hasCase = (id: string) => { const c = caseOf(id); return !!c && ids.has(c.topic); };
    const hitInScope = (h: HelpHit) => (h.type === "article" ? has(h.article) : h.type === "case" ? ids.has(h.case.topic) : h.type === "assistant" ? !h.assistant.module || ids.has(h.assistant.module as TopicId) : true);
    return { topics, inScope: has, hasCase, hitInScope, screenOn, cases: CASES.filter((c) => ids.has(c.topic)), articles: ARTICLES.filter(has), hasTopic: (id: TopicId) => ids.has(id), paths, guess };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me]);
}
