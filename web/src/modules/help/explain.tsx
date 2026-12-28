import { useId, useState } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { explain } from "./content/messages";
import { RichText } from "./rich";
import { openHelp } from "./open";
import type { MessageHelp } from "./types";

/** "Que faire ?" button of a toast, when the handbook explains the message. */
export function helpAction(...messages: (string | undefined)[]) {
  const message = messages.find((m) => explain(m));
  return message ? { label: "Que faire ?", onClick: () => openHelp({ message }) } : undefined;
}

export function Explanation({ help, onArticle, className }: { help: MessageHelp; onArticle?: (id: string) => void; className?: string }) {
  return (
    <div className={cn("text-[13px] leading-relaxed", className)}>
      <p><RichText onArticle={onArticle}>{help.why}</RichText></p>
      <ul className="mt-2 flex list-disc flex-col gap-1.5 pl-4 marker:text-fg-subtle">
        {help.fix.map((f, i) => <li key={i}><RichText onArticle={onArticle}>{f}</RichText></li>)}
      </ul>
    </div>
  );
}

/** Under a refusal or a warning: the reason and what to do, unfolded in place. */
export function WhatToDo({ message }: { message: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const help = explain(message);
  if (!help) return null;
  return (
    <div className="mt-1">
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)} className="flex items-center gap-1 text-[12px] font-medium text-fg-muted hover:text-fg">
        Que faire ?<ChevronDown size={12} className={cn("transition-transform", open && "rotate-180")} />
      </button>
      {open && <div id={id}><Explanation help={help} className="mt-1.5 text-[12.5px] text-fg" onArticle={(a) => window.open(`/help/a/${a}`, "_blank")} /></div>}
    </div>
  );
}
