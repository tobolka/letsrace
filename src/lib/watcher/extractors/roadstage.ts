import * as cheerio from "cheerio";
import type { Discipline, ParsedEvent } from "@/lib/domain";
import { normalizeName } from "@/lib/domain";
import { dmy, fold, pushOnce } from "@/lib/watcher/extractors/parse-helpers";

const SERIES_NAME = "Road Stage";
const SERIES_SLUG = "road-stage";
const SERIES_WEBSITE = "https://www.roadstage.cz/";

const SKIP_PATH_RE =
  /^\/(?:stage-academy|eshop|partneri|nabidka-pro-partnery|firemni-akce|ambasadori|vysledky-a-media|registrace|kontakt|cookies|stage-blog)(?:\/|$)/i;

function resolveUrl(href: unknown, base: string): string | undefined {
  if (typeof href !== "string" || !href.trim()) return undefined;
  try {
    const u = new URL(href.trim(), base);
    return /^https?:$/.test(u.protocol) ? u.toString() : undefined;
  } catch {
    return undefined;
  }
}

function parseCzDotDate(raw: string): string | null {
  const m = raw.replace(/\s+/g, " ").trim().match(/(\d{1,2})\.\s*(\d{1,2})\.\s*(20\d{2})/);
  if (!m) return null;
  const iso = dmy(m[1]!, m[2]!, m[3]!);
  const check = new Date(`${iso}T12:00:00Z`);
  return Number.isFinite(check.getTime()) && check.toISOString().slice(0, 10) === iso ? iso : null;
}

function inferRoadStageDiscipline(nameOrUrl: string): Discipline[] {
  if (/grande[- ]finale|vchk/i.test(fold(nameOrUrl))) {
    return ["criterium", "road_race"];
  }
  return ["road_race"];
}

function parseJsonLdSportsEvents(url: string, $: cheerio.CheerioAPI): ParsedEvent[] {
  const events: ParsedEvent[] = [];
  const seen = new Set<string>();

  $('script[type="application/ld+json"]').each((_, el) => {
    const raw = $(el).contents().text().trim();
    if (!raw) return;
    let data: unknown;
    try {
      data = JSON.parse(raw);
    } catch {
      return;
    }
    const graph =
      data && typeof data === "object" && "@graph" in data && Array.isArray((data as { "@graph": unknown })["@graph"])
        ? (data as { "@graph": unknown[] })["@graph"]
        : Array.isArray(data)
          ? data
          : [data];

    for (const item of graph) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const types = ([] as unknown[]).concat(rec["@type"] ?? []).map(String);
      if (!types.some((t) => /SportsEvent|Event/i.test(t))) continue;

      const name = typeof rec.name === "string" ? rec.name.replace(/\s+/g, " ").trim() : "";
      const startRaw = typeof rec.startDate === "string" ? rec.startDate : "";
      const startDate = startRaw.match(/^(20\d{2}-\d{2}-\d{2})/)?.[1] ?? "";
      if (!name || !startDate) continue;

      const loc = rec.location as Record<string, unknown> | string | undefined;
      const addr =
        loc && typeof loc === "object" ? (loc.address as Record<string, unknown> | undefined) : undefined;
      const placeRaw =
        typeof loc === "string"
          ? loc
          : (typeof addr?.addressLocality === "string" && addr.addressLocality.trim()) ||
            (typeof loc?.name === "string" && loc.name.trim()) ||
            "Czech Republic";
      const placeText = placeRaw.replace(/\s+/g, " ").trim();

      const pageUrl = resolveUrl(rec.url, url) ?? url;
      const offers = Array.isArray(rec.offers)
        ? (rec.offers as Record<string, unknown>[])
        : rec.offers && typeof rec.offers === "object"
          ? [rec.offers as Record<string, unknown>]
          : [];
      const regUrl = offers
        .map((o) => resolveUrl(o?.url, url))
        .find((u): u is string => Boolean(u));

      const description =
        typeof rec.description === "string"
          ? rec.description.replace(/\s+/g, " ").trim().slice(0, 2000) || undefined
          : undefined;

      const externalId = `roadstage-${startDate}-${normalizeName(name)}`;
      pushOnce(events, seen, {
        externalId,
        name,
        startDate,
        placeText,
        countryHint: typeof addr?.addressCountry === "string" ? addr.addressCountry : "CZ",
        discipline: inferRoadStageDiscipline(`${name} ${pageUrl}`),
        audience: "mixed",
        ...(description ? { description } : {}),
        seriesName: SERIES_NAME,
        seriesSlug: SERIES_SLUG,
        seriesWebsite: SERIES_WEBSITE,
        sourceUrl: pageUrl,
        websiteUrl: pageUrl,
        ...(regUrl ? { registrationUrl: regUrl } : {}),
        confidence: 0.94,
        evidence: {
          quote: `${name} | ${startDate} | ${placeText}`,
          sourceUrl: pageUrl,
          method: "roadstage_jsonld",
          version: "1",
        },
      });
    }
  });

  return events;
}

/**
 * Parse Road Stage cycling series races from roadstage.cz (homepage cards and
 * race subpages with `SportsEvent` JSON-LD). Skips training camps & marketing pages.
 */
export function parseRoadStage(url: string, html: string): ParsedEvent[] {
  let pathname = "/";
  try {
    pathname = new URL(url).pathname.replace(/\/$/, "") || "/";
  } catch {
    return [];
  }
  if (SKIP_PATH_RE.test(pathname)) return [];

  const $ = cheerio.load(html);
  const fromJsonLd = parseJsonLdSportsEvents(url, $);
  if (fromJsonLd.length > 0) return fromJsonLd;

  // Homepage `.hp-race-copy` cards
  const events: ParsedEvent[] = [];
  const seen = new Set<string>();
  $(".hp-race-copy").each((_, el) => {
    const card = $(el);
    const dateRaw = card.find("time").first().text();
    const startDate = parseCzDotDate(dateRaw);
    const rawTitle = card.find("h3, h2").first().text().replace(/\s+/g, " ").trim();
    if (!startDate || !rawTitle) return;

    const name = /^road\s+stage\b/i.test(rawTitle) ? rawTitle : `Road Stage ${rawTitle}`;
    const cardText = card.text().replace(/\s+/g, " ").trim();
    const description = card.find("p").first().text().replace(/\s+/g, " ").trim() || undefined;

    const detailHref = card
      .find(".hp-race-actions a[href]")
      .toArray()
      .map((a) => $(a).attr("href") || "")
      .find((href) => href && !/\/registrace\b/i.test(href));
    const detailUrl = resolveUrl(detailHref, url) ?? url;

    const placeText =
      /grande\s+finale|vchk|hradeck/i.test(fold(`${rawTitle} ${cardText}`))
        ? "Hradec Králové"
        : rawTitle;

    const externalId = `roadstage-${startDate}-${normalizeName(name)}`;
    pushOnce(events, seen, {
      externalId,
      name,
      startDate,
      placeText,
      countryHint: "CZ",
      discipline: inferRoadStageDiscipline(`${name} ${cardText}`),
      audience: "mixed",
      ...(description ? { description } : {}),
      seriesName: SERIES_NAME,
      seriesSlug: SERIES_SLUG,
      seriesWebsite: SERIES_WEBSITE,
      sourceUrl: detailUrl,
      websiteUrl: detailUrl,
      ...(detailUrl !== url ? { childUrls: [detailUrl] } : {}),
      confidence: 0.9,
      evidence: {
        quote: `${dateRaw.trim()} ${rawTitle} — ${cardText.slice(0, 200)}`,
        sourceUrl: url,
        method: "roadstage_home_card",
        version: "1",
      },
    });
  });

  return events;
}
