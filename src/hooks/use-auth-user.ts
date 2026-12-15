"use client";

import { useSyncExternalStore } from "react";

export type AuthUser = {
  authed: boolean | null;
  email: string | null;
  userId: string | null;
};

const SERVER_STATE: AuthUser = { authed: null, email: null, userId: null };
let state: AuthUser = SERVER_STATE;
let started: Promise<void> | null = null;
const listeners = new Set<() => void>();

function setAuthState(next: AuthUser) {
  if (
    state.authed === next.authed &&
    state.email === next.email &&
    state.userId === next.userId
  ) {
    return;
  }
  state = next;
  listeners.forEach((listener) => listener());
}

function hasSupabaseAuthCookie(): boolean {
  if (typeof document === "undefined") return true;
  return /(?:^|;\s*)sb-[^=]+-auth-token/.test(document.cookie);
}

/**
 * Starts the single client-side auth bootstrap (`getUser` + `onAuthStateChange`)
 * once per browser session so multiple subscribers share one check.
 */
export function ensureAuthStarted(): Promise<void> {
  started ??= (async () => {
    const { createBrowserSupabase } = await import("@/lib/supabase/browser");
    const supabase = createBrowserSupabase();
    try {
      const { data } = await supabase.auth.getUser();
      setAuthState({
        authed: Boolean(data.user),
        email: data.user?.email ?? null,
        userId: data.user?.id ?? null,
      });
    } catch {
      setAuthState({ authed: false, email: null, userId: null });
    }
    supabase.auth.onAuthStateChange((_event, session) => {
      setAuthState({
        authed: Boolean(session?.user),
        email: session?.user?.email ?? null,
        userId: session?.user?.id ?? null,
      });
    });
  })().catch(() => {
    setAuthState({ authed: false, email: null, userId: null });
  });
  return started;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (started || hasSupabaseAuthCookie()) {
    void ensureAuthStarted();
  } else if (state.authed === null) {
    // No Supabase session cookie: mark signed out without downloading the ~250 KB
    // auth client on anonymous visits and crawler passes.
    queueMicrotask(() => {
      if (!started && state.authed === null) {
        setAuthState({ authed: false, email: null, userId: null });
      }
    });
  }
  return () => {
    listeners.delete(listener);
  };
}

const getSnapshot = () => state;
const getServerSnapshot = () => SERVER_STATE;

/**
 * Who is signed in, or `authed: null` while nobody knows yet.
 *
 * The auth client is a quarter of a megabyte and nothing on screen needs it
 * until we know who is signed in, so it is fetched after the page is up rather
 * than shipped with it.
 */
export function useAuthUser(): AuthUser {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
