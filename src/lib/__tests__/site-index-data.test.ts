import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getSiteIndexData, SITE_INDEX_COUNTRIES } from "@/lib/site-index-data";

const { rpc, hasServiceRole, listEvents, listQualifyingHubs } = vi.hoisted(() => ({
  rpc: vi.fn(),
  hasServiceRole: vi.fn(),
  listEvents: vi.fn(),
  listQualifyingHubs: vi.fn(),
}));

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return { ...actual, cache: <T extends (...args: never[]) => unknown>(fn: T) => fn };
});
vi.mock("next/cache", () => ({ unstable_cache: (load: unknown) => load }));
vi.mock("@/lib/supabase/server", () => ({
  createServerSupabase: () => ({ rpc }),
  hasServiceRole,
}));
vi.mock("@/lib/events", () => ({ listEvents }));
vi.mock("@/lib/discipline-hubs", () => ({ listQualifyingHubs }));

const HUBS = [{ countryCode: "CZ", discipline: "mtb", races: 12 }];

const SOON_EVENTS = [
  {
    id: "e1",
    slug: "hradec-race-2026",
    name: "Velká cena – Praha",
    startDate: "2026-05-02",
    location: { municipality: "Hradec Králové" },
    series: { id: "s1", name: "Prima Cup – 2026", slug: "prima-cup" },
  },
  {
    id: "e2",
    slug: "kirchzarten-2026",
    name: "Black Forest Ultra",
    startDate: "2026-05-04",
    location: { municipality: "Kirchzarten" },
    series: { id: "s1", name: "Prima Cup &ndash; 2026", slug: "prima-cup" },
  },
  {
    id: "e3",
    slug: "later-round-2026",
    name: "Autumn Round",
    startDate: "2026-06-15",
    location: { municipality: "Brno" },
    series: { id: "s2", name: "Český pohár", slug: "cesky-pohar" },
  },
];

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-05-01T10:00:00Z"));
  hasServiceRole.mockReturnValue(true);
  listQualifyingHubs.mockResolvedValue(HUBS);
  listEvents.mockResolvedValue(SOON_EVENTS);
});

afterEach(() => {
  vi.useRealTimers();
});

function mockSiteIndexRpcs() {
  rpc.mockImplementation(async (name: string) => {
    if (name === "public_site_index_series") {
      return {
        data: [
          { slug: "prima-cup", name: "Prima Cup &ndash; 2026", rounds: 2, next: "2026-05-02" },
          { slug: "cesky-pohar", name: "Český pohár", rounds: 1, next: "2026-06-15" },
        ],
        error: null,
      };
    }
    if (name === "public_site_index_soon") {
      return {
        data: [
          { id: "e1", slug: "hradec-race-2026", name: "Velká cena &ndash; Praha", start_date: "2026-05-02", municipality: "HRADEC KRÁLOVÉ" },
          { id: "e-camp", slug: "summer-bike-camp", name: "Summer Bike Camp", start_date: "2026-05-03", municipality: "Šumava" },
          { id: "e2", slug: "kirchzarten-2026", name: "Black Forest Ultra", start_date: "2026-05-04", municipality: "Kirchzarten, Germany" },
          { id: "e3", slug: "later-round-2026", name: "Autumn Round", start_date: "2026-06-15", municipality: "Brno" },
        ],
        error: null,
      };
    }
    throw new Error(`Unexpected RPC ${name}`);
  });
}

describe("getSiteIndexData", () => {
  it("uses narrow SQL RPCs when service role is available and matches the listEvents output", async () => {
    mockSiteIndexRpcs();

    const viaRpc = await getSiteIndexData();
    expect(listEvents).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith("public_site_index_series", {
      p_countries: SITE_INDEX_COUNTRIES,
      p_from: "2026-05-01",
      p_until: "2026-08-29",
      p_limit: 40,
    });
    expect(rpc).toHaveBeenCalledWith("public_site_index_soon", {
      p_countries: SITE_INDEX_COUNTRIES,
      p_from: "2026-05-01",
      p_until: "2026-08-29",
      p_limit: 60,
    });

    hasServiceRole.mockReturnValue(false);
    const viaListEvents = await getSiteIndexData();
    expect(listEvents).toHaveBeenCalledWith({
      countryCodes: SITE_INDEX_COUNTRIES,
      dateFrom: "2026-05-01",
      dateTo: "2026-08-29",
    });

    expect(viaRpc).toEqual({
      hubs: HUBS,
      series: [
        { slug: "prima-cup", name: "Prima Cup – 2026", rounds: 2, next: "2026-05-02" },
        { slug: "cesky-pohar", name: "Český pohár", rounds: 1, next: "2026-06-15" },
      ],
      soon: [
        { id: "e1", slug: "hradec-race-2026", name: "Velká cena – Praha", startDate: "2026-05-02", location: { municipality: "Hradec Králové" } },
        { id: "e2", slug: "kirchzarten-2026", name: "Black Forest Ultra", startDate: "2026-05-04", location: { municipality: "Kirchzarten" } },
        { id: "e3", slug: "later-round-2026", name: "Autumn Round", startDate: "2026-06-15", location: { municipality: "Brno" } },
      ],
    });
    expect(viaRpc).toEqual(viaListEvents);
  });

  it("slices series to 24 and soon to 40", async () => {
    rpc.mockImplementation(async (name: string) => {
      if (name === "public_site_index_series") {
        return {
          data: Array.from({ length: 30 }, (_, i) => ({
            slug: `s-${i}`,
            name: `Series ${String(i).padStart(2, "0")}`,
            rounds: 10 - (i % 3),
            next: "2026-05-05",
          })),
          error: null,
        };
      }
      return {
        data: Array.from({ length: 50 }, (_, i) => ({
          id: `e-${i}`,
          slug: `race-${i}`,
          name: `Race ${i}`,
          start_date: "2026-05-02",
          municipality: null,
        })),
        error: null,
      };
    });

    const data = await getSiteIndexData();
    expect(data.series).toHaveLength(24);
    expect(data.soon).toHaveLength(40);
  });

  it.each(["PGRST202", "42883"])(
    "falls back to listEvents when RPC returns %s during staged rollout",
    async (code) => {
      rpc.mockResolvedValue({ data: null, error: { code, message: "missing function" } });

      const data = await getSiteIndexData();
      expect(listEvents).toHaveBeenCalledTimes(1);
      expect(data.soon).toHaveLength(3);
      expect(data.series).toHaveLength(2);
    },
  );

  it("skips RPC calls when service role is absent", async () => {
    hasServiceRole.mockReturnValue(false);

    const data = await getSiteIndexData();
    expect(rpc).not.toHaveBeenCalled();
    expect(listEvents).toHaveBeenCalledTimes(1);
    expect(data.soon).toHaveLength(3);
  });

  it("does not trigger an expensive listEvents scan when an RPC fails with a runtime error", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "57014", message: "cancelled by database" } });

    const data = await getSiteIndexData();
    expect(listEvents).not.toHaveBeenCalled();
    expect(data).toEqual({ hubs: [], series: [], soon: [] });
  });
});
