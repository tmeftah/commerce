import { ABC_GROUPS, type AbcFilter } from "@app/shared";
import { cn } from "@/lib/utils";

/** The letter of a class, always drawn the same: the darker, the more it sells. */
export function AbcMark({ group }: { group: AbcFilter }) {
  const tone = { A: "bg-accent text-accent-fg", B: "bg-fg/25 text-fg", C: "bg-subtle text-fg-muted ring-1 ring-inset ring-border", none: "text-fg-subtle ring-1 ring-inset ring-border" }[group];
  return <span title={ABC_GROUPS[group].name} className={cn("inline-flex size-[22px] shrink-0 items-center justify-center rounded-[5px] text-[11.5px] font-semibold", tone)}>{group === "none" ? "–" : group}</span>;
}
