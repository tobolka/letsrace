import { cache } from "react";
import { unstable_cache } from "next/cache";
import { isDistancePlaceholder, positiveCategoryDistance } from "@/lib/category-distance";
import { isGenericMediaUrl } from "@/lib/catalog/generic-media";
import { PUBLIC_CATALOGUE_TAG, PUBLIC_CATALOGUE_VIEWS_TAG, publicEventTag, publicSeriesTag } from "@/lib/catalogue-cache";
import { refreshPublicCatalogue } from "@/lib/refresh-public-catalogue";
import { createServerSupabase, hasServiceRole } from "@/lib/supabase/server";
import { readAllRows } from "@/lib/supabase/read-all";
import {
  fingerprint,
  normalizeName,
  type Audience,
  type Discipline,
} from "@/lib/domain";
import { facebookPageUrl, isCyklokalendarUrl, publicRaceUrl, resolveEventOutboundUrls } from "@/lib/watcher/public-url";
import {
  ageCategoryMatch,
  ageMatchRank,
  canonicalEventDisciplines,
  expandAgeCategoryFilter,
  expandDisciplineFilter,
  matchesAgeCategoryFilter,
  matchesDisciplineFilter,
} from "@/lib/taxonomy";
import { eventIdsForSeries } from "@/lib/catalog/event-series";
import { formatPlaceName, joinPlace, splitPlace } from "@/lib/places";
import { repairText } from "@/lib/text";
import { practicalDetailsForEvent, type PracticalDetails } from "@/lib/practical-details";
import { freeEventSlug, parseRaceSlug, rankRacesForSlug } from "@/lib/event-slug";
import { PUBLIC_COUNTRY_CODES, isListedCountry } from "@/lib/geo/europe";
import { PUBLIC_EVENT_STATUSES, PUBLIC_VISIBILITY, isPublicMapWorthy, shouldHideFromMap } from "@/lib/event-visibility";
import type { Insert, Json, Update } from "@/lib/supabase/tables";

export type EventListItem = {
  practicalDetails?: PracticalDetails;
  publicRevision?: string | null;
  description?: string | null;
  id: string;
  slug: string;
  name: string;
  startDate: string;
  endDate: string | null;
  disciplines: string[];
  formats: string[];
  audience: string;
  ageCategories: string[];
  /** 'explicit' when a source stated the categories, 'default' when guessed. */
  ageConfidence: "explicit" | "previous" | "default" | null;
  /** Set when a category filter is on: 'possible' marks an unconfirmed fit. */
  ageMatch?: "match" | "possible";
  /** Set with it: 0 confirmed … 3 guessed otherwise — lists sort by it first. */
  ageRank?: number;
  status: string;
  visibility: string;
  eventType: string;
  competitionType: string;
  season: string | null;
  websiteUrl: string | null;
  registrationUrl: string | null;
  regulationsUrl: string | null;
  resultsUrl: string | null;
  /** The race's Facebook page, else its series'. Organisers often post dates and posters only there. */
  facebookUrl?: string | null;
  /** Open Graph / social preview image URL from the race's or series' website. */
  ogImageUrl?: string | null;
  /** Site icon / favicon URL from the race's or series' website. */
  iconUrl?: string | null;
  /** When online entry closes, if the organiser says. */
  registrationClosesAt?: string | null;
  listingUrl: string | null;
  sourceKind: string;
  level: string;
  classLabel: string | null;
  uciClass: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  lastSeenAt: string | null;
  location: {
    id: string;
    name: string;
    municipality: string | null;
    countryCode: string;
    lat: number | null;
    lng: number | null;
    venue?: string;
    regionCode?: string;
  } | null;
  series: { id: string; name: string; slug: string; ogImageUrl?: string | null; iconUrl?: string | null } | null;
  /** Legacy property name: a race/series has a managing organiser, not verified facts. */
  organizerVerified?: boolean;
  /** Where the race was found, on the race's own page only. */
  sources?: { url: string; kind: string }[];
  categories?: {
    id: string;
    name: string;
    ageMin: number | null;
    ageMax: number | null;
    distanceKm: number | null;
    audience?: string | null;
  }[];
};

export type EventFilters = {
  includeCategories?: boolean;
  q?: string;
  audience?: string[];
  disciplines?: string[];
  levels?: string[];
  ageCategories?: string[];
  /** Only races whose stated categories fit — hide the unconfirmed ones. */
  seriesSlug?: string;
  countryCodes?: string[];
  season?: string;
  eventTypes?: string[];
  dateFrom?: string;
  dateTo?: string;
  /** Look back on purpose: no "today" floor when the date filter is empty. */
  anyDate?: boolean;
  west?: number;
  south?: number;
  east?: number;
  north?: number;
  /** GeoJSON Polygon coordinates [lng,lat][] ring */
  polygon?: [number, number][];
};

const EVENT_LIST_COLUMNS = `id, slug, name, start_date, end_date, disciplines, formats, audience, age_categories, age_confidence, status, visibility, event_type, competition_type, season, website_url, facebook_url, og_image_url, icon_url, registration_url, regulations_url, results_url, registration_closes_at, source_kind, level, class_label, uci_class, created_at, last_seen_at, updated_at`;

/**
 * Only valid https:// URLs without whitespace are accepted as public site media URLs, and never a
 * hosting or site-builder default image (the same check the collector uses, generic-media.ts).
 */
function httpsMediaUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!/^https:\/\/\S+$/i.test(trimmed)) return null;
  if (isGenericMediaUrl(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" ? trimmed : null;
  } catch {
    return null;
  }
}

/**
 * A race on its series' website often "has" an image that is only the series logo
 * (same file as the series icon, or an SVG). That is not a photo of the race, so a
 * real photo from the series takes its place; with no series photo the logo stays.
 */
export function raceCoverUrl(own: string | null, seriesPhoto: string | null, seriesIcon: string | null): string | null {
  if (!own) return seriesPhoto;
  const ownIsLogo = own === seriesIcon || /\.svg(?:[?#]|$)/i.test(own);
  return ownIsLogo && seriesPhoto ? seriesPhoto : own;
}

/** `YYYY-MM-DD`, and a real day — the only date shape this catalogue stores. */
export function isIsoDay(value: string | null | undefined): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const t = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === value;
}

export async function listEvents(filters: EventFilters = {}): Promise<EventListItem[]> {
  const supabase = createServerSupabase("public-web");

  const hasBbox =
    filters.west != null &&
    filters.south != null &&
    filters.east != null &&
    filters.north != null;
  const bySeries = Boolean(filters.seriesSlug);
  const locationSelect = bySeries
    ? "location:locations(id, name, municipality, country_code, lat, lng)"
    : "location:locations!inner(id, name, municipality, country_code, lat, lng)";

  // No `event_sources` embed here: every list call used to pull ~1.4 source
  // URLs per race across the whole catalogue, and that nested JSON was a large
  // share of Supabase egress + API log ingestion on Free. Detail pages still
  // load sources; the list uses website/registration columns for outbound links.
  let query = supabase
    .from("events")
    .select(
      `${EVENT_LIST_COLUMNS}${filters.includeCategories ? ", categories:event_categories(id,name,age_min,age_max,distance_km,audience)" : ""},
       ${locationSelect},
       series:series!events_series_id_fkey(id, name, slug, visibility, website_url, facebook_url, og_image_url, icon_url, age_categories)`,
    )
    .order("start_date", { ascending: true })
    .order("id", { ascending: true });

  if (!bySeries) {
    query = query.in("location.country_code", [...PUBLIC_COUNTRY_CODES]);
  }

  // Apply map viewport in SQL *before* the limit so off-map races can't starve the list
  if (hasBbox) {
    query = query
      .gte("location.lat", filters.south!)
      .lte("location.lat", filters.north!)
      .gte("location.lng", filters.west!)
      .lte("location.lng", filters.east!)
      .not("location.lat", "is", null)
      .not("location.lng", "is", null);
  }

  // A date PostgREST cannot parse is an error from the database, which reaches
  // the caller as a 500 — `?dateFrom=notadate` took the whole list down. A
  // filter nobody can read is no filter.
  const dateFrom = isIsoDay(filters.dateFrom) ? filters.dateFrom : undefined;
  const dateTo = isIsoDay(filters.dateTo) ? filters.dateTo : undefined;
  // Clearing the date filter meant no floor at all, and the rows come back
  // oldest first: a Europe-wide view answered with 999 races, every one of
  // them already run, and not a single upcoming one. A race finder's floor is
  // today unless a caller asks to look back on purpose.
  // A series is read as a season, not a window: someone opening Prima Cup in
  // September wants the rounds already run beside the ones to come, so the
  // floor drops to the start of the year instead of today.
  const today = new Date().toISOString().slice(0, 10);
  const floor = filters.anyDate
    ? "1900-01-01"
    : filters.seriesSlug
      ? `${today.slice(0, 4)}-01-01`
      : today;
  query = query.gte("start_date", dateFrom ?? floor);
  if (dateTo) query = query.lte("start_date", dateTo);
  if (filters.audience?.length === 1) {
    query = query.eq("audience", filters.audience[0]);
  } else if (filters.audience && filters.audience.length > 1) {
    query = query.in("audience", filters.audience);
  }
  if (filters.disciplines?.length) {
    query = query.overlaps("disciplines", expandDisciplineFilter(filters.disciplines));
  }
  if (filters.levels?.length) {
    query = query.in("level", filters.levels);
  }
  if (filters.ageCategories?.length) {
    const expanded = expandAgeCategoryFilter(filters.ageCategories);
    // A coarse cut only: a race with no categories of its own may borrow its
    // series' set, and one we know nothing about is not ours to hide — both
    // are decided per row below, once the series is joined.
    if (!filters.q) {
      query = query.or(
        [
          `age_categories.ov.{${expanded.join(",")}}`,
          "age_categories.is.null",
          "age_categories.eq.{}",
          // Only a stated list may rule a race out here; guesses go through.
          "age_confidence.is.null",
          "age_confidence.eq.default",
          "age_confidence.eq.previous",
        ].join(","),
      );
    }
  }
  if (filters.seriesSlug) {
    const { data: series } = await supabase
      .from("series")
      .select("id, visibility")
      .eq("slug", filters.seriesSlug)
      .maybeSingle();
    if (series?.id && series.visibility !== "hidden") {
      const memberIds = await eventIdsForSeries(supabase, series.id as string);
      if (!memberIds.length) return [];
      // Cap OR-list size; a series calendar is never thousands of rows.
      query = query.in("id", memberIds.slice(0, 500));
    } else {
      return [];
    }
  }
  if (filters.countryCodes?.length) {
    const allowed = filters.countryCodes.filter((c) => isListedCountry(c));
    if (!allowed.length) return [];
    query = query.in("location.country_code", allowed);
  }
  if (filters.season) {
    query = query.eq("season", filters.season);
  }
  if (filters.eventTypes?.length) {
    query = query.in("event_type", filters.eventTypes);
  } else {
    // A recreational ride, a výšlap or an RTF is not a race: the catalogue
    // keeps them, the race views do not show them.
    query = query.neq("event_type", "ride");
  }
  if (filters.q?.trim()) {
    // "prazky pohar" is Pražský MTB pohár: the database folds diacritics,
    // matches every word against the race and its series names in any order,
    // and only when nothing matches does it forgive a typo per word
    // (supabase/migrations/*_search_levenshtein_fallback.sql).
    const { data: hits, error } = await supabase.rpc("search_event_ids", {
      q: filters.q,
      date_from: dateFrom ?? floor,
      ...(dateTo ? { date_to: dateTo } : {}),
      max_results: 500,
    });
    if (error) throw new Error(error.message);
    const ids = ((hits ?? []) as { event_id: string }[]).map((h) => h.event_id);
    if (!ids.length) return [];
    query = query.in("id", ids);
  }

  // Public explore: races only (hide camps, cancelled, manually hidden)
  query = query.in("status", [...PUBLIC_EVENT_STATUSES]).eq("visibility", PUBLIC_VISIBILITY);

  // PostgREST returns at most 1,000 rows per request. The old 800/1,000-row
  // cap silently hid later races on broad maps and searches, even though the
  // database held them. Stable ordering keeps pages from overlapping.
  const data: Record<string, unknown>[] = [];
  for (let from = 0; ; from += 1000) {
    const page = await query.range(from, from + 999);
    if (page.error) throw new Error(page.error.message);
    data.push(...((page.data ?? []) as unknown as Record<string, unknown>[]));
    if (!page.data || page.data.length < 1000) break;
  }

  let rows = data
    .map(mapEventRow)
    .filter((e) => {
      if (shouldHideFromMap(e.name, e.status, e.visibility)) return false;
      if (!bySeries && !isPublicMapWorthy(e)) return false;
      if (!e.location?.countryCode) return bySeries;
      return isListedCountry(e.location.countryCode);
    });

  if (filters.ageCategories?.length) {
    rows = rows.flatMap((e) => {
      const m = ageCategoryMatch(e, filters.ageCategories!);
      if (m === "no") return [];
      return [{ ...e, ageMatch: m, ageRank: ageMatchRank(e, filters.ageCategories!) }];
    });
  }

  if (filters.disciplines?.length) {
    rows = rows.filter((e) => matchesDisciplineFilter(e.disciplines, filters.disciplines!));
  }

  if (
    filters.west != null &&
    filters.south != null &&
    filters.east != null &&
    filters.north != null
  ) {
    // Keep as safety net if nested PostgREST geo filters are ignored
    rows = rows.filter((e) => {
      const lat = e.location?.lat;
      const lng = e.location?.lng;
      if (lat == null || lng == null) return false;
      return (
        lng >= filters.west! &&
        lng <= filters.east! &&
        lat >= filters.south! &&
        lat <= filters.north!
      );
    });
  }

  if (filters.polygon && filters.polygon.length >= 3) {
    const { booleanPointInPolygon } = await import("@turf/boolean-point-in-polygon");
    const { polygon, point } = await import("@turf/helpers");
    const ring = [...filters.polygon];
    if (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1]) {
      ring.push(ring[0]);
    }
    const poly = polygon([ring]);
    rows = rows.filter((e) => {
      if (e.location?.lat == null || e.location?.lng == null) return false;
      return booleanPointInPolygon(point([e.location.lng, e.location.lat]), poly);
    });
  }

  return rows;
}

export type SeriesListItem = {
  id: string;
  name: string;
  slug: string;
  shortName: string | null;
  description: string | null;
  websiteUrl: string | null;
  facebookUrl?: string | null;
  ogImageUrl: string | null;
  iconUrl: string | null;
  countryCode: string | null;
  disciplines: string[];
  ageCategories: string[];
  seriesType: string;
  level: string;
  competitionType: string;
  season: string | null;
  eventCount: number;
  /** Legacy property name: this series has a managing organiser. */
  organizerVerified: boolean;
  /** The organiser stated the categories, rather than our reading of the rounds. */
  ageCategoriesConfirmed: boolean;
  /** kids / youth / adults / mixed. */
  audience: string | null;
  /** Where the series was read from, of what kind, and when it was last seen there. */
  sourceUrl: string | null;
  sourceKind: string | null;
  lastSeenAt: string | null;
};

function mapSeriesRow(row: Record<string, unknown>, eventCount = 0): SeriesListItem {
  return {
    id: String(row.id),
    name: String(row.name),
    slug: String(row.slug),
    shortName: (row.short_name as string) ?? null,
    description: (row.description as string) ?? null,
    websiteUrl: publicRaceUrl(row.website_url as string | null),
    facebookUrl: facebookPageUrl(row.facebook_url),
    ogImageUrl: httpsMediaUrl(row.og_image_url),
    iconUrl: httpsMediaUrl(row.icon_url),
    countryCode: (row.country_code as string) ?? null,
    disciplines: (row.disciplines as string[]) ?? [],
    ageCategories: (row.age_categories as string[]) ?? [],
    seriesType: String(row.series_type ?? "other"),
    level: String(row.level ?? "local"),
    competitionType: String(row.competition_type ?? "other"),
    season: row.season ? String(row.season) : null,
    eventCount,
    organizerVerified: Boolean(row.organizer_verified_at),
    ageCategoriesConfirmed: Boolean(row.age_categories_confirmed_at),
    audience: (row.audience_hint as string) ?? null,
    sourceUrl: publicRaceUrl(row.source_url as string | null),
    sourceKind: (row.source_kind as string) ?? null,
    lastSeenAt: (row.last_seen_at as string) ?? null,
  };
}

const SERIES_PUBLIC_COLUMNS =
  "id, name, slug, short_name, description, website_url, facebook_url, og_image_url, icon_url, country_code, disciplines, age_categories, age_categories_confirmed_at, audience_hint, series_type, level, competition_type, season, source_url, source_kind, last_seen_at, organizer_verified_at";

async function readSeriesCountsFromEvents(
  supabase: ReturnType<typeof createServerSupabase>,
  filters: EventFilters,
): Promise<Map<string, number>> {
  // `.limit(20_000)` does not lift PostgREST's thousand-row ceiling. This tally
  // is each series' race count, and a series whose races all fall past the cut
  // vanishes from /series altogether — it stands at 1,034 rows today.
  const countsPage = (from: number, to: number) => {
    let query = supabase
      .from("events")
      .select("id, series_id, audience, age_categories, disciplines")
      .not("series_id", "is", null)
      .eq("visibility", PUBLIC_VISIBILITY)
      .in("status", [...PUBLIC_EVENT_STATUSES]);

    if (isIsoDay(filters.dateFrom)) query = query.gte("start_date", filters.dateFrom);
    if (isIsoDay(filters.dateTo)) query = query.lte("start_date", filters.dateTo);
    if (filters.disciplines?.length) {
      query = query.overlaps("disciplines", expandDisciplineFilter(filters.disciplines));
    }
    if (filters.levels?.length) {
      query = query.in("level", filters.levels);
    }
    if (filters.ageCategories?.length) {
      const expanded = expandAgeCategoryFilter(filters.ageCategories);
      const parts = [`age_categories.ov.{${expanded.join(",")}}`];
      if (filters.ageCategories.includes("kids")) parts.push("audience.eq.kids");
      if (filters.ageCategories.includes("youth")) parts.push("audience.eq.youth");
      query =
        parts.length > 1 ? query.or(parts.join(",")) : query.overlaps("age_categories", expanded);
    }
    return query.order("id", { ascending: true }).range(from, to);
  };

  const counts = await readAllRows<{
    series_id: string | null;
    audience: string | null;
    age_categories: string[] | null;
    disciplines: string[] | null;
  }>(countsPage);
  const tally = new Map<string, number>();
  for (const row of counts) {
    if (
      filters.disciplines?.length &&
      !matchesDisciplineFilter((row.disciplines as string[]) ?? [], filters.disciplines)
    ) {
      continue;
    }
    if (
      filters.ageCategories?.length &&
      !matchesAgeCategoryFilter(
        {
          audience: row.audience as string,
          ageCategories: (row.age_categories as string[]) ?? [],
        },
        filters.ageCategories,
      )
    ) {
      continue;
    }
    const id = row.series_id as string;
    tally.set(id, (tally.get(id) ?? 0) + 1);
  }
  return tally;
}

async function readSeriesCounts(
  supabase: ReturnType<typeof createServerSupabase>,
  filters: EventFilters,
): Promise<Map<string, number>> {
  // Discipline and age-category filters depend on application-level taxonomy
  // rules (`matchesDisciplineFilter`, `matchesAgeCategoryFilter`), so keep them
  // on the event-row path; all other calls use the grouped SQL count RPC.
  if (!hasServiceRole() || filters.disciplines?.length || filters.ageCategories?.length) {
    return readSeriesCountsFromEvents(supabase, filters);
  }

  const { data, error } = await supabase.rpc("public_series_race_counts", {
    p_statuses: [...PUBLIC_EVENT_STATUSES],
    ...(isIsoDay(filters.dateFrom) ? { p_date_from: filters.dateFrom } : {}),
    ...(isIsoDay(filters.dateTo) ? { p_date_to: filters.dateTo } : {}),
    ...(filters.levels?.length ? { p_levels: filters.levels } : {}),
  });
  if (error?.code === "PGRST202" || error?.code === "42883") {
    return readSeriesCountsFromEvents(supabase, filters);
  }
  if (error) throw new Error(error.message);

  const tally = new Map<string, number>();
  for (const row of data ?? []) {
    tally.set(row.series_id, row.race_count);
  }
  return tally;
}

export async function listSeries(filters: EventFilters = {}): Promise<SeriesListItem[]> {
  const supabase = createServerSupabase("public-web");

  const [{ data: series, error }, tally] = await Promise.all([
    supabase
      .from("series")
      .select(SERIES_PUBLIC_COLUMNS)
      .eq("visibility", "public")
      .order("name"),
    readSeriesCounts(supabase, filters),
  ]);
  if (error) throw new Error(error.message);

  // One-off "series" with a single race clutter the cup filter — keep real
  // multi-round cups (≥2). Deep links to a one-race series still work via
  // getSeriesBySlug / ?series=… on the events API.
  return (series ?? [])
    // `organizer_verified_at` is newer than the generated types; rows are read loosely.
    .map((s) => s as unknown as Record<string, unknown>)
    .map((s) => mapSeriesRow(s, tally.get(s.id as string) ?? 0))
    .filter((s) => s.eventCount >= 2)
    .filter((s) => !s.countryCode || isListedCountry(s.countryCode))
    .sort((a, b) => b.eventCount - a.eventCount || a.name.localeCompare(b.name, "cs"));
}

/**
 * Whether a public series has this slug — one row, no rounds. The series page
 * asks this before it streams anything, so a dead address can still answer 404.
 */
async function readPublicSeriesRow(slug: string) {
  const { data: row, error } = await createServerSupabase("public-web")
    .from("series")
    .select(SERIES_PUBLIC_COLUMNS)
    .eq("slug", slug)
    .eq("visibility", "public")
    .maybeSingle();
  if (error) throw new Error(error.message);
  return row;
}

export const getPublicSeriesRow = cache((slug: string) => unstable_cache(() => readPublicSeriesRow(slug),
  ["public-series-row-v5", slug], { revalidate: 3600, tags: [PUBLIC_CATALOGUE_TAG, publicSeriesTag(slug)] })());

/** Use an independent database read when checking what the public page shows. */
export async function readPublicSeries(slug: string, readRow = readPublicSeriesRow): Promise<{ series: SeriesListItem; events: EventListItem[] } | null> {
  const row = await readRow(slug);
  if (!row) return null;
  const supabase = createServerSupabase("public-web");

  const { data: eventRows, error: eventError } = await supabase
    .rpc("public_series_round_rows", {
      p_series: (row as unknown as { id: string }).id,
      p_statuses: [...PUBLIC_EVENT_STATUSES], p_countries: [...PUBLIC_COUNTRY_CODES],
    })
    .select(
      `${EVENT_LIST_COLUMNS},
       location:locations(id, name, municipality, country_code, lat, lng),
       series:series!events_series_id_fkey(id, name, slug, visibility, website_url, facebook_url, og_image_url, icon_url, age_categories)`,
    )
    .order("start_date", { ascending: true }).order("id");
  if (eventError) throw new Error(eventError.message);

  const events = (eventRows ?? []).map((e) => mapEventRow(e as Record<string, unknown>));
  return {
    series: mapSeriesRow(row as unknown as Record<string, unknown>, events.length),
    events,
  };
}

export const getSeriesBySlug = cache((slug: string) => unstable_cache(() => readPublicSeries(slug, getPublicSeriesRow),
  ["public-series-rounds-v7", slug], { revalidate: 3600, tags: [PUBLIC_CATALOGUE_TAG, publicSeriesTag(slug)] })());

export async function getEventById(id: string) {
  const supabase = createServerSupabase();
  const { data, error } = await supabase
    .from("events")
    .select(
      `*, location:locations(*), series:series!events_series_id_fkey(*), categories:event_categories(*),
       overrides:event_overrides(*), sources:event_sources(*)`,
    )
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

export async function getEventBySlug(slug: string) {
  const supabase = createServerSupabase();
  const { data, error } = await supabase
    .from("events")
    .select(
      `*, location:locations(*), series:series!events_series_id_fkey(*), categories:event_categories(*),
       overrides:event_overrides(*), sources:event_sources(*)`,
    )
    .eq("slug", slug)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

function publicEventDetailQuery(supabase: ReturnType<typeof createServerSupabase>) {
  return supabase
    .from("events")
    .select(
      `${EVENT_LIST_COLUMNS}, description, public_revision, organizer_verified_at, practical_details,
       location:locations(id, name, municipality, country_code, lat, lng, venue, region_code),
       series:series!events_series_id_fkey(id, name, slug, visibility, website_url, facebook_url, og_image_url, icon_url, age_categories, organizer_verified_at),
       sources:event_sources(source_url, kind),
       categories:event_categories(id, name, age_min, age_max, distance_km, audience)`,
    )
    .eq("visibility", PUBLIC_VISIBILITY)
    .in("status", [...PUBLIC_EVENT_STATUSES]);
}

function mapPublicEventDetail(row: unknown): EventListItem | null {
  const event = mapEventRow(row as Record<string, unknown>);
  // A cancelled race leaves the map, but its detail must explain cancellation.
  if (shouldHideFromMap(event.name, event.status === "cancelled" ? "scheduled" : event.status, event.visibility)) return null;
  const cc = event.location?.countryCode;
  return cc && !isListedCountry(cc) ? null : event;
}

/** Public race by slug for SEO pages and deep links. */
async function loadPublicEventBySlug(slug: string, prepared?: EventListItem): Promise<EventListItem | null> {
  if (prepared) return prepared;
  const supabase = createServerSupabase("public-web");
  const { data, error } = await publicEventDetailQuery(supabase).eq("slug", slug).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) {
    const { data: alias, error: aliasError } = await supabase
      .from("events")
      .select("merged_into_id")
      .eq("slug", slug)
      .not("merged_into_id", "is", null)
      .maybeSingle();
    if (aliasError) throw new Error(aliasError.message);
    if (!alias?.merged_into_id) return null;
    const { data: canonical, error: canonicalError } = await supabase
      .from("events")
      .select("slug,merged_into_id")
      .eq("id", alias.merged_into_id)
      .maybeSingle();
    if (canonicalError) throw new Error(canonicalError.message);
    // Merges flatten aliases. Never follow a corrupt cycle or an unpublished target.
    if (!canonical?.slug || canonical.slug === slug || canonical.merged_into_id) return null;
    return getPublicEventBySlug(canonical.slug);
  }
  return mapPublicEventDetail(data);
}

// Next hashes the callback's source as well as these key parts. A bound
// function has the same native source in the API and page bundles, even when
// the bundler gives the loader different names. Keep the slug in the key.
// One shared data key per slug. Next can return stale data while it refreshes
// in the background. Never pin that stale value in the outer HTML cache.
async function timedPublicDetail(slug: string, prepared?: EventListItem) {
  return { readAt: Date.now(), event: await loadPublicEventBySlug(slug, prepared) };
}

async function publicEventDetailCache(slug: string, prepared?: EventListItem) {
  const snapshot = await unstable_cache(
    timedPublicDetail.bind(null, slug, prepared), ["public-event-by-slug-v12", slug],
    { revalidate: 900, tags: [PUBLIC_CATALOGUE_TAG, publicEventTag(slug)] },
  )();
  if (Date.now() - snapshot.readAt >= 900_000) return loadPublicEventBySlug(slug, prepared);
  return snapshot.event;
}

export const getPublicEventBySlug = cache((slug: string) => publicEventDetailCache(slug));

export async function preparePublicRaceDetails(batch: { slugs: string[] } | { after: string; limit: number }) {
  const query = publicEventDetailQuery(createServerSupabase("publication"));
  const { data, error } = await ("slugs" in batch
    ? query.in("slug", batch.slugs)
    : query.gt("slug", batch.after).order("slug").limit(batch.limit));
  if (error) throw new Error(error.message);
  const rows = data ?? [];
  const events = rows.flatMap(row => {
    const event = mapPublicEventDetail(row);
    return event ? [event] : [];
  });
  for (let from = 0; from < events.length; from += 16) {
    await Promise.all(events.slice(from, from + 16).map(event => publicEventDetailCache(event.slug, event)));
  }
  const lastRow = rows.at(-1) as { slug: string } | undefined;
  const next = "limit" in batch && rows.length === batch.limit ? lastRow?.slug ?? null : null;
  return { prepared: events.length, next };
}

/**
 * Races an address no race has may mean: the one to send it to, when the
 * address clearly names it (a slug from before slugs were whole names, like
 * `ct-author-2026-10-10`), and otherwise the nearest few to offer instead of a
 * dead end.
 */
export async function findRacesForMissingSlug(
  slug: string,
): Promise<{ match: EventListItem | null; near: EventListItem[] }> {
  const { words, date, year } = parseRaceSlug(slug);
  const searchable = words.filter((w) => w.length >= 3 && /^[a-z0-9]+$/.test(w)).slice(0, 6);
  if (!searchable.length) return { match: null, near: [] };
  const supabase = createServerSupabase("public-web");
  // A known record is not a missing address. Its visibility decision or
  // explicit merge owns the URL; a slug guess must never resurrect/redirect it.
  const { data: known, error: knownError } = await supabase.from("events").select("id").eq("slug", slug).maybeSingle();
  if (knownError) throw new Error(knownError.message);
  if (known) return { match: null, near: [] };
  // Slugs and days only: a common word ("cup") matches hundreds of races, and
  // all of them are scored before any is loaded whole.
  let query = supabase
    .from("events")
    .select("id, slug, start_date")
    .eq("visibility", PUBLIC_VISIBILITY)
    .in("status", [...PUBLIC_EVENT_STATUSES])
    .is("merged_into_id", null)
    .or(searchable.map((w) => `slug.ilike.%${w}%`).join(","));
  if (date) query = query.eq("start_date", date);
  else if (year) query = query.gte("start_date", `${year}-01-01`).lte("start_date", `${year}-12-31`);
  else query = query.gte("start_date", new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10));
  const { data, error } = await query.limit(2000);
  if (error) throw new Error(error.message);
  const ranked = rankRacesForSlug(
    slug,
    (data ?? []).map((r) => ({ id: String(r.id), slug: String(r.slug), startDate: String(r.start_date) })),
  );
  const ids = [ranked.match, ...ranked.near].filter((r) => r != null).map((r) => r.id);
  if (!ids.length) return { match: null, near: [] };
  const { data: rows, error: rowsError } = await supabase
    .from("events")
    .select(`${EVENT_LIST_COLUMNS}, location:locations(id, name, municipality, country_code, lat, lng)`)
    .in("id", ids);
  if (rowsError) throw new Error(rowsError.message);
  const byId = new Map(
    (rows ?? [])
      .map((row) => mapEventRow(row as Record<string, unknown>))
      .filter((e) => !shouldHideFromMap(e.name, e.status, e.visibility))
      .filter((e) => !e.location?.countryCode || isListedCountry(e.location.countryCode))
      .map((e) => [e.id, e] as const),
  );
  return {
    match: (ranked.match && byId.get(ranked.match.id)) ?? null,
    near: ranked.near.map((r) => byId.get(r.id)).filter((e) => e != null),
  };
}

/** Upcoming public races for sitemap (capped). */
/**
 * Series with a race still to come — the hubs worth indexing.
 *
 * These pages have existed all along and were absent from the sitemap, so 122
 * ready-made landing pages had no way in. A series whose season is over is left
 * out: an empty page earns nothing and dilutes the rest.
 */
export async function listSitemapSeries(
  limit = 2500,
): Promise<{ slug: string; updatedAt: string | null }[]> {
  const supabase = createServerSupabase();
  const today = new Date().toISOString().slice(0, 10);
  // One row per (series, race) pair, so `limit` counts pairs, not series.
  const data = await readAllRows<{
    id: string;
    slug: string;
    updated_at: string | null;
    events: { name: string; status: string; visibility: string }[];
  }>(
    (from, to) =>
      supabase
        .from("series")
        // Two foreign keys join events and series: name the one a race belongs by,
        // or the join is ambiguous and the database answers with an error.
        .select("id, slug, updated_at, events!events_series_id_fkey!inner(id, name, status, visibility, start_date, location:locations!inner(country_code))")
        .eq("visibility", "public")
        .eq("events.visibility", "public")
        .in("events.status", [...PUBLIC_EVENT_STATUSES])
        .in("events.location.country_code", [...PUBLIC_COUNTRY_CODES])
        .gte("events.start_date", today)
        .order("id", { ascending: true })
        .range(from, to),
    { max: limit, throwOnError: true },
  );
  const seen = new Set<string>();
  const out: { slug: string; updatedAt: string | null }[] = [];
  for (const row of data) {
    if (!row.events?.some((event) => !shouldHideFromMap(event.name, event.status, event.visibility))) continue;
    const slug = row.slug as string;
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    out.push({ slug, updatedAt: (row.updated_at as string) ?? null });
  }
  return out;
}

export async function listSitemapEvents(limit = 10000): Promise<
  { slug: string; startDate: string; updatedAt: string | null }[]
> {
  const supabase = createServerSupabase();
  // A race just ridden is still searched for, for its results and next year's
  // date: its page stays offered for a month after.
  const today = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
  // 1,896 races are upcoming and public; `.limit(4000)` shipped a thousand of
  // them, so nine hundred race pages were never offered to Google at all.
  const data = await readAllRows<{
    id: string;
    slug: string;
    name: string;
    status: string;
    visibility: string;
    start_date: string;
    updated_at: string | null;
    website_url: string | null;
    registration_url: string | null;
    location: { country_code?: string } | { country_code?: string }[] | null;
  }>(
    (from, to) =>
      supabase
        .from("events")
        .select(
          "id, slug, name, status, visibility, start_date, updated_at, website_url, registration_url, location:locations(country_code)",
        )
        .eq("visibility", PUBLIC_VISIBILITY)
        .is("merged_into_id", null)
        .neq("event_type", "ride")
        .in("status", [...PUBLIC_EVENT_STATUSES])
        .gte("start_date", today)
        .order("start_date", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to),
    { max: limit, throwOnError: true },
  );
  const todayIso = new Date().toISOString().slice(0, 10);
  const countryRank = (cc: string | undefined) => {
    if (cc === "CZ") return 0;
    if (cc === "SK" || cc === "PL" || cc === "DE" || cc === "AT" || cc === "CH" || cc === "IT") return 1;
    return 2;
  };
  return data
    .filter((row) => {
      if (shouldHideFromMap(row.name, row.status, row.visibility)) return false;
      const loc = row.location as { country_code?: string } | { country_code?: string }[] | null;
      const countryCode = Array.isArray(loc) ? loc[0]?.country_code : loc?.country_code;
      if (countryCode && !isListedCountry(countryCode)) return false;
      return isPublicMapWorthy({
        websiteUrl: row.website_url as string | null,
        registrationUrl: row.registration_url as string | null,
        location: countryCode ? { countryCode } : null,
      });
    })
    .sort((a, b) => {
      const aPast = String(a.start_date) < todayIso ? 1 : 0;
      const bPast = String(b.start_date) < todayIso ? 1 : 0;
      if (aPast !== bPast) return aPast - bPast;
      const aLoc = a.location as { country_code?: string } | { country_code?: string }[] | null;
      const bLoc = b.location as { country_code?: string } | { country_code?: string }[] | null;
      const aCc = Array.isArray(aLoc) ? aLoc[0]?.country_code : aLoc?.country_code;
      const bCc = Array.isArray(bLoc) ? bLoc[0]?.country_code : bLoc?.country_code;
      const rankDiff = countryRank(aCc) - countryRank(bCc);
      if (rankDiff !== 0) return rankDiff;
      return String(a.start_date).localeCompare(String(b.start_date)) || String(a.id).localeCompare(String(b.id));
    })
    .map((row) => ({
      slug: String(row.slug),
      startDate: String(row.start_date),
      updatedAt: row.updated_at ? String(row.updated_at) : null,
    }));
}

function sourceUrlsFromRow(row: Record<string, unknown>): string[] {
  const sources = row.sources as { source_url?: string | null }[] | null;
  if (!sources?.length) return [];
  return sources.map((s) => s.source_url).filter((u): u is string => Boolean(u));
}

/** The pages a race was read from, once each, when the query asked for their kind. */
function sourcesFromRow(row: Record<string, unknown>): { url: string; kind: string }[] | undefined {
  const sources = row.sources as { source_url?: string | null; kind?: string | null }[] | null;
  if (!sources?.some((s) => s.kind)) return undefined;
  const seen = new Set<string>();
  return sources.flatMap((s) => {
    if (!s.source_url || isCyklokalendarUrl(s.source_url) || seen.has(s.source_url)) return [];
    seen.add(s.source_url);
    return [{ url: s.source_url, kind: s.kind ?? "other" }];
  });
}

function mapEventRow(row: Record<string, unknown>): EventListItem {
  const location = row.location as Record<string, unknown> | null;
  const series = row.series as Record<string, unknown> | null;
  const visibleSeries = series && String(series.visibility ?? "public") !== "hidden" ? series : null;
  const seriesOgImageUrl = httpsMediaUrl(visibleSeries?.og_image_url);
  const seriesIconUrl = httpsMediaUrl(visibleSeries?.icon_url);
  const categories = row.categories as Record<string, unknown>[] | null;
  const outbound = resolveEventOutboundUrls({
    websiteUrl: row.website_url as string | null,
    registrationUrl: row.registration_url as string | null,
    regulationsUrl: row.regulations_url as string | null,
    resultsUrl: row.results_url as string | null,
    seriesWebsiteUrl: series?.website_url as string | null,
    sourceUrls: sourceUrlsFromRow(row),
    startDate: row.start_date as string | null,
  });
  return {
    description: (row.description as string | null) ?? null,
    ...(row.practical_details ? { practicalDetails: practicalDetailsForEvent(row.practical_details, String(row.start_date), row.end_date as string | null) } : {}),
    publicRevision: (row.public_revision as string | null) ?? null,
    id: String(row.id),
    slug: String(row.slug),
    // Names arrive from a hundred calendars, some of them mis-decoded on the
    // way. Repairing here means the list, the map, the panel and the share card
    // all show the apostrophe rather than an empty box.
    name: repairText(String(row.name)),
    startDate: String(row.start_date),
    endDate: row.end_date ? String(row.end_date) : null,
    disciplines: canonicalEventDisciplines((row.disciplines as string[]) ?? []),
    formats: (row.formats as string[]) ?? [],
    audience: String(row.audience),
    ageCategories: (() => {
      const own = (row.age_categories as string[]) ?? [];
      if (own.length) return own;
      return (series?.age_categories as string[]) ?? [];
    })(),
    // A set borrowed from the series is the series' claim, not this race's.
    ageConfidence: ((row.age_categories as string[]) ?? []).length
      ? ((row.age_confidence as "explicit" | "previous" | "default" | null) ?? null)
      : ((series?.age_categories as string[]) ?? []).length
        ? "default"
        : null,
    status: String(row.status),
    visibility: String(row.visibility ?? "public"),
    eventType: String(row.event_type ?? "race"),
    competitionType: String(row.competition_type ?? "other"),
    season: row.season ? String(row.season) : null,
    websiteUrl: outbound.websiteUrl,
    registrationUrl: outbound.registrationUrl,
    regulationsUrl: outbound.regulationsUrl,
    resultsUrl: outbound.resultsUrl,
    facebookUrl: facebookPageUrl(row.facebook_url) ?? facebookPageUrl(series?.facebook_url),
    ogImageUrl: raceCoverUrl(httpsMediaUrl(row.og_image_url), seriesOgImageUrl, seriesIconUrl),
    iconUrl: httpsMediaUrl(row.icon_url) ?? seriesIconUrl,
    registrationClosesAt: (row.registration_closes_at as string | null) ?? null,
    listingUrl: outbound.listingUrl,
    sourceKind: String(row.source_kind ?? "scraped"),
    level: String(row.level ?? "local"),
    classLabel: (row.class_label as string) ?? null,
    uciClass: (row.uci_class as string) ?? null,
    createdAt: row.created_at ? String(row.created_at) : null,
    updatedAt: row.updated_at ? String(row.updated_at) : null,
    lastSeenAt: row.last_seen_at
      ? String(row.last_seen_at)
      : row.updated_at
        ? String(row.updated_at)
        : null,
    location: location
      ? {
          id: String(location.id),
          // A tenth of our sources publish place names in capitals. Fixing it
          // here rather than at each screen means the list, the map, the
          // detail panel, the share card and the structured data all say the
          // same thing, and none of them has to remember to.
          // Free text from the sources: "Festhalle, Güntersleben",
          // "Kirchzarten, Germany", "DE". `name` keeps the venue and town;
          // `municipality` is the town alone, or null when there is none.
          name: joinPlace(splitPlace(formatPlaceName(repairText(String(location.name))) ?? String(location.name))),
          municipality: splitPlace(formatPlaceName(repairText(location.municipality as string | null))).town,
          countryCode: String(location.country_code),
          lat: (location.lat as number) ?? null,
          lng: (location.lng as number) ?? null,
          ...(location.venue ? { venue: String(location.venue) } : {}),
          ...(location.region_code ? { regionCode: String(location.region_code) } : {}),
        }
      : null,
    series:
      visibleSeries
        ? {
            id: String(visibleSeries.id),
            name: repairText(String(visibleSeries.name)),
            slug: String(visibleSeries.slug),
            ...(seriesOgImageUrl ? { ogImageUrl: seriesOgImageUrl } : {}),
            ...(seriesIconUrl ? { iconUrl: seriesIconUrl } : {}),
          }
        : null,
    sources: sourcesFromRow(row),
    organizerVerified: Boolean(row.organizer_verified_at || series?.organizer_verified_at) || undefined,
    categories: (categories ?? []).filter(c => !isDistancePlaceholder(String(c.name))).map((c) => ({
      id: String(c.id),
      name: String(c.name),
      ageMin: (c.age_min as number) ?? null,
      ageMax: (c.age_max as number) ?? null,
      distanceKm: positiveCategoryDistance(c.distance_km),
      audience: (c.audience as string) ?? null,
    })),
  };
}

export type ManualEventInput = {
  name: string;
  startDate: string;
  endDate?: string;
  placeName: string;
  municipality?: string;
  countryCode: string;
  lat?: number;
  lng?: number;
  disciplines?: Discipline[];
  audience?: Audience;
  websiteUrl?: string;
  registrationUrl?: string;
  regulationsUrl?: string;
  /** Empty or absent clears it. */
  facebookUrl?: string;
  status?: string;
  visibility?: string;
  notes?: string;
  categories?: { name: string; distanceKm?: number; ageMin?: number; ageMax?: number }[];
  lockFields?: boolean;
};

export async function upsertManualEvent(input: ManualEventInput, eventId?: string) {
  const supabase = createServerSupabase();
  const fp = fingerprint({
    startDate: input.startDate,
    name: input.name,
    lat: input.lat,
    lng: input.lng,
  });
  const slug = eventId ? undefined : await freeEventSlug(supabase, { name: input.name, startDate: input.startDate, place: input.municipality ?? input.placeName });

  let locationId: string | null = null;
  if (input.placeName) {
    const locPayload: Insert<"locations"> = {
      name: input.placeName,
      municipality: input.municipality ?? input.placeName,
      country_code: input.countryCode,
      lat: input.lat ?? null,
      lng: input.lng ?? null,
      geocode_status: input.lat != null && input.lng != null ? "ok" : "pending",
      geocode_query: `${input.placeName}, ${input.countryCode}`,
      updated_at: new Date().toISOString(),
    };
    if (input.lat != null && input.lng != null) {
      // geog set via raw SQL if needed; lat/lng enough for map MVP
    }
    const { data: loc, error: locErr } = await supabase
      .from("locations")
      .insert(locPayload)
      .select("id")
      .single();
    if (locErr) throw new Error(locErr.message);
    locationId = loc.id;
    if (input.lat != null && input.lng != null) {
      await supabase.rpc("set_location_geog", {
        loc_id: locationId,
        lng: input.lng,
        lat: input.lat,
      }).maybeSingle();
    }
  }

  const eventPayload = {
    slug,
    name: input.name,
    name_normalized: normalizeName(input.name),
    location_id: locationId,
    start_date: input.startDate,
    end_date: input.endDate ?? input.startDate,
    disciplines: input.disciplines ?? [],
    audience: input.audience ?? "mixed",
    status: input.status === "hidden" ? "scheduled" : (input.status ?? "scheduled"),
    visibility: input.visibility ?? (input.status === "hidden" ? "hidden" : "public"),
    website_url: input.websiteUrl ?? null,
    registration_url: input.registrationUrl ?? null,
    regulations_url: input.regulationsUrl ?? null,
    facebook_url: facebookPageUrl(input.facebookUrl),
    fingerprint: fp,
    source_kind: "manual",
    season: input.startDate.slice(0, 4),
    updated_at: new Date().toISOString(),
    last_seen_at: new Date().toISOString(),
  };

  let id = eventId;
  if (eventId) {
    const { error } = await supabase.from("events").update(eventPayload).eq("id", eventId);
    if (error) throw new Error(error.message);
  } else {
    const { data, error } = await supabase
      .from("events")
      // `slug` is only unset when updating an existing race, which is the branch above.
      .insert({ ...eventPayload, slug: slug! })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    id = data.id;
  }

  if (input.categories?.length && id) {
    await supabase.from("event_categories").delete().eq("event_id", id);
    await supabase.from("event_categories").insert(
      input.categories.map((c) => ({
        event_id: id,
        name: c.name,
        distance_km: c.distanceKm ?? null,
        age_min: c.ageMin ?? null,
        age_max: c.ageMax ?? null,
        audience: input.audience ?? null,
      })),
    );
  }

  if (input.lockFields && id) {
    await supabase.from("event_overrides").upsert(
      {
        event_id: id,
        fields: {
          name: input.name,
          start_date: input.startDate,
          website_url: input.websiteUrl,
          audience: input.audience,
          disciplines: input.disciplines,
        },
        locked_fields: [
          "name",
          "start_date",
          "website_url",
          "audience",
          "disciplines",
          "location_id",
        ],
        updated_by: "admin",
        updated_at: new Date().toISOString(),
      },
      { onConflict: "event_id" },
    );
  }

  if (input.websiteUrl) {
    await supabase.from("watched_urls").upsert(
      {
        url: input.websiteUrl,
        kind: "race",
        status: "active",
        added_by: "manual-event",
        next_poll_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      { onConflict: "url" },
    );
  }

  refreshPublicCatalogue();
  return id!;
}

export async function updateEventFields(
  eventId: string,
  fields: Partial<{
    name: string;
    startDate: string;
    endDate: string;
    audience: string;
    disciplines: string[];
    websiteUrl: string;
    registrationUrl: string;
    regulationsUrl: string;
    facebookUrl: string;
    status: string;
    visibility: string;
  }>,
  lock = true,
) {
  const supabase = createServerSupabase();
  const payload: Update<"events"> = { updated_at: new Date().toISOString() };
  if (fields.name != null) {
    payload.name = fields.name;
    payload.name_normalized = normalizeName(fields.name);
  }
  if (fields.startDate != null) payload.start_date = fields.startDate;
  if (fields.endDate != null) payload.end_date = fields.endDate;
  if (fields.audience != null) payload.audience = fields.audience;
  if (fields.disciplines != null) payload.disciplines = fields.disciplines;
  if (fields.websiteUrl != null) payload.website_url = fields.websiteUrl;
  if (fields.registrationUrl != null) payload.registration_url = fields.registrationUrl;
  if (fields.regulationsUrl != null) payload.regulations_url = fields.regulationsUrl;
  // An empty value clears it; anything that is not a Facebook page is refused by the database.
  if (fields.facebookUrl != null) payload.facebook_url = facebookPageUrl(fields.facebookUrl);
  if (fields.visibility != null) payload.visibility = fields.visibility;
  if (fields.status != null) {
    // Legacy admin "hidden" status → visibility split
    if (fields.status === "hidden") {
      payload.visibility = "hidden";
      payload.status = "scheduled";
    } else {
      payload.status = fields.status;
      if (fields.visibility == null && fields.status !== "cancelled") {
        payload.visibility = "public";
      }
    }
  }

  const { error } = await supabase.from("events").update(payload).eq("id", eventId);
  if (error) throw new Error(error.message);

  if (lock) {
    const { data: existing } = await supabase
      .from("event_overrides")
      .select("locked_fields, fields")
      .eq("event_id", eventId)
      .maybeSingle();
    const prevLocked = (existing?.locked_fields as string[] | null) ?? [];
    const nextKeys = Object.keys(payload).filter((k) => k !== "updated_at");
    const locked = [...new Set([...prevLocked, ...nextKeys])];
    const prevFields =
      existing?.fields && typeof existing.fields === "object"
        ? (existing.fields as Record<string, unknown>)
        : {};
    await supabase.from("event_overrides").upsert(
      {
        event_id: eventId,
        fields: { ...prevFields, ...payload } as Json,
        locked_fields: locked,
        updated_by: "admin",
        updated_at: new Date().toISOString(),
      },
      { onConflict: "event_id" },
    );
  }

  refreshPublicCatalogue();
}

/**
 * Show or hide many races at once, as an admin does from the list.
 *
 * What `updateEventFields(id, { visibility }, true)` does for one race, in
 * three queries for all of them instead of three each: set the column, then
 * lock it so the watcher leaves the choice alone, and drop the public
 * catalogue's cache once.
 */
export async function setEventsVisibility(ids: string[], visibility: "public" | "hidden") {
  if (ids.length === 0) return;
  const supabase = createServerSupabase();
  const now = new Date().toISOString();

  const { error } = await supabase.from("events").update({ visibility, updated_at: now }).in("id", ids);
  if (error) throw new Error(error.message);

  const { data: existing, error: readError } = await supabase
    .from("event_overrides")
    .select("event_id, locked_fields, fields")
    .in("event_id", ids);
  if (readError) throw new Error(readError.message);
  const byEvent = new Map((existing ?? []).map((row) => [row.event_id, row]));

  const rows = ids.map((id) => {
    const prev = byEvent.get(id);
    const prevFields =
      prev?.fields && typeof prev.fields === "object" && !Array.isArray(prev.fields) ? prev.fields : {};
    return {
      event_id: id,
      fields: { ...prevFields, visibility, updated_at: now } as Json,
      locked_fields: [...new Set([...(prev?.locked_fields ?? []), "visibility"])],
      updated_by: "admin",
      updated_at: now,
    };
  });
  const { error: lockError } = await supabase.from("event_overrides").upsert(rows, { onConflict: "event_id" });
  if (lockError) throw new Error(lockError.message);

  refreshPublicCatalogue();
}

/** Ticket and timing platforms: many organisers share them, so they say nothing about who runs a race. */
const PLATFORM_HOSTS = ["raceresult.com", "my.raceresult.com", "finishers.com", "racetime.sk", "sportsoft.cz", "registrace.cz"];
/** A club does not run more upcoming races than this; a host that has more is a platform or a calendar. */
const ORGANISER_MAX_RACES = 20;

export const hostOfUrl = (url: string | null | undefined) => {
  try {
    return url ? new URL(url).hostname.toLowerCase().replace(/^www\./, "") : null;
  } catch {
    return null;
  }
};

/** Hosts we read as calendars, federations or link lists — never an organiser's own site. */
const listCalendarHosts = unstable_cache(async function listCalendarHosts(): Promise<string[]> {
  const supabase = createServerSupabase("public-web");
  const { data, error } = await supabase.from("watched_urls").select("url").in("kind", ["aggregator", "calendar", "federation", "outbound"]);
  if (error) throw new Error(error.message);
  return [...new Set((data ?? []).map((row) => hostOfUrl(row.url)).filter((h): h is string => Boolean(h)))];
}, ["calendar-hosts-v1"], { revalidate: 86_400 });

const URL_AUTHORITY_END = String.raw`(?::[0-9]*)?(?:[/?#]|$)`;
const STANDARD_WEB_AUTHORITY = String.raw`https?://(?:[a-z0-9-]+\.)*[a-z][a-z0-9-]*\.?`;

const upcomingRacesForOrganiserHost = unstable_cache(async (today: string, host: string) => {
  const supabase = createServerSupabase("public-web");
  const escapedHost = host.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Filter ordinary web URLs by hostname. Keep unusual authorities (e.g.
  // Unicode, credentials, encoded characters) for WHATWG URL parsing below.
  const candidatePattern = String.raw`^(?:https?://(?:www\.)?${escapedHost}${URL_AUTHORITY_END}|(?!${STANDARD_WEB_AUTHORITY}${URL_AUTHORITY_END}))`;
  const query = supabase
    .from("events")
    .select(
      `${EVENT_LIST_COLUMNS},
       location:locations(id, name, municipality, country_code, lat, lng),
       series:series!events_series_id_fkey(id, name, slug, visibility, website_url, facebook_url, og_image_url, icon_url, age_categories)`,
    )
    .eq("visibility", PUBLIC_VISIBILITY)
    .is("merged_into_id", null)
    .in("status", [...PUBLIC_EVENT_STATUSES])
    .gte("start_date", today)
    .not("website_url", "is", null)
    .regexIMatch("website_url", candidatePattern)
    .order("start_date")
    .order("id");

  const races: EventListItem[] = [];
  const pageSize = ORGANISER_MAX_RACES + 1;
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await query.range(from, from + pageSize - 1);
    if (error) throw new Error(error.message);
    for (const row of data ?? []) {
      if (hostOfUrl(row.website_url) !== host) continue;
      const race = mapEventRow(row as unknown as Record<string, unknown>);
      if (hostOfUrl(race.websiteUrl) !== host) continue;
      races.push(race);
      if (races.length > ORGANISER_MAX_RACES) return [];
    }
    if (!data || data.length < pageSize) return races;
  }
}, ["public-organiser-races-for-host-v1"], {
  revalidate: 6 * 60 * 60,
  tags: [PUBLIC_CATALOGUE_TAG, PUBLIC_CATALOGUE_VIEWS_TAG],
});

/**
 * Other upcoming races on the same organiser's website, outside the race's
 * own series (its rounds are listed already). Empty when the website is a
 * calendar, a federation, a ticket platform or simply hosts too many races.
 */
export async function listOrganiserRaces(event: EventListItem, limit = 6): Promise<EventListItem[]> {
  const host = hostOfUrl(event.websiteUrl);
  if (!host || PLATFORM_HOSTS.includes(host)) return [];
  if ((await listCalendarHosts()).includes(host)) return [];
  const races = await upcomingRacesForOrganiserHost(new Date().toISOString().slice(0, 10), host);
  return races
    .filter((e) => e.id !== event.id && (!event.series || e.series?.id !== event.series.id))
    .slice(0, limit);
}
