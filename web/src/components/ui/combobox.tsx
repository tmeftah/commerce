import { Popover } from "radix-ui";
import { forwardRef, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { Check, ChevronsUpDown, Plus } from "lucide-react";
import { normalizeSearch } from "@app/shared";
import { cn } from "@/lib/utils";
import { inputClass } from "./input";

export interface ComboOption {
  value: number | string;
  label: string;
  hint?: string;
  keywords?: string;
}

export const itemClass =
  "flex h-8 cursor-default select-none items-center gap-2 rounded-md px-2 text-[13px] text-fg outline-none data-[selected=true]:bg-hover aria-selected:bg-hover";

interface AutocompleteProps {
  /** Text shown when the field is not being edited (the current selection). */
  selectedLabel?: string;
  selectedValue?: number | string | null;
  items: ComboOption[];
  query: string;
  onQuery: (q: string) => void;
  onSelect: (o: ComboOption | null) => void;
  placeholder?: string;
  emptyLabel?: string;
  loading?: boolean;
  invalid?: boolean;
  disabled?: boolean;
  allowClear?: boolean;
  onCreate?: (q: string) => void;
  createLabel?: string;
  className?: string;
  /** Width of the list, when the field is too narrow for it. */
  listClassName?: string;
  "aria-label"?: string;
  autoFocus?: boolean;
  renderItem?: (o: ComboOption) => ReactNode;
}

/**
 * Inline autocomplete: you type straight into the field (no focus jump, so fast typing
 * and barcode scanners never lose characters). ↑/↓ move, Enter or Tab pick, Esc reverts,
 * Backspace on an empty field clears the selection.
 */
export const Autocomplete = forwardRef<HTMLInputElement, AutocompleteProps>(
  ({ selectedLabel, selectedValue, items, query, onQuery, onSelect, placeholder = "Choisir…", emptyLabel = "Aucun résultat", loading, invalid, disabled, allowClear = true, onCreate, createLabel = "Créer", className, listClassName, "aria-label": ariaLabel, autoFocus, renderItem }, ref) => {
    const [open, setOpen] = useState(false);
    const [editing, setEditing] = useState(false);
    const [active, setActive] = useState(0);
    const id = useId();
    const listRef = useRef<HTMLDivElement>(null);
    const anchorRef = useRef<HTMLDivElement>(null);
    const showCreate = !!onCreate && query.trim().length > 0 && !items.some((i) => normalizeSearch(i.label) === normalizeSearch(query));
    const count = items.length + (showCreate ? 1 : 0);

    useEffect(() => setActive(0), [query, items.length]);
    useEffect(() => {
      listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
    }, [active]);

    const pick = (i: number) => {
      if (i < items.length) onSelect(items[i]);
      else if (showCreate) onCreate!(query.trim());
      setOpen(false);
      setEditing(false);
      onQuery("");
    };

    return (
      <Popover.Root open={open && !disabled} onOpenChange={setOpen}>
        <Popover.Anchor asChild>
          <div ref={anchorRef} className={cn("relative h-8 w-full", className)}>
            <input
              ref={ref}
              autoFocus={autoFocus}
              disabled={disabled}
              role="combobox"
              aria-label={ariaLabel}
              aria-expanded={open}
              aria-controls={open ? id : undefined}
              aria-activedescendant={open && count > 0 ? `${id}-${active}` : undefined}
              aria-autocomplete="list"
              aria-invalid={invalid || undefined}
              autoComplete="off"
              spellCheck={false}
              className={cn(inputClass, "h-[inherit] min-h-7 pr-7", !editing && selectedLabel && "font-[450]")}
              placeholder={selectedLabel || placeholder}
              value={editing ? query : selectedLabel ?? ""}
              onFocus={(e) => {
                setEditing(true);
                onQuery("");
                setOpen(true);
                requestAnimationFrame(() => e.target.select());
              }}
              onBlur={() => {
                setEditing(false);
                setOpen(false);
                onQuery("");
              }}
              onChange={(e) => {
                onQuery(e.target.value);
                setOpen(true);
              }}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  if (!open) setOpen(true);
                  else setActive((a) => Math.min(a + 1, count - 1));
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setActive((a) => Math.max(a - 1, 0));
                } else if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) {
                  if (open && count > 0) {
                    e.preventDefault();
                    e.stopPropagation();
                    pick(active);
                  }
                } else if (e.key === "Tab" && open && query.trim() && count > 0) {
                  pick(active);
                } else if (e.key === "Escape" && open) {
                  e.preventDefault();
                  e.stopPropagation();
                  setOpen(false);
                  onQuery("");
                } else if (e.key === "Backspace" && !query && allowClear && selectedValue != null) {
                  e.preventDefault();
                  onSelect(null);
                }
              }}
            />
            <ChevronsUpDown size={13} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-fg-subtle" />
          </div>
        </Popover.Anchor>
        <Popover.Portal>
          <Popover.Content
            align="start"
            sideOffset={4}
            onOpenAutoFocus={(e) => e.preventDefault()}
            onCloseAutoFocus={(e) => e.preventDefault()}
            onInteractOutside={(e) => anchorRef.current?.contains(e.target as Node) && e.preventDefault()}
            onMouseDown={(e) => e.preventDefault()} // keep focus in the input
            className={cn("z-50 w-[var(--radix-popover-trigger-width)] min-w-[240px] overflow-hidden rounded-lg border border-border bg-panel shadow-pop animate-pop", listClassName)}
          >
            <div ref={listRef} id={id} role="listbox" tabIndex={-1} aria-label={ariaLabel ?? placeholder} className="max-h-[280px] overflow-y-auto p-1">
              {loading && !items.length && <div className="px-3 py-4 text-center text-[12.5px] text-fg-subtle">Recherche…</div>}
              {!loading && !count && <div className="px-3 py-4 text-center text-[12.5px] text-fg-subtle">{emptyLabel}</div>}
              {items.map((o, i) => (
                <div
                  key={o.value}
                  role="option"
                  id={`${id}-${i}`}
                  data-index={i}
                  aria-selected={i === active}
                  onMouseMove={() => setActive(i)}
                  onClick={() => pick(i)}
                  className={itemClass}
                >
                  {renderItem ? renderItem(o) : (
                    <>
                      <Check size={13} className={cn("shrink-0", o.value === selectedValue ? "opacity-100" : "opacity-0")} />
                      <span className="truncate">{o.label}</span>
                      {o.hint && <span className="ml-auto truncate pl-3 text-[11.5px] text-fg-subtle">{o.hint}</span>}
                    </>
                  )}
                </div>
              ))}
              {showCreate && (
                <div role="option" id={`${id}-${items.length}`} data-index={items.length} aria-selected={active === items.length} onMouseMove={() => setActive(items.length)} onClick={() => pick(items.length)} className={itemClass}>
                  <Plus size={13} className="shrink-0" />
                  <span className="truncate">{createLabel} « {query.trim()} »</span>
                </div>
              )}
            </div>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    );
  },
);
Autocomplete.displayName = "Autocomplete";

/** Searchable select over a static list of options (filters locally, accent-insensitive). */
export const Combobox = forwardRef<
  HTMLInputElement,
  {
    value: number | string | null | undefined;
    onChange: (v: any) => void;
    options: ComboOption[];
    placeholder?: string;
    emptyLabel?: string;
    allowClear?: boolean;
    invalid?: boolean;
    className?: string;
    onCreate?: (query: string) => void;
    createLabel?: string;
    disabled?: boolean;
    autoFocus?: boolean;
  }
>(({ value, onChange, options, ...rest }, ref) => {
  const [query, setQuery] = useState("");
  const selected = options.find((o) => o.value === value);
  const items = useMemo(() => {
    const words = normalizeSearch(query).split(" ").filter(Boolean);
    if (!words.length) return options.slice(0, 200);
    return options.filter((o) => {
      const hay = normalizeSearch(`${o.label} ${o.hint ?? ""} ${o.keywords ?? ""}`);
      return words.every((w) => hay.includes(w));
    }).slice(0, 200);
  }, [options, query]);
  return (
    <Autocomplete
      ref={ref}
      selectedLabel={selected?.label}
      selectedValue={value}
      items={items}
      query={query}
      onQuery={setQuery}
      onSelect={(o) => onChange(o ? o.value : null)}
      {...rest}
    />
  );
});
Combobox.displayName = "Combobox";
