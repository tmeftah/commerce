import type { ReactNode } from "react";
import { CircleHelp } from "lucide-react";
import { cn } from "@/lib/utils";
import { openHelp } from "@/modules/help/open";

export function Badge({ children, tone = "neutral", className }: { children: ReactNode; tone?: "neutral" | "ok" | "warn" | "danger" | "solid" | "promo"; className?: string }) {
  const tones = {
    neutral: "bg-subtle text-fg-muted border-border",
    ok: "bg-ok/8 text-ok border-ok/20",
    warn: "bg-warn/10 text-warn border-warn/25",
    danger: "bg-danger/8 text-danger border-danger/20",
    solid: "bg-accent text-accent-fg border-transparent",
    promo: "bg-promo/8 text-promo border-promo/30",
  };
  return <span className={cn("inline-flex h-[20px] items-center gap-1 whitespace-nowrap rounded-[5px] border px-1.5 text-[11px] font-medium", tones[tone], className)}>{children}</span>;
}

/** Who entered a document, in a narrow column of a list: a long name is cut, and whole in the tooltip. */
export function CreatedBy({ name }: { name: string | null }) {
  return <span className="block max-w-[92px] truncate text-[12px] text-fg-subtle" title={name ?? undefined}>{name ?? "—"}</span>;
}

export function Dot({ tone }: { tone: "ok" | "warn" | "danger" | "neutral" }) {
  const c = { ok: "bg-ok", warn: "bg-warn", danger: "bg-danger", neutral: "bg-fg-subtle" }[tone];
  return <span className={cn("inline-block size-1.5 shrink-0 rounded-full", c)} />;
}

export function Card({ title, actions, children, className, bodyClassName }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; bodyClassName?: string }) {
  return (
    <section className={cn("rounded-lg border border-border bg-panel shadow-soft", className)}>
      {(title || actions) && (
        <header className="flex h-11 items-center justify-between gap-3 border-b border-border px-4">
          <h3 className="text-[12.5px] font-semibold tracking-[-0.005em]">{title}</h3>
          <div className="flex items-center gap-1.5">{actions}</div>
        </header>
      )}
      <div className={cn("p-4", bodyClassName)}>{children}</div>
    </section>
  );
}

export function EmptyState({ icon, title, children, action }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-16 text-center">
      {icon && <div className="mb-1 flex size-10 items-center justify-center rounded-lg border border-border bg-subtle text-fg-subtle">{icon}</div>}
      <div className="text-[13.5px] font-medium">{title}</div>
      {children && <div className="max-w-sm text-[12.5px] text-fg-muted">{children}</div>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function PageHeader({ title, subtitle, actions, children, help = true }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; children?: ReactNode; help?: boolean }) {
  return (
    <div className="border-b border-border bg-panel">
      <div className="flex min-h-[56px] items-center justify-between gap-4 px-6 py-2.5">
        <div className="min-w-0">
          <h1 className="truncate text-[15px] font-semibold tracking-[-0.015em]">{title}</h1>
          {subtitle && <div className="truncate text-[12px] text-fg-muted">{subtitle}</div>}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {actions}
          {help && <button type="button" onClick={() => openHelp()} aria-label="Aide de cet écran" title="Aide de cet écran (F1)" className="-mr-1.5 flex size-8 items-center justify-center rounded-md text-fg-subtle transition-colors hover:bg-hover hover:text-fg">
            <CircleHelp size={16} strokeWidth={1.75} />
          </button>}
        </div>
      </div>
      {children}
    </div>
  );
}

export function Tabs<T extends string>({ value, onChange, tabs, className }: { value: T; onChange: (v: T) => void; tabs: { value: T; label: ReactNode; count?: number; hidden?: boolean }[]; className?: string }) {
  return (
    <div role="tablist" className={cn("flex items-center gap-1 px-6", className)}>
      {tabs
        .filter((t) => !t.hidden)
        .map((t) => (
          <button
            key={t.value}
            role="tab"
            type="button"
            aria-selected={value === t.value}
            onClick={() => onChange(t.value)}
            className={cn(
              "relative -mb-px flex h-9 items-center gap-1.5 border-b-2 px-2 text-[12.5px] font-medium transition-colors",
              value === t.value ? "border-mark text-fg" : "border-transparent text-fg-muted hover:text-fg",
            )}
          >
            {t.label}
            {t.count != null && <span className="tnum rounded bg-subtle px-1 text-[10.5px] text-fg-subtle">{t.count.toLocaleString("fr-FR")}</span>}
          </button>
        ))}
    </div>
  );
}

export function DescList({ items, className }: { items: { label: ReactNode; value: ReactNode; hidden?: boolean }[]; className?: string }) {
  return (
    <dl className={cn("grid grid-cols-[minmax(110px,auto)_1fr] gap-x-4 gap-y-2 text-[12.5px]", className)}>
      {items
        .filter((i) => !i.hidden)
        .map((i, k) => (
          <div key={k} className="contents">
            <dt className="text-fg-muted">{i.label}</dt>
            <dd className="min-w-0 break-words">{i.value ?? <span className="text-fg-subtle">—</span>}</dd>
          </div>
        ))}
    </dl>
  );
}
