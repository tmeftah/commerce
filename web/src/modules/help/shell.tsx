import { useEffect, useRef, type ReactNode } from "react";
import { Link, useLocation } from "react-router";
import { Megaphone, StickyNote } from "lucide-react";
import { cn } from "@/lib/utils";
import { chapterUrl, pageUrl, useBook } from "./book";
import { article } from "./content";
import { SearchField } from "./search-field";
import { useHelpState } from "./state";

/** Frame of the handbook: the contents on the left, always there, the search on top, and the page. */
export function HelpShell({ children, chapter, page, q, width = "max-w-[720px]" }: { children: ReactNode; chapter?: string; page?: string; q?: string; width?: string }) {
  const { pathname, search } = useLocation();
  const { hasNews } = useHelpState();
  const quiet = (to: string) => cn("flex h-8 items-center gap-1.5 rounded-md px-2.5 text-[13px] hover:bg-hover hover:text-fg", pathname === to ? "font-medium text-fg" : "text-fg-muted");
  return (
    <div className="flex h-full flex-col">
      <header className="flex min-h-[57px] items-center gap-4 border-b border-border bg-panel px-6">
        <h1 className="w-[204px] shrink-0 text-[15px] font-semibold tracking-[-0.015em]"><Link to="/help">Aide</Link></h1>
        <SearchField q={q} />
        <div className="ml-auto flex items-center gap-1">
          <Link to="/help/memoire" className={quiet("/help/memoire")}><StickyNote size={14} />Mémoire</Link>
          <Link to="/help/nouveautes" className={quiet("/help/nouveautes")}><Megaphone size={14} />Nouveautés{hasNews && <span className="size-1.5 rounded-full bg-promo" aria-label="non lues" />}</Link>
        </div>
      </header>
      <div className="flex min-h-0 flex-1">
        <Contents chapter={chapter} page={page} />
        <div key={`${pathname}${search}`} className="min-w-0 flex-1 overflow-y-auto" data-help-scroll>
          <div className={cn("mx-auto px-8 pb-14 pt-10", width)}>{children}</div>
        </div>
      </div>
    </div>
  );
}

/** The chapters in order; the one being read shows its pages. */
function Contents({ chapter, page }: { chapter?: string; page?: string }) {
  const { chapters } = useBook();
  const here = useRef<HTMLAnchorElement>(null);
  useEffect(() => { here.current?.scrollIntoView({ block: "nearest" }); }, [chapter, page]);
  return (
    <nav aria-label="Sommaire" className="w-[236px] shrink-0 overflow-y-auto border-r border-border px-3 py-5">
      <ol className="flex flex-col gap-0.5">
        {chapters.map((c) => {
          const open = c.id === chapter;
          return (
            <li key={c.id}>
              <Link to={chapterUrl(c.id)} aria-current={open && !page ? "page" : undefined} className={cn("flex items-baseline gap-2.5 rounded-md px-2.5 py-1.5 text-[13.5px] transition-colors hover:bg-hover", open ? "font-semibold" : "text-fg-muted hover:text-fg")}>
                <span className="w-4 shrink-0 text-right text-[12px] font-normal text-fg-subtle tnum">{c.n}</span>{c.label}
              </Link>
              {open && (
                <ol className="mb-2 ml-[18px] mt-0.5 border-l border-border">
                  {c.pages.map((p) => {
                    const on = p.article === page;
                    return <li key={p.article}><Link ref={on ? here : undefined} to={pageUrl(p.article)} aria-current={on ? "page" : undefined} className={cn("-ml-px block border-l py-[5px] pl-4 pr-2 text-[12.5px] leading-snug", on ? "border-fg font-medium text-fg" : "border-transparent text-fg-muted hover:border-border-strong hover:text-fg")}>{article(p.article)!.title}</Link></li>;
                  })}
                </ol>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

export const SectionTitle = ({ children, note, action }: { children: ReactNode; note?: ReactNode; action?: ReactNode }) => (
  <div className="mb-3 flex items-end justify-between gap-4">
    <div><h2 className="text-[16px] font-semibold tracking-[-0.02em]">{children}</h2>{note && <p className="mt-0.5 text-[13px] text-fg-muted">{note}</p>}</div>
    {action}
  </div>
);
