import { useEffect, useRef, useState, type ReactNode } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useLocation, useNavigationType, useSearchParams } from "react-router";
import { ChevronLeft, ChevronRight, ListFilter, X } from "lucide-react";
import { api, type Paged } from "@/lib/api";
import { describeTag, type ListTags } from "@/lib/list-tags";
import { useOpeningFilter } from "@/lib/list-filters";
import { shortcutLabel, useHotkey } from "@/lib/hotkeys";
import type { Selection } from "@/lib/selection";
import { cn, useDebounced } from "@/lib/utils";
import { DataTable, type Column } from "./data-table";
import { FilterSearch } from "./filter-search";
import { LoadError, loadFailed } from "./load-error";
import { SavedFilters } from "./saved-filters";
import { Button } from "./ui/button";
import { Kbd } from "./ui/kbd";
import { EmptyState, PageHeader } from "./ui/misc";
import type { RowMenuDef } from "./row-menu";

interface ListState {
  q: string;
  page: number;
  /** Highlighted row. */
  active: number;
  /** The search is being typed: wait before querying. */
  typing?: boolean;
}
/** Search, page and row of each list visited, to find them again with back / forward. */
const visited = new Map<string, ListState>();

/**
 * Hook: paged + searchable server list. `scope` tells apart the lists one screen shows in turn
 * (devis, factures…): each starts with its own empty search. `filtersId` lets each user save the filters
 * of the list, which must all be in the address.
 */
export function useServerList<T>(path: string, filters: Record<string, string | number | boolean | null | undefined> = {}, pageSize = 50, scope: string | null = "", filtersId?: string) {
  const opening = useOpeningFilter(filtersId);
  const [address, setAddress] = useSearchParams();
  const sort = address.get("sort") ?? undefined;
  const params = { ...filters, sort };
  /** "total", "-total" (largest first), or nothing for the usual order. In the address, like the filter tags. */
  const setSort = (s: string | undefined) => {
    const next = new URLSearchParams(address);
    s ? next.set("sort", s) : next.delete("sort");
    setAddress(next, { replace: true });
  };
  const location = useLocation();
  const comingBack = useNavigationType() === "POP";
  const place = `${location.key}|${path}`;
  const key = JSON.stringify(params);
  const first = (): ListState => ({ q: new URLSearchParams(location.search).get("q") ?? "", page: 1, active: 0 });
  const [stored, setState] = useState(() => ({ ...(visited.get(place) ?? first()), place, key, scope }));
  let state = stored;
  if (stored.place !== place || stored.key !== key) {
    // another page or filter, without the screen being rebuilt
    const other = stored.scope !== scope;
    const saved = stored.place !== place && (other || comingBack) ? visited.get(place) : undefined;
    state = { ...(saved ?? (other ? first() : stored.key !== key ? { ...stored, page: 1, active: 0 } : stored)), place, key, scope };
    setState(state);
  }
  const { q, page, active } = state;
  useEffect(() => void visited.set(place, { q, page, active }), [place, q, page, active]);
  const setQ = (v: string) => setState((s) => ({ ...s, q: v, page: 1, active: 0, typing: !!v })); // emptied: at once
  const setPage = (n: number) => setState((s) => ({ ...s, page: n, active: 0 }));
  const setActive = (n: number) => setState((s) => ({ ...s, active: n }));
  const debounced = useDebounced(q, 160);
  const dq = state.typing ? debounced : q;
  const query = useQuery({
    queryKey: [path, "list", dq, page, params],
    queryFn: () => api.get<Paged<T> & Record<string, unknown>>(path, { q: dq, page, pageSize, ...params }),
    placeholderData: keepPreviousData,
    enabled: !opening,
  });
  /** What the rows shown answer, and whether they are its own (not those of the page before). */
  const view = JSON.stringify([path, dq, page, params]);
  const settled = !!query.data && !query.isPlaceholderData;
  return { filtersId, view, settled, loading: opening || query.isLoading, q, setQ, page, setPage, active, setActive, sort, setSort, query, rows: query.data?.items ?? [], total: query.data?.total ?? 0, pageSize };
}

/** How many rows are ticked, with a way out. Goes before the buttons that act on them. */
export function SelectionCount({ selection, noun = "document", children }: { selection: Pick<Selection<unknown>, "rows" | "elsewhere" | "clear">; noun?: string; children?: ReactNode }) {
  const n = selection.rows.length;
  const s = n > 1 ? "s" : "";
  return (
    <span className="flex items-center gap-1 whitespace-nowrap text-[12px] text-fg-muted">
      <span>
        {n} {noun}{s} sélectionné{s}
        {selection.elsewhere > 0 && `, dont ${selection.elsewhere} hors de cette page`}
        {children}
      </span>
      <Button size="icon" variant="ghost" className="size-7" onClick={selection.clear} title="Tout désélectionner" aria-label="Tout désélectionner"><X size={13} /></Button>
    </span>
  );
}

/** Line under a list whose rows can be ticked. */
export function SelectionHint({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-9 items-center border-t border-border bg-panel px-6 text-[12px] text-fg-subtle">
      x pour sélectionner · {shortcutLabel("mod+a")} pour toute la page · Maj + clic pour une suite de lignes · {children}
    </div>
  );
}

/**
 * Standard list screen: title, search ("/"), create ("n"), keyboard table, pagination (PageUp/PageDown).
 */
export function ListPage<T>({
  title,
  subtitle,
  list,
  columns,
  rowKey,
  onOpen,
  onCreate,
  createLabel = "Nouveau",
  filters,
  actions,
  emptyIcon,
  emptyText,
  tabs,
  searchPlaceholder = "Rechercher…",
  footer,
  selection,
  clickSelects,
  menu,
  tableId,
  totalNote,
  filter,
  rowTags,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  list: ReturnType<typeof useServerList<T>>;
  columns: Column<T>[];
  rowKey: (r: T) => string | number;
  onOpen?: (r: T) => void;
  onCreate?: () => void;
  createLabel?: string;
  filters?: ReactNode;
  actions?: ReactNode;
  emptyIcon?: ReactNode;
  emptyText?: string;
  tabs?: ReactNode;
  searchPlaceholder?: string;
  footer?: ReactNode;
  /** Rows can be ticked. See `useSelection`. */
  selection?: Selection<T>;
  /** A click on a row ticks it instead of opening it. */
  clickSelects?: boolean;
  /** Right-click menu of a row. */
  menu?: (r: T) => RowMenuDef;
  /** Lets each user hide and move the columns. Must not change afterwards. */
  tableId?: string;
  /** What the totals row leaves out, e.g. "hors annulés". The totals are the `sums` of the answer. */
  totalNote?: string;
  /** The search also takes filter tags. */
  filter?: ListTags;
  /** Tags a row can give, offered in its right-click menu ("only this client"). */
  rowTags?: (r: T) => { tag: string; label?: string }[];
}) {
  const search = useRef<HTMLInputElement>(null);
  const { active, setActive } = list;
  const failed = loadFailed(list.query);
  const tagNames = (list.query.data as { tagLabels?: Record<string, string> } | undefined)?.tagLabels;
  const pages = Math.max(1, Math.ceil(list.total / list.pageSize));

  const rowMenu = menu && filter && rowTags ? (r: T): RowMenuDef => {
    const def = menu(r);
    if (def.title) return def; // about a selection
    const only = rowTags(r).filter((t) => !filter.tags.includes(t.tag));
    return { ...def, groups: [...def.groups, only.map(({ tag, label }) => {
      const d = describeTag(tag, filter.words, label ? { [tag]: label } : undefined);
      return { id: `only-${tag}`, label: `Filtrer : ${d.text}`, icon: ListFilter, run: () => filter.add(tag, label) };
    })] };
  } : menu;

  useHotkey("/", () => search.current?.focus());
  useHotkey("n", () => onCreate?.(), { enabled: !!onCreate });
  useHotkey("pagedown", () => list.page < pages && list.setPage(list.page + 1));
  useHotkey("pageup", () => list.page > 1 && list.setPage(list.page - 1));

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title={title}
        subtitle={subtitle}
        actions={
          <>
            {actions}
            {onCreate && (
              <Button variant="primary" onClick={onCreate} shortcut="n">
                {createLabel}
              </Button>
            )}
          </>
        }
      >
        {tabs}
      </PageHeader>
      <div className="flex items-start gap-2 border-b border-border bg-panel px-6 py-2">
        <FilterSearch
          inputRef={search}
          q={list.q}
          setQ={list.setQ}
          filter={filter}
          labels={tagNames}
          placeholder={searchPlaceholder}
          onDown={() => {
            search.current?.blur();
            setActive(Math.min(active + 1, list.rows.length - 1));
          }}
          onEnter={() => list.rows[active] && onOpen?.(list.rows[active])}
        />
        {filters}
        {list.filtersId && <SavedFilters listId={list.filtersId} suggestion={filter?.tags.map((t) => describeTag(t, filter.words, tagNames).text).join(" · ")} onApply={() => list.setQ("")} />}
        <div className="ml-auto flex h-8 shrink-0 items-center gap-1 whitespace-nowrap text-[12px] text-fg-muted tnum">
          {list.query.isFetching && <span className="mr-2 size-1.5 animate-pulse rounded-full bg-fg-subtle" />}
          {list.query.isError && !failed && (
            <span role="alert" className="mr-2 flex items-center gap-2">
              Actualisation impossible
              <Button size="sm" loading={list.query.isFetching} onClick={() => void list.query.refetch()}>Réessayer</Button>
            </span>
          )}
          {!failed && <>{list.total} élément{list.total > 1 ? "s" : ""}</>}
          {pages > 1 && (
            <>
              <span className="mx-2 text-fg-subtle">·</span>
              <Button size="icon" variant="ghost" className="size-7" disabled={list.page <= 1} onClick={() => list.setPage(list.page - 1)} title="Page précédente (PageUp)">
                <ChevronLeft size={14} />
              </Button>
              {list.page}/{pages}
              <Button size="icon" variant="ghost" className="size-7" disabled={list.page >= pages} onClick={() => list.setPage(list.page + 1)} title="Page suivante (PageDown)">
                <ChevronRight size={14} />
              </Button>
            </>
          )}
        </div>
      </div>
      <div className={cn("min-h-0 flex-1 overflow-auto", list.query.isPlaceholderData && "opacity-70")}>
        <DataTable
          rows={list.rows}
          columns={columns}
          rowKey={rowKey}
          onOpen={onOpen}
          loading={list.loading}
          active={active}
          onActiveChange={setActive}
          selected={selection?.keys}
          onSelect={selection?.set}
          clickSelects={clickSelects && !!selection}
          menu={rowMenu}
          tableId={tableId}
          sums={list.query.data?.sums}
          sort={list.sort}
          onSort={list.setSort}
          sorts={list.query.data?.sorts}
          totalLabel={`Total${list.total > list.rows.length ? " de toutes les pages" : ""}${totalNote ? ` (${totalNote})` : ""}`}
          empty={failed ? <LoadError query={list.query} /> : (
            <EmptyState icon={emptyIcon} action={filter?.tags.length ? <Button onClick={filter.clear}>Retirer les filtres</Button> : undefined} title={list.q || filter?.tags.length ? "Aucun résultat" : emptyText ?? "Rien pour l'instant"}>
              {list.q ? `Aucun élément ne correspond à « ${list.q} ».` : filter?.tags.length ? "Aucun élément ne correspond à tous ces filtres." : onCreate ? <>Appuyez sur <Kbd>n</Kbd> pour créer le premier.</> : null}
            </EmptyState>
          )}
        />
      </div>
      {footer}
    </div>
  );
}
