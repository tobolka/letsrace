import * as cheerio from "cheerio";
import type { Audience, Discipline, ParsedEvent } from "@/lib/domain";
import { normalizeName } from "@/lib/domain";
import { dmy, fold, pushOnce } from "@/lib/watcher/extractors/parse-helpers";

const SK_MONTHS: Record<string, string> = {
  jan: "01",
  januar: "01",
  feb: "02",
  februar: "02",
  mar: "03",
  marec: "03",
  apr: "04",
  april: "04",
  maj: "05",
  jun: "06",
  jul: "07",
  aug: "08",
  august: "08",
  sep: "09",
  september: "09",
  okt: "10",
  oktober: "10",
  nov: "11",
  november: "11",
  dec: "12",
  december: "12",
};

const NON_RACE_RE = /\b(sustredenie|kemp|camp|vyhlasenie|skolenie|schodza|zraz)\b/i;

function parseDateFromAttrs(
  titleAttr: string,
  dateText: string,
  name: string,
  fallbackYear?: string,
): string | null {
  const isoMatch = titleAttr.match(/(20\d{2})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
  }

  const dm = dateText.trim().match(/^(\d{1,2})\s+([A-Za-zÁ-ž]+)(?:\s+(20\d{2}))?/);
  if (dm) {
    const mo = SK_MONTHS[fold(dm[2]!)];
    const year = dm[3] ?? name.match(/\b(20\d{2})\b/)?.[1] ?? fallbackYear;
    if (mo && year) return dmy(dm[1]!, mo, year);
  }
  return null;
}

function resolveUrl(href: string | undefined, base: string): string | undefined {
  if (!href) return undefined;
  try {
    const u = new URL(href.trim(), base);
    return /^https?:$/.test(u.protocol) ? u.toString() : undefined;
  } catch {
    return undefined;
  }
}

function classifyVrlEvent(
  classes: string,
  name: string,
): {
  discipline: Discipline[];
  audience: Audience;
  seriesName?: string;
  seriesSlug?: string;
} {
  const f = fold(name);
  if (/\bcal_4\b/.test(classes) || /detska\s+liga/.test(f)) {
    return {
      discipline: ["mtb"],
      audience: "kids",
      seriesName: "Detská liga Adriána Babiča",
      seriesSlug: "detska-liga-adriana-babica",
    };
  }
  if (/\bcal_1\b/.test(classes) || /\bvrl\b|vychod\s+road\s+liga/.test(f)) {
    let discipline: Discipline[] = ["road_race"];
    if (/c\.\s*v\.|vrcharsk/.test(f)) {
      discipline = ["hill_climb"];
    } else if (/casovk/.test(f) && /hromadn/.test(f)) {
      discipline = ["road_race", "tt"];
    } else if (/casovk/.test(f)) {
      discipline = ["tt"];
    }
    return {
      discipline,
      audience: "mixed",
      seriesName: "Východ Road Liga",
      seriesSlug: "vychod-road-liga",
    };
  }
  if (/gravel/.test(f)) return { discipline: ["gravel"], audience: "mixed" };
  if (/mtb|xco|xcm/.test(f)) return { discipline: ["mtb"], audience: "mixed" };
  return { discipline: ["road"], audience: "mixed" };
}

function inferCountryHint(placeText: string): string {
  const f = fold(placeText);
  if (/chorvatsk|croatia/.test(f)) return "HR";
  if (/polsk|\(pl\)/.test(f)) return "PL";
  if (/cesk|\(cz\)/.test(f)) return "CZ";
  if (/madarsk|\(hu\)/.test(f)) return "HU";
  return "SK";
}

/**
 * Parse Východ Road Liga & Detská liga Adriána Babiča races from vychodroadliga.sk.
 *
 * Contao `mod_eventlist_v2` renders both a combined list and per-series tabs, with
 * full ISO dates embedded in each link's `title` attribute (e.g. `(Nedeľa, 2027-04-25)`).
 * Deduplicates across tabs and skips training camps (`sústredenie`).
 */
export function parseVychodRoadLiga(url: string, html: string): ParsedEvent[] {
  const $ = cheerio.load(html);
  const events: ParsedEvent[] = [];
  const seen = new Set<string>();
  const seriesWebsite = "https://www.vychodroadliga.sk/preteky";
  const pageYear = $("body").text().match(/\b(202[6-9]|203\d)\b/)?.[1];

  const rows = $(".mod_eventlist_v2 .event");
  const items = rows.length ? rows : $(".mod_eventlist_v3 .item");

  items.each((_, el) => {
    const row = $(el);
    const classes = row.attr("class") || "";
    const anchor = row.find(".title a, a[itemprop='url']").first();
    const name = anchor.text().replace(/\s+/g, " ").trim();
    if (!name || NON_RACE_RE.test(fold(name))) return;

    const titleAttr = anchor.attr("title") || "";
    const dateText = row.find(".date").text().replace(/\s+/g, " ").trim();
    const startDate = parseDateFromAttrs(titleAttr, dateText, name, pageYear);
    if (!startDate) return;

    const placeRaw = row
      .find(".location, .event-location")
      .text()
      .replace(/^Umiestnenie:\s*/i, "")
      .replace(/\s+/g, " ")
      .trim();
    const placeText = placeRaw || "Slovensko";

    const detailUrl = resolveUrl(anchor.attr("href"), url) ?? url;
    const { discipline, audience, seriesName, seriesSlug } = classifyVrlEvent(classes, name);
    const externalId = `vrl-${startDate}-${normalizeName(name)}`;

    pushOnce(events, seen, {
      externalId,
      name,
      startDate,
      placeText,
      countryHint: inferCountryHint(placeText),
      discipline,
      audience,
      ...(seriesName ? { seriesName, seriesSlug, seriesWebsite } : {}),
      sourceUrl: detailUrl,
      websiteUrl: detailUrl,
      confidence: placeRaw ? 0.92 : 0.8,
      evidence: {
        quote: `${name} (${startDate}) — ${placeText}`,
        sourceUrl: url,
        method: "vychodroadliga_eventlist",
        version: "1",
      },
    });
  });

  return events;
}
