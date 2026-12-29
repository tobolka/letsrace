import { cache } from "react";
import { unstable_cache } from "next/cache";
import { PUBLIC_CATALOGUE_TAG, PUBLIC_CATALOGUE_VIEWS_TAG } from "@/lib/catalogue-cache";
import { listEvents } from "@/lib/events";
import { listQualifyingHubs } from "@/lib/discipline-hubs";
import { shouldHideFromMap } from "@/lib/event-visibility";
import { formatPlaceName, splitPlace } from "@/lib/places";
import { addDaysIso, seriesIn } from "@/lib/seo-race-copy";
import { PUBLIC_COUNTRY_CODES } from "@/lib/geo/europe";
import { createServerSupabase, hasServiceRole } from "@/lib/supabase/server";
import { repairText } from "@/lib/text";

export const SITE_INDEX_COUNTRIES = [...PUBLIC_COUNTRY_CODES];

type SiteIndexSeries = { slug: string; name: string; rounds: number; next: string | null; iconUrl?: string | null };
type SiteIndexSoon = {
  id: string;
  slug: string;
  name: string;
  startDate: string;
  location: { municipality: string | null } | null;
};

function isMissingRpc(error: { code?: string | null } | null | undefined): boolean {
  return error?.code === "PGRST202" || error?.code === "42883";
}

// Keep the season-wide listEvents reader available during staged rollout and
// for environments configured with only the anonymous key.
async function readSeriesAndSoonFromEvents(today: string): Promise<{
  series: SiteIndexSeries[];
  soon: SiteIndexSoon[];
}> {
  const season = await listEvents({
    countryCodes: SITE_INDEX_COUNTRIES,
    dateFrom: today,
    dateTo: addDaysIso(today, 120),
  });
  const soonUntil = addDaysIso(today, 120);
  return {
    series: seriesIn(season).slice(0, 24),
    soon: season
      .filter((e) => e.startDate <= soonUntil)
      .slice(0, 40)
      .map((e) => ({
        id: e.id,
        slug: e.slug,
        name: e.name,
        startDate: e.startDate,
        location: e.location ? { municipality: e.location.municipality } : null,
      })),
  };
}

async function readSeriesAndSoon(today: string): Promise<{
  series: SiteIndexSeries[];
  soon: SiteIndexSoon[];
}> {
  if (!hasServiceRole()) return readSeriesAndSoonFromEvents(today);

  const supabase = createServerSupabase("public-web");
  const [seriesRes, soonRes] = await Promise.all([
    supabase.rpc("public_site_index_series", {
      p_countries: SITE_INDEX_COUNTRIES,
      p_from: today,
      p_until: addDaysIso(today, 120),
      p_limit: 40,
    }),
    supabase.rpc("public_site_index_soon", {
      p_countries: SITE_INDEX_COUNTRIES,
      p_from: today,
      p_until: addDaysIso(today, 120),
      p_limit: 60,
    }),
  ]);

  if (isMissingRpc(seriesRes.error) || isMissingRpc(soonRes.error)) {
    return readSeriesAndSoonFromEvents(today);
  }
  if (seriesRes.error) throw new Error(seriesRes.error.message);
  if (soonRes.error) throw new Error(soonRes.error.message);

  const series = (seriesRes.data ?? [])
    .map((row) => ({
      slug: String(row.slug),
      name: repairText(String(row.name)),
      rounds: Number(row.rounds),
      next: row.next ? String(row.next) : null,
    }))
    .sort((a, b) => b.rounds - a.rounds || a.name.localeCompare(b.name))
    .slice(0, 24);

  const soon = (soonRes.data ?? [])
    .map((row) => ({
      id: String(row.id),
      slug: String(row.slug),
      name: repairText(String(row.name)),
      startDate: String(row.start_date),
      location: {
        municipality: splitPlace(formatPlaceName(repairText(row.municipality))).town,
      },
    }))
    .filter((row) => !shouldHideFromMap(row.name))
    .slice(0, 40);

  return { series, soon };
}

// Every page includes the same navigation. Cache only the links it needs,
// shared across pages and languages, rather than re-reading a whole season.
// Let failures reject: an empty fallback must not become the cached catalogue.
const loadSiteIndex = unstable_cache(async (today: string) => {
  const [hubs, { series, soon }] = await Promise.all([
    listQualifyingHubs(SITE_INDEX_COUNTRIES),
    readSeriesAndSoon(today),
  ]);
  return { hubs, series, soon };
}, ["site-index-links-v2"], { revalidate: 60 * 60 * 24 * 7, tags: [PUBLIC_CATALOGUE_TAG, PUBLIC_CATALOGUE_VIEWS_TAG] });

export const getSiteIndexData = cache(() =>
  loadSiteIndex(new Date().toISOString().slice(0, 10)).catch(() => ({ hubs: [], series: [], soon: [] })),
);
