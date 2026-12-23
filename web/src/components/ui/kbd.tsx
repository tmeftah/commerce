import { shortcutLabel } from "@/lib/hotkeys";
import { cn } from "@/lib/utils";

/** Renders a shortcut like "mod+k" or "g p" as key caps. */
export function Kbd({ children, className }: { children: string; className?: string }) {
  const parts = shortcutLabel(children);
  return (
    <span className={cn("inline-flex items-center gap-0.5", className)}>
      {parts.map((p, i) => (
        <kbd
          key={i}
          className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-[4px] border border-border bg-subtle px-1 font-sans text-[10.5px] font-medium leading-none text-fg-muted"
        >
          {p}
        </kbd>
      ))}
    </span>
  );
}
