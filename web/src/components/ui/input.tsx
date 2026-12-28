import { forwardRef, useEffect, useRef, useState, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { amountToInput, parseAmount, parseQty, parseRate, qtyToInput, rateToInput } from "@app/shared";
import { cn } from "@/lib/utils";

export const inputClass =
  "h-8 w-full rounded-md border border-border bg-panel px-2.5 text-[13px] text-fg shadow-soft outline-none transition-colors placeholder:text-fg-subtle hover:border-border-strong focus:border-fg/60 focus:ring-2 focus:ring-fg/10 disabled:opacity-60 aria-[invalid=true]:border-danger/70";

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }>(
  ({ className, invalid, ...props }, ref) => <input ref={ref} aria-invalid={invalid || undefined} className={cn(inputClass, className)} {...props} />,
);
Input.displayName = "Input";

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement> & { invalid?: boolean }>(
  ({ className, invalid, ...props }, ref) => (
    <textarea ref={ref} aria-invalid={invalid || undefined} className={cn(inputClass, "h-auto min-h-[72px] py-2 leading-snug", className)} {...props} />
  ),
);
Textarea.displayName = "Textarea";

/** Native select: fully keyboard driven (type-ahead, arrows) and accessible. */
export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement> & { invalid?: boolean }>(
  ({ className, invalid, children, ...props }, ref) => (
    <select
      ref={ref}
      aria-invalid={invalid || undefined}
      className={cn(
        inputClass,
        "select-arrow appearance-none pr-7",
        className,
      )}
      {...props}
    >
      {children}
    </select>
  ),
);
Select.displayName = "Select";

export function Field({
  label,
  error,
  hint,
  children,
  className,
  required,
}: {
  label?: ReactNode;
  error?: string;
  hint?: ReactNode;
  children: ReactNode;
  className?: string;
  required?: boolean;
}) {
  return (
    <label className={cn("flex min-w-0 flex-col gap-1", className)}>
      {label && (
        <span className="text-[12px] font-medium text-fg-muted">
          {label}
          {required && <span className="ml-0.5 text-fg-subtle">*</span>}
        </span>
      )}
      {children}
      {error ? <span className="text-[11.5px] text-danger">{error}</span> : hint ? <span className="text-[11.5px] text-fg-subtle">{hint}</span> : null}
    </label>
  );
}

const checkboxClass = "mt-[2px] size-[15px] shrink-0 cursor-pointer rounded-[4px] accent-[var(--accent)] disabled:cursor-default";

export function Checkbox({ checked, onChange, label, hint, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; hint?: ReactNode; disabled?: boolean }) {
  return (
    <label className={cn("flex cursor-pointer items-start gap-2.5 select-none", disabled && "cursor-default opacity-60")}>
      <input
        type="checkbox"
        disabled={disabled}
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className={checkboxClass}
      />
      <span className="flex flex-col">
        <span className="text-[13px] text-fg">{label}</span>
        {hint && <span className="text-[11.5px] text-fg-subtle">{hint}</span>}
      </span>
    </label>
  );
}

/* ---------- numeric inputs: keep raw text while typing, emit integers ---------- */

type NumProps = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange"> & {
  value: number | null | undefined;
  onValue: (v: number | null) => void;
  invalid?: boolean;
  suffix?: string;
  /** A barcode scanned while the cursor is here: the number comes back as it was, and the code is handed over. */
  onScan?: (code: string) => void;
};

type Key = { char: string; at: number };
/**
 * The barcode in what was typed, and the text without it: characters that came far faster than
 * by hand, or else a text that is not a number or is longer than any quantity. Null when there is none.
 */
function scanned(text: string, readable: boolean, keys: Key[]): { code: string; before: string } | null {
  let from = keys.length - 1;
  // one run of keys, uneven at times; a pause means that a quantity was typed before the scan
  while (from > 0 && keys[from].at - keys[from - 1].at < 150) from--;
  const run = keys.slice(Math.max(0, from));
  const burst = run.map((k) => k.char).join("");
  const pace = run.length > 1 ? (run[run.length - 1].at - run[0].at) / (run.length - 1) : Infinity;
  // the cursor may have been in the middle of the number
  const at = text.lastIndexOf(burst);
  if (burst.trim().length >= 4 && pace < 50 && at >= 0) return { code: burst.trim(), before: text.slice(0, at) + text.slice(at + burst.length) };
  const code = text.trim();
  return code.length >= 4 && (!readable || /^\d{8,}$/.test(code)) ? { code, before: "" } : null;
}

function makeNumeric(parse: (s: string) => number | null, format: (n: number | null | undefined) => string) {
  const C = forwardRef<HTMLInputElement, NumProps>(({ value, onValue, className, invalid, suffix, onBlur, onKeyDown, onScan, ...props }, ref) => {
    const [text, setText] = useState(format(value));
    const [focused, setFocused] = useState(false);
    /** Value when the cursor came in, and when each character was typed since: to undo and recognise a scan. */
    const start = useRef(value);
    const keys = useRef<Key[]>([]);
    const unreadable = (s: string) => !!onScan && s.trim() !== "" && parse(s) == null;
    useEffect(() => {
      // while typing, keep the raw text unless the value was changed from outside (e.g. a preset)
      if (!focused || (parse(text) ?? 0) !== (value ?? 0)) setText(format(value));
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [value, focused]);
    return (
      <div className="relative w-full">
        <input
          ref={ref}
          inputMode="decimal"
          autoComplete="off"
          aria-invalid={invalid || undefined}
          className={cn(inputClass, "tnum text-right", suffix && (suffix.length > 2 ? "pr-12" : "pr-8"), className)}
          value={text}
          onFocus={(e) => {
            setFocused(true);
            start.current = value;
            keys.current = [];
            e.target.select();
          }}
          onChange={(e) => {
            setText(e.target.value);
            // not a number: the quantity must not become 0 without a word
            if (!unreadable(e.target.value)) onValue(parse(e.target.value));
          }}
          onKeyDown={(e) => {
            if (onScan && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) keys.current.push({ char: e.key, at: e.timeStamp });
            const typed = e.currentTarget.value;
            const scan = onScan && (e.key === "Enter" || e.key === "Tab") && !e.ctrlKey && !e.metaKey ? scanned(typed, !unreadable(typed), keys.current) : null;
            if (scan) {
              e.preventDefault();
              // a quantity typed just before the scan stands
              const kept = parse(scan.before) ?? start.current ?? null;
              setText(format(kept));
              onValue(kept);
              onScan!(scan.code);
              return;
            }
            onKeyDown?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            setText(format(unreadable(text) ? value : parse(text)));
            onBlur?.(e);
          }}
          {...props}
        />
        {suffix && <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[11.5px] text-fg-subtle">{suffix}</span>}
      </div>
    );
  });
  C.displayName = "NumericInput";
  return C;
}

export const AmountInput = makeNumeric(parseAmount, amountToInput);
export const QtyInput = makeNumeric(parseQty, qtyToInput);
export const RateInput = makeNumeric(parseRate, rateToInput);
export const IntInput = makeNumeric(
  (s) => (s.trim() === "" || !/^-?\d+$/.test(s.trim()) ? null : Number(s.trim())),
  (n) => (n == null ? "" : String(n)),
);
