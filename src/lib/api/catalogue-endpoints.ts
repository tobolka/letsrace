import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { eventsQuerySchema } from "@/lib/api/events-query";
import { all, dayParam } from "@/lib/api/schemas";
import { parseQuery } from "@/lib/api/validate";
import { getPublicEventBySlug, getSeriesBySlug, listEvents, listSeries } from "@/lib/events";
import { upcomingCatalogue } from "@/lib/upcoming-catalogue";

export type CatalogueResponseMode = "site" | "paid";

const PAID_CACHE_HEADERS = {
  "Cache-Control": "private, no-store",
  "CDN-Cache-Control": "no-store",
  Vary: "X-API-Key, Authorization",
} as const;

const SITE_VARY = "Origin, Referer, Sec-Fetch-Site, X-API-Key, Authorization";

function responseHeaders(mode: CatalogueResponseMode, siteCacheControl: string): Record<string, string> {
  if (mode === "paid") {
    return { ...PAID_CACHE_HEADERS };
  }
  return {
    "Cache-Control": siteCacheControl,
    "CDN-Cache-Control": "no-store",
    Vary: SITE_VARY,
  };
}

function withHeaders(response: NextResponse, headers: Record<string, string>): NextResponse {
  for (const [key, value] of Object.entries(headers)) {
    response.headers.set(key, value);
  }
  return response;
}

const seriesQuerySchema = z.object({
  dateFrom: dayParam("dateFrom"),
  dateTo: dayParam("dateTo"),
  disciplines: all,
  levels: all,
  categories: all,
});

/** Shared GET handler for `/api/events` and `/api/v1/events`. */
export async function handleEventsGet(req: NextRequest, mode: CatalogueResponseMode): Promise<NextResponse> {
  const sp = req.nextUrl.searchParams;
  if (sp.get("catalogue") === "1") {
    const events = await upcomingCatalogue();
    return NextResponse.json(events, {
      headers: responseHeaders(mode, "private, max-age=60, must-revalidate"),
    });
  }

  const parsed = parseQuery(sp, eventsQuerySchema);
  if (!parsed.ok) {
    return mode === "paid" ? withHeaders(parsed.response, PAID_CACHE_HEADERS) : parsed.response;
  }
  const query = parsed.data;

  const events = await listEvents({
    q: query.q,
    audience: query.audience.length ? query.audience : undefined,
    disciplines: query.disciplines.length ? query.disciplines : undefined,
    levels: query.levels.length ? query.levels : undefined,
    ageCategories: query.categories.length ? query.categories : undefined,
    seriesSlug: query.series,
    countryCodes: query.country,
    season: query.season,
    eventTypes: query.eventType,
    dateFrom: query.dateFrom,
    dateTo: query.dateTo,
    anyDate: query.anyDate,
    west: query.west,
    south: query.south,
    east: query.east,
    north: query.north,
    polygon: query.polygon,
  });

  return NextResponse.json(events, {
    headers: responseHeaders(mode, "private, max-age=60, stale-while-revalidate=600"),
  });
}

/** Shared GET handler for `/api/events/[slug]` and `/api/v1/events/[slug]`. */
export async function handleEventBySlugGet(slug: string, mode: CatalogueResponseMode): Promise<NextResponse> {
  const event = await getPublicEventBySlug(slug);
  if (!event) {
    return NextResponse.json(
      { error: "Not found" },
      { status: 404, headers: mode === "paid" ? PAID_CACHE_HEADERS : { "CDN-Cache-Control": "no-store", Vary: SITE_VARY } },
    );
  }
  return NextResponse.json(event, {
    headers: responseHeaders(mode, "private, max-age=300, stale-while-revalidate=3600"),
  });
}

/** Shared GET handler for `/api/series` and `/api/v1/series`. */
export async function handleSeriesGet(req: NextRequest, mode: CatalogueResponseMode): Promise<NextResponse> {
  const parsed = parseQuery(req.nextUrl.searchParams, seriesQuerySchema);
  if (!parsed.ok) {
    return mode === "paid" ? withHeaders(parsed.response, PAID_CACHE_HEADERS) : parsed.response;
  }
  const query = parsed.data;
  const series = await listSeries({
    dateFrom: query.dateFrom,
    dateTo: query.dateTo,
    disciplines: query.disciplines.length ? query.disciplines : undefined,
    levels: query.levels.length ? query.levels : undefined,
    ageCategories: query.categories.length ? query.categories : undefined,
  });
  return NextResponse.json(series, {
    headers: responseHeaders(mode, "private, max-age=60, stale-while-revalidate=600"),
  });
}

/** Shared GET handler for `/api/series/[slug]` and `/api/v1/series/[slug]`. */
export async function handleSeriesBySlugGet(slug: string, mode: CatalogueResponseMode): Promise<NextResponse> {
  const data = await getSeriesBySlug(slug);
  if (!data) {
    return NextResponse.json(
      { error: "Not found" },
      { status: 404, headers: mode === "paid" ? PAID_CACHE_HEADERS : { "CDN-Cache-Control": "no-store", Vary: SITE_VARY } },
    );
  }
  return NextResponse.json(data, {
    headers: responseHeaders(mode, "private, max-age=60, stale-while-revalidate=600"),
  });
}
