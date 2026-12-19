import * as cheerio from "cheerio";
import { PUBLIC_MAP_CODES } from "@/lib/coverage";
import { UCI_DIRECTORY_COUNTRIES } from "@/lib/catalog/uci-directory";
import type { PracticalDetails } from "@/lib/practical-details";

/**
 * UCI Gravel World Series (ucigravelworldseries.com): official calendar and per-race
 * detail pages. The calendar lists every qualifier in `.glz-event` cards; each detail
 * page provides structured Date, Distances, City, Country, official organiser Website,
 * Contact e-mail, race logo, hero photograph, and course/profile description.
 */
export const UCI_GRAVEL_CALENDAR_URL = "https://ucigravelworldseries.com/en/calendar/";
export const UCI_GRAVEL_REGULATIONS_URL = "https://ucigravelworldseries.com/en/regulations/";
export const UCI_GRAVEL_SERIES_SLUG = "uci-gravel-world-series";
export const UCI_GRAVEL_SERIES_NAME = "UCI Gravel World Series";

const TRACKED_ISO = new Set<string>(PUBLIC_MAP_CODES);

const MONTHS: Record<string, string> = {
  jan: "01", january: "01",
  feb: "02", february: "02",
  mar: "03", march: "03",
  apr: "04", april: "04",
  may: "05",
  jun: "06", june: "06",
  jul: "07", july: "07",
  aug: "08", august: "08",
  sep: "09", sept: "09", september: "09",
  oct: "10", october: "10",
  nov: "11", november: "11",
  dec: "12", december: "12",
};

const COUNTRY_NAME_TO_ISO: Record<string, string> = {
  czechia: "CZ", "czech republic": "CZ",
  slovakia: "SK",
  austria: "AT",
  germany: "DE",
  poland: "PL",
  switzerland: "CH",
  italy: "IT",
};

export type UciGravelCalendarEntry = {
  name: string;
  city: string;
  uciCountry: string | null;
  countryCode: string | null;
  startDate: string;
  endDate: string;
  rawDate: string;
  detailUrl: string;
};

export type UciGravelRoute = {
  name: string;
  distanceKm: number;
  elevationM?: number;
  surface: string;
  mapUrl?: string;
  sourceQuote: string;
};

export type UciGravelDetail = {
  detailUrl: string;
  name: string;
  startDate: string | null;
  endDate: string | null;
  distancesText: string | null;
  city: string | null;
  country: string | null;
  countryCode: string | null;
  websiteUrl: string | null;
  contactEmail: string | null;
  heroImageUrl: string | null;
  logoUrl: string | null;
  courseMapImages: string[];
  routes: UciGravelRoute[];
  summaryQuote: string;
};

/** Parse "Saturday 15 May 2027", "Sunday 18.04.2027", or "15-16 May 2027" into ISO dates. */
export function parseUciGravelDate(raw: string): { startDate: string; endDate: string } | null {
  const clean = raw.replace(/\s+/g, " ").trim();
  const dmy = clean.match(/(\d{1,2})\.(\d{1,2})\.(\d{4})/);
  if (dmy) {
    const iso = `${dmy[3]}-${dmy[2]!.padStart(2, "0")}-${dmy[1]!.padStart(2, "0")}`;
    return { startDate: iso, endDate: iso };
  }
  const range = clean.match(/(\d{1,2})\s*[-–]\s*(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/);
  if (range) {
    const month = MONTHS[range[3]!.toLowerCase()];
    if (!month) return null;
    return {
      startDate: `${range[4]}-${month}-${range[1]!.padStart(2, "0")}`,
      endDate: `${range[4]}-${month}-${range[2]!.padStart(2, "0")}`,
    };
  }
  const single = clean.match(/(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/);
  if (single) {
    const month = MONTHS[single[2]!.toLowerCase()];
    if (!month) return null;
    const iso = `${single[3]}-${month}-${single[1]!.padStart(2, "0")}`;
    return { startDate: iso, endDate: iso };
  }
  return null;
}

export function resolveTrackedCountry(uciCode?: string | null, isoHint?: string | null, countryName?: string | null): string | null {
  if (uciCode) {
    const mapped = UCI_DIRECTORY_COUNTRIES[uciCode.trim().toUpperCase()];
    if (mapped && TRACKED_ISO.has(mapped)) return mapped;
  }
  if (isoHint) {
    const up = isoHint.trim().toUpperCase();
    if (TRACKED_ISO.has(up)) return up;
  }
  if (countryName) {
    const mapped = COUNTRY_NAME_TO_ISO[countryName.trim().toLowerCase()];
    if (mapped && TRACKED_ISO.has(mapped)) return mapped;
  }
  return null;
}

export function parseUciGravelCalendar(html: string, opts?: { trackedOnly?: boolean }): UciGravelCalendarEntry[] {
  const $ = cheerio.load(html);
  const trackedOnly = opts?.trackedOnly ?? true;
  const entries: UciGravelCalendarEntry[] = [];
  const seen = new Set<string>();

  $(".glz-event").each((_, el) => {
    const card = $(el);
    const href = card.find("a[href]").first().attr("href")?.trim();
    if (!href) return;
    let detailUrl: string;
    try {
      detailUrl = new URL(href, UCI_GRAVEL_CALENDAR_URL).toString();
    } catch {
      return;
    }
    if (seen.has(detailUrl)) return;

    const uciCountry = card.find(".event-country span").first().text().trim().toUpperCase() || null;
    const flagSrc = card.find(".event-country img").first().attr("src") ?? "";
    const flagIso = flagSrc.match(/countries\/([a-z]{2})\.png/i)?.[1]?.toUpperCase() ?? null;
    const countryCode = resolveTrackedCountry(uciCountry, flagIso);
    if (trackedOnly && !countryCode) return;

    const name = card.find(".event-name h5").first().text().replace(/\s+/g, " ").trim();
    const city = card.find(".event-name .event-city").first().text().replace(/\s+/g, " ").trim();
    const rawDate = card.find(".event-date").first().text().replace(/\s+/g, " ").trim();
    const parsedDate = parseUciGravelDate(rawDate);
    if (!name || !parsedDate) return;

    seen.add(detailUrl);
    entries.push({
      name,
      city,
      uciCountry,
      countryCode: countryCode ?? flagIso,
      startDate: parsedDate.startDate,
      endDate: parsedDate.endDate,
      rawDate,
      detailUrl,
    });
  });

  return entries;
}

function normalizeUrl(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const u = new URL(trimmed);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return u.toString();
  } catch {
    return null;
  }
}

function isSponsorOrChromeImage(src: string): boolean {
  return /panaracer|shimano|santini|uci-gravel-world-series-logo|countries\/[a-z]{2}\.png|cropped-favicon|gravatar|emoji/i.test(src);
}

function isMapOrProfileImage(src: string): boolean {
  return /(?:map|elevation|profile|course|\d+km[-_])/i.test(src);
}

/** Extract routes anchored on the official Distances metadata, enriched with Course/Profile elevation. */
function parseRoutesFromDetail(
  distancesText: string | null,
  courseText: string,
  mapImages: string[],
): UciGravelRoute[] {
  const routes: UciGravelRoute[] = [];
  const headerNums = distancesText
    ? [...new Set([...distancesText.matchAll(/(\d{2,3}(?:[.,]\d)?)/g)].map((m) => Number(m[1]!.replace(",", "."))))]
        .filter((n) => n >= 20 && n <= 350)
        .sort((a, b) => b - a)
    : [];

  const findElevationNear = (km: number): { elevationM?: number; label?: string; quote?: string } => {
    const escaped = String(km).replace(".", "[.,]");
    const re = new RegExp(`(.{0,30})\\b${escaped}\\s*km\\b([^\\n]{0,180})`, "i");
    const m = courseText.match(re);
    if (!m) return {};
    const prefix = m[1] ?? "";
    const after = m[2] ?? "";
    const snippet = `${km} km${after}`.replace(/\s+/g, " ").trim();
    const elevMatch = after.match(/\b(\d{1,2}[.,]\d{3}|\d{3,4})\s*m(?:etres?|eters?)?\b/i);
    const elev = elevMatch ? Math.round(Number(elevMatch[1]!.replace(/[.,](?=\d{3}\b)/g, ""))) : undefined;
    const near = `${prefix} ${after.slice(0, 35)}`;
    const label = /gran\s*fondo/i.test(near)
      ? `Granfondo (${km} km)`
      : /medio\s*fondo/i.test(near)
        ? `Mediofondo (${km} km)`
        : undefined;
    return {
      ...(elev && elev > 100 && elev < 10000 ? { elevationM: elev } : {}),
      ...(label ? { label } : {}),
      quote: snippet.slice(0, 200),
    };
  };

  for (const km of headerNums) {
    const info = findElevationNear(km);
    const matchingMap =
      mapImages.find((u) => new RegExp(`${Math.round(km)}km`, "i").test(u)) ??
      mapImages.find((u) => new RegExp(`${Math.round(km) + 1}km`, "i").test(u)) ??
      mapImages[0];
    routes.push({
      name: info.label ?? `${km} km`,
      distanceKm: km,
      ...(info.elevationM !== undefined ? { elevationM: info.elevationM } : {}),
      surface: "gravel",
      ...(matchingMap ? { mapUrl: matchingMap } : {}),
      sourceQuote: info.quote ?? `Distances: ${distancesText}`.slice(0, 200),
    });
  }

  return routes.slice(0, 6);
}

export function parseUciGravelDetail(html: string, detailUrl: string): UciGravelDetail {
  const $ = cheerio.load(html);
  const root = $("main").first().length ? $("main").first() : $("body");

  const name = root.find("h1").first().text().replace(/\s+/g, " ").trim();
  const heroImageUrl = normalizeUrl($('meta[property="og:image"]').attr("content"));

  // Extract .event-stat (h6 + span) pairs: Date, Distances, City, Country
  const fields: Record<string, string> = {};
  root.find(".event-stat, h6").each((_, el) => {
    const node = $(el);
    const h6 = node.is("h6") ? node : node.find("h6").first();
    if (!h6.length) return;
    const label = h6.text().replace(/\s+/g, " ").trim().toLowerCase();
    const val = (h6.next("span").text() || h6.next().text()).replace(/\s+/g, " ").trim();
    if (val && val.toLowerCase() !== label && !fields[label]) fields[label] = val;
  });

  const parsedDate = fields.date ? parseUciGravelDate(fields.date) : null;
  const distancesText = fields.distances ?? null;
  const city = fields.city ?? null;
  const country = fields.country ?? null;
  const countryCode = resolveTrackedCountry(null, null, country);

  let websiteUrl: string | null = null;
  let contactEmail: string | null = null;
  root.find("a[href]").each((_, el) => {
    const href = $(el).attr("href")?.trim() ?? "";
    const text = $(el).text().replace(/\s+/g, " ").trim();
    if (!contactEmail && /^mailto:/i.test(href)) {
      const email = href.replace(/^mailto:/i, "").split("?")[0]?.trim();
      if (email && email.includes("@")) contactEmail = email;
    }
    if (!websiteUrl && /^website$/i.test(text)) {
      const url = normalizeUrl(href);
      if (url && !url.includes("ucigravelworldseries.com")) websiteUrl = url;
    }
  });

  const contentImages: string[] = [];
  root.find("img").each((_, el) => {
    const src = normalizeUrl($(el).attr("src") || $(el).attr("data-src"));
    if (!src || isSponsorOrChromeImage(src)) return;
    if (!contentImages.includes(src)) contentImages.push(src);
  });

  // First non-hero content image is the race logo on the UCI Gravel template.
  const logoUrl = contentImages.find((u) => u !== heroImageUrl && !isMapOrProfileImage(u)) ?? null;
  const courseMapImages = contentImages.filter((u) => u !== heroImageUrl && u !== logoUrl && isMapOrProfileImage(u));

  // Course + Profile section text for route extraction
  const courseParts: string[] = [];
  root.find("p, li, h2, h3").each((_, el) => {
    const t = $(el).text().replace(/\s+/g, " ").trim();
    if (t) courseParts.push(t);
  });
  const courseText = courseParts.join(" ");
  const routes = parseRoutesFromDetail(distancesText, courseText, courseMapImages);

  const summaryParts = [
    name,
    fields.date ? `Date: ${fields.date}` : null,
    distancesText ? `Distances: ${distancesText}` : null,
    city ? `City: ${city}` : null,
    country ? `Country: ${country}` : null,
    websiteUrl ? `Website: ${websiteUrl}` : null,
    contactEmail ? `Contact: ${contactEmail}` : null,
  ].filter(Boolean);

  return {
    detailUrl,
    name,
    startDate: parsedDate?.startDate ?? null,
    endDate: parsedDate?.endDate ?? null,
    distancesText,
    city,
    country,
    countryCode,
    websiteUrl,
    contactEmail,
    heroImageUrl,
    logoUrl,
    courseMapImages,
    routes,
    summaryQuote: summaryParts.join(" · ").slice(0, 1000),
  };
}

export function buildUciGravelPracticalDetails(
  detail: UciGravelDetail,
  editionYear: number,
  checkedAt = new Date().toISOString(),
): PracticalDetails {
  const out: PracticalDetails = {};
  if (detail.websiteUrl || detail.contactEmail) {
    let hostName = detail.name;
    if (detail.websiteUrl) {
      try {
        hostName = new URL(detail.websiteUrl).hostname.replace(/^www\./, "");
      } catch {
        // keep race name
      }
    }
    out.organizer = {
      value: {
        name: hostName,
        ...(detail.websiteUrl ? { url: detail.websiteUrl } : {}),
        ...(detail.contactEmail ? { email: detail.contactEmail } : {}),
      },
      sourceUrl: detail.detailUrl,
      quote: detail.summaryQuote,
      checkedAt,
      editionYear,
      status: "current",
      method: "uci_gravel_world_series",
    };
  }
  if (detail.routes.length) {
    out.routes = {
      value: detail.routes.map((r) => ({
        name: r.name,
        distanceKm: r.distanceKm,
        ...(r.elevationM !== undefined ? { elevationM: r.elevationM } : {}),
        surface: r.surface,
        ...(r.mapUrl ? { mapUrl: r.mapUrl } : {}),
        sourceQuote: r.sourceQuote,
        sourceUrl: detail.detailUrl,
        checkedAt,
      })),
      sourceUrl: detail.detailUrl,
      quote: detail.routes.map((r) => r.sourceQuote).join(" | ").slice(0, 1000),
      checkedAt,
      editionYear,
      status: "current",
      method: "uci_gravel_world_series",
    };
  }
  return out;
}
