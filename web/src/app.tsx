import { Navigate, Route, Routes, useLocation } from "react-router";
import { ShieldOff } from "lucide-react";
import { Layout } from "@/components/layout";
import { Spinner } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/misc";
import { useAuth } from "@/lib/auth";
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
  const { me, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center text-fg-subtle">
        <Spinner />
      </div>
    );
  }
  if (!me) {
    return (
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="*" element={<Navigate to="/login" replace state={{ from: location.pathname }} />} />
      </Routes>
    );
  }
  const routes = activeModules(me).flatMap((m) => m.routes);
  return (
    <Routes>
      <Route path="/login" element={<Navigate to={(location.state as { from?: string })?.from ?? "/"} replace />} />
      {routes.filter((r) => r.bare).map((r) => (
        <Route key={r.path} path={r.path} element={<Guard route={r} />} />
      ))}
      <Route element={<Layout />}>
        {routes.filter((r) => !r.bare).map((r) => (
          <Route key={r.path} path={r.path} element={<Guard route={r} />} />
        ))}
        <Route path="*" element={<EmptyState title="Page introuvable">Cette adresse n'existe pas.</EmptyState>} />
      </Route>
    </Routes>
  );
}
