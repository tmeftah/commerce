import { Children, Fragment, isValidElement, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type KeyboardEvent, type ReactNode } from "react";
import { Popover } from "radix-ui";
import { Check, Search } from "lucide-react";
import { normalizeSearch } from "@app/shared";
import { cn } from "@/lib/utils";
import { itemClass } from "./combobox";
import { inputClass } from "./input";

interface Item { value: string; label: string; disabled?: boolean; group?: string }

const textOf = (n: ReactNode): string => Children.toArray(n).map((x) => (typeof x === "string" || typeof x === "number" ? String(x) : "")).join("");
/** The <option> and <optgroup> given as children: read, never put in the page. */
function itemsOf(children: ReactNode, group?: string): Item[] {
  return Children.toArray(children).flatMap((c): Item[] => {
    if (!isValidElement<{ value?: string | number; label?: string; disabled?: boolean; children?: ReactNode }>(c)) return [];
    const p = c.props;
    if (c.type === "option") return [{ value: String(p.value ?? textOf(p.children)), label: textOf(p.children), disabled: p.disabled, group }];
    return c.type === "optgroup" || c.type === Fragment ? itemsOf(p.children, p.label ?? group) : [];
  });
}

/** Beyond this many choices, the list opens with a search. */
const LONG = 15;

type SelectProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "value" | "onChange"> & {
  value: string | number;
  onChange: (e: { target: { value: string } }) => void;
  invalid?: boolean;
  /** Without the frame of a field, for a status bar. */
  bare?: boolean;
};

/**
 * List of choices, written like the native one (`<option>`, `<optgroup>`). The focus stays on the field:
 * ↑/↓ open and move, letters go to a choice, Enter or Tab take it, Esc keeps the old one.
 */
export function Select({ value, onChange, children, className, invalid, bare, title, ...props }: SelectProps) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [query, setQuery] = useState("");
  const typed = useRef({ text: "", at: 0 });
  /** The press already opened or closed the list: its click must not do it again. */
  const pressed = useRef(false);

  const items = itemsOf(children);
  const current = items.find((i) => i.value === String(value));
  const long = items.length > LONG;
  const words = normalizeSearch(query).split(" ").filter(Boolean);
  const shown = words.length ? items.filter((i) => words.every((w) => normalizeSearch(`${i.label} ${i.group ?? ""}`).includes(w))) : items;
  const usable = (from: number, step: 1 | -1) => {
    for (let i = from; i >= 0 && i < shown.length; i += step) if (!shown[i].disabled) return i;
    return -1;
  };

  const show = () => {
    setQuery("");
    typed.current = { text: "", at: -Infinity };
    setActive(current ? items.indexOf(current) : items.findIndex((i) => !i.disabled));
    setOpen(true);
  };
  const pick = (item: Item | undefined) => {
    if (!item || item.disabled) return;
    setOpen(false);
    trigger.current?.focus(); // before the change: whoever moves the focus then has the last word
    if (item.value !== String(value)) onChange({ target: { value: item.value } });
  };
  const goTo = (letter: string, at: number) => {
    const t = typed.current;
    const text = at - t.at < 800 ? t.text + letter : letter;
    typed.current = { text, at };
    // the same letter again: the next choice that starts with it
    const again = text.length > 1 && [...text].every((c) => c === text[0]);
    const q = normalizeSearch(again ? text[0] : text);
    const from = Math.max(active, 0) + (again || (text.length === 1 && open) ? 1 : 0);
    const order = [...items.keys()].map((i) => (i + from) % items.length).filter((i) => !items[i].disabled);
    const names = (i: number) => normalizeSearch(items[i].label);
    const found = order.find((i) => names(i).startsWith(q)) ?? order.find((i) => names(i).split(/[^a-z0-9]+/).some((w) => w.startsWith(q)));
    if (found !== undefined) setActive(found);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const { key } = e;
    const letter = key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey;
    if (!open) {
      if (key === "ArrowDown" || key === "ArrowUp") {
        e.preventDefault();
        show();
      } else if (letter && key !== " ") {
        e.preventDefault();
        show();
        if (long) setQuery(key);
        else goTo(key, e.timeStamp);
      }
      return; // Enter and Space: the click of the button
    }
    if (e.ctrlKey || e.metaKey) return;
    const move = { ArrowDown: () => usable(active + 1, 1), ArrowUp: () => usable(active - 1, -1), Home: () => usable(0, 1), End: () => usable(shown.length - 1, -1), PageDown: () => usable(Math.min(active + 8, shown.length - 1), -1), PageUp: () => usable(Math.max(active - 8, 0), 1) }[key];
    if (move && !(long && (key === "Home" || key === "End"))) {
      e.preventDefault();
      const i = move();
      if (i >= 0) setActive(i);
    } else if (key === "Enter" || (key === " " && !long && e.timeStamp - typed.current.at > 800)) {
      e.preventDefault();
      e.stopPropagation();
      pick(shown[active]);
    } else if (key === "Tab") {
      // the field takes the focus back, and Tab goes on from there
      if (shown[active] && !shown[active].disabled) pick(shown[active]);
      else {
        setOpen(false);
        trigger.current?.focus();
      }
    } else if (letter && !long) {
      e.preventDefault();
      goTo(key, e.timeStamp);
    }
  };

  /** The choice in use is in sight, without moving the page. */
  const reveal = () => {
    const box = list.current;
    const el = box?.querySelector<HTMLElement>(`[data-index="${active}"]`);
    if (!box || !el) return;
    if (el.offsetTop < box.scrollTop + 4) box.scrollTop = el.offsetTop - (active === 0 ? 40 : 4);
    else if (el.offsetTop + el.offsetHeight > box.scrollTop + box.clientHeight - 4) box.scrollTop = el.offsetTop + el.offsetHeight - box.clientHeight + 4;
  };
  useEffect(reveal, [active, query]);

  const aria = { "aria-controls": open ? id : undefined, "aria-activedescendant": open && active >= 0 ? `${id}-${active}` : undefined };
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Anchor asChild>
        <button
          {...props}
          {...(long ? {} : aria)}
          ref={trigger}
          type="button"
          role="combobox"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-invalid={invalid || undefined}
          data-select
          title={title ?? current?.label}
          className={cn(bare ? "rounded bg-transparent outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-mark/20" : [inputClass, "select-arrow block cursor-default truncate pr-7 text-left"], !current && "text-fg-subtle", open && !bare && "border-fg/60 ring-2 ring-fg/10", className)}
          onPointerDown={(e) => {
            if (e.button !== 0 || e.pointerType !== "mouse" || e.currentTarget.matches(":disabled")) return;
            pressed.current = true;
            e.currentTarget.focus();
            if (open) setOpen(false);
            else show();
          }}
          onMouseDown={(e) => e.preventDefault()} // focused above: the search of a long list must keep the focus it takes
          onClick={() => {
            if (!pressed.current) show();
            pressed.current = false;
          }}
          onKeyDown={onKeyDown}
        >
          {current?.label || (current ? "\u00a0" : "Choisir…")}
        </button>
      </Popover.Anchor>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={4}
          collisionPadding={8}
          role="presentation"
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
          onEscapeKeyDown={() => trigger.current?.focus()}
          onInteractOutside={(e) => trigger.current?.contains(e.target as Node) && e.preventDefault()}
          onMouseDown={(e) => !(e.target instanceof HTMLInputElement) && e.preventDefault()} // the focus stays where it is
          onWheel={(e) => e.stopPropagation()} // a dialog behind holds back the wheel outside of it
          onClick={(e) => e.stopPropagation()} // not a click on the row that holds the field
          className="z-50 flex max-h-[min(320px,var(--radix-popover-content-available-height,320px))] min-w-[var(--radix-popover-trigger-width)] max-w-[min(460px,var(--radix-popover-content-available-width))] flex-col overflow-hidden rounded-lg border border-border bg-panel text-[13px] shadow-pop outline-none animate-pop"
        >
          {long && (
            <div className="relative shrink-0 border-b border-border">
              <Search size={13} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-fg-subtle" />
              <input
                autoFocus
                {...aria}
                role="combobox"
                aria-expanded
                aria-label="Rechercher dans la liste"
                autoComplete="off"
                spellCheck={false}
                placeholder="Rechercher…"
                className="h-9 w-full bg-transparent pl-8 pr-3 text-[13px] outline-none"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActive(0);
                }}
                onKeyDown={onKeyDown}
              />
            </div>
          )}
          <div ref={(el) => { const first = el && !list.current; list.current = el; if (first) reveal(); }} id={id} role="listbox" aria-label={props["aria-label"]} className="relative min-h-0 flex-1 overflow-y-auto p-1">
            {!shown.length && <div className="px-3 py-4 text-center text-[12.5px] text-fg-subtle">{items.length ? "Aucun résultat" : "Rien à choisir"}</div>}
            {shown.map((item, i) => (
              <Fragment key={item.value}>
                {item.group && item.group !== shown[i - 1]?.group && <div role="presentation" className="px-2 pb-1 pt-2 text-[11px] font-medium text-fg-subtle">{item.group}</div>}
                <div
                  id={`${id}-${i}`}
                  role="option"
                  data-index={i}
                  aria-selected={item === current}
                  aria-disabled={item.disabled || undefined}
                  title={item.label.length > 50 ? item.label : undefined}
                  onMouseMove={() => i !== active && !item.disabled && setActive(i)}
                  onClick={() => pick(item)}
                  className={cn(itemClass, "aria-selected:bg-transparent", i === active && "bg-hover aria-selected:bg-hover", item === current && "font-medium", item.disabled && "opacity-45")}
                >
                  <span className="min-w-0 flex-1 truncate">{item.label || "—"}</span>
                  <Check size={13} className={cn("shrink-0", item !== current && "invisible")} />
                </div>
              </Fragment>
            ))}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
