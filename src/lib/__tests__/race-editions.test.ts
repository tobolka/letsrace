import { beforeEach, describe, expect, it, vi } from "vitest";
import { findNextEdition, findPreviousEdition, type EditionIdentity } from "@/lib/catalog/edition-identity";
import type { EventListItem } from "@/lib/events";
import { getRaceEditionLinks } from "@/lib/race-editions";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: () => ({ rpc }) }));
vi.mock("next/cache", () => ({ unstable_cache: (callback: unknown) => callback }));

type Location = NonNullable<EditionIdentity["location"]>;
type Row = EditionIdentity & { location: Location; slug: string; status: string; visibility: string };

function race(id: string, start_date: string, lat: number | null, municipality = "Žďár nad Sázavou"): Row {
  return {
    id, start_date, name: "Vysočina Bike", slug: id, series_id: null, disciplines: ["xco"],
    status: "scheduled", visibility: "public", location: { lat, lng: 15, municipality, country_code: "CZ" },
  };
}

function asEvent(row: Row): EventListItem {
  const { lat, lng, municipality, country_code } = row.location;
  return {
    id: row.id, name: row.name, startDate: row.start_date, disciplines: row.disciplines, series: null,
    location: { lat, lng, municipality, countryCode: country_code },
  } as EventListItem;
}

function mockCandidateQuery(rows: Row[]) {
  type Window = {
    starts: string; ends: string; distant_starts: string; distant_ends: string;
    latitude: number | null; has_municipality: boolean; allow_distant: boolean; forward_anchor_name: string | null;
  };
  type Args = { p_country: string; p_from: string; p_until: string; p_windows: Window[]; p_focus?: string };
  rpc.mockImplementation((_name: string, args: Args) => {
    const scoped = rows.filter(row => row.location.country_code === args.p_country && row.visibility === "public"
      && row.start_date >= args.p_from && row.start_date < args.p_until).sort((a, b) => a.id.localeCompare(b.id));
    const saved = scoped.find(row => row.id === args.p_focus);
    const locationsMatch = (row: Row, latitude: number | null, municipality: boolean) => (
      latitude != null && row.location.lat != null && row.location.lng != null
        ? Math.abs(row.location.lat - latitude) <= 0.181
        : municipality && Boolean(row.location.municipality)
    );
    return { data: scoped.filter(row => row.id === saved?.id || args.p_windows.some(window => {
      if (row.start_date < window.starts || row.start_date > window.ends) return false;
      const savedAnchor = window.forward_anchor_name != null ? saved : undefined;
      const distant = window.allow_distant || (savedAnchor && savedAnchor.name !== window.forward_anchor_name);
      if (distant && row.start_date >= window.distant_starts && row.start_date <= window.distant_ends) return true;
      return locationsMatch(row, window.latitude, window.has_municipality)
        || (savedAnchor && locationsMatch(row,
          savedAnchor.location.lng == null ? null : savedAnchor.location.lat, Boolean(savedAnchor.location.municipality)));
    })) };
  });
}

beforeEach(() => { rpc.mockReset(); });

describe("public annual edition links", () => {
  it("includes reverse rivals outside the displayed race's radius and resolves forward ambiguity", async () => {
    const current = race("current", "2026-07-01", 50);
    const older = race("older", "2025-07-02", 50.13);
    const firstFuture = race("first", "2027-07-01", 50.12);
    const secondFuture = race("second", "2027-07-05", 49.88);
    const rival = race("rival", "2026-07-10", 50.24);
    const rows = [current, older, firstFuture, secondFuture, rival];
    mockCandidateQuery(rows);

    expect(await getRaceEditionLinks(asEvent(current))).toEqual({
      previous: [findPreviousEdition(current, rows)], next: [findNextEdition(current, rows)],
    });
    expect(findNextEdition(current, rows)).toEqual(secondFuture);
    expect(rpc.mock.results[0]?.value.data).not.toContain(rival);
    expect(rpc.mock.results[1]?.value.data).toContain(rival);
  });

  it("keeps municipality fallback for missing coordinates and reads only one set for past links", async () => {
    const current = race("current", "2026-07-01", null);
    const older = race("older", "2025-07-02", 48, "Zdar nad Sazavou");
    const cancelled = { ...older, status: "cancelled" };
    mockCandidateQuery([current, cancelled]);

    expect(await getRaceEditionLinks(asEvent(current))).toEqual({ previous: [cancelled], next: [] });
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("uses the saved race for reverse checks when the detail page location is stale", async () => {
    const current = race("current", "2026-07-01", 50);
    const saved = race("current", "2026-07-01", 51);
    const future = race("future", "2027-07-01", 51.13);
    mockCandidateQuery([saved, future]);

    expect(await getRaceEditionLinks(asEvent(current))).toEqual({ previous: [], next: [future] });
  });

  it("preserves close races in the extended windows and named races that move countrywide", async () => {
    const current = race("current", "2026-07-01", 50);
    const older = race("older", "2025-03-01", 50.175);
    const future = race("future", "2027-07-01", 52, "Liberec");
    mockCandidateQuery([current, older, future]);

    expect(await getRaceEditionLinks(asEvent(current))).toEqual({ previous: [older], next: [future] });
  });

  it("keeps reverse rivals that match only by a distant exact name", async () => {
    const current = race("current", "2026-07-01", 50);
    const future = race("future", "2027-07-01", 52, "Liberec");
    const rival = race("rival", "2026-07-06", 48, "Znojmo");
    mockCandidateQuery([current, future, rival]);

    expect(await getRaceEditionLinks(asEvent(current))).toEqual({ previous: [], next: [] });
    expect(rpc.mock.results[1]?.value.data).toContain(rival);
  });
});
