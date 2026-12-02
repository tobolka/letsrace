import { unstable_cache } from "next/cache";
import { createServerSupabase } from "@/lib/supabase/server";
import { canMatchDistantEdition, editionDayWindow, findNextEdition, findPreviousEdition, type EditionIdentity } from "@/lib/catalog/edition-identity";
import { PUBLIC_CATALOGUE_TAG } from "@/lib/catalogue-cache";
import { shouldHideFromMap } from "@/lib/event-visibility";
import type { EventListItem } from "@/lib/events";

type Edition = EditionIdentity & { slug: string; status: string; visibility: string };
type CandidateWindow = {
  starts: string;
  ends: string;
  distant_starts: string;
  distant_ends: string;
  latitude: number | null;
  has_municipality: boolean;
  allow_distant: boolean;
  forward_anchor_name: string | null;
};

const YEARS = [1, 2, 3, 4, 5];

function dateAtOffset(date: string, days: number) {
  return new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10);
}

function candidateWindow(event: EditionIdentity, years: number, forward = false): CandidateWindow {
  const location = event.location;
  const { earliest, latest, standardEarliest, standardLatest } = editionDayWindow(years);
  return {
    starts: dateAtOffset(event.start_date, forward ? earliest : -latest),
    ends: dateAtOffset(event.start_date, forward ? latest : -earliest),
    distant_starts: dateAtOffset(event.start_date, forward ? standardEarliest : -standardLatest),
    distant_ends: dateAtOffset(event.start_date, forward ? standardLatest : -standardEarliest),
    latitude: location?.lng != null ? location.lat : null,
    has_municipality: Boolean(location?.municipality),
    allow_distant: canMatchDistantEdition(event.name),
    forward_anchor_name: forward ? event.name : null,
  };
}

async function readCandidates(country: string, year: number, windows: CandidateWindow[], focus?: string) {
  const db = createServerSupabase("public-web");
  const rows: Edition[] = [];
  let after: string | undefined;
  for (;;) {
    const { data, error } = await db.rpc("public_nearby_edition_candidates", {
      p_country: country, p_from: `${year - 6}-01-01`, p_until: `${year + 6}-01-01`,
      p_windows: windows, p_focus: focus, p_after: after,
    });
    if (error) throw new Error(`Reading annual editions: ${error.message}`);
    const page = (data ?? []) as Edition[];
    rows.push(...page);
    if (page.length < 1000) break;
    after = page.at(-1)!.id;
  }
  return rows.filter(row => !shouldHideFromMap(row.name, row.status === "cancelled" ? "scheduled" : row.status, row.visibility));
}

const cachedEditionLinks = unstable_cache(async (identity: EditionIdentity, country: string) => {
  const year = Number(identity.start_date.slice(0, 4));
  const windows = YEARS.flatMap(n => [candidateWindow(identity, n), candidateWindow(identity, n, true)]);
  const pool = await readCandidates(country, year, windows, identity.id);
  const savedIdentity = pool.find(row => row.id === identity.id);
  const anchors = savedIdentity ? [savedIdentity] : [];
  const reverseWindows = YEARS.flatMap(n => {
    const { earliest, latest } = editionDayWindow(n);
    const starts = dateAtOffset(identity.start_date, earliest);
    const ends = dateAtOffset(identity.start_date, latest);
    // Test each future candidate alone before reading its possible rivals. A
    // rival can disqualify an individual match and resolve ambiguity between
    // two future candidates, so read the rivals for every possible match.
    return pool.filter(row => row.id !== identity.id && row.start_date >= starts && row.start_date <= ends
      && findNextEdition(identity, [...anchors, row], n))
      .map(row => candidateWindow(row, n));
  });
  const reverse = reverseWindows.length ? await readCandidates(country, year, reverseWindows) : [];
  const combined = new Map(pool.map(row => [row.id, row]));
  for (const row of reverse) if (!combined.has(row.id)) combined.set(row.id, row);
  // The matcher keeps input order for equal-cadence weekend races.
  const nextPool = [...combined.values()].sort((a, b) => a.id.localeCompare(b.id));
  const matches = YEARS.map(n => findPreviousEdition(identity, pool, n)).filter((row): row is Edition => row !== null);
  const next = YEARS.map(n => findNextEdition(identity, nextPool, n)).filter((row): row is Edition => row !== null);
  const unique = (rows: Edition[]) => [...new Map(rows.map(row => [row.id, row])).values()];
  return {
    previous: unique(matches).sort((a, b) => b.start_date.localeCompare(a.start_date)),
    next: unique(next).sort((a, b) => a.start_date.localeCompare(b.start_date)),
  };
}, ["race-edition-links-v1"], { revalidate: 3600, tags: [PUBLIC_CATALOGUE_TAG] });

/** Same annual matcher as the pipeline, read-only; ambiguity produces no link. */
export async function getRaceEditionLinks(event: EventListItem) {
  const at = event.location;
  if (!at?.countryCode) return { previous: [], next: [] };
  const identity: EditionIdentity = {
    id: event.id, name: event.name, start_date: event.startDate,
    series_id: event.series?.id ?? null, disciplines: event.disciplines,
    location: { lat: at.lat, lng: at.lng, country_code: at.countryCode, municipality: at.municipality },
  };
  return cachedEditionLinks(identity, at.countryCode);
}

export async function getRaceEditions(event: EventListItem) { return (await getRaceEditionLinks(event)).previous; }
