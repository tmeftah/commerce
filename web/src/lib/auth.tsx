import { EXPLICIT_PERMISSIONS, type Look } from "@app/shared";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError, setUnauthorizedHandler } from "./api";
import type { TableLayout } from "./columns";
import type { ListFilter } from "./list-filters";

export type Appearance = Look & { logo: string | null };

export interface Me {
  user: { id: number; username: string; name: string; isSuperadmin: boolean; mustChangePassword: boolean };
  permissions: string[];
  modules: { id: string; name: string }[];
  company: Record<string, string>;
  /** Colours of the company. `logo`: version of the picture, see <CompanyMark>. */
  appearance: Appearance;
  /** Lists whose columns this user arranged. */
  tableLayouts: Record<string, TableLayout>;
  /** Filters this user saved, for all the lists. */
  listFilters: ListFilter[];
}

interface AuthCtx {
  me: Me | null;
  loading: boolean;
  /** The server did not say who is signed in: the query to try again. */
  unreachable: { isError: boolean; data: unknown; error: unknown; isFetching: boolean; refetch: () => unknown } | null;
  can: (permission: string | string[]) => boolean;
  hasModule: (id: string) => boolean;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refresh: () => void;
  /** The session ended while working: the page stays, a dialog asks for the password. */
  expired: boolean;
  resume: (password: string) => Promise<void>;
  leave: () => void;
}

const Ctx = createContext<AuthCtx | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const meQuery = useQuery({
    queryKey: ["me"],
    queryFn: async () => {
      try {
        return await api.get<Me>("/auth/me");
      } catch (e) {
        // while working, an expired session must not close the page (see `expired`)
        if (e instanceof ApiError && e.status === 401 && !qc.getQueryData(["me"])) return null;
        throw e;
      }
    },
    staleTime: 5 * 60_000,
    retry: false,
  });
  const me = meQuery.data ?? null;
  const [expired, setExpired] = useState(false);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      if (qc.getQueryData(["me"])) setExpired(true);
    });
  }, [qc]);

  const can = useCallback(
    (permission: string | string[]) => {
      if (!me) return false;
      const perms = new Set(me.permissions);
      if (perms.has("*")) return true;
      return (Array.isArray(permission) ? permission : [permission]).some((p) => {
        if (perms.has(p)) return true;
        if (EXPLICIT_PERMISSIONS.includes(p)) return false; // not part of "<module>.*"
        const parts = p.split(".");
        for (let i = parts.length - 1; i > 0; i--) if (perms.has(parts.slice(0, i).join(".") + ".*")) return true;
        return false;
      });
    },
    [me],
  );

  const value: AuthCtx = {
    me,
    loading: meQuery.isLoading,
    unreachable: meQuery.isError && meQuery.data === undefined ? meQuery : null,
    can,
    hasModule: (id) => !!me?.modules.some((m) => m.id === id),
    login: async (username, password) => {
      await api.post("/auth/login", { username, password });
      // drop data cached for a previous user, but keep the "me" query the provider observes
      qc.removeQueries({ predicate: (q) => q.queryKey[0] !== "me" });
      await qc.refetchQueries({ queryKey: ["me"] });
    },
    logout: async () => {
      await api.post("/auth/logout");
      qc.removeQueries({ predicate: (q) => q.queryKey[0] !== "me" });
      qc.setQueryData(["me"], null);
    },
    expired,
    resume: async (password) => {
      await api.post("/auth/login", { username: me!.user.username, password });
      setExpired(false);
      await qc.invalidateQueries({ queryKey: ["me"] });
      void qc.refetchQueries({ type: "active", predicate: (q) => q.state.status === "error" });
    },
    leave: () => {
      setExpired(false);
      qc.removeQueries({ predicate: (q) => q.queryKey[0] !== "me" });
      qc.setQueryData(["me"], null);
    },
    refresh: () => qc.invalidateQueries({ queryKey: ["me"] }),
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useAuth outside AuthProvider");
  return c;
}
