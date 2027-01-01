import { useMemo } from "react";
import { ARTICLES, article } from "./content";
import { BOOK, type Chapter } from "./content/book";
import { MESSAGES } from "./content/messages";
import type { View } from "./results";
import { useHelpScope } from "./scope";

export interface Page { chapter: BookChapter; article: string; cases: string[]; shot?: string | null }
export interface BookChapter extends Omit<Chapter, "sections"> { n: number; pages: Page[] }
export const chapterUrl = (id: string) => `/help/c/${id}`;
export const pageUrl = (id: string) => `/help/a/${id}`;

/** The book of this company: without the modules that are off, the chapters numbered again. */
export function useBook() {
  const { inScope, hasCase } = useHelpScope();
  return useMemo(() => {
    const chapters = BOOK.map(({ sections, ...c }) => ({ ...c, flow: c.flow.filter((f) => inScope(article(f.article)!)), pages: sections.filter((s) => inScope(article(s.article)!)).map((s) => ({ ...s, cases: (s.cases ?? []).filter(hasCase) })) }))
      .filter((c) => c.pages.length)
      .map((c, i) => { const chapter: BookChapter = { ...c, n: i + 1, pages: [] }; chapter.pages = c.pages.map((p) => ({ ...p, chapter })); return chapter; });
    const pages = chapters.flatMap((c) => c.pages);
    const pageOf = (id: string) => pages.find((p) => p.article === id);
    /** The page something belongs to: where a situation is told, where a refusal is explained. */
    const at = (v: View): Page | undefined =>
      v.type === "article" ? pageOf(v.id)
        : v.type === "case" ? pages.find((p) => p.cases.includes(v.id))
          : v.type === "message" ? pageOf(MESSAGES.find((m) => m.id === v.id)?.article ?? "")
            : pageOf(ARTICLES.find((a) => a.blocks.some((b) => b.t === "assistant" && b.id === v.id))?.id ?? "");
    /** Every page in reading order, chapter openings included. */
    const order = chapters.flatMap((c) => [{ to: chapterUrl(c.id), title: c.title }, ...c.pages.map((p) => ({ to: pageUrl(p.article), title: article(p.article)!.title }))]);
    return { chapters, pages, at, order, chapterOf: (id: string) => chapters.find((c) => c.id === id) };
  }, [inScope, hasCase]);
}
