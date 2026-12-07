import { beforeEach, describe, expect, it, vi } from "vitest";

// An in-memory stand-in for the few queries the nightly pass makes. Each place
// costs two seconds of fake time, as the archive does in production.
const db = vi.hoisted(() => {
  const state = { events: [] as { start_date: string; location: { lat: number; lng: number } }[], claims: 0 };
  const query = (table: string) => {
    let range: [number, number] = [0, 999];
    const q: Record<string, unknown> = {};
    for (const m of ["select", "eq", "is", "not", "in", "gte", "lte", "order", "abortSignal"]) q[m] = () => q;
    q.range = (from: number, to: number) => { range = [from, to]; return q; };
    q.single = () => Promise.resolve({ data: { summaries: {}, reference_year: null }, error: null });
    q.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => {
      const data = table === "events" ? state.events.slice(range[0], range[1] + 1) : [];
      return Promise.resolve({ data, error: null }).then(resolve, reject);
    };
    return q;
  };
  const client = {
    from: query,
    rpc: async (name: string) => {
      if (name === "weather_history_claim") { state.claims++; return { data: `token-${state.claims}`, error: null }; }
      return { data: true, error: null };
    },
  };
  return { state, client };
});

vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: () => db.client }));
vi.mock("@/lib/weather", () => ({
  historicalSummaries: vi.fn(async (_lat: number, _lng: number, dates: string[]) => {
    vi.setSystemTime(Date.now() + 2000);
    return Object.fromEntries(dates.map(d => [d.slice(5), { tmax: 10, tmin: 2, rainyShare: 0.2, years: 10, byYear: [], source: "open-meteo", referenceYear: 2025 }]));
  }),
}));

const { historicalSummaries } = await import("@/lib/weather");
const { warmWeatherHistory, WEATHER_CRON_BUDGET_MS, WEATHER_CRON_LIMIT } = await import("@/lib/weather-history");

describe("nightly weather history pass", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse("2026-12-06T04:10:52Z"));
    // 300 races in 300 different grid cells, one per day from January 2027.
    db.state.events = Array.from({ length: 300 }, (_, i) => ({
      start_date: new Date(Date.parse("2027-01-01T00:00:00Z") + i * 86_400_000).toISOString().slice(0, 10),
      location: { lat: 40 + i * 0.05, lng: 10 },
    }));
    db.state.claims = 0;
  });

  it("fills about a hundred places in one nightly run, not eight", async () => {
    const result = await warmWeatherHistory("2026-12-06", Date.now() + WEATHER_CRON_BUDGET_MS, WEATHER_CRON_LIMIT);
    expect(result.claimed).toBeGreaterThanOrEqual(100);
    expect(result.claimed).toBeLessThanOrEqual(WEATHER_CRON_LIMIT);
    expect(result.failed).toBe(0);
  });

  it("never starts a place without time left to finish it", async () => {
    const start = Date.now();
    const deadline = start + WEATHER_CRON_BUDGET_MS;
    await warmWeatherHistory("2026-12-06", deadline, WEATHER_CRON_LIMIT);
    expect(Date.now()).toBeLessThanOrEqual(deadline);
  });

  it("goes on after one place fails, and stops when five fail in a row", async () => {
    const read = vi.mocked(historicalSummaries);
    const working = read.getMockImplementation()!;
    read.mockImplementationOnce(async () => { throw new Error("weather_archive_incomplete"); });
    const one = await warmWeatherHistory("2026-12-06", Date.now() + WEATHER_CRON_BUDGET_MS, 10);
    expect(one).toMatchObject({ claimed: 10, failed: 1, updated: 9 });
    read.mockImplementation(async () => { throw new Error("weather_archive_incomplete"); });
    const down = await warmWeatherHistory("2026-12-06", Date.now() + WEATHER_CRON_BUDGET_MS, WEATHER_CRON_LIMIT);
    expect(down).toMatchObject({ claimed: 5, failed: 5, updated: 0 });
    read.mockImplementation(working);
  });
});
