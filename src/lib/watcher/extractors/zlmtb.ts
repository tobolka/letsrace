import * as cheerio from "cheerio";
import type { AnyNode } from "domhandler";
import type { ParsedEvent } from "@/lib/domain";
import { normalizeName } from "@/lib/domain";
import { dmy, pushOnce } from "@/lib/watcher/extractors/parse-helpers";
import { fetchText } from "@/lib/watcher/http";

const SERIES_NAME = "Zachodnia Liga MTB";
const SERIES_SLUG = "zachodnia-liga-mtb";
const SERIES_WEBSITE = "https://zlmtb.com/";
const HARMONOGRAM_URL = "https://zlmtb.com/harmonogram";

function resolveUrl(href: unknown, base: string): string | undefined {
  if (typeof href !== "string" || !href.trim()) return undefined;
  try {
    const u = new URL(href.trim(), base);
    return /^https?:$/.test(u.protocol) ? u.toString() : undefined;
  } catch {
    return undefined;
  }
}

function parseTerminDate(td: cheerio.Cheerio<AnyNode>): string | null {
  const isoAttr = td.find("span[content]").attr("content") || "";
  const isoMatch = isoAttr.match(/^(20\d{2})-(\d{2})-(\d{2})/);
  if (isoMatch) return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;

  const textMatch = td.text().replace(/\s+/g, " ").trim().match(/(\d{1,2})\.(\d{1,2})\.(20\d{2})/);
  if (textMatch) return dmy(textMatch[1]!, textMatch[2]!, textMatch[3]!);
  return null;
}

/**
 * Parse Zachodnia Liga MTB stages from zlmtb.com/harmonogram.
 *
 * Filters to `year >= minYear` (default 2026) so historical 2018-2025 tables
 * on the same page are not re-ingested as active seasons.
 */
export function parseZlmtbHarmonogram(
  url: string,
  html: string,
  minYear = 2026,
): ParsedEvent[] {
  const $ = cheerio.load(html);
  const events: ParsedEvent[] = [];
  const seen = new Set<string>();

  const regLinks = $("a[href*='regulamin']")
    .toArray()
    .map((a) => resolveUrl($(a).attr("href"), url))
    .filter((u): u is string => Boolean(u));

  $("table.views-table").each((_, table) => {
    const caption = $(table).find("caption").text().trim();
    const captionYear = Number(caption.match(/\b(20\d{2})\b/)?.[1]);
    if (captionYear && captionYear < minYear) return;

    $(table)
      .find("tbody tr")
      .each((__, tr) => {
        const row = $(tr);
        const startDate = parseTerminDate(row.find("td.harmonogram-termin").first());
        if (!startDate) return;
        const year = Number(startDate.slice(0, 4));
        if (year < minYear) return;

        const placeText = row.find("td.harmonogram-miejscowosc").text().replace(/\s+/g, " ").trim();
        if (!placeText) return;

        const detailHref = row.find("td.harmonogram-opis a[href], a[href]").first().attr("href");
        const detailUrl = resolveUrl(detailHref, url) ?? url;
        const desc = row.find("td.harmonogram-opis").text().replace(/\s+/g, " ").trim();

        const regForYear = regLinks.find((u) => u.includes(String(year)));
        const isXc = /\bxc\b/i.test(`${detailUrl} ${desc}`);
        const externalId = `zlmtb-${startDate}-${normalizeName(placeText)}`;

        pushOnce(events, seen, {
          externalId,
          name: `${SERIES_NAME} — ${placeText}`,
          startDate,
          placeText,
          countryHint: "PL",
          discipline: isXc ? ["xco"] : ["xcm"],
          audience: "mixed",
          seriesName: SERIES_NAME,
          seriesSlug: SERIES_SLUG,
          seriesWebsite: SERIES_WEBSITE,
          sourceUrl: detailUrl,
          websiteUrl: detailUrl,
          ...(regForYear ? { regulationsUrl: regForYear } : {}),
          confidence: 0.92,
          evidence: {
            quote: `${startDate} ${placeText} — ${desc.slice(0, 160)}`,
            sourceUrl: url,
            method: "zlmtb_harmonogram",
            version: "1",
          },
        });
      });
  });

  return events;
}

/**
 * Extract Zachodnia Liga MTB races for zlmtb.com.
 *
 * The homepage only shows two news excerpts, while `/harmonogram` holds the full
 * dated schedule; polling `/` fetches `/harmonogram` automatically.
 */
export async function parseZlmtb(url: string, html: string): Promise<ParsedEvent[]> {
  let pathname = "/";
  try {
    pathname = new URL(url).pathname.replace(/\/$/, "") || "/";
  } catch {
    return [];
  }

  if (pathname === "/harmonogram" || /harmonogram-termin/i.test(html)) {
    return parseZlmtbHarmonogram(url, html);
  }
  if (pathname !== "/") return [];

  const res = await fetchText(HARMONOGRAM_URL, { timeoutMs: 12_000 }).catch(() => null);
  if (!res?.ok || !res.text) return [];
  return parseZlmtbHarmonogram(HARMONOGRAM_URL, res.text);
}
