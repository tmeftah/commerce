import { useEffect, useState, type RefObject } from "react";
import { useQuery } from "@tanstack/react-query";
import { ListFilter, Search, X } from "lucide-react";
import { suggestTags } from "@app/shared";
import { api } from "@/lib/api";
import { describeTag, type ListTags } from "@/lib/list-tags";
import { cn, todayISO, useDebounced } from "@/lib/utils";
import { Kbd } from "./ui/kbd";

interface Hit { tag: string; label?: string; count?: number }

/**
 * Search of a list that also understands filters: "ben", "ce mois", "échu" or "> 1000" are offered as tags,
 * Enter keeps the highlighted one, shown next to the field. Words that mean nothing special stay a plain search.
 */
export function FilterSearch({ inputRef, q, setQ, filter, labels, placeholder, onDown, onEnter }: {
  inputRef: RefObject<HTMLInputElement | null>;
  q: string;
  setQ: (q: string) => void;
  filter?: ListTags;
  /** Names of the tags, from the answer of the list. */
  labels?: Record<string, string>;
  placeholder: string;
  /** To the rows. */
  onDown: () => void;
  /** Opens the row. */
  onEnter: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(-1);
  const dq = useDebounced(q.trim(), 120);
  const found = useQuery({
    queryKey: [filter?.path, "tags", filter?.params, dq],
    queryFn: () => api.get<{ items: Hit[] }>(filter!.path, { ...filter!.params, q: dq }),
    enabled: !!filter && open && dq.length >= 2,
    staleTime: 30_000,
  });
  const typed = q.trim();
  const hits: Hit[] = !filter || !open ? [] : [
    ...suggestTags(typed, todayISO(), filter).map((tag): Hit => ({ tag })),
    ...(typed.length >= 2 && dq === typed ? found.data?.items ?? [] : []),
  ].filter((h) => !filter.tags.includes(h.tag));
  const first = hits[0]?.tag;
  // typed: Enter takes the first one. Nothing typed: Enter still opens the row
  useEffect(() => setAt(typed && first ? 0 : -1), [typed, first]);

  const pick = (h: Hit) => {
    filter!.add(h.tag, h.label);
    setQ("");
    inputRef.current?.focus();
  };

  return (
    <>
      <div className="relative w-[360px] shrink-0">
        <div className="relative">
          <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-fg-subtle" />
          <input
            ref={inputRef}
            value={q}
            role={filter ? "combobox" : undefined}
            aria-expanded={filter ? hits.length > 0 : undefined}
            aria-controls={hits.length ? "list-tags" : undefined}
            aria-activedescendant={hits[at] ? `list-tag-${at}` : undefined}
            onFocus={() => setOpen(true)}
            onClick={() => setOpen(true)}
            onBlur={() => setOpen(false)}
            onChange={(e) => {
              setOpen(true);
              setQ(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                if (hits.length) setOpen(false);
                else if (q) setQ("");
                else inputRef.current?.blur();
              } else if (e.key === "Backspace" && !q && filter?.tags.length) {
                e.preventDefault();
                filter.remove(filter.tags.at(-1)!);
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                if (at < hits.length - 1) setAt(at + 1);
                else onDown();
              } else if (e.key === "ArrowUp" && hits.length) {
                e.preventDefault();
                setAt(Math.max(-1, at - 1));
              } else if (e.key === "Enter") {
                e.preventDefault();
                if (hits[at]) pick(hits[at]);
                else onEnter();
              }
            }}
            placeholder={placeholder}
            className="h-8 w-full rounded-md border border-transparent bg-subtle pl-8 pr-9 text-[13px] outline-none transition-colors placeholder:text-fg-subtle focus:border-border focus:bg-panel"
          />
          <Kbd className="pointer-events-none absolute right-2 top-1.5">/</Kbd>
        </div>
        {hits.length > 0 && (
          <div className="absolute left-0 top-full z-30 mt-1 w-[420px] rounded-lg border border-border bg-panel p-1 shadow-pop animate-pop" onMouseDown={(e) => e.preventDefault()}>
            <div className="px-2 py-1 text-[11.5px] text-fg-subtle">{typed ? "Filtrer par" : "Tapez un nom, « > 1000 », « après le 28/12 »… ou choisissez"}</div>
            <ul id="list-tags" role="listbox" aria-label="Filtres proposés">
              {hits.map((h, i) => {
                const d = describeTag(h.tag, filter!.words, h.label ? { [h.tag]: h.label } : undefined);
                return (
                  <li key={h.tag} id={`list-tag-${i}`} role="option" aria-selected={i === at} className={cn("flex h-8 cursor-pointer items-center gap-2.5 rounded-md px-2 text-[13px]", i === at && "bg-hover")} onMouseMove={() => i !== at && setAt(i)} onClick={() => pick(h)}>
                    <ListFilter size={13} className="shrink-0 text-fg-subtle" />
                    <span className="shrink-0 text-fg-subtle">{d.kind}</span>
                    <span className="min-w-0 flex-1 truncate font-medium">{d.text}</span>
                    {h.count !== undefined && <span className="tnum text-[11.5px] text-fg-subtle">{h.count}</span>}
                    {i === at && <Kbd>enter</Kbd>}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>
      {!!filter?.tags.length && (
        <div className="flex min-w-0 flex-wrap items-center gap-1.5 py-0.5">
          {filter?.tags.map((t) => {
            const d = describeTag(t, filter.words, labels);
            return (
              <span key={t} data-tag={t} className="flex h-7 max-w-[260px] items-center gap-1 rounded border border-border bg-subtle pl-2 text-[12px]">
                <span className="shrink-0 text-fg-subtle">{d.kind}</span>
                <span className="truncate font-medium" title={d.text}>{d.text}</span>
                <button type="button" tabIndex={-1} className="flex h-full items-center px-1.5 text-fg-subtle hover:text-fg" aria-label={`Retirer le filtre ${d.kind} ${d.text}`} title="Retirer ce filtre" onClick={() => filter.remove(t)}>
                  <X size={12} />
                </button>
              </span>
            );
          })}
        </div>
      )}
    </>
  );
}
