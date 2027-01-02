import { Fragment, type ReactNode } from "react";
import { Link } from "react-router";
import { Kbd } from "@/components/ui/kbd";
import { article } from "./content";
import { useHelpScope } from "./scope";
import type { Rich } from "./types";

const MARKS = /(\*\*.+?\*\*|\[\[.+?\]\]|\{\{.+?\}\}|\[[^\]]+\]\([a-z0-9-]+\)|`[^`]+`)/g;

/** Text with the marks of types.ts. `onArticle`: opens a linked article in place (help panel) instead of its page. */
export function RichText({ children, onArticle }: { children: Rich; onArticle?: (id: string) => void }) {
  return <>{children.split(MARKS).map((part, i) => <Fragment key={i}>{mark(part, onArticle)}</Fragment>)}</>;
}

const linkClass = "font-medium text-fg underline decoration-border-strong underline-offset-[3px] hover:decoration-fg";

function mark(p: string, onArticle?: (id: string) => void): ReactNode {
  if (p.startsWith("**")) return <strong className="font-semibold text-fg">{p.slice(2, -2)}</strong>;
  if (p.startsWith("[[")) return <Kbd className="mx-0.5 align-[1px]">{p.slice(2, -2)}</Kbd>;
  if (p.startsWith("{{")) return <UiName>{p.slice(2, -2)}</UiName>;
  if (p.startsWith("`")) return <code className="rounded bg-muted px-1 py-px font-mono text-[0.92em] text-fg">{p.slice(1, -1)}</code>;
  const link = /^\[([^\]]+)\]\(([a-z0-9-]+)\)$/.exec(p);
  if (link) return <ArticleLink id={link[2]} onArticle={onArticle}>{link[1]}</ArticleLink>;
  return p;
}

/** Plain words when the article is about a module that is off. */
function ArticleLink({ id, onArticle, children }: { id: string; onArticle?: (id: string) => void; children: string }) {
  const { inScope } = useHelpScope();
  const a = article(id);
  if (!a || !inScope(a)) return children;
  return onArticle
    ? <button type="button" className={linkClass} onClick={() => onArticle(id)}>{children}</button>
    : <Link className={linkClass} to={`/help/a/${id}`}>{children}</Link>;
}

/** The name of a button, tab or field of the application. */
export const UiName = ({ children }: { children: ReactNode }) => (
  <span data-ui className="mx-px whitespace-nowrap rounded-[5px] border border-border bg-panel px-1.5 py-px text-[0.94em] font-medium text-fg shadow-soft">{children}</span>
);
