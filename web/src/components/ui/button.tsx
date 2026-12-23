import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Kbd } from "./kbd";

type Variant = "primary" | "secondary" | "ghost" | "danger" | "outline";
type Size = "sm" | "md" | "icon";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  shortcut?: string;
  icon?: ReactNode;
  loading?: boolean;
}

const variants: Record<Variant, string> = {
  primary: "bg-accent text-accent-fg hover:opacity-90 shadow-soft",
  secondary: "bg-panel text-fg border border-border hover:bg-hover shadow-soft",
  outline: "bg-transparent text-fg border border-border hover:bg-hover",
  ghost: "bg-transparent text-fg-muted hover:text-fg hover:bg-hover",
  danger: "bg-panel text-danger border border-border hover:bg-danger hover:text-white hover:border-danger",
};
const sizes: Record<Size, string> = {
  sm: "h-7 px-2.5 gap-1.5 text-[12px]",
  md: "h-8 px-3 gap-2",
  icon: "h-8 w-8 justify-center",
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ variant = "secondary", size = "md", shortcut, icon, loading, className, children, disabled, ...props }, ref) => (
    <button
      ref={ref}
      type="button"
      disabled={disabled || loading}
      className={cn(
        "inline-flex select-none items-center whitespace-nowrap rounded-md font-medium transition-[background,color,opacity] duration-100 disabled:pointer-events-none disabled:opacity-45",
        variants[variant],
        sizes[size],
        className,
      )}
      {...props}
    >
      {loading ? <Spinner /> : icon}
      {children}
      {shortcut && <Kbd className={cn("ml-1", variant === "primary" && "border-white/20 bg-white/10 text-current dark:border-black/20 dark:bg-black/10")}>{shortcut}</Kbd>}
    </button>
  ),
);
Button.displayName = "Button";

export function Spinner({ className }: { className?: string }) {
  return <span className={cn("inline-block size-3.5 animate-spin rounded-full border-[1.5px] border-current border-t-transparent", className)} />;
}
