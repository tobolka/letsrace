import * as cheerio from "cheerio";
import type { Discipline, ParsedEvent } from "@/lib/domain";
import { normalizeName } from "@/lib/domain";
import { dmy, fold, pushOnce } from "@/lib/watcher/extractors/parse-helpers";
import { fetchText } from "@/lib/watcher/http";

const SERIES_NAME = "Šumperský pohár MTB";
const SERIES_SLUG = "sumpersky-pohar-mtb";
const SERIES_WEBSITE = "https://www.spmtb.cz/";
const CALENDAR_UPCOMING_URL = "https://www.spmtb.cz/kalendar-zavodu/";
const CALENDAR_PAST_URL = "https://www.spmtb.cz/kalendar-zavodu/seznam/?eventDisplay=past";

const NON_RACE_RE = /\b(vyhlaseni|soustredeni|schuze|galavecer|vysledky|pozvanka)\b/i;

function resolveUrl(href: unknown, base: string): string | undefined {
  if (typeof href !== "string" || !href.trim()) return undefined;
  try {
    const u = new URL(href.trim(), base);
    return /^https?:$/.test(u.protocol) ? u.toString() : undefined;
  } catch {
    return undefined;
  }
}

function validIsoDate(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const m = raw.trim().match(/^(20\d{2})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const iso = `${m[1]}-${m[2]}-${m[3]}`;
  const check = new Date(`${iso}T12:00:00Z`);
  return Number.isFinite(check.getTime()) && check.toISOString().slice(0, 10) === iso ? iso : null;
}

function inferDiscipline(name: string): Discipline[] {
  const f = fold(name);
  if (/casovk/.test(f)) return ["mtb", "tt"];
  if (/maraton/.test(f)) return ["xcm"];
  return ["xco"];
}

function inferPlaceFromTitle(title: string): string {
  const cleaned = title
    .replace(/\b20\d{2}\b/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:XC|VC|MTB|O cenu|Grand Prix|GP)\s+/i, "")
    .replace(/\s+(?:1\/2\s*)?maraton$/i, "")
    .trim();
  if (/^mohelnick[ýy]$/i.test(cleaned)) return "Mohelnice";
  if (/^rapot[íi]na$/i.test(cleaned)) return "Rapotín";
  if (/^kr[áa]leck[ýy]\s+[úu]voz$/i.test(cleaned)) return "Králec";
  if (/^kol[šs]ova$/i.test(cleaned)) return "Kolšov";
  return cleaned || "Šumperk";
}

function parseTribeListEvents($: cheerio.CheerioAPI, url: string): ParsedEvent[] {
  const events: ParsedEvent[] = [];
  const seen = new Set<string>();

  $(".tribe-events-calendar-list__event").each((_, el) => {
    const item = $(el);
    const link = item.find(".tribe-events-calendar-list__event-title-link").first();
    const name = link.text().replace(/\s+/g, " ").trim();
    if (!name || NON_RACE_RE.test(fold(name))) return;

    const datetimeAttr = item.find("time.tribe-events-calendar-list__event-datetime").attr("datetime");
    const startDate = validIsoDate(datetimeAttr);
    if (!startDate) return;

    const venueTitle = item
      .find(".tribe-events-calendar-list__event-venue-title")
      .text()
      .replace(/\s+/g, " ")
      .trim();
    const venueAddr = item
      .find(".tribe-events-calendar-list__event-venue-address")
      .text()
      .replace(/,\s*Czech Republic\s*$/i, "")
      .replace(/\s+/g, " ")
      .trim();
    const placeText = venueTitle || venueAddr || inferPlaceFromTitle(name);

    const detailUrl = resolveUrl(link.attr("href"), url) ?? url;
    const externalId = `spmtb-${startDate}-${normalizeName(name)}`;

    pushOnce(events, seen, {
      externalId,
      name,
      startDate,
      placeText,
      countryHint: "CZ",
      discipline: inferDiscipline(name),
      audience: "mixed",
      seriesName: SERIES_NAME,
      seriesSlug: SERIES_SLUG,
      seriesWebsite: SERIES_WEBSITE,
      sourceUrl: detailUrl,
      websiteUrl: detailUrl,
      confidence: venueTitle || venueAddr ? 0.92 : 0.82,
      evidence: {
        quote: `${name} | ${startDate} | ${placeText}`,
        sourceUrl: url,
        method: "spmtb_tribe_calendar",
        version: "1",
      },
    });
  });

  return events;
}

function parseHomepageLatestPosts($: cheerio.CheerioAPI, url: string): ParsedEvent[] {
  const events: ParsedEvent[] = [];
  const seen = new Set<string>();

  $("ul.wp-block-latest-posts__list > li").each((_, el) => {
    const li = $(el);
    const titleEl = li.find(".wp-block-latest-posts__post-title").first();
    const name = titleEl.text().replace(/\s+/g, " ").trim();
    if (!name || NON_RACE_RE.test(fold(name))) return;

    const excerpt = li.find(".wp-block-latest-posts__post-excerpt").text().replace(/\s+/g, " ").trim();
    if (!excerpt) return;

    const dateMatch = excerpt.match(/(\d{1,2})\.\s*(\d{1,2})\.\s*(20\d{2})/);
    if (!dateMatch) return;
    const startDate = dmy(dateMatch[1]!, dateMatch[2]!, dateMatch[3]!);
    if (!validIsoDate(startDate)) return;

    const detailUrl = resolveUrl(titleEl.attr("href"), url) ?? url;
    const regMatch = excerpt.match(/https?:\/\/(?:forms\.gle|docs\.google\.com\/forms)\/\S+/i);
    const placeText = inferPlaceFromTitle(name);
    const externalId = `spmtb-${startDate}-${normalizeName(name)}`;

    pushOnce(events, seen, {
      externalId,
      name,
      startDate,
      placeText,
      countryHint: "CZ",
      discipline: inferDiscipline(name),
      audience: "mixed",
      seriesName: SERIES_NAME,
      seriesSlug: SERIES_SLUG,
      seriesWebsite: SERIES_WEBSITE,
      sourceUrl: detailUrl,
      websiteUrl: detailUrl,
      ...(regMatch ? { registrationUrl: regMatch[0] } : {}),
      confidence: 0.82,
      evidence: {
        quote: `${name} — ${excerpt.slice(0, 220)}`,
        sourceUrl: url,
        method: "spmtb_news_post",
        version: "1",
      },
    });
  });

  return events;
}

function parseTribePrevUrl(html: string): string | null {
  const $ = cheerio.load(html);
  const raw = $('script[data-js="tribe-events-view-data"]').first().text().trim();
  if (!raw) return null;
  try {
    const data = JSON.parse(raw) as { prev_url?: string };
    return typeof data.prev_url === "string" && data.prev_url.startsWith("http") ? data.prev_url : null;
  } catch {
    return null;
  }
}

/**
 * Pure HTML parser for spmtb.cz (both The Events Calendar `/kalendar-zavodu/`
 * pages and homepage `wp-block-latest-posts__list` announcements).
 */
export function parseSpmtbHtml(url: string, html: string): ParsedEvent[] {
  const $ = cheerio.load(html);
  const tribeEvents = parseTribeListEvents($, url);
  if (tribeEvents.length > 0) return tribeEvents;
  return parseHomepageLatestPosts($, url);
}

/**
 * Fetch and merge the full Šumperský pohár MTB calendar from spmtb.cz.
 *
 * When polled on the homepage (or on `/kalendar-zavodu/` during off-season when
 * upcoming events are empty), also reads The Events Calendar upcoming + past list
 * pages so the entire season is preserved without duplicates.
 */
export async function parseSpmtb(url: string, html: string): Promise<ParsedEvent[]> {
  const direct = parseSpmtbHtml(url, html);
  let pathname = "/";
  try {
    pathname = new URL(url).pathname.replace(/\/$/, "") || "/";
  } catch {
    return direct;
  }

  const isHome = pathname === "/";
  const isCalList = /^\/kalendar-zavodu(?:\/seznam)?$/i.test(pathname);
  if (!isHome && !isCalList) return direct;

  const merged: ParsedEvent[] = [];
  const seenIds = new Set<string>();
  const seenDates = new Set<string>();

  const addAll = (items: ParsedEvent[]) => {
    for (const ev of items) {
      if (seenIds.has(ev.externalId)) continue;
      seenIds.add(ev.externalId);
      seenDates.add(ev.startDate);
      merged.push(ev);
    }
  };

  let upcoming: ParsedEvent[] = [];
  if (isHome) {
    const calRes = await fetchText(CALENDAR_UPCOMING_URL, { timeoutMs: 12_000 }).catch(() => null);
    if (calRes?.ok && calRes.text) {
      upcoming = parseSpmtbHtml(CALENDAR_UPCOMING_URL, calRes.text);
    }
  } else {
    upcoming = direct;
  }
  addAll(upcoming);

  if (upcoming.length === 0) {
    const past1 = await fetchText(CALENDAR_PAST_URL, { timeoutMs: 12_000 }).catch(() => null);
    if (past1?.ok && past1.text) {
      addAll(parseSpmtbHtml(CALENDAR_PAST_URL, past1.text));
      const prevUrl = parseTribePrevUrl(past1.text);
      if (prevUrl) {
        const past2 = await fetchText(prevUrl, { timeoutMs: 12_000 }).catch(() => null);
        if (past2?.ok && past2.text) {
          addAll(parseSpmtbHtml(prevUrl, past2.text));
        }
      }
    }
  }

  // Merge homepage excerpt announcements only for dates not already in the calendar
  if (isHome) {
    for (const ev of direct) {
      if (!seenDates.has(ev.startDate)) {
        addAll([ev]);
      }
    }
  }

  return merged;
}
