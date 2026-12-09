import * as cheerio from "cheerio";
import type { Discipline, ParsedEvent } from "@/lib/domain";
import { dmy, fold, pushOnce } from "@/lib/watcher/extractors/parse-helpers";

const OFFICIAL_WEBSITE = "https://www.cyklomastale.cz/cs";

const SKIP_PATH_RE =
  /^\/(?:cs\/)?(?:propozice20\d{2}|prihlaska20\d{2}|202[0-6]-|predchozi-rocniky|ubytovani|kontaktni-informace|fotogalerie|vysledky|50-kc-)|^\/taxonomy\//i;

const CZ_MONTHS: Record<string, string> = {
  ledna: "01",
  leden: "01",
  unora: "02",
  unor: "02",
  brezna: "03",
  brezen: "03",
  dubna: "04",
  duben: "04",
  kvetna: "05",
  kveten: "05",
  cervna: "06",
  cerven: "06",
  cervence: "07",
  cervenec: "07",
  srpna: "08",
  srpen: "08",
  zari: "09",
  rijna: "10",
  rijen: "10",
  listopadu: "11",
  listopad: "11",
  prosince: "12",
  prosinec: "12",
};

function validIso(day: string, month: string, year: string): string | null {
  const iso = dmy(day, month, year);
  const check = new Date(`${iso}T12:00:00Z`);
  return Number.isFinite(check.getTime()) && check.toISOString().slice(0, 10) === iso ? iso : null;
}

function resolveUrl(href: unknown, base: string): string | undefined {
  if (typeof href !== "string" || !href.trim()) return undefined;
  try {
    const u = new URL(href.trim(), base);
    return /^https?:$/.test(u.protocol) ? u.toString() : undefined;
  } catch {
    return undefined;
  }
}

function parseCzechDate(raw: string, minYear: number): string | null {
  const text = raw.replace(/\s+/g, " ").trim();

  for (const m of text.matchAll(/(\d{1,2})\.\s*([a-záčďéěíňóřšťúůýž]+)\s+(20\d{2})/gi)) {
    const year = Number(m[3]);
    if (year < minYear) continue;
    const month = CZ_MONTHS[fold(m[2]!)];
    if (!month) continue;
    const iso = validIso(m[1]!, month, m[3]!);
    if (iso) return iso;
  }

  for (const m of text.matchAll(/(\d{1,2})\.\s*(\d{1,2})\.\s*(20\d{2})/g)) {
    const year = Number(m[3]);
    if (year < minYear) continue;
    const iso = validIso(m[1]!, m[2]!, m[3]!);
    if (iso) return iso;
  }

  return null;
}

function inferDisciplines($: cheerio.CheerioAPI): Discipline[] {
  const hasGravelLink = $('a[href*="/gravel"]').length > 0;
  return hasGravelLink ? ["xcm", "gravel"] : ["xcm"];
}

function extractPlace($: cheerio.CheerioAPI): string {
  const motto = $("header .motto, h3.motto").text().replace(/\s+/g, " ").trim();
  const match = motto.match(/([A-ZÁČĎÉĚÍŇÓŘŠŤÚŮÝŽ][a-záčďéěíňóřšťúůýž]+)\s+\d{1,2}\.\s*\d{1,2}\.\s*20\d{2}/);
  if (match?.[1]) return match[1];
  return "Proseč";
}

/**
 * Parse Cyklo Maštale upcoming edition from `cyklomastale.cz/cs` (homepage
 * news announcements, header motto when updated, or individual announcement posts).
 * Filters to `year >= minYear` (default 2027) so stale 2026 header/archive dates
 * are never re-emitted.
 */
export function parseCyklomastale(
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
  const events: ParsedEvent[] = [];
  const seen = new Set<string>();

  const title = $("header h1.title").first().text().replace(/\s+/g, " ").trim() || "Sensor Cyklo Maštale";
  const placeText = extractPlace($);
  const discipline = inferDisciplines($);

  // 1. Homepage / news cards announcing the next edition
  $(".main-article-wrapper").each((_, el) => {
    const card = $(el);
    const link = card.find(".title h2 a, .title a").first();
    const cardTitle = link.text().replace(/\s+/g, " ").trim();
    if (!cardTitle) return;

    // Require an edition/date announcement (ignore charity/gallery posts)
    if (!/ro[čc]n[ií]k|z[áa]vod|se\s+bude\s+konat|uskute[čc]n[ií]|term[ií]n/i.test(cardTitle)) {
      return;
    }

    const startDate = parseCzechDate(cardTitle, minYear);
    if (!startDate) return;

    const detailUrl = resolveUrl(link.attr("href"), url) ?? url;
    pushOnce(events, seen, {
      externalId: `cyklomastale-${startDate}`,
      name: title,
      startDate,
      placeText,
      countryHint: "CZ",
      discipline,
      audience: "mixed",
      sourceUrl: detailUrl,
      websiteUrl: OFFICIAL_WEBSITE,
      confidence: 0.92,
      evidence: {
        quote: cardTitle,
        sourceUrl: url,
        method: "cyklomastale_news_card",
        version: "1",
      },
    });
  });

  // 2. Updated header motto (when homepage header is updated to 2027+)
  const mottoText = $("header .motto, h3.motto").text().replace(/\s+/g, " ").trim();
  const mottoDate = parseCzechDate(mottoText, minYear);
  if (mottoDate) {
    pushOnce(events, seen, {
      externalId: `cyklomastale-${mottoDate}`,
      name: title,
      startDate: mottoDate,
      placeText,
      countryHint: "CZ",
      discipline,
      audience: "mixed",
      sourceUrl: url,
      websiteUrl: OFFICIAL_WEBSITE,
      confidence: 0.94,
      evidence: {
        quote: `${title} — ${mottoText}`,
        sourceUrl: url,
        method: "cyklomastale_motto",
        version: "1",
      },
    });
  }

  // 3. Dedicated announcement post (e.g. /cs/25-rocnik-zavodu-se-bude-konat-19-cervna-2027)
  if (events.length === 0 && pathname !== "/cs" && pathname !== "/") {
    const mainText = $("main, #main").first().text().replace(/\s+/g, " ").trim();
    const postHeading = $("main h1, #main h1").first().text().replace(/\s+/g, " ").trim();
    const combined = `${postHeading} ${mainText}`;
    if (/cyklo\s*ma[šs]tale|ro[čc]n[ií]k/i.test(combined)) {
      const postDate = parseCzechDate(combined, minYear);
      if (postDate) {
        pushOnce(events, seen, {
          externalId: `cyklomastale-${postDate}`,
          name: title,
          startDate: postDate,
          placeText,
          countryHint: "CZ",
          discipline,
          audience: "mixed",
          sourceUrl: url,
          websiteUrl: OFFICIAL_WEBSITE,
          confidence: 0.92,
          evidence: {
            quote: (postHeading || mainText).slice(0, 200),
            sourceUrl: url,
            method: "cyklomastale_post",
            version: "1",
          },
        });
      }
    }
  }

  return events;
}
