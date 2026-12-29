"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";
import { useAuthUser } from "@/hooks/use-auth-user";
import { todayIso } from "@/lib/date-presets";
import { isDueSoon } from "@/lib/plan-actions";
import { locales } from "@/lib/i18n/messages";
import { localePath } from "@/lib/localized-paths";
import {
  isDiscoverPath,
  markDiscoverSeen,
  readDiscoverSeen,
  subscribeDiscoverSeen,
  unseenDiscoverCount,
  type DiscoverHit,
} from "@/lib/discover-seen";
import { getGuestPlan, getServerGuestPlan, subscribeGuestPlan } from "@/lib/guest-plan";

export type NavCounts = { action: number; alerts: number };

type CountsSnapshot = {
  userId: string | null;
  action: number;
  hits: DiscoverHit[];
  alertsLoaded: boolean;
};

/**
 * What still needs doing, on the navigation itself.
 *
 * Without it the only way to find out whether anything is outstanding is to go
 * and look. Nothing is fetched for a visitor who is not signed in.
 */
const NONE: NavCounts = { action: 0, alerts: 0 };
const EMPTY_SNAPSHOT: CountsSnapshot = {
  userId: null,
  action: 0,
  hits: [],
  alertsLoaded: false,
};

const store = {
  snapshot: EMPTY_SNAPSHOT,
  loadedUserId: null as string | null,
  lastRefreshPath: null as string | null,
  refreshSeq: 0,
  generation: 0,
  inFlight: null as { key: string; promise: Promise<void> } | null,
  listeners: new Set<() => void>(),
};

function notifyCounts() {
  store.listeners.forEach((listener) => listener());
}

function subscribeCounts(listener: () => void): () => void {
  store.listeners.add(listener);
  return () => {
    store.listeners.delete(listener);
  };
}

const getCountsSnapshot = () => store.snapshot;
const getServerCountsSnapshot = () => EMPTY_SNAPSHOT;

/** True for any profile / plan / alerts / discover route in any supported locale. */
export function isAccountPath(pathname: string | null): boolean {
  if (!pathname) return false;
  return locales.some((locale) => {
    const pub = localePath(locale, "account");
    const internal = `/${locale}/account`;
    return (
      pathname === pub ||
      pathname.startsWith(`${pub}/`) ||
      pathname === internal ||
      pathname.startsWith(`${internal}/`)
    );
  });
}

/**
 * Re-fetch counts only on sign-in / user switch, explicit refresh, or
 * transitions involving account routes (where attendance and alerts are edited).
 * Public explore route transitions reuse the loaded snapshot.
 */
export function shouldFetchNavCounts(opts: {
  authed: boolean | null;
  userId: string | null;
  loadedUserId: string | null;
  pathname: string | null;
  lastRefreshPath: string | null;
  force?: boolean;
}): boolean {
  if (opts.authed !== true || !opts.userId) return false;
  if (opts.force) return true;
  if (opts.loadedUserId !== opts.userId) return true;
  if (opts.pathname === opts.lastRefreshPath) return false;
  return (
    isAccountPath(opts.pathname) ||
    isAccountPath(opts.lastRefreshPath) ||
    isDiscoverPath(opts.pathname) ||
    isDiscoverPath(opts.lastRefreshPath)
  );
}

function resetCountsIfNeeded() {
  if (
    store.snapshot === EMPTY_SNAPSHOT &&
    store.loadedUserId === null &&
    store.lastRefreshPath === null &&
    store.inFlight === null
  ) {
    return;
  }
  store.generation += 1;
  store.snapshot = EMPTY_SNAPSHOT;
  store.loadedUserId = null;
  store.lastRefreshPath = null;
  store.inFlight = null;
  notifyCounts();
}

async function fetchNavCounts(
  userId: string,
  pathname: string | null,
  force = false,
): Promise<void> {
  const visitingDiscover = isDiscoverPath(pathname);
  const requestKey = `${userId}:${store.refreshSeq}:${visitingDiscover ? "discover" : pathname ?? ""}`;
  if (!force && store.inFlight?.key === requestKey) {
    return store.inFlight.promise;
  }

  const generation = ++store.generation;
  store.loadedUserId = userId;
  store.lastRefreshPath = pathname;

  const promise = (async () => {
    const visitStartedAt = new Date().toISOString();
    const { createBrowserSupabase } = await import("@/lib/supabase/browser");
    const supabase = createBrowserSupabase();
    const today = todayIso();
    const since = new Date();
    since.setDate(since.getDate() - 14);

    const [{ data: atts }, { data: alertRows, error: alertError }] = await Promise.all([
      supabase
        .from("event_attendance")
        .select("event_id, status, registered, paid, event:events(start_date)")
        .eq("user_id", userId),
      supabase.from("race_alerts").select("id").eq("user_id", userId).eq("enabled", true),
    ]);

    if (store.generation !== generation) return;

    const unsettled = new Set<string>();
    for (const row of atts ?? []) {
      const ev = Array.isArray(row.event) ? row.event[0] : row.event;
      if (!ev || ev.start_date < today || !isDueSoon(ev.start_date, today)) continue;
      if (row.status !== "none" && !row.paid) unsettled.add(row.event_id);
    }

    // The same set the inbox shows: one per race, and only races still ahead.
    // Counting raw deliveries said "11" over a list of six.
    const fresh: DiscoverHit[] = [];
    let alertsLoaded = !alertError;
    if (alertRows && alertRows.length > 0) {
      const { data: hits, error: hitsError } = await supabase
        .from("race_alert_deliveries")
        .select("event_id, created_at, event:events(start_date, end_date)")
        .in("alert_id", alertRows.map((a) => a.id))
        .gte("created_at", since.toISOString());
      if (store.generation !== generation) return;
      alertsLoaded = !hitsError;
      for (const hit of hits ?? []) {
        const ev = Array.isArray(hit.event) ? hit.event[0] : hit.event;
        if (ev && (ev.end_date ?? ev.start_date) >= today) {
          fresh.push({ eventId: hit.event_id, createdAt: hit.created_at });
        }
      }
    }

    if (store.generation !== generation) return;
    // A completed visit acknowledges what was available when it started.
    // A delivery arriving during loading remains new on the next visit.
    if (visitingDiscover && alertsLoaded) markDiscoverSeen(userId, visitStartedAt);
    store.snapshot = { userId, action: unsettled.size, hits: fresh, alertsLoaded };
    notifyCounts();
  })()
    .catch(() => {
      if (store.generation === generation && store.snapshot.userId !== userId) {
        store.loadedUserId = null;
      }
    })
    .finally(() => {
      if (store.inFlight?.key === requestKey) {
        store.inFlight = null;
      }
    });

  store.inFlight = { key: requestKey, promise };
  return promise;
}

/** Forces a fresh nav-counts query for the signed-in user. */
export function refreshNavCounts(
  pathname: string | null = store.lastRefreshPath,
  userId: string | null = store.loadedUserId,
): void {
  if (!userId) return;
  store.refreshSeq += 1;
  void fetchNavCounts(userId, pathname, true);
}

/**
 * `authed` gates the answer as well as the fetch: counts from before a sign-out
 * must not linger on the icons of somebody who is no longer signed in.
 */
export function useNavCounts(
  refreshKey: string | null,
  authed: boolean | null,
  userId?: string | null,
): NavCounts {
  const auth = useAuthUser();
  const effectiveUserId = userId !== undefined ? userId : auth.userId;
  const snapshot = useSyncExternalStore(
    subscribeCounts,
    getCountsSnapshot,
    getServerCountsSnapshot,
  );
  const guestPlan = useSyncExternalStore(
    subscribeGuestPlan,
    getGuestPlan,
    getServerGuestPlan,
  );
  const seenAt = useSyncExternalStore(
    subscribeDiscoverSeen,
    () => readDiscoverSeen(effectiveUserId ?? snapshot.userId),
    () => null,
  );
  const visitingDiscover = isDiscoverPath(refreshKey);

  useEffect(() => {
    if (authed !== true || !effectiveUserId) {
      resetCountsIfNeeded();
      return;
    }
    if (
      shouldFetchNavCounts({
        authed,
        userId: effectiveUserId,
        loadedUserId: store.loadedUserId,
        pathname: refreshKey,
        lastRefreshPath: store.lastRefreshPath,
      })
    ) {
      void fetchNavCounts(effectiveUserId, refreshKey);
    }
  }, [refreshKey, authed, effectiveUserId]);

  return useMemo(
    () =>
      authed === true
        ? {
            action: snapshot.action,
            alerts: visitingDiscover ? 0 : unseenDiscoverCount(snapshot.hits, seenAt),
          }
        : authed === false && guestPlan.length > 0
          ? { action: guestPlan.length, alerts: 0 }
          : NONE,
    [authed, guestPlan.length, snapshot.action, snapshot.hits, visitingDiscover, seenAt],
  );
}
