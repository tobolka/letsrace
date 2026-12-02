import { beforeEach, describe, expect, it, vi } from "vitest";
import { PUBLIC_EVENT_STATUSES } from "@/lib/event-visibility";
import { listSeries } from "@/lib/events";

const { from, rpc, hasServiceRole } = vi.hoisted(() => ({
  from: vi.fn(),
  rpc: vi.fn(),
  hasServiceRole: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createServerSupabase: () => ({ from, rpc }),
  hasServiceRole,
}));
vi.mock("next/cache", () => ({ unstable_cache: (load: unknown) => load }));

const SERIES_ROWS = [
  {
    id: "s-cz",
    name: "Prima Cup",
    slug: "prima-cup",
    short_name: "Prima",
    description: null,
    website_url: "https://primacup.cz",
    facebook_url: null,
    country_code: "CZ",
    disciplines: ["xcm"],
    age_categories: ["amateur", "masters"],
    age_categories_confirmed_at: null,
    audience_hint: "mixed",
    series_type: "cup",
    level: "national",
    competition_type: "other",
    season: "2026",
    source_url: null,
    source_kind: "series",
    last_seen_at: "2026-12-01T00:00:00Z",
    organizer_verified_at: null,
  },
  {
    id: "s-sk",
    name: "Slovenský pohár",
    slug: "slovensky-pohar",
    short_name: null,
    description: null,
    website_url: null,
    facebook_url: null,
    country_code: "SK",
    disciplines: ["xco"],
    age_categories: [],
    age_categories_confirmed_at: null,
    audience_hint: "mixed",
    series_type: "cup",
    level: "national",
    competition_type: "other",
    season: "2026",
    source_url: null,
    source_kind: "series",
    last_seen_at: "2026-12-01T00:00:00Z",
    organizer_verified_at: null,
  },
  {
    id: "s-one",
    name: "One-off Series",
    slug: "one-off",
    short_name: null,
    description: null,
    website_url: null,
    facebook_url: null,
    country_code: "CZ",
    disciplines: ["gravel"],
    age_categories: [],
    age_categories_confirmed_at: null,
    audience_hint: "adults",
    series_type: "cup",
    level: "local",
    competition_type: "other",
    season: "2026",
    source_url: null,
    source_kind: "series",
    last_seen_at: "2026-12-01T00:00:00Z",
    organizer_verified_at: null,
  },
  {
    id: "s-fr",
    name: "Coupe de France",
    slug: "coupe-de-france",
    short_name: null,
    description: null,
    website_url: null,
    facebook_url: null,
    country_code: "FR",
    disciplines: ["xco"],
    age_categories: [],
    age_categories_confirmed_at: null,
    audience_hint: "mixed",
    series_type: "cup",
    level: "national",
    competition_type: "other",
    season: "2026",
    source_url: null,
    source_kind: "series",
    last_seen_at: "2026-12-01T00:00:00Z",
    organizer_verified_at: null,
  },
];

const EVENT_ROWS = [
  { id: "e1", series_id: "s-cz", audience: "mixed", age_categories: ["amateur"], disciplines: ["xcm"] },
  { id: "e2", series_id: "s-cz", audience: "mixed", age_categories: ["amateur"], disciplines: ["xcm"] },
  { id: "e3", series_id: "s-cz", audience: "kids", age_categories: [], disciplines: ["xco"] },
  { id: "e4", series_id: "s-sk", audience: "mixed", age_categories: ["elite"], disciplines: ["xco"] },
  { id: "e5", series_id: "s-sk", audience: "mixed", age_categories: ["elite"], disciplines: ["xco"] },
  { id: "e6", series_id: "s-one", audience: "adults", age_categories: [], disciplines: ["gravel"] },
  { id: "e7", series_id: "s-fr", audience: "mixed", age_categories: [], disciplines: ["xco"] },
  { id: "e8", series_id: "s-fr", audience: "mixed", age_categories: [], disciplines: ["xco"] },
];

const RPC_ROWS = [
  { series_id: "s-cz", race_count: 3 },
  { series_id: "s-sk", race_count: 2 },
  { series_id: "s-fr", race_count: 2 },
];

function mockTables(eventRows = EVENT_ROWS) {
  const seriesQuery = {
    select: vi.fn(),
    eq: vi.fn(),
    order: vi.fn(),
  };
  seriesQuery.select.mockReturnValue(seriesQuery);
  seriesQuery.eq.mockReturnValue(seriesQuery);
  seriesQuery.order.mockResolvedValue({ data: SERIES_ROWS, error: null });

  const eventsQuery = {
    select: vi.fn(),
    not: vi.fn(),
    eq: vi.fn(),
    in: vi.fn(),
    gte: vi.fn(),
    lte: vi.fn(),
    overlaps: vi.fn(),
    or: vi.fn(),
    order: vi.fn(),
    range: vi.fn(),
  };
  Object.values(eventsQuery).forEach((fn) => fn.mockReturnValue(eventsQuery));
  eventsQuery.range.mockResolvedValue({ data: eventRows, error: null });

  from.mockImplementation((table: string) => {
    if (table === "series") return seriesQuery;
    if (table === "events") return eventsQuery;
    throw new Error(`Unexpected table ${table}`);
  });
  return { seriesQuery, eventsQuery };
}

beforeEach(() => {
  vi.resetAllMocks();
  hasServiceRole.mockReturnValue(true);
});

describe("listSeries with public_series_race_counts", () => {
  it("uses the grouped RPC when service role is available and matches the legacy event scan output", async () => {
    mockTables();
    rpc.mockResolvedValue({ data: RPC_ROWS, error: null });

    const viaRpc = await listSeries();
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("public_series_race_counts", {
      p_statuses: [...PUBLIC_EVENT_STATUSES],
    });
    expect(from).toHaveBeenCalledWith("series");
    expect(from).not.toHaveBeenCalledWith("events");
    expect(viaRpc.map((s) => ({ slug: s.slug, eventCount: s.eventCount }))).toEqual([
      { slug: "prima-cup", eventCount: 3 },
      { slug: "slovensky-pohar", eventCount: 2 },
    ]);

    hasServiceRole.mockReturnValue(false);
    const viaEvents = await listSeries();
    expect(viaRpc).toEqual(viaEvents);
  });

  it("forwards dateFrom, dateTo, and levels to the RPC", async () => {
    mockTables();
    rpc.mockResolvedValue({ data: [{ series_id: "s-cz", race_count: 2 }], error: null });

    const res = await listSeries({
      dateFrom: "2026-05-01",
      dateTo: "2026-09-30",
      levels: ["national"],
    });
    expect(rpc).toHaveBeenCalledWith("public_series_race_counts", {
      p_statuses: [...PUBLIC_EVENT_STATUSES],
      p_date_from: "2026-05-01",
      p_date_to: "2026-09-30",
      p_levels: ["national"],
    });
    expect(res.map((s) => s.slug)).toEqual(["prima-cup"]);
  });

  it.each(["PGRST202", "42883"])(
    "falls back to scanning events when RPC fails with %s during staged rollout",
    async (code) => {
      mockTables();
      rpc.mockResolvedValue({ data: null, error: { code, message: "missing function" } });

      const res = await listSeries();
      expect(from).toHaveBeenCalledWith("events");
      expect(res.map((s) => ({ slug: s.slug, eventCount: s.eventCount }))).toEqual([
        { slug: "prima-cup", eventCount: 3 },
        { slug: "slovensky-pohar", eventCount: 2 },
      ]);
    },
  );

  it("skips the RPC when service role is absent", async () => {
    hasServiceRole.mockReturnValue(false);
    mockTables();

    const res = await listSeries();
    expect(rpc).not.toHaveBeenCalled();
    expect(from).toHaveBeenCalledWith("events");
    expect(res.map((s) => s.slug)).toEqual(["prima-cup", "slovensky-pohar"]);
  });

  it("falls back to the event-row path when discipline or age-category filters are set", async () => {
    mockTables([
      { id: "e1", series_id: "s-cz", audience: "mixed", age_categories: ["amateur"], disciplines: ["xcm"] },
      { id: "e2", series_id: "s-cz", audience: "mixed", age_categories: ["amateur"], disciplines: ["xcm"] },
    ]);

    const res = await listSeries({ disciplines: ["mtb"] });
    expect(rpc).not.toHaveBeenCalled();
    expect(from).toHaveBeenCalledWith("events");
    expect(res.map((s) => s.slug)).toEqual(["prima-cup"]);
  });

  it("propagates unexpected RPC errors without falling back to an expensive event scan", async () => {
    mockTables();
    rpc.mockResolvedValue({ data: null, error: { code: "57014", message: "cancelled by database" } });

    await expect(listSeries()).rejects.toThrow("cancelled by database");
    expect(from).not.toHaveBeenCalledWith("events");
  });
});
