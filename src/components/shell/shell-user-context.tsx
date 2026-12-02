"use client";

import { createContext, useCallback, useContext, useMemo, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import {
  refreshNavCounts,
  useNavCounts,
  type NavCounts,
} from "@/components/shell/use-nav-counts";
import { useAuthUser } from "@/hooks/use-auth-user";

export type ShellUser = {
  id: string;
  email: string | null;
};

export type ShellUserContextValue = {
  user: ShellUser | null;
  loading: boolean;
  counts: NavCounts;
  refreshCounts: () => void;
};

const ShellUserContext = createContext<ShellUserContextValue | null>(null);

/**
 * Resolves auth and nav badge counts once for the entire app shell so
 * `AppSidebar`, `UserMenu`, and `MobileTabBar` share one subscription and query.
 */
export function ShellUserProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? "";
  const auth = useAuthUser();
  const counts = useNavCounts(pathname, auth.authed, auth.userId);
  const loading = auth.authed === null;
  const user = useMemo<ShellUser | null>(
    () => (auth.authed === true ? { id: auth.userId ?? "", email: auth.email } : null),
    [auth.authed, auth.userId, auth.email],
  );
  const refreshCounts = useCallback(() => {
    if (auth.authed === true && auth.userId) {
      refreshNavCounts(pathname, auth.userId);
    }
  }, [auth.authed, auth.userId, pathname]);

  const value = useMemo<ShellUserContextValue>(
    () => ({ user, loading, counts, refreshCounts }),
    [user, loading, counts, refreshCounts],
  );

  return <ShellUserContext.Provider value={value}>{children}</ShellUserContext.Provider>;
}

/** Reads the shared shell user, loading state, nav counts, and refresh trigger. */
export function useShellUser(): ShellUserContextValue {
  const ctx = useContext(ShellUserContext);
  if (!ctx) {
    throw new Error("useShellUser must be used within a ShellUserProvider");
  }
  return ctx;
}
