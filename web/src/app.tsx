import { Suspense, useEffect, useState } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router";
import { ShieldOff } from "lucide-react";
import { Layout } from "@/components/layout";
import { Spinner } from "@/components/ui/button";
import { UnsavedGuard } from "@/components/unsaved-guard";
import { LoadError } from "@/components/load-error";
import { EmptyState } from "@/components/ui/misc";
import { showLook, showTabIcon } from "@/components/theme";
import { useAuth } from "@/lib/auth";
import { fetchPages } from "@/lib/pages";
import { PICTURE } from "@/lib/picture";
import { ChoosePasswordPage } from "@/modules/core/choose-password";
import { SessionExpired } from "@/modules/core/session-expired";
import { LoginPage } from "@/modules/core/login";
import { activeModules } from "@/modules/registry";
import type { RouteDef } from "@/modules/types";

function Guard({ route }: { route: RouteDef }) {
  const { can } = useAuth();
  if (route.perm && !can(route.perm)) {
    return (
      <EmptyState icon={<ShieldOff size={18} />} title="Accès refusé">
        Votre rôle ne donne pas accès à cette page. Contactez un administrateur.
      </EmptyState>
    );
  }
  return <>{route.element}</>;
}

export function App() {
  const { me, loading, unreachable } = useAuth();
  const location = useLocation();
  // bumped when changes are given up: the page starts afresh, even when the next one uses the same screen
  const [epoch, setEpoch] = useState(0);

  const look = me?.appearance;
  useEffect(() => {
    if (!look) return;
    showLook(look);
    showTabIcon(look);
  }, [look]);

  const working = !!me && !me.user.mustChangePassword;
  useEffect(() => {
    if (working && !PICTURE) fetchPages();
  }, [working]);

  const wait = <div className="flex h-full items-center justify-center text-fg-subtle"><Spinner /></div>;
  if (loading) return wait;
  // not the login form: the session is still there, the server isn't
  if (unreachable) return <LoadError query={unreachable} />;
  if (!me) {
    return (
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="*" element={<Navigate to="/login" replace state={{ from: location.pathname + location.search }} />} />
      </Routes>
    );
  }
  if (me.user.mustChangePassword) return <ChoosePasswordPage />;
  const routes = activeModules(me).flatMap((m) => m.routes);
  return (
    <>
    <UnsavedGuard onDiscard={() => setEpoch((n) => n + 1)} />
    <SessionExpired />
    <Suspense fallback={wait}>
    <Routes>
      <Route path="/login" element={<Navigate to={(location.state as { from?: string })?.from ?? "/"} replace />} />
      {routes.filter((r) => r.bare).map((r) => (
        <Route key={r.path} path={r.path} element={<Guard route={r} />} />
      ))}
      <Route element={<Layout />}>
        {routes.filter((r) => !r.bare).map((r) => (
          <Route key={r.path} path={r.path} element={<Guard key={epoch} route={r} />} />
        ))}
        <Route path="*" element={<EmptyState title="Page introuvable">Cette adresse n'existe pas.</EmptyState>} />
      </Route>
    </Routes>
    </Suspense>
    </>
  );
}
