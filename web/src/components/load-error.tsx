import { AlertTriangle } from "lucide-react";
import { ApiError, errorMessage } from "@/lib/api";
import { Button } from "./ui/button";
import { EmptyState } from "./ui/misc";

interface Loadable {
  isError: boolean;
  data: unknown;
  error: unknown;
  isFetching: boolean;
  refetch: () => unknown;
}

const isMissing = (q: Loadable) => q.error instanceof ApiError && q.error.status === 404;

/** Nothing to show: loading failed. When only a refresh failed, what is on screen stays there. */
export const loadFailed = (q: Loadable) => q.isError && (q.data === undefined || isMissing(q));

/**
 * A failed load, never to be mistaken for "there is no data". `notFound`: title when the server
 * answered that the record doesn't exist. `compact`: one line, inside a card.
 */
export function LoadError({ query, notFound, compact }: { query: Loadable; notFound?: string; compact?: boolean }) {
  if (notFound && isMissing(query)) return <EmptyState title={notFound} />;
  const retry = <Button size={compact ? "sm" : "md"} loading={query.isFetching} onClick={() => void query.refetch()}>Réessayer</Button>;
  if (compact) {
    return (
      <div role="alert" className="flex items-center justify-between gap-3 text-[12.5px] text-fg-muted">
        <span><span className="font-medium text-fg">Chargement impossible.</span> {errorMessage(query.error)}</span>
        {retry}
      </div>
    );
  }
  return (
    <div role="alert">
      <EmptyState icon={<AlertTriangle size={18} />} title="Chargement impossible" action={retry}>{errorMessage(query.error)}</EmptyState>
    </div>
  );
}
