import { beforeEach, describe, expect, it, vi } from "vitest";

const chainCalls: { method: string; args: unknown[] }[] = [];
let eventRows: Record<string, unknown>[] = [];
let seriesPages: Record<string, unknown>[][] = [];

function makeChain(table: string) {
  const chain: Record<string, (...args: unknown[]) => unknown> = {
    select: (...args: unknown[]) => {
      chainCalls.push({ method: `${table}.select`, args });
      return chain;
    },
    eq: (...args: unknown[]) => {
      chainCalls.push({ method: `${table}.eq`, args });
      return chain;
    },
    is: (...args: unknown[]) => {
      chainCalls.push({ method: `${table}.is`, args });
      return chain;
    },
    neq: (...args: unknown[]) => {
      chainCalls.push({ method: `${table}.neq`, args });
      return chain;
    },
    in: (...args: unknown[]) => {
      chainCalls.push({ method: `${table}.in`, args });
      return chain;
    },
    gte: (...args: unknown[]) => {
      chainCalls.push({ method: `${table}.gte`, args });
      return chain;
    },
    order: (...args: unknown[]) => {
      chainCalls.push({ method: `${table}.order`, args });
      return chain;
    },
    range: async (...args: unknown[]) => {
      chainCalls.push({ method: `${table}.range`, args });
      if (table === "series") {
        const batch = seriesPages.shift() ?? [];
        return { data: batch, error: null };
      }
      return { data: eventRows, error: null };
    },
  };
  return chain;
}

vi.mock("@/lib/supabase/server", () => ({
  createServerSupabase: () => ({
    from: (table: string) => makeChain(table),
  }),
  hasServiceRole: () => false,
}));
vi.mock("next/cache", () => ({ unstable_cache: (fn: unknown) => fn, revalidateTag: vi.fn() }));

import { listSitemapEvents, listSitemapSeries } from "@/lib/events";

beforeEach(() => {
  chainCalls.length = 0;
  eventRows = [];
  seriesPages = [];
});

describe("listSitemapEvents", () => {
  it("filters merged events, recreational rides, and non-race/hidden/cancelled names", async () => {
    eventRows = [
      {
        id: "1",
        slug: "real-race-2026",
        name: "Real MTB Race",
        status: "scheduled",
        visibility: "public",
        start_date: "2026-12-10",
        updated_at: "2026-12-01T10:00:00Z",
        website_url: "https://example.com",
        registration_url: null,
        location: { country_code: "CZ" },
      },
      {
        id: "2",
        slug: "mtb-kemp-2026",
        name: "MTB Kemp Šumava",
        status: "scheduled",
        visibility: "public",
        start_date: "2026-12-11",
        updated_at: "2026-12-01T10:00:00Z",
        website_url: "https://example.com",
        registration_url: null,
        location: { country_code: "CZ" },
      },
      {
        id: "3",
        slug: "cancelled-race-2026",
        name: "Cancelled Race",
        status: "cancelled",
        visibility: "public",
        start_date: "2026-12-12",
        updated_at: "2026-12-01T10:00:00Z",
        website_url: "https://example.com",
        registration_url: null,
        location: { country_code: "CZ" },
      },
    ];

    const res = await listSitemapEvents();

    expect(res).toEqual([
      { slug: "real-race-2026", startDate: "2026-12-10", updatedAt: "2026-12-01T10:00:00Z" },
    ]);
    expect(chainCalls).toContainEqual({ method: "events.is", args: ["merged_into_id", null] });
    expect(chainCalls).toContainEqual({ method: "events.neq", args: ["event_type", "ride"] });
    const selectArg = chainCalls.find((c) => c.method === "events.select")?.args[0] as string;
    expect(selectArg).toContain("name");
    expect(selectArg).toContain("status");
    expect(selectArg).toContain("visibility");
  });
});

describe("listSitemapSeries", () => {
  it("defaults limit to 2500 so more than 500 upcoming pairs are read", async () => {
    const makePair = (i: number) => ({
      id: `s-${i}`,
      slug: `series-${i}`,
      updated_at: null,
      events: [{ name: "Race", status: "scheduled", visibility: "public" }],
    });
    seriesPages = [
      Array.from({ length: 1000 }, (_, i) => makePair(i)),
      Array.from({ length: 1000 }, (_, i) => makePair(1000 + i)),
      Array.from({ length: 100 }, (_, i) => makePair(2000 + i)),
    ];

    const res = await listSitemapSeries();

    expect(res).toHaveLength(2100);
    const ranges = chainCalls.filter((c) => c.method === "series.range").map((c) => c.args);
    expect(ranges).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2999],
    ]);
  });
});
