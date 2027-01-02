import { cn } from "@/lib/utils";

/** The logo of the company, or its first letter. `logo`: its version (see `Me.appearance`), or the picture itself while it is being chosen. */
export function CompanyMark({ logo, name, large }: { logo?: string | null; name?: string; large?: boolean }) {
  if (logo) {
    // on white whatever the theme: logos are drawn for paper
    return (
      <span className={cn("flex shrink-0 items-center justify-center bg-white ring-1 ring-black/10", large ? "h-16 max-w-[240px] rounded-lg p-2 shadow-soft" : "size-7 rounded-md p-0.5")}>
        <img src={logo.startsWith("data:") ? logo : `/api/theme/logo?v=${logo}`} alt="" className="max-h-full max-w-full object-contain" />
      </span>
    );
  }
  return <span className={cn("flex shrink-0 items-center justify-center bg-accent font-bold text-accent-fg", large ? "size-10 rounded-lg text-[15px] shadow-soft" : "size-7 rounded-md text-[12px]")}>{(name || "G")[0]}</span>;
}
