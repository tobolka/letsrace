import { expect, it, vi } from "vitest";
import { listOrganiserRaces, type EventListItem } from "@/lib/events";

const { from } = vi.hoisted(() => ({ from: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: () => ({ from }) }));
vi.mock("next/cache", () => ({
  unstable_cache: (load: (...args: string[]) => unknown) => {
    const results = new Map<string, unknown>();
    return (...args: string[]) => {
      const key = JSON.stringify(args);
      if (!results.has(key)) results.set(key, load(...args));
      return results.get(key);
    };
  },
}));

const row = (id: string, website_url: string) => ({
  id, name: id, slug: id, start_date: "2027-05-01", website_url,
});

const event = (id: string, host: string) => ({ id, websiteUrl: `https://${host}` }) as EventListItem;

function mockRaces(rows: ReturnType<typeof row>[]) {
  const range = vi.fn();
  const query = {
    select: vi.fn(), eq: vi.fn(), is: vi.fn(), in: vi.fn(), gte: vi.fn(), not: vi.fn(), order: vi.fn(), range,
    regexIMatch: vi.fn((_column: string, pattern: string) => {
      const candidates = rows.filter(race => new RegExp(pattern, "i").test(race.website_url));
      range.mockImplementation(async (first: number, last: number) => ({ data: candidates.slice(first, last + 1), error: null }));
      return query;
    }),
  };
  for (const method of [query.select, query.eq, query.is, query.in, query.gte, query.not, query.order]) method.mockReturnValue(query);
  from.mockImplementation(table => table === "watched_urls"
    ? { select: () => ({ in: async () => ({ data: [{ url: "https://known-calendar.example.org" }], error: null }) }) }
    : query);
  return query;
}

it("filters to the organiser host while keeping URL normalization and the result order", async () => {
  const query = mockRaces([
    row("a", "https://first.example.org/"),
    row("suffix", "https://first.example.org.other.com/"),
    row("in-path", "https://other.example.org/first.example.org"),
    row("b", "HTTPS://WWW.FIRST.EXAMPLE.ORG:8443/race"),
    row("c", "https://%66irst.example.org/race"),
    row("other-encoded", "https://%6Fther.example.org/race"),
    row("d", "https://second.example.org/race"),
  ]);
  expect((await listOrganiserRaces(event("a", "first.example.org"))).map(race => race.id)).toEqual(["b", "c"]);
  expect((await listOrganiserRaces(event("past", "second.example.org"))).map(race => race.id)).toEqual(["d"]);
  expect(query.regexIMatch).toHaveBeenCalledTimes(2);
  const firstHostPattern = new RegExp(query.regexIMatch.mock.calls[0]![1], "i");
  expect(firstHostPattern.test("https://first.example.org.other.com/")).toBe(false);
  expect(firstHostPattern.test("https://other.example.org/first.example.org")).toBe(false);
  expect(query.order.mock.calls).toEqual([["start_date"], ["id"], ["start_date"], ["id"]]);
  expect(query.range.mock.calls).toEqual([[0, 20], [0, 20]]);
});

it("stops after proving a host is too busy, counting only URLs that match after parsing", async () => {
  const busy = Array.from({ length: 100 }, (_, i) => row(`busy-${i}`, `https://busy.example.org/${i}`));
  const query = mockRaces([row("wrong-host", "https://%6Fther.example.org/"), ...busy]);
  expect(await listOrganiserRaces(event("past", "busy.example.org"))).toEqual([]);
  expect(query.range.mock.calls).toEqual([[0, 20], [21, 41]]);
});

it("skips known calendars and registration platforms", async () => {
  const query = mockRaces([]);
  expect(await listOrganiserRaces(event("past", "known-calendar.example.org"))).toEqual([]);
  expect(await listOrganiserRaces(event("past", "raceresult.com"))).toEqual([]);
  expect(query.range).not.toHaveBeenCalled();
});
