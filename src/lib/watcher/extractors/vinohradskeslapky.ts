import * as cheerio from "cheerio";
import type { ParsedEvent } from "@/lib/domain";
import { dmy } from "@/lib/watcher/extractors/parse-helpers";
import { fetchText } from "@/lib/watcher/http";

const OFFICIAL_WEBSITE = "https://doksy.vinohradskeslapky.com/";

const SKIP_PATH_RE = /^\/(?:vysledky|historie|trasa)\.php$/i;

function validIso(day: string, month: string, year: string): string | null {
  const iso = dmy(day, month, year);
  const check = new Date(`${iso}T12:00:00Z`);
  return Number.isFinite(check.getTime()) && check.toISOString().slice(0, 10) === iso ? iso : null;
}

function cleanRaceTitle(raw: string): string {
  const cleaned = raw
    .replace(/\s*::\s*Úvod\s*$/i, "")
    .replace(/^Legendární\s+/i, "")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || "Praha - Doksy";
}

function extractAnnouncedDate(text: string, minYear: number): string | null {
  const matches = [...text.matchAll(/(\d{1,2})\.\s*(\d{1,2})\.\s*(20\d{2})/g)];
  for (const m of matches) {
    const year = Number(m[3]);
    if (year < minYear) continue;
    const iso = validIso(m[1]!, m[2]!, m[3]!);
    if (iso) return iso;
  }
  return null;
}

/**
 * Synchronous parser for `doksy.vinohradskeslapky.com` homepage / announcement.
 * Filters to `year >= minYear` (default 2027) so completed 2026 recaps and
 * 2026 deadlines are never emitted as active events.
 */
export function parseVinohradskeSlapkyPage(
  url: string,
  html: string,
  minYear = 2027,
  confirmedStartVenue?: string,
): ParsedEvent[] {
  let pathname = "/";
  try {
    pathname = new URL(url).pathname.replace(/\/$/, "") || "/";
  } catch {
    return [];
  }
  if (SKIP_PATH_RE.test(pathname)) return [];

  const $ = cheerio.load(html);
  const bodySection = $("section.u-section-1").length
    ? $("section.u-section-1").first()
    : $("main").length
      ? $("main").first()
      : $("body");
  const text = bodySection.text().replace(/\s+/g, " ").trim();
  if (!text) return [];

  const startDate = extractAnnouncedDate(text, minYear);
  if (!startDate) return [];

  const heading =
    $("section.u-section-1 h3").first().text().trim() ||
    $("h1").first().text().trim() ||
    $("title").first().text().trim();
  const name = cleanRaceTitle(heading);
  const placeText = confirmedStartVenue || (/všetat/i.test(text) ? "Všetaty" : "Doksy");

  return [
    {
      externalId: `praha-doksy-${startDate}`,
      name,
      startDate,
      placeText,
      countryHint: "CZ",
      discipline: ["road_race"],
      audience: "mixed",
      sourceUrl: url,
      websiteUrl: OFFICIAL_WEBSITE,
      confidence: confirmedStartVenue ? 0.92 : 0.88,
      evidence: {
        quote: text.slice(0, 220),
        sourceUrl: url,
        method: "vinohradskeslapky_home",
        version: "1",
      },
    },
  ];
}

/**
 * Extract Praha - Doksy upcoming edition from `doksy.vinohradskeslapky.com`.
 * Checks `propozice.php` only to confirm the established start venue (`Všetaty`)
 * without copying past-year deadlines, fees, or regulations links.
 */
export async function parseVinohradskeSlapky(
  url: string,
  html: string,
  minYear = 2027,
): Promise<ParsedEvent[]> {
  let pathname = "/";
  try {
    pathname = new URL(url).pathname.replace(/\/$/, "") || "/";
  } catch {
    return [];
  }
  if (SKIP_PATH_RE.test(pathname)) return [];
  if (pathname !== "/" && pathname !== "/index.php") return [];

  let confirmedVenue: string | undefined;
  if (!/všetat/i.test(html)) {
    const propUrl = new URL("propozice.php", OFFICIAL_WEBSITE).toString();
    const res = await fetchText(propUrl, { timeoutMs: 10_000 }).catch(() => null);
    if (res?.ok && res.text) {
      const propText = cheerio.load(res.text)("body").text().replace(/\s+/g, " ");
      if (/start\s+ve\s+všetatech/i.test(propText)) {
        confirmedVenue = "Všetaty";
      }
    }
  }

  return parseVinohradskeSlapkyPage(url, html, minYear, confirmedVenue);
}
