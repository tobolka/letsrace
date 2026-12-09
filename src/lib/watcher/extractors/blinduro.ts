import * as cheerio from "cheerio";
import type { Discipline, ParsedEvent } from "@/lib/domain";
import { normalizeName } from "@/lib/domain";
import { dmy, fold, pushOnce } from "@/lib/watcher/extractors/parse-helpers";
import { fetchText } from "@/lib/watcher/http";

const SERIES_NAME = "Blinduro";
const SERIES_SLUG = "blinduro";
const SERIES_WEBSITE = "https://www.blinduro.com/";

const SKIP_PATH_RE =
  /^\/(?:eshop|registrace|login|kosik|obchodni-podminky|kontakt|kontakty|galerie|o-akci|gravel-blinduro|triko-[^/]+|ksiltovka-[^/]+|cepice-[^/]+)\/?$/i;

function resolveUrl(href: unknown, base: string): string | undefined {
  if (typeof href !== "string" || !href.trim()) return undefined;
  try {
    const u = new URL(href.trim(), base);
    return /^https?:$/.test(u.protocol) ? u.toString() : undefined;
  } catch {
    return undefined;
  }
}

function validIso(year: string, month: string, day: string): string | null {
  const iso = dmy(day, month, year);
  const check = new Date(`${iso}T12:00:00Z`);
  return Number.isFinite(check.getTime()) && check.toISOString().slice(0, 10) === iso ? iso : null;
}

function parseDateRangeText(
  raw: string,
  fallbackYear?: string,
): { startDate: string; endDate?: string } | null {
  const clean = raw.replace(/\s+/g, " ").trim();

  // Cross-month range: "30.4. - 1.5.2027"
  const crossMonth = clean.match(
    /(\d{1,2})\.\s*(\d{1,2})\.\s*[-–]\s*(\d{1,2})\.\s*(\d{1,2})\.\s*(20\d{2})?/,
  );
  if (crossMonth) {
    const y = crossMonth[5] ?? fallbackYear;
    if (!y) return null;
    const startDate = validIso(y, crossMonth[2]!, crossMonth[1]!);
    const endDate = validIso(y, crossMonth[4]!, crossMonth[3]!);
    if (startDate && endDate) return { startDate, endDate };
  }

  // Same-month range: "8. - 9.05.2027" or "10-11.04."
  const sameMonth = clean.match(
    /(\d{1,2})\.?\s*[-–]\s*(\d{1,2})\.\s*(\d{1,2})\.\s*(20\d{2})?/,
  );
  if (sameMonth) {
    const y = sameMonth[4] ?? fallbackYear;
    if (!y) return null;
    const startDate = validIso(y, sameMonth[3]!, sameMonth[1]!);
    const endDate = validIso(y, sameMonth[3]!, sameMonth[2]!);
    if (startDate && endDate) {
      return startDate === endDate ? { startDate } : { startDate, endDate };
    }
  }

  // Single day: "27.02.2027" or "27.02."
  const single = clean.match(/(\d{1,2})\.\s*(\d{1,2})\.\s*(20\d{2})?/);
  if (single) {
    const y = single[3] ?? fallbackYear;
    if (!y) return null;
    const startDate = validIso(y, single[2]!, single[1]!);
    if (startDate) return { startDate };
  }

  return null;
}

function inferDiscipline(nameOrUrl: string): Discipline[] {
  return /gravel/i.test(fold(nameOrUrl)) ? ["gravel"] : ["enduro"];
}

function normalizePlace(raw: string): { placeText: string; isTba: boolean } {
  const cleaned = raw.replace(/\s+/g, " ").replace(/[;,.]+$/, "").trim();
  if (!cleaned || /^tba$/i.test(cleaned) || /upresn/i.test(fold(cleaned))) {
    return { placeText: "Czech Republic", isTba: true };
  }
  if (/^lipno\s*n\.\s*v\.?$/i.test(cleaned)) {
    return { placeText: "Lipno nad Vltavou", isTba: false };
  }
  return { placeText: cleaned, isTba: false };
}

function formatSeriesRaceName(raw: string): string {
  const clean = raw.replace(/\s+/g, " ").trim();
  if (clean === clean.toUpperCase()) {
    return clean
      .split(" ")
      .map((w) => {
        if (/^(ZIMA|FEST|PODZIM|POP-UP|X)$/i.test(w)) {
          return w.toUpperCase() === "X" ? "X" : w.toUpperCase();
        }
        return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
      })
      .join(" ");
  }
  return clean;
}

function linkMatchesYear(href: string, eventYear: number): boolean {
  const fullYearMatch = href.match(/\b(20\d{2})\b/);
  if (fullYearMatch && Number(fullYearMatch[1]) !== eventYear) return false;

  // Blinduro filenames & bit.ly slugs encode two-digit year + season letter, e.g. 26P, 27Z, 27L
  const shortCodeMatch = href.match(/(?:blinduro[-_])(\d{2})[a-z]/i);
  if (shortCodeMatch && Number(`20${shortCodeMatch[1]}`) !== eventYear) return false;

  return true;
}

function parseDetailPage(
  url: string,
  $: cheerio.CheerioAPI,
  minYear: number,
): ParsedEvent[] {
  const title = $("h1[itemprop='headline'], article header h1, h1")
    .first()
    .text()
    .replace(/\s+/g, " ")
    .trim();
  const body = $(".news-item-detail .text").first();
  if (!title || !body.length) return [];

  // Convert <br> inside the body into newlines to inspect structured header lines
  const clone = body.clone();
  clone.find("br").replaceWith("\n");
  const lines = clone
    .find("p")
    .toArray()
    .flatMap((p) =>
      $(p)
        .text()
        .split(/\r?\n/)
        .map((s) => s.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim())
        .filter((s) => s && s !== "."),
    );

  let parsedDate: { startDate: string; endDate?: string } | null = null;
  let dateLineIdx = -1;
  for (let i = 0; i < Math.min(lines.length, 6); i++) {
    const candidate = parseDateRangeText(lines[i]!);
    if (candidate) {
      parsedDate = candidate;
      dateLineIdx = i;
      break;
    }
  }
  if (!parsedDate) return [];

  const eventYear = Number(parsedDate.startDate.slice(0, 4));
  if (eventYear < minYear) return [];

  const rawPlace = lines[dateLineIdx + 1] ?? "";
  const { placeText, isTba } = normalizePlace(rawPlace);

  const descLines = lines
    .slice(dateLineIdx + 2)
    .filter((l) => !/^(?:registrace|propozice|galerie|registration|regulations|gallery)$/i.test(l));
  const description = descLines.join(" ").slice(0, 1200).trim() || undefined;

  let registrationUrl: string | undefined;
  let regulationsUrl: string | undefined;
  body.find("a[href]").each((_, a) => {
    const abs = resolveUrl($(a).attr("href"), url);
    if (!abs) return;
    if (!linkMatchesYear(abs, eventYear)) return;
    if (
      !registrationUrl &&
      (/registrace\.sportsoft\.cz/i.test(abs) || /signup|registr/i.test(abs))
    ) {
      registrationUrl = abs;
    }
    if (!regulationsUrl && /\.pdf$/i.test(abs) && /propozic/i.test(abs)) {
      regulationsUrl = abs;
    }
  });

  const externalId = `blinduro-${parsedDate.startDate}-${normalizeName(title)}`;
  return [
    {
      externalId,
      name: title,
      startDate: parsedDate.startDate,
      ...(parsedDate.endDate && parsedDate.endDate !== parsedDate.startDate
        ? { endDate: parsedDate.endDate }
        : {}),
      placeText,
      countryHint: "CZ",
      discipline: inferDiscipline(`${title} ${url}`),
      audience: "mixed",
      ...(description ? { description } : {}),
      seriesName: SERIES_NAME,
      seriesSlug: SERIES_SLUG,
      seriesWebsite: SERIES_WEBSITE,
      sourceUrl: url,
      websiteUrl: url,
      ...(registrationUrl ? { registrationUrl } : {}),
      ...(regulationsUrl ? { regulationsUrl } : {}),
      confidence: isTba ? 0.78 : 0.94,
      evidence: {
        quote: lines.slice(0, 4).join(" | ").slice(0, 220),
        sourceUrl: url,
        method: "blinduro_detail",
        version: "1",
      },
    },
  ];
}

function parseSeasonNewsArticle(
  url: string,
  $: cheerio.CheerioAPI,
  minYear: number,
): ParsedEvent[] {
  const heading = $("h1[itemprop='headline'], h1, title").first().text().replace(/\s+/g, " ").trim();
  const seasonYear =
    heading.match(/\b(20\d{2})\b/)?.[1] ?? url.match(/terminy-pro-rok-(20\d{2})/i)?.[1];
  if (!seasonYear || Number(seasonYear) < minYear) return [];

  const events: ParsedEvent[] = [];
  const seen = new Set<string>();

  $(".news-item-detail .text div, .news-item-detail .text p, .news-item-detail .text li").each(
    (_, el) => {
      // Only inspect leaf-ish lines so container divs don't concatenate multiple rows
      if ($(el).children("div, p, li").length > 0) return;
      const line = $(el).text().replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
      if (!line) return;

      const m = line.match(
        /^(\d{1,2}\.?(?:\s*[-–]\s*\d{1,2}\.)?\s*\d{1,2}\.\s*(?:20\d{2})?)\s+([^;]+?)\s*;\s*(.+)$/,
      );
      if (!m) return;

      const parsedDate = parseDateRangeText(m[1]!, seasonYear);
      if (!parsedDate) return;
      if (Number(parsedDate.startDate.slice(0, 4)) < minYear) return;

      const name = formatSeriesRaceName(m[2]!);
      const { placeText, isTba } = normalizePlace(m[3]!);
      const externalId = `blinduro-${parsedDate.startDate}-${normalizeName(name)}`;

      pushOnce(events, seen, {
        externalId,
        name,
        startDate: parsedDate.startDate,
        ...(parsedDate.endDate && parsedDate.endDate !== parsedDate.startDate
          ? { endDate: parsedDate.endDate }
          : {}),
        placeText,
        countryHint: "CZ",
        discipline: inferDiscipline(name),
        audience: "mixed",
        seriesName: SERIES_NAME,
        seriesSlug: SERIES_SLUG,
        seriesWebsite: SERIES_WEBSITE,
        sourceUrl: url,
        websiteUrl: url,
        confidence: isTba ? 0.78 : 0.9,
        evidence: {
          quote: line,
          sourceUrl: url,
          method: "blinduro_season_news",
          version: "1",
        },
      });
    },
  );

  return events;
}

/**
 * Synchronous parser for a single Blinduro page (`/zavody/<slug>/` race page or
 * `/novinky/terminy-pro-rok-YYYY/` season schedule article).
 */
export function parseBlinduroPage(
  url: string,
  html: string,
  minYear = 2027,
): ParsedEvent[] {
  let pathname = "/";
  try {
    pathname = new URL(url).pathname.replace(/\/$/, "") || "/";
  } catch {
    return [];
  }
  if (SKIP_PATH_RE.test(pathname)) return [];

  const $ = cheerio.load(html);
  if (/^\/novinky\/terminy-pro-rok-/i.test(pathname) || /SAVE THE DATES/i.test(html)) {
    return parseSeasonNewsArticle(url, $, minYear);
  }
  if (/^\/zavody\/[^/]+$/i.test(pathname)) {
    return parseDetailPage(url, $, minYear);
  }
  return [];
}

function mergeEvents(baseList: ParsedEvent[], details: ParsedEvent[]): ParsedEvent[] {
  const byKey = new Map<string, ParsedEvent>();
  for (const ev of baseList) {
    byKey.set(`${ev.startDate}:${normalizeName(ev.name)}`, ev);
  }
  for (const det of details) {
    const key = `${det.startDate}:${normalizeName(det.name)}`;
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, det);
      continue;
    }
    byKey.set(key, {
      ...prev,
      ...det,
      // Prefer a specific village/town from the schedule article (e.g. "Albeř") over broad region ("Česká Kanada") if present, or detail place when schedule was TBA
      placeText:
        prev.placeText &&
        prev.placeText !== "Czech Republic" &&
        det.placeText === "Česká Kanada"
          ? prev.placeText
          : det.placeText !== "Czech Republic"
            ? det.placeText
            : prev.placeText,
      confidence: Math.max(prev.confidence, det.confidence),
    });
  }
  return [...byKey.values()];
}

/**
 * Extract Blinduro series events from `blinduro.com`.
 *
 * - On `/zavody/<slug>/` or `/novinky/terminy-pro-rok-*`, parses synchronously.
 * - On `/` or `/zavody/`, follows the season dates article and `/zavody/<slug>/`
 *   race pages linked on the page and merges registration, regulations, and venue info.
 */
export async function parseBlinduro(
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

  if (/^\/(?:zavody\/[^/]+|novinky\/terminy-pro-rok-[^/]+)$/i.test(pathname)) {
    return parseBlinduroPage(url, html, minYear);
  }
  if (pathname !== "/" && pathname !== "/zavody") return [];

  const $ = cheerio.load(html);
  const seasonLinks = new Set<string>();
  const raceLinks = new Set<string>();

  $("a[href]").each((_, a) => {
    const abs = resolveUrl($(a).attr("href"), url);
    if (!abs) return;
    try {
      const p = new URL(abs).pathname.replace(/\/$/, "");
      if (/^\/novinky\/terminy-pro-rok-20(2[7-9]|3\d)$/i.test(p)) {
        seasonLinks.add(abs);
      } else if (/^\/zavody\/[^/]+$/i.test(p)) {
        raceLinks.add(abs);
      }
    } catch {
      /* ignore */
    }
  });

  const [seasonPages, detailPages] = await Promise.all([
    Promise.all(
      [...seasonLinks].map(async (link) => {
        const res = await fetchText(link, { timeoutMs: 12_000 }).catch(() => null);
        return res?.ok && res.text ? parseBlinduroPage(link, res.text, minYear) : [];
      }),
    ),
    Promise.all(
      [...raceLinks].map(async (link) => {
        const res = await fetchText(link, { timeoutMs: 12_000 }).catch(() => null);
        return res?.ok && res.text ? parseBlinduroPage(link, res.text, minYear) : [];
      }),
    ),
  ]);

  return mergeEvents(seasonPages.flat(), detailPages.flat());
}
