import { useState } from "react";
import { ArrowRight, Check, RotateCcw, TriangleAlert, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { article } from "./content";
import { RichText } from "./rich";
import type { Assistant } from "./types";

/** One question at a time, up to the action to take. The answers given stay visible and can be changed. */
export function AssistantBox({ assistant, onArticle }: { assistant: Assistant; onArticle: (id: string) => void }) {
  const [trail, setTrail] = useState<{ node: string; label: string }[]>([]);
  const [at, setAt] = useState("start");
  const node = assistant.nodes[at];
  const back = (i: number) => {
    setAt(trail[i].node);
    setTrail(trail.slice(0, i));
  };
  return (
    <section className="rounded-xl border border-border bg-panel shadow-soft" aria-label={assistant.title}>
      {trail.length > 0 && (
        <ol className="flex flex-col border-b border-border px-4 py-2">
          {trail.map((t, i) => (
            <li key={i}>
              <button type="button" title="Changer cette réponse" onClick={() => back(i)} className="group flex w-full items-baseline gap-2 rounded px-1 py-1 text-left text-[12.5px] text-fg-muted hover:bg-hover">
                <span className="min-w-0 flex-1">{assistant.nodes[t.node].q}</span>
                <span className="font-medium text-fg">{t.label}</span>
                <Undo2 size={12} className="shrink-0 self-center text-fg-subtle opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100" />
              </button>
            </li>
          ))}
        </ol>
      )}
      <div key={at} className="p-4 animate-in" aria-live="polite">
        {node.answer ? (
          <>
            <div className="flex items-center gap-2.5">
              <span className={cn("flex size-6 shrink-0 items-center justify-center rounded-full text-white dark:text-bg", node.answer.tone === "warn" ? "bg-warn" : "bg-ok")}>
                {node.answer.tone === "warn" ? <TriangleAlert size={13} /> : <Check size={14} strokeWidth={2.5} />}
              </span>
              <h4 className="text-[14.5px] font-semibold tracking-[-0.01em]">{node.answer.title}</h4>
            </div>
            <ol className="mt-3 flex list-decimal flex-col gap-2 pl-5 text-[13.5px] leading-relaxed marker:text-fg-subtle">
              {node.answer.steps.map((s, i) => <li key={i}><RichText onArticle={onArticle}>{s}</RichText></li>)}
            </ol>
            <div className="mt-4 flex flex-wrap gap-2">
              {article(node.answer.article) && <Button size="sm" onClick={() => onArticle(node.answer!.article!)}>{article(node.answer.article)!.title}<ArrowRight size={12} /></Button>}
              <Button size="sm" variant="ghost" icon={<RotateCcw size={12} />} onClick={() => { setAt("start"); setTrail([]); }}>Recommencer</Button>
            </div>
          </>
        ) : (
          <>
            <h4 className="text-[14.5px] font-semibold tracking-[-0.01em]">{node.q}</h4>
            {node.note && <p className="mt-1 text-[12.5px] text-fg-muted"><RichText onArticle={onArticle}>{node.note}</RichText></p>}
            <div className="mt-3 flex flex-col gap-1.5">
              {node.choices!.map((c) => (
                <button key={c.label} type="button" onClick={() => { setTrail([...trail, { node: at, label: c.label }]); setAt(c.to); }}
                  className="group flex min-h-9 items-center justify-between gap-3 rounded-lg border border-border bg-panel px-3 py-1.5 text-left text-[13px] font-medium transition-colors hover:border-border-strong hover:bg-hover">
                  {c.label}<ArrowRight size={14} className="shrink-0 text-fg-subtle transition-transform group-hover:translate-x-0.5" />
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
