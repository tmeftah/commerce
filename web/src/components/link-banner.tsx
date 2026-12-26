import { useQuery } from "@tanstack/react-query";
import { Link2 } from "lucide-react";
import { api } from "@/lib/api";
import { useHotkey } from "@/lib/hotkeys";
import { Button } from "@/components/ui/button";

/**
 * On a draft typed by hand: its articles are also waiting on a commande, a BL… of the same party.
 * Linking them keeps goods and orders from being counted twice; the user is free not to.
 */
export function LinkBanner({ path, version, labels, loading, onLink }: {
  /** /sales/documents/12 */
  path: string;
  /** Changes when the draft is saved. */
  version: string;
  labels: Record<string, { one: string }>;
  loading: boolean;
  onLink: () => void;
}) {
  const [, module, list, id] = path.split("/");
  const q = useQuery({
    queryKey: [`/${module}/${list}`, Number(id), "links", version],
    queryFn: () => api.get<{ items: { id: number; type: string; number: string }[] }>(`${path}/links`),
  });
  const items = q.data?.items ?? [];
  useHotkey("mod+shift+l", () => !loading && onLink(), { inInputs: true, enabled: items.length > 0 });
  if (!items.length) return null;
  return (
    <div className="flex items-center justify-between gap-4 rounded-lg border border-border bg-subtle px-4 py-2.5 text-[12.5px]" role="status">
      <span>
        <span className="font-medium">Déjà sur {items.slice(0, 3).map((d) => `${labels[d.type].one.toLowerCase()} ${d.number}`).join(", ")}{items.length > 3 ? ` et ${items.length - 3} autre(s)` : ""}.</span>{" "}
        <span className="text-fg-muted">Même marchandise ? Rattachez ce document pour ne pas la compter deux fois.</span>
      </span>
      <Button icon={<Link2 size={14} />} loading={loading} onClick={onLink} shortcut="mod+shift+l">Rattacher</Button>
    </div>
  );
}
