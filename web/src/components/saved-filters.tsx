import { useState } from "react";
import { Popover } from "radix-ui";
import { Bookmark, Star, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useListFilters, type ListFilter } from "@/lib/list-filters";
import { cn } from "@/lib/utils";
import { Button } from "./ui/button";
import { Input } from "./ui/input";

const MAX_NAME = 60;

/** Filters the user saved for this list: apply one, save the one on screen, choose the one the list opens with. */
export function SavedFilters({ listId, suggestion = "", onApply }: {
  listId: string;
  /** Name offered for the filter on screen. */
  suggestion?: string;
  onApply: () => void;
}) {
  const { filters, current, active, apply, save, remove } = useListFilters(listId);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  if (!filters.length && !current) return null;

  const show = (params: string) => {
    apply(params);
    onApply();
    setOpen(false);
  };
  const discard = (f: ListFilter) =>
    remove.mutate(f, {
      onSuccess: () => void toast.success(`Filtre « ${f.name} » supprimé`, { action: { label: "Annuler", onClick: () => save.mutate({ name: f.name, params: f.params, isDefault: f.isDefault }) } }),
    });
  const typed = name.trim();
  const same = filters.find((f) => f.name === typed);

  return (
    <Popover.Root
      open={open}
      onOpenChange={(o) => {
        if (o) setName(suggestion.slice(0, MAX_NAME));
        setOpen(o);
      }}
    >
      <Popover.Trigger asChild>
        <Button variant="ghost" className={cn("max-w-[220px] shrink-0", !active && "text-fg-muted")} icon={<Bookmark size={13} className={cn(active && "fill-current")} />}>
          <span className="truncate">{active ? active.name : current ? "Enregistrer le filtre" : "Mes filtres"}</span>
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="start" sideOffset={4} collisionPadding={8} aria-label="Mes filtres" className="z-50 flex max-h-[var(--radix-popover-content-available-height)] w-[320px] flex-col rounded-lg border border-border bg-panel text-[13px] shadow-pop outline-none animate-pop">
          <div className="px-3 pb-1 pt-2.5">
            <div className="font-medium">Mes filtres</div>
            <div className="text-[11.5px] text-fg-subtle">{filters.length ? "Pour vous seul. L'étoile : appliqué à l'ouverture de la liste." : "Pour vous seul, sur tous vos ordinateurs."}</div>
          </div>
          {filters.length > 0 && (
            <ul className="min-h-0 flex-1 overflow-y-auto p-1">
              {filters.map((f) => (
                <li key={f.id} className="flex h-8 items-center rounded-md pr-1 hover:bg-hover">
                  <button type="button" title={f.name} aria-current={f === active || undefined} className={cn("h-full min-w-0 flex-1 truncate pl-2 text-left", f === active && "font-medium")} onClick={() => show(f.params)}>{f.name}</button>
                  <button
                    type="button"
                    aria-pressed={f.isDefault}
                    aria-label={`Ouvrir la liste avec ${f.name}`}
                    title={f.isDefault ? "Appliqué à l'ouverture de la liste. Cliquez pour ne plus l'appliquer." : "Appliquer à l'ouverture de la liste"}
                    className={cn("flex size-7 items-center justify-center rounded hover:text-fg", f.isDefault ? "text-fg" : "text-fg-subtle")}
                    onClick={() => save.mutate({ name: f.name, params: f.params, isDefault: !f.isDefault })}
                  >
                    <Star size={14} className={cn(f.isDefault && "fill-current")} />
                  </button>
                  <button type="button" aria-label={`Supprimer ${f.name}`} title="Supprimer" className="flex size-7 items-center justify-center rounded text-fg-subtle hover:text-danger" onClick={() => discard(f)}>
                    <Trash2 size={14} />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {current && !active && (
            <form
              className={cn("flex items-center gap-2 p-2", filters.length > 0 && "border-t border-border")}
              onSubmit={(e) => {
                e.preventDefault();
                if (typed) save.mutate({ name: typed, params: current, isDefault: !!same?.isDefault }, { onSuccess: () => { setOpen(false); toast.success(`Filtre « ${typed} » enregistré`); } });
              }}
            >
              <Input autoFocus className="min-w-0 flex-1" value={name} maxLength={MAX_NAME} placeholder="Nom du filtre" aria-label="Nom du filtre" onFocus={(e) => e.target.select()} onChange={(e) => setName(e.target.value)} />
              <Button type="submit" variant="primary" disabled={!typed} loading={save.isPending}>{same ? "Remplacer" : "Enregistrer"}</Button>
            </form>
          )}
          {current && (
            <div className="border-t border-border p-1.5">
              <Button size="sm" variant="ghost" className="w-full justify-center" onClick={() => show("")}>Tout afficher</Button>
            </div>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
