import { Component, useEffect, type ReactNode } from "react";
import { useRouteError } from "react-router";
import { RefreshCw, TriangleAlert } from "lucide-react";
import { recordIncident } from "@/lib/incidents";
import { isMissingFile } from "@/lib/pages";
import { hasUnsaved } from "@/lib/unsaved";
import { Button } from "./ui/button";
import { EmptyState } from "./ui/misc";

const RELOADED = "crash:reloaded";

/** In place of a screen that failed to show. What was saved is on the server: reloading is always safe. */
function Crash({ error }: { error: unknown }) {
  const outdated = isMissingFile(error);
  useEffect(() => {
    console.error(error);
    recordIncident({ status: 0, message: `Écran interrompu : ${error instanceof Error ? error.message : String(error)}`, request: "affichage" });
    // the files of this screen changed with an upgrade: loading the page again is all it takes. Once, or it could go on forever
    if (!outdated || hasUnsaved() || Date.now() - Number(sessionStorage.getItem(RELOADED) ?? 0) < 60_000) return;
    sessionStorage.setItem(RELOADED, String(Date.now()));
    window.location.reload();
  }, [error, outdated]);
  return (
    <div role="alert">
      <EmptyState
        icon={outdated ? <RefreshCw size={18} /> : <TriangleAlert size={18} />}
        title={outdated ? "Écran à recharger" : "Cet écran n'a pas pu s'afficher"}
        action={<Button variant="primary" onClick={() => window.location.reload()}>Recharger la page</Button>}
      >
        {outdated
          ? "L'application a été mise à jour, ou le serveur ne répond pas. Rechargez la page."
          : "Ce qui était enregistré l'est toujours. Rechargez la page ; si cela recommence, prévenez votre support."}
      </EmptyState>
    </div>
  );
}

/** Keeps the menu when the screen next to it fails. Another address (`at`) tries again. */
export class CrashGuard extends Component<{ at: string; children: ReactNode }, { failed: { error: unknown; at: string } | null }> {
  state: { failed: { error: unknown; at: string } | null } = { failed: null };
  static getDerivedStateFromError(error: unknown) {
    return { failed: { error, at: "" } };
  }
  static getDerivedStateFromProps({ at }: { at: string }, { failed }: { failed: { error: unknown; at: string } | null }) {
    if (!failed || failed.at === at) return null;
    return { failed: failed.at ? null : { ...failed, at } };
  }
  render() {
    return this.state.failed ? <Crash error={this.state.failed.error} /> : this.props.children;
  }
}

/** Nothing else is left: for the router. */
export const CrashPage = () => <Crash error={useRouteError()} />;
