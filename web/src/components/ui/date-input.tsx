import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Popover } from "radix-ui";
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { toast } from "sonner";
import { calendarDays, endOfMonth, MONTHS, parseDateInput, shiftDate, shiftMonths } from "@app/shared";
import { cn, formatDate, todayISO } from "@/lib/utils";
import { inputClass } from "./input";

const longDate = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const spoken = (iso: string) => longDate.format(new Date(`${iso}T00:00:00Z`));
const capital = (s: string) => s[0].toUpperCase() + s.slice(1);
const WEEKDAYS = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"];

interface DateInputProps {
  /** "2026-12-05", or nothing. */
  value: string | null | undefined;
  /** The date, or "" when the field is emptied. */
  onValue: (date: string) => void;
  /** The date normally follows this one: "15/1" typed in December is next January, "+30" counts from it. */
  after?: string | null;
  /** Offers 30, 60, 90 days and the end of the month after `after`. */
  terms?: boolean;
  max?: string;
  /** Offers to empty the field. */
  clearable?: boolean;
  invalid?: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
  id?: string;
  "aria-label"?: string;
  /** For narrow table columns. */
  dense?: boolean;
  className?: string;
}

/**
 * Date field: typed in any usual way ("5/12", "051226", "+30", "demain"), or picked in a calendar.
 * A click opens the calendar; at the keyboard ↓ goes into it, so that it never gets in the way of typing.
 */
export function DateInput({ value, onValue, after, terms, max, clearable, invalid, disabled, autoFocus, id, dense, className, "aria-label": label }: DateInputProps) {
  const input = useRef<HTMLInputElement>(null);
  const field = useRef<HTMLDivElement>(null);
  /** What is being typed; null: the field shows its value. */
  const [text, setText] = useState<string | null>(null);
  const [open, setOpen] = useState<false | "mouse" | "keys">(false);

  const read = (s: string) => {
    const date = parseDateInput(s, { today: todayISO(), current: value, after, max });
    return date && max && date > max ? null : date;
  };
  /** Keeps what is typed. False when it can't be read. */
  const commit = () => {
    if (text === null) return true;
    const date = text.trim() ? read(text) : "";
    if (date === null) return false;
    setText(null);
    if (date !== (value ?? "")) onValue(date);
    return true;
  };
  const complain = () => {
    const known = parseDateInput(text!, { today: todayISO(), current: value, after });
    toast.error(known && max ? `La date doit être au plus tard le ${formatDate(max)}` : `« ${text!.trim()} » n'est pas une date`, { id: "date-input", description: known ? undefined : "Exemples : 5/12, 051226, +30, demain." });
  };
  const pick = (date: string) => {
    setText(null);
    setOpen(false);
    input.current?.focus();
    if (date !== (value ?? "")) onValue(date);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod) setOpen(false); // the shortcuts of the page wait while something is open
    if (e.key === "Enter" || (mod && e.key.toLowerCase() === "s")) {
      // the form is about to be saved: with the date on screen, or not at all
      if (commit()) return setOpen(false);
      e.preventDefault();
      e.stopPropagation();
      e.nativeEvent.stopImmediatePropagation();
      complain();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      if (commit()) setOpen("keys");
      else complain();
    } else if (e.key === "Escape" && text !== null && !open) {
      e.preventDefault();
      setText(null);
    }
  };

  return (
    <Popover.Root open={!!open} onOpenChange={(o) => !o && setOpen(false)}>
      <Popover.Anchor asChild>
        <div ref={field} className={cn("relative h-8 w-full", dense && "h-7", className)}>
          <input
            ref={input}
            id={id}
            aria-label={label}
            autoFocus={autoFocus}
            disabled={disabled}
            autoComplete="off"
            spellCheck={false}
            placeholder="jj/mm/aaaa"
            aria-invalid={invalid || undefined}
            className={cn(inputClass, "tnum h-full pr-7", dense && "px-1.5 pr-6 text-[12px]")}
            value={text ?? formatDate(value)}
            onPointerDown={(e) => e.button === 0 && !e.currentTarget.matches(":disabled") && setOpen("mouse")}
            onFocus={(e) => {
              const el = e.target;
              requestAnimationFrame(() => document.activeElement === el && el.select());
            }}
            onChange={(e) => {
              const s = e.target.value;
              setText(s);
              setOpen(false);
              // written in full: known at once, for what is worked out from it
              const full = /^\d{1,2}\/\d{1,2}\/\d{4}$|^\d{8}$/.test(s.trim()) ? read(s) : null;
              if (full && full !== value) onValue(full);
            }}
            onKeyDown={onKeyDown}
            onBlur={() => {
              if (commit()) return;
              complain();
              setText(null);
            }}
          />
          <button
            type="button"
            tabIndex={-1}
            disabled={disabled}
            aria-label="Ouvrir le calendrier"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              input.current?.focus();
              setOpen(open ? false : "mouse");
            }}
            className={cn("absolute inset-y-0 right-0 flex w-7 items-center justify-center text-fg-subtle outline-none hover:text-fg disabled:pointer-events-none disabled:opacity-60", dense && "w-6")}
          >
            <CalendarDays size={dense ? 12 : 13} />
          </button>
        </div>
      </Popover.Anchor>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={4}
          collisionPadding={8}
          aria-label="Calendrier"
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
          onEscapeKeyDown={() => input.current?.focus()}
          onInteractOutside={(e) => field.current?.contains(e.target as Node) && e.preventDefault()}
          onMouseDown={(e) => e.preventDefault()} // the focus stays in the field
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
          className="z-50 w-[272px] rounded-lg border border-border bg-panel p-2 text-[12.5px] shadow-pop outline-none animate-pop"
        >
          <Calendar value={value || null} start={value || after || max || todayISO()} max={max} grab={open === "keys"} onPick={pick} />
          <div className="mt-2 flex flex-wrap items-center gap-1 border-t border-border pt-2">
            {terms && after ? (
              <>
                {[30, 60, 90].map((n) => <Shortcut key={n} on={value === shiftDate(after, n)} onClick={() => pick(shiftDate(after, n))}>{n} j</Shortcut>)}
                <Shortcut on={value === endOfMonth(after)} onClick={() => pick(endOfMonth(after))}>Fin de mois</Shortcut>
              </>
            ) : <Shortcut onClick={() => pick(todayISO())}>Aujourd'hui</Shortcut>}
            {clearable && value && <Shortcut className="ml-auto" onClick={() => pick("")}>Effacer</Shortcut>}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function Shortcut({ on, className, ...props }: { on?: boolean; className?: string; onClick: () => void; children: React.ReactNode }) {
  return <button type="button" className={cn("h-7 rounded-md px-1.5 text-[12px] text-fg-muted hover:bg-hover hover:text-fg", on && "bg-hover font-medium text-fg", className)} {...props} />;
}

const arrow = "flex size-7 items-center justify-center rounded-md text-fg-muted hover:bg-hover hover:text-fg";

/** Days of a month; its title leads to the months, then to the years. */
function Calendar({ value, start, max, grab, onPick }: { value: string | null; start: string; max?: string; grab: boolean; onPick: (date: string) => void }) {
  const today = todayISO();
  const grid = useRef<HTMLDivElement>(null);
  /** Day the arrows move from; its month is the one shown. */
  const [at, setAt] = useState(start);
  const [view, setView] = useState<"days" | "months" | "years">("days");
  const keys = useRef(grab);
  const focusDay = () => grid.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus({ preventScroll: true });
  useEffect(() => {
    if (keys.current && view === "days") focusDay();
  }, [at, view]);
  // apart from the above: when the calendar closes, `grab` goes off and the field must keep the focus
  useEffect(() => {
    if (!grab) return;
    keys.current = true;
    focusDay();
  }, [grab]);

  const [year, month] = [Number(at.slice(0, 4)), Number(at.slice(5, 7))];
  const decade = year - (year % 12);
  const go = (n: number) => setAt((d) => shiftMonths(d, n));
  const step = { days: 1, months: 12, years: 144 }[view];
  const title = { days: `${capital(MONTHS[month - 1])} ${year}`, months: String(year), years: `${decade} – ${decade + 11}` }[view];

  const onKeyDown = (e: KeyboardEvent) => {
    const weekday = (new Date(`${at}T00:00:00Z`).getUTCDay() + 6) % 7;
    const next = {
      ArrowLeft: () => shiftDate(at, -1), ArrowRight: () => shiftDate(at, 1), ArrowUp: () => shiftDate(at, -7), ArrowDown: () => shiftDate(at, 7),
      Home: () => shiftDate(at, -weekday), End: () => shiftDate(at, 6 - weekday),
      PageUp: () => shiftMonths(at, e.shiftKey ? -12 : -1), PageDown: () => shiftMonths(at, e.shiftKey ? 12 : 1),
    }[e.key];
    if (!next) return;
    e.preventDefault();
    keys.current = true;
    setAt(next());
  };
  const big = (label: string, on: boolean, now: boolean, onClick: () => void) => (
    <button key={label} type="button" aria-pressed={on} onClick={onClick} className={cn("h-[50px] rounded-md hover:bg-hover", now && "font-semibold", on && "bg-accent text-accent-fg hover:bg-accent")}>{label}</button>
  );

  return (
    <>
      <div className="mb-1 flex items-center justify-between">
        <button type="button" className={arrow} aria-label="Précédent" onClick={() => go(-step)}><ChevronLeft size={14} /></button>
        <button type="button" aria-live="polite" disabled={view === "years"} title={view === "days" ? "Choisir le mois" : view === "months" ? "Choisir l'année" : undefined} onClick={() => setView(view === "days" ? "months" : "years")} className="flex h-7 items-center gap-1 rounded-md px-2 text-[13px] font-medium enabled:hover:bg-hover">
          {title}
          {view !== "years" && <ChevronDown size={12} className="text-fg-subtle" />}
        </button>
        <button type="button" className={arrow} aria-label="Suivant" onClick={() => go(step)}><ChevronRight size={14} /></button>
      </div>
      {view === "days" ? (
        <div ref={grid} role="grid" aria-label={title} onKeyDown={onKeyDown} className="grid grid-cols-7">
          <div role="row" className="contents">
            {WEEKDAYS.map((d) => <span key={d} role="columnheader" aria-label={d} className="flex h-6 items-center justify-center text-[11px] text-fg-subtle">{d[0].toUpperCase()}</span>)}
          </div>
          {Array.from({ length: 6 }, (_, w) => (
            <div key={w} role="row" className="contents">
              {calendarDays(at).slice(w * 7, w * 7 + 7).map((d) => (
                <button
                  key={d}
                  type="button"
                  role="gridcell"
                  tabIndex={d === at ? 0 : -1}
                  aria-selected={d === value}
                  aria-current={d === today ? "date" : undefined}
                  aria-label={spoken(d)}
                  aria-disabled={!!max && d > max || undefined}
                  onClick={() => !(max && d > max) && onPick(d)}
                  className={cn(
                    "tnum flex h-[30px] items-center justify-center rounded-md hover:bg-hover",
                    d.slice(0, 7) !== at.slice(0, 7) && "text-fg-subtle opacity-55",
                    d === today && "font-semibold ring-1 ring-inset ring-border-strong",
                    d === value && "bg-accent font-medium text-accent-fg opacity-100 ring-0 hover:bg-accent",
                    max && d > max && "cursor-default opacity-30 hover:bg-transparent",
                  )}
                >
                  {Number(d.slice(8))}
                </button>
              ))}
            </div>
          ))}
        </div>
      ) : (
        <div className="grid h-[204px] grid-cols-3 content-between">
          {view === "months"
            ? MONTHS.map((m, i) => {
                const ym = `${at.slice(0, 4)}-${String(i + 1).padStart(2, "0")}`;
                return big(capital(m), !!value?.startsWith(ym), today.startsWith(ym), () => { go(i + 1 - month); setView("days"); });
              })
            : Array.from({ length: 12 }, (_, i) => String(decade + i)).map((y) => big(y, !!value?.startsWith(y), today.startsWith(y), () => { go((Number(y) - year) * 12); setView("months"); }))}
        </div>
      )}
    </>
  );
}
