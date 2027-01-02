import type { ReactNode } from "react";
import { ArrowUpRight, FileText, Footprints, GitBranch, MessageSquareWarning } from "lucide-react";

import { cn } from "@/lib/utils";
import { caseOf } from "./cases/content";
import { article } from "./content";
import { assistant } from "./content/assistants";
import { MESSAGES } from "./content/messages";
import type { HelpHit } from "./search";

/** One thing the help can show. What kind it is only matters to the code: the reader sees an answer. */
export type View = { type: "article" | "message" | "assistant" | "case"; id: string };
export const toView = (h: HelpHit): View => (h.type === "case" ? { type: "case", id: h.case.id } : h.type === "article" ? { type: "article", id: h.article.id } : h.type === "message" ? { type: "message", id: h.message.id } : { type: "assistant", id: h.assistant.id });
export const viewUrl = (v: View) => `/help/${{ case: "cas", article: "a", message: "messages", assistant: "q" }[v.type]}/${v.id}`;
export const viewTitle = (v: View) => (v.type === "case" ? caseOf(v.id)?.title : v.type === "article" ? article(v.id)?.title : v.type === "assistant" ? assistant(v.id)?.title : MESSAGES.find((m) => m.id === v.id)?.title) ?? "";
const same = (a: View, b: View) => a.type === b.type && a.id === b.id;
/** Without what is already shown, nor twice the same. */
export const distinct = (views: View[], shown?: View) => views.filter((v, i) => viewTitle(v) && !(shown && same(v, shown)) && views.findIndex((x) => same(x, v)) === i);

export const hitKey = (h: HelpHit) => viewUrl(toView(h));
export const hitUrl = hitKey;
export const hitTitle = (h: HelpHit) => viewTitle(toView(h));
export const HIT_ICON = { case: Footprints, article: FileText, message: MessageSquareWarning, assistant: GitBranch };

/** What one may ask next, as things one would say. */
export function Next({ views, open, title = "Vous voudrez peut-être savoir", narrow }: { views: View[]; open: (v: View) => void; title?: string; narrow?: boolean }) {
  if (!views.length) return null;
  return (
    <nav aria-label={title}>
      <p className="mb-2 text-[12.5px] text-fg-muted">{title}</p>
      <div className="flex flex-wrap gap-2">{views.map((v) => <Chip key={viewUrl(v)} narrow={narrow} onClick={() => open(v)}>{viewTitle(v)}</Chip>)}</div>
    </nav>
  );
}
export function Chip({ children, onClick, on, go, narrow }: { children: ReactNode; onClick: () => void; on?: boolean; go?: boolean; narrow?: boolean }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} className={cn("inline-flex items-center gap-1.5 rounded-2xl border px-3.5 py-1.5 text-left font-medium leading-snug transition-colors", narrow ? "text-[12.5px]" : "text-[13px]", on ? "border-accent bg-accent text-accent-fg" : "border-border bg-panel shadow-soft hover:border-border-strong hover:bg-hover")}>
      {children}{go && <ArrowUpRight size={13} className="shrink-0 opacity-60" />}
    </button>
  );
}
