import { FileText, Footprints, GitBranch, MessageSquareWarning } from "lucide-react";
import { cn } from "@/lib/utils";
import { RichText } from "./rich";
import { plain, type HelpHit } from "./search";

export const hitKey = (h: HelpHit) => (h.type === "case" ? `c:${h.case.id}` : h.type === "article" ? `a:${h.article.id}` : h.type === "message" ? `m:${h.message.id}` : `q:${h.assistant.id}`);
export const hitUrl = (h: HelpHit) => (h.type === "case" ? `/help/cas/${h.case.id}` : h.type === "article" ? `/help/a/${h.article.id}` : h.type === "message" ? `/help/messages/${h.message.id}` : `/help/q/${h.assistant.id}`);
export const hitTitle = (h: HelpHit) => (h.type === "case" ? h.case.title : h.type === "article" ? h.article.title : h.type === "message" ? h.message.title : h.assistant.title);
export const hitText = (h: HelpHit) => plain(h.type === "case" ? h.case.story : h.type === "article" ? h.article.summary : h.type === "message" ? h.message.why : h.assistant.summary);
export const HIT_ICON = { case: Footprints, article: FileText, message: MessageSquareWarning, assistant: GitBranch };
export const HIT_KIND = { case: "Situation", article: "Article", message: "Message expliqué", assistant: "Assistant" };

export function HitList({ hits, active, onPick, onHover, narrow }: { hits: HelpHit[]; active?: number; onPick: (h: HelpHit) => void; onHover?: (i: number) => void; narrow?: boolean }) {
  return (
    <ul className="flex flex-col gap-0.5">
      {hits.map((h, i) => {
        const Icon = HIT_ICON[h.type];
        return (
          <li key={hitKey(h)}>
            <button type="button" onClick={() => onPick(h)} onMouseMove={() => onHover?.(i)} className={cn("flex w-full gap-3 rounded-lg px-3 py-2.5 text-left", i === active ? "bg-hover" : "hover:bg-hover")}>
              <Icon size={15} className="mt-[3px] shrink-0 text-fg-subtle" />
              <span className="min-w-0 flex-1">
                <span className="block text-[13.5px] font-medium">{hitTitle(h)}</span>
                <span className={cn("block text-[12.5px] text-fg-muted", narrow && "line-clamp-2")}><RichText>{hitText(h)}</RichText></span>
              </span>
              {!narrow && <span className="shrink-0 pt-0.5 text-[11.5px] text-fg-subtle">{HIT_KIND[h.type]}</span>}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
