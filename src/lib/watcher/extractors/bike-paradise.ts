import * as cheerio from "cheerio";
import type { Discipline, ParsedCategory, ParsedEvent } from "@/lib/domain";
import { normalizeName } from "@/lib/domain";
import { dmy, pushOnce } from "@/lib/watcher/extractors/parse-helpers";

const SERIES_NAME = "Bike Paradise";
const SERIES_SLUG = "bike-paradise";
const SERIES_WEBSITE = "https://bike-paradise.cz/";

function resolveUrl(href: unknown, base: string): string | undefined {
  if (typeof href !== "string" || !href.trim()) return undefined;
  try {
    const u = new URL(href.trim(), base);
    return /^https?:$/.test(u.protocol) ? u.toString() : undefined;
  } catch {
    return undefined;
  }
}

function validIsoDate(day: string, month: string, year: string): string | null {
  const iso = dmy(day, month, year);
  const check = new Date(`${iso}T12:00:00Z`);
  return Number.isFinite(check.getTime()) && check.toISOString().slice(0, 10) === iso ? iso : null;
}

function formatRaceTitle(raw: string): string {
  const clean = raw.replace(/\s+/g, " ").trim();
  if (/^V\d+$/i.test(clean)) return clean.toUpperCase();
  return clean
    .toLowerCase()
    .split(" ")
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

function normalizeVenue(raw: string): string {
  let v = raw.replace(/\s+/g, " ").trim();
  // Collapse "Máchalův mlýn – Máchalův mlýn" to "Máchalův mlýn"
  const pair = v.match(/^(.+?)\s*[–—-]\s*\1$/i);
  if (pair) v = pair[1]!.trim();
  if (/^(?:Máchalův|Buškovský)\s+mlýn$/i.test(v)) {
    return `${v}, Český ráj`;
  }
  return v || "Český ráj";
}

function extractPanelLines($: cheerio.CheerioAPI): string[] {
  const heading = $("h1, h2, h3, h4")
    .filter((_, el) => /INFORMA[ČC]N[ÍI]\s+PANEL\s+PRO\s+Z[ÁA]VODY/i.test($(el).text()))
    .first();
  if (!heading.length) return [];

  const paragraphs = heading.nextAll("p");
  const rawLines: string[] = [];
  paragraphs.each((_, p) => {
    const html = $(p).html() ?? "";
    const withBreaks = html
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;|\u00a0/gi, " ");
    for (const line of withBreaks.split(/\r?\n/)) {
      const cleaned = line.replace(/\s+/g, " ").trim();
      if (cleaned) rawLines.push(cleaned);
    }
    // Stop once we hit the rules/fees footer inside the same panel
    if (/Startovn[ée]\s*,?\s*informace/i.test($(p).text())) {
      return false;
    }
    return undefined;
  });

  // Join orphan "(Venue)" lines onto the preceding race line
  const merged: string[] = [];
  for (const line of rawLines) {
    if (/^\([^)]+\)$/.test(line) && merged.length > 0) {
      merged[merged.length - 1] = `${merged[merged.length - 1]} ${line}`;
    } else {
      merged.push(line);
    }
  }
  return merged;
}

function extractConfirmedRouteStats(
  $: cheerio.CheerioAPI,
  year: string,
): Record<string, { distanceKm?: number; elevationM?: number }> {
  const stats: Record<string, { distanceKm?: number; elevationM?: number }> = {};

  $("h2, h3").each((_, el) => {
    const heading = $(el).text().replace(/\s+/g, " ").trim().toUpperCase();
    const body = $(el).next("p").text().replace(/\s+/g, " ").trim();
    if (!body) return;

    // Only accept stats from paragraphs explicitly matching the target year (never carry 2026 forward)
    if (heading.includes("TROJMEZÍ") && body.includes(year)) {
      const dist = body.match(/(\d{2,4})\s*kilometr/i)?.[1];
      const elev = body.match(/(\d{3,5})\s*v[ýy][šs]kov/i)?.[1];
      if (dist || elev) {
        stats.trojmezi = {
          ...(dist ? { distanceKm: Number(dist) } : {}),
          ...(elev ? { elevationM: Number(elev) } : {}),
        };
      }
    }
    if (/^V4\b/.test(heading) && !/\b202[0-6]\b/.test(body)) {
      const dist = body.match(/(\d{3,4})\s*km/i)?.[1];
      const elev = body.match(/(\d{3,5})\s*m\s+v[ýy][šs]kov/i)?.[1];
      if (dist || elev) {
        stats.v4 = {
          ...(dist ? { distanceKm: Number(dist) } : {}),
          ...(elev ? { elevationM: Number(elev) } : {}),
        };
      }
    }
  });

  return stats;
}

/**
 * Parse the Bike Paradise ultra-marathon calendar from `bike-paradise.cz/`.
 *
 * Reads the `INFORMAČNÍ PANEL PRO ZÁVODY <YEAR>` block and merges same-day /
 * same-venue sub-distances (e.g. `PŮL PARADISE` alongside `BIKE PARADISE`)
 * into a single event with categories.
 */
export function parseBikeParadise(url: string, html: string): ParsedEvent[] {
  const $ = cheerio.load(html);
  const lines = extractPanelLines($);
  if (lines.length === 0) return [];

  const regHref = $("a[href]")
    .filter((_, a) => /registrace/i.test($(a).text()))
    .first()
    .attr("href");
  const registrationUrl = resolveUrl(regHref, url);

  const panelText = $("h2")
    .filter((_, el) => /INFORMA[ČC]N[ÍI]\s+PANEL/i.test($(el).text()))
    .first()
    .text();
  const panelYear = panelText.match(/\b(20\d{2})\b/)?.[1] ?? "2027";
  const routeStats = extractConfirmedRouteStats($, panelYear);

  type RawEntry = {
    startDate: string;
    title: string;
    venue: string;
    registrationClosesAt?: string;
    line: string;
  };

  const parsedEntries: RawEntry[] = [];
  for (const line of lines) {
    const dm = line.match(/^(\d{1,2})\.(\d{1,2})\.(20\d{2})\s+(.+)$/);
    if (!dm) continue;
    const startDate = validIsoDate(dm[1]!, dm[2]!, dm[3]!);
    if (!startDate) continue;

    let rest = dm[4]!.trim();
    let venue = "Český ráj";
    const venueMatch = rest.match(/\(([^)]+)\)\s*$/);
    if (venueMatch) {
      venue = normalizeVenue(venueMatch[1]!);
      rest = rest.slice(0, venueMatch.index).trim();
    }

    // Registration deadline only when it is an actual close date (not a tiered price "do X ... Od Y")
    let registrationClosesAt: string | undefined;
    if (!/\bOd\s+\d{1,2}\.\d{1,2}\.(20\d{2})\b/i.test(rest)) {
      const closeMatch = rest.match(/\bdo\s+(\d{1,2})\.(\d{1,2})\.(20\d{2})\b/i);
      if (closeMatch) {
        registrationClosesAt = validIsoDate(closeMatch[1]!, closeMatch[2]!, closeMatch[3]!) ?? undefined;
      }
    }

    const namePart = rest
      .replace(/\s*[–—-]\s*(?:do|od|\d[\d\s.,]*,-).*$/i, "")
      .replace(/\s+\bdo\s+\d{1,2}\.\d{1,2}\.(20\d{2}).*$/i, "")
      .trim();
    if (!namePart) continue;

    parsedEntries.push({
      startDate,
      title: formatRaceTitle(namePart),
      venue,
      registrationClosesAt,
      line,
    });
  }

  // Group same-day + same-venue sub-distances (e.g. Půl Paradise with Bike Paradise)
  const grouped = new Map<string, { primary: RawEntry; extras: RawEntry[] }>();
  for (const entry of parsedEntries) {
    const key = `${entry.startDate}|${normalizeName(entry.venue)}`;
    const existing = grouped.get(key);
    if (!existing) {
      grouped.set(key, { primary: entry, extras: [] });
    } else if (/^P[ůu]l\s+/i.test(entry.title) && !/^P[ůu]l\s+/i.test(existing.primary.title)) {
      existing.extras.push(entry);
    } else if (/^P[ůu]l\s+/i.test(existing.primary.title) && !/^P[ůu]l\s+/i.test(entry.title)) {
      existing.extras.push(existing.primary);
      existing.primary = entry;
    } else {
      const altKey = `${key}|${normalizeName(entry.title)}`;
      grouped.set(altKey, { primary: entry, extras: [] });
    }
  }

  const events: ParsedEvent[] = [];
  const seen = new Set<string>();

  for (const { primary, extras } of grouped.values()) {
    const normTitle = normalizeName(primary.title);
    const isV4 = /^v4$/i.test(normTitle);
    const discipline: Discipline[] = isV4 ? ["gravel", "xcm"] : ["xcm", "gravel"];

    const categories: ParsedCategory[] = [];
    const stats = routeStats[normTitle];
    if (stats) {
      categories.push({
        name: primary.title,
        ...stats,
      });
    } else if (extras.length > 0) {
      categories.push({ name: primary.title });
    }
    for (const ex of extras) {
      categories.push({ name: ex.title });
    }

    const externalId = `bike-paradise-${primary.startDate}-${normTitle.replace(/\s+/g, "-")}`;
    pushOnce(events, seen, {
      externalId,
      name: primary.title,
      startDate: primary.startDate,
      placeText: primary.venue,
      countryHint: "CZ",
      discipline,
      audience: "mixed",
      ...(categories.length > 0 ? { categories } : {}),
      ...(primary.registrationClosesAt ? { registrationClosesAt: primary.registrationClosesAt } : {}),
      seriesName: SERIES_NAME,
      seriesSlug: SERIES_SLUG,
      seriesWebsite: SERIES_WEBSITE,
      sourceUrl: url.split("?")[0]!,
      websiteUrl: SERIES_WEBSITE,
      ...(registrationUrl ? { registrationUrl } : {}),
      confidence: 0.9,
      evidence: {
        quote: primary.line,
        sourceUrl: url,
        method: "bike_paradise_panel",
        version: "1",
      },
    });
  }

  return events;
}
