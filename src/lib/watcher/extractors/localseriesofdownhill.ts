import * as cheerio from "cheerio";
import type { ParsedEvent } from "@/lib/domain";
import { normalizeName } from "@/lib/domain";
import { dmy, fold, pushOnce } from "@/lib/watcher/extractors/parse-helpers";
import { fetchText } from "@/lib/watcher/http";

const SERIES_NAME = "Local Series of Downhill";
const SERIES_SLUG = "local-series-of-downhill";
const SERIES_WEBSITE = "https://localseriesofdownhill.com/";
const API_URL = "https://localseriesofdownhill.com/api/calendar-events?populate=*&sort=round:asc";

const NON_RACE_RE = /\b(festiwal|kinowy|kino|film|premiere|pokaz)\b/i;

const MONTHS: Record<string, string> = {
  styczen: "01",
  january: "01",
  luty: "02",
  february: "02",
  marzec: "03",
  march: "03",
  kwiecien: "04",
  april: "04",
  maj: "05",
  may: "05",
  czerwiec: "06",
  june: "06",
  lipiec: "07",
  july: "07",
  sierpien: "08",
  august: "08",
  wrzesien: "09",
  september: "09",
  pazdziernik: "10",
  october: "10",
  listopad: "11",
  november: "11",
  grudzien: "12",
  december: "12",
};

type LsdStrapiEvent = {
  id?: number;
  documentId?: string;
  round?: number | null;
  name?: string | null;
  monthPl?: string | null;
  monthEn?: string | null;
  days?: string | null;
  endDate?: string | null;
  link?: string | null;
};

type LsdApiResponse = {
  data?: LsdStrapiEvent[];
};

function resolveUrl(href: unknown, base: string): string | undefined {
  if (typeof href !== "string" || !href.trim()) return undefined;
  try {
    const u = new URL(href.trim(), base);
    return /^https?:$/.test(u.protocol) ? u.toString() : undefined;
  } catch {
    return undefined;
  }
}

function validIsoDate(iso: string): string | null {
  const m = iso.match(/^(20\d{2})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const d = new Date(`${iso}T12:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : null;
}

function resolveMonth(item: LsdStrapiEvent): string | null {
  for (const raw of [item.monthPl, item.monthEn]) {
    if (!raw) continue;
    const key = fold(raw).trim();
    if (MONTHS[key]) return MONTHS[key]!;
  }
  if (item.endDate) {
    const m = item.endDate.match(/^20\d{2}-(\d{2})-\d{2}/);
    if (m) return m[1]!;
  }
  return null;
}

function slugifyPlace(place: string): string {
  return normalizeName(place.replace(/[łŁ]/g, "l")).replace(/\s+/g, "-");
}

function extractPlace(name: string): string {
  const parts = name
    .split(/\s+[-–—]\s+/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length >= 2) {
    return parts[parts.length - 1]!;
  }
  return name;
}

function extractYearHintFromHtml(html: string): number | undefined {
  const $ = cheerio.load(html);
  const candidates: string[] = [];
  $('a[href*="/zapisy"]').each((_, el) => {
    candidates.push($(el).text());
  });
  candidates.push($("body").text());
  for (const text of candidates) {
    const m = text.match(/\b(?:zapisy|kalendarz(?:\s+zawod[oó]w)?)\s+(20\d{2})\b/i);
    if (m) return Number(m[1]);
  }
  return undefined;
}

/**
 * Pure parser for the Strapi `/api/calendar-events?populate=*&sort=round:asc` JSON
 * served by `localseriesofdownhill.com`.
 */
export function parseLocalSeriesOfDownhillApi(
  url: string,
  jsonText: string,
  yearHint?: number,
): ParsedEvent[] {
  let payload: LsdApiResponse;
  try {
    payload = JSON.parse(jsonText) as LsdApiResponse;
  } catch {
    return [];
  }
  const rows = Array.isArray(payload.data) ? payload.data : [];
  if (rows.length === 0) return [];

  // Infer season year from items that do specify `endDate` (Round 3 sometimes leaves it null).
  const yearCounts = new Map<number, number>();
  for (const row of rows) {
    const ym = typeof row.endDate === "string" ? row.endDate.match(/^(20\d{2})-\d{2}-\d{2}/) : null;
    if (ym) {
      const y = Number(ym[1]);
      yearCounts.set(y, (yearCounts.get(y) ?? 0) + 1);
    }
  }
  let inferredYear = yearHint;
  if (!inferredYear && yearCounts.size > 0) {
    inferredYear = [...yearCounts.entries()].sort((a, b) => b[1] - a[1])[0]![0];
  }
  const fallbackYear = inferredYear ?? new Date().getUTCFullYear();

  const events: ParsedEvent[] = [];
  const seen = new Set<string>();

  for (const item of rows) {
    const rawName = (item.name ?? "").replace(/\s+/g, " ").trim();
    if (!rawName) continue;
    if (item.round === 0 || NON_RACE_RE.test(fold(rawName))) continue;

    const month = resolveMonth(item);
    if (!month) continue;

    const endAttr = typeof item.endDate === "string" ? validIsoDate(item.endDate.slice(0, 10)) : null;
    const year = endAttr ? Number(endAttr.slice(0, 4)) : fallbackYear;

    const daysRaw = (item.days ?? "").replace(/\s+/g, "").trim();
    const dayMatch = daysRaw.match(/^(\d{1,2})(?:[-–](\d{1,2}))?$/);
    let startDate: string | null = null;
    let endDate: string | undefined;

    if (dayMatch) {
      startDate = validIsoDate(dmy(dayMatch[1]!, month, String(year)));
      if (dayMatch[2]) {
        const parsedEnd = validIsoDate(dmy(dayMatch[2]!, month, String(year)));
        if (parsedEnd) endDate = parsedEnd;
      }
    } else if (endAttr) {
      startDate = endAttr;
    }

    if (!startDate) continue;
    if (endAttr && (!endDate || endAttr >= startDate)) {
      endDate = endAttr;
    }
    if (endDate && endDate <= startDate) endDate = undefined;

    const placeText = extractPlace(rawName);
    const roundTag = typeof item.round === "number" && item.round > 0 ? `r${item.round}-` : "";
    const externalId = `lsd-${startDate}-${roundTag}${slugifyPlace(placeText)}`;
    const linkUrl = resolveUrl(item.link, SERIES_WEBSITE);

    pushOnce(events, seen, {
      externalId,
      name: `${SERIES_NAME} — ${rawName}`,
      startDate,
      ...(endDate ? { endDate } : {}),
      placeText,
      countryHint: "PL",
      discipline: ["dh"],
      audience: "mixed",
      seriesName: SERIES_NAME,
      seriesSlug: SERIES_SLUG,
      seriesWebsite: SERIES_WEBSITE,
      sourceUrl: url.split("?")[0]!,
      websiteUrl: SERIES_WEBSITE,
      registrationUrl: linkUrl ?? `${SERIES_WEBSITE}zapisy`,
      confidence: 0.92,
      evidence: {
        quote: `Round ${item.round ?? "?"}: ${rawName} (${daysRaw} ${item.monthPl ?? item.monthEn ?? month} ${year})`,
        sourceUrl: API_URL,
        method: "lsd_strapi_api",
        version: "1",
      },
    });
  }

  return events;
}

/**
 * Extract Local Series of Downhill rounds for `localseriesofdownhill.com`.
 *
 * The site is a Next.js client app whose calendar is served by Strapi at
 * `/api/calendar-events`. Only `/` and `/zapisy` emit events so other
 * marketing subpages never re-ingest the same calendar.
 */
export async function parseLocalSeriesOfDownhill(
  url: string,
  html: string,
): Promise<ParsedEvent[]> {
  let pathname = "/";
  try {
    pathname = new URL(url).pathname.replace(/\/$/, "") || "/";
  } catch {
    return [];
  }
  if (pathname !== "/" && pathname !== "/zapisy") return [];

  const yearHint = extractYearHintFromHtml(html);
  const res = await fetchText(API_URL, { timeoutMs: 12_000 }).catch(() => null);
  if (!res?.ok || !res.text) return [];
  return parseLocalSeriesOfDownhillApi(url, res.text, yearHint);
}
