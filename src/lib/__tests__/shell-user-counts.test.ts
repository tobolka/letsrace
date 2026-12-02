import { beforeEach, describe, expect, it, vi } from "vitest";
import { locales } from "@/lib/i18n/messages";
import { localePath } from "@/lib/localized-paths";

const storage = new Map<string, string>();
let authStateCallback: ((event: string, session: { user: { id: string; email?: string | null } } | null) => void) | null = null;
const getUserMock = vi.fn();
const onAuthStateChangeMock = vi.fn((cb: typeof authStateCallback) => {
  authStateCallback = cb;
  return { data: { subscription: { unsubscribe: vi.fn() } } };
});

type TableRows = Record<string, unknown[]>;
let tableData: TableRows = {};
const fromCalls: string[] = [];

function makeQuery(table: string) {
  const rows = () => tableData[table] ?? [];
  const builder = {
    select: () => builder,
    eq: () => builder,
    in: () => builder,
    gte: () => builder,
    then: (resolve: (val: { data: unknown[]; error: null }) => void) => {
      return Promise.resolve({ data: rows(), error: null }).then(resolve);
    },
  };
  return builder;
}

vi.mock("@/lib/supabase/browser", () => ({
  createBrowserSupabase: () => ({
    auth: {
      getUser: getUserMock,
      onAuthStateChange: onAuthStateChangeMock,
    },
    from: (table: string) => {
      fromCalls.push(table);
      return makeQuery(table);
    },
  }),
}));

const pendingEffects: Array<() => void> = [];
const cleanups: Array<() => void> = [];

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useEffect: (fn: () => void | (() => void)) => {
      pendingEffects.push(() => {
        const cleanup = fn();
        if (typeof cleanup === "function") cleanups.push(cleanup);
      });
    },
    useMemo: <T,>(fn: () => T) => fn(),
    useSyncExternalStore: <T,>(
      subscribe: (onChange: () => void) => () => void,
      getSnapshot: () => T,
    ) => {
      const unsub = subscribe(() => {});
      cleanups.push(unsub);
      return getSnapshot();
    },
  };
});

async function flushEffects() {
  while (pendingEffects.length > 0) {
    const fn = pendingEffects.shift()!;
    fn();
  }
  await new Promise((r) => setTimeout(r, 0));
}

beforeEach(() => {
  vi.resetModules();
  storage.clear();
  fromCalls.length = 0;
  pendingEffects.length = 0;
  while (cleanups.length > 0) cleanups.pop()?.();
  authStateCallback = null;
  getUserMock.mockReset();
  onAuthStateChangeMock.mockClear();
  tableData = {
    event_attendance: [],
    race_alerts: [],
    race_alert_deliveries: [],
  };
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    },
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
});

describe("nav-counts path and fetch rules", () => {
  it("detects account paths across every locale without matching unrelated paths", async () => {
    const { isAccountPath } = await import("@/components/shell/use-nav-counts");
    for (const locale of locales) {
      expect(isAccountPath(localePath(locale, "account"))).toBe(true);
      expect(isAccountPath(localePath(locale, "account/alerts"))).toBe(true);
      expect(isAccountPath(localePath(locale, "account/recommendations"))).toBe(true);
      expect(isAccountPath(`/${locale}/account`)).toBe(true);
      expect(isAccountPath(`${localePath(locale, "account")}-other`)).toBe(false);
      expect(isAccountPath(localePath(locale, "list"))).toBe(false);
      expect(isAccountPath(`/${locale}`)).toBe(false);
    }
    expect(isAccountPath(null)).toBe(false);
  });

  it("skips re-fetching on public explore route transitions and re-fetches on account transitions", async () => {
    const { shouldFetchNavCounts } = await import("@/components/shell/use-nav-counts");
    expect(
      shouldFetchNavCounts({
        authed: null,
        userId: null,
        loadedUserId: null,
        pathname: "/en",
        lastRefreshPath: null,
      }),
    ).toBe(false);
    expect(
      shouldFetchNavCounts({
        authed: true,
        userId: "u1",
        loadedUserId: null,
        pathname: "/en",
        lastRefreshPath: null,
      }),
    ).toBe(true);
    expect(
      shouldFetchNavCounts({
        authed: true,
        userId: "u1",
        loadedUserId: "u1",
        pathname: "/en/list",
        lastRefreshPath: "/en",
      }),
    ).toBe(false);
    expect(
      shouldFetchNavCounts({
        authed: true,
        userId: "u1",
        loadedUserId: "u1",
        pathname: "/en/calendar",
        lastRefreshPath: "/en/list",
      }),
    ).toBe(false);
    expect(
      shouldFetchNavCounts({
        authed: true,
        userId: "u1",
        loadedUserId: "u1",
        pathname: "/en/my-plan",
        lastRefreshPath: "/en/list",
      }),
    ).toBe(true);
    expect(
      shouldFetchNavCounts({
        authed: true,
        userId: "u1",
        loadedUserId: "u1",
        pathname: "/en/list",
        lastRefreshPath: "/en/my-plan",
      }),
    ).toBe(true);
    expect(
      shouldFetchNavCounts({
        authed: true,
        userId: "u1",
        loadedUserId: "u1",
        pathname: "/en/list",
        lastRefreshPath: "/en/list",
        force: true,
      }),
    ).toBe(true);
  });
});

describe("useAuthUser deduplication", () => {
  it("calls getUser and onAuthStateChange only once across multiple consumers and updates on auth events", async () => {
    getUserMock.mockResolvedValue({
      data: { user: { id: "u1", email: "rider@example.com" } },
    });
    const { useAuthUser } = await import("@/hooks/use-auth-user");

    const initial1 = useAuthUser();
    const initial2 = useAuthUser();
    expect(initial1).toEqual({ authed: null, email: null, userId: null });
    expect(initial2).toEqual({ authed: null, email: null, userId: null });

    await flushEffects();

    expect(getUserMock).toHaveBeenCalledTimes(1);
    expect(onAuthStateChangeMock).toHaveBeenCalledTimes(1);
    expect(useAuthUser()).toEqual({
      authed: true,
      email: "rider@example.com",
      userId: "u1",
    });

    authStateCallback?.("SIGNED_OUT", null);
    expect(useAuthUser()).toEqual({ authed: false, email: null, userId: null });

    authStateCallback?.("SIGNED_IN", {
      user: { id: "u2", email: "second@example.com" },
    });
    expect(useAuthUser()).toEqual({
      authed: true,
      email: "second@example.com",
      userId: "u2",
    });
  });
});

describe("useNavCounts deduplication and refresh", () => {
  it("deduplicates queries, avoids public route re-queries, refreshes on account routes and explicit refresh", async () => {
    const today = new Date().toISOString().slice(0, 10);
    getUserMock.mockResolvedValue({
      data: { user: { id: "u1", email: "rider@example.com" } },
    });
    tableData = {
      event_attendance: [
        { event_id: "e1", status: "going", registered: true, paid: false, event: { start_date: today } },
      ],
      race_alerts: [{ id: "a1" }],
      race_alert_deliveries: [
        { event_id: "e2", created_at: new Date().toISOString(), event: { start_date: today, end_date: null } },
      ],
    };

    const { useNavCounts, refreshNavCounts } = await import("@/components/shell/use-nav-counts");

    // Signed-out does not query Supabase
    expect(useNavCounts("/en", false, null)).toEqual({ action: 0, alerts: 0 });
    await flushEffects();
    expect(fromCalls).toHaveLength(0);

    // Two concurrent consumers on /en trigger only one query batch and at most one getUser() call
    useNavCounts("/en", true, "u1");
    useNavCounts("/en", true, "u1");
    await flushEffects();

    expect(getUserMock).toHaveBeenCalledTimes(1);
    expect(fromCalls).toEqual(["event_attendance", "race_alerts", "race_alert_deliveries"]);
    expect(useNavCounts("/en", true, "u1")).toEqual({ action: 1, alerts: 1 });

    // Navigating between public explore pages does not re-query
    fromCalls.length = 0;
    useNavCounts("/en/list", true, "u1");
    await flushEffects();
    expect(fromCalls).toEqual([]);

    useNavCounts("/en/calendar", true, "u1");
    await flushEffects();
    expect(fromCalls).toEqual([]);

    // Visiting Discover re-queries and marks alerts seen
    const countsOnDiscover = useNavCounts("/en/my-plan/recommendations", true, "u1");
    expect(countsOnDiscover).toEqual({ action: 1, alerts: 0 });
    await flushEffects();
    expect(fromCalls).toEqual(["event_attendance", "race_alerts", "race_alert_deliveries"]);

    // Leaving Discover re-queries and keeps seen alerts at 0
    fromCalls.length = 0;
    useNavCounts("/en", true, "u1");
    await flushEffects();
    expect(fromCalls).toEqual(["event_attendance", "race_alerts", "race_alert_deliveries"]);
    expect(useNavCounts("/en", true, "u1")).toEqual({ action: 1, alerts: 0 });

    // Explicit refresh re-queries
    fromCalls.length = 0;
    refreshNavCounts("/en", "u1");
    await flushEffects();
    expect(fromCalls).toEqual(["event_attendance", "race_alerts", "race_alert_deliveries"]);

    // Signing out resets counts
    expect(useNavCounts("/en", false, null)).toEqual({ action: 0, alerts: 0 });
    await flushEffects();
    expect(useNavCounts("/en", false, null)).toEqual({ action: 0, alerts: 0 });
  });
});
