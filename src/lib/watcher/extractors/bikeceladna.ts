import * as cheerio from "cheerio";
import type { ParsedEvent } from "@/lib/domain";
import { dmy, pushOnce } from "@/lib/watcher/extractors/parse-helpers";

const OFFICIAL_WEBSITE = "https://bikeceladna.cz/";
const DEFAULT_NAME = "HSF System Bike Čeladná";

const SKIP_PATH_RE = /^\/(?:galerie|vysledky|prohlaseni-o-ochrane-osobnich-udaju|dekujeme-)/i;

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

function parseDotDate(raw: string, minYear: number): string | null {
  for (const m of raw.matchAll(/(\d{1,2})\.\s*(\d{1,2})\.\s*(20\d{2})/g)) {
    const year = Number(m[3]);
    if (year < minYear) continue;
    const iso = validIso(m[1]!, m[2]!, m[3]!);
    if (iso) return iso;
  }
  return null;
}

function resolveRaceName($: cheerio.CheerioAPI): string {
  const h1 = $("h1").first().text().replace(/\s+/g, " ").trim();
  if (h1 && /bike\s*čeladná/i.test(h1) && !/ro[čc]n[ií]k/i.test(h1)) {
    return h1;
  }
  const title = $("title").text().replace(/\s+/g, " ").trim();
  if (/HSF\s+System\s+Bike\s+Čeladná/i.test($("body").text())) {
    return DEFAULT_NAME;
  }
  if (title && /bike\s*čeladná/i.test(title) && !/ro[čc]n[ií]k|závod\s*\|/i.test(title)) {
    return title.replace(/\s*\|\s*Bike\s*Čeladná.*$/i, "").trim() || DEFAULT_NAME;
  }
  return DEFAULT_NAME;
}

/**
 * Parse Bike Čeladná upcoming edition from `bikeceladna.cz` (homepage news cards,
 * `/novinky/`, announcement post `/14-rocnik-zavodu-bude-.../`, or `/zavod/`).
 * Filters to `year >= minYear` (default 2027) so stale 2026 dates on `/zavod/`
 * and post-race recaps are never emitted.
 */
export function parseBikeCeladna(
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
  const name = resolveRaceName($);

  // 1. News cards on `/` and `/novinky/`
  $("article.et_pb_post").each((_, el) => {
    const post = $(el);
    const link = post.find("h2.entry-title a, .entry-title a").first();
    const postTitle = link.text().replace(/\s+/g, " ").trim();
    const excerpt = post.find(".post-content, .entry-content, p").text().replace(/\s+/g, " ").trim();
    if (!postTitle && !excerpt) return;
    if (!/ro[čc]n[ií]k|term[ií]n|potk[áa]me|bude\s+\d/i.test(`${postTitle} ${excerpt}`)) return;

    const startDate = parseDotDate(`${postTitle} ${excerpt}`, minYear);
    if (!startDate) return;

    const detailUrl = resolveUrl(link.attr("href"), url) ?? url;
    pushOnce(events, seen, {
      externalId: `bikeceladna-${startDate}`,
      name,
      startDate,
      placeText: "Čeladná",
      countryHint: "CZ",
      discipline: ["xcm"],
      audience: "mixed",
      sourceUrl: detailUrl,
      websiteUrl: OFFICIAL_WEBSITE,
      confidence: 0.92,
      evidence: {
        quote: `${postTitle} — ${excerpt}`.slice(0, 220),
        sourceUrl: url,
        method: "bikeceladna_news_post",
        version: "1",
      },
    });
  });

  // 2. Single post (e.g. /14-rocnik-zavodu-bude-21-8-2027/) or /zavod/ when updated to 2027+
  if (events.length === 0) {
    if (pathname === "/zavod") {
      const bodyText = $("article, .et_pb_section, main, body").text().replace(/\s+/g, " ").trim();
      const termMatch = bodyText.match(/Term[ií]n:\s*(\d{1,2}\.\s*\d{1,2}\.\s*20\d{2})/i);
      const startDate = termMatch ? parseDotDate(termMatch[1]!, minYear) : null;
      if (startDate) {
        pushOnce(events, seen, {
          externalId: `bikeceladna-${startDate}`,
          name,
          startDate,
          placeText: "Čeladná",
          countryHint: "CZ",
          discipline: ["xcm"],
          audience: "mixed",
          sourceUrl: url,
          websiteUrl: OFFICIAL_WEBSITE,
          confidence: 0.94,
          evidence: {
            quote: termMatch![0],
            sourceUrl: url,
            method: "bikeceladna_zavod",
            version: "1",
          },
        });
      }
    } else {
      const postTitle = $("h1.entry-title, h1").first().text().replace(/\s+/g, " ").trim();
      const postBody = $(".entry-content, article.post, main").first().text().replace(/\s+/g, " ").trim();
      const combined = `${postTitle} ${postBody}`;
      if (/ro[čc]n[ií]k|term[ií]n|startu/i.test(combined)) {
        const startDate = parseDotDate(combined, minYear);
        if (startDate) {
          pushOnce(events, seen, {
            externalId: `bikeceladna-${startDate}`,
            name,
            startDate,
            placeText: "Čeladná",
            countryHint: "CZ",
            discipline: ["xcm"],
            audience: "mixed",
            sourceUrl: url,
            websiteUrl: OFFICIAL_WEBSITE,
            confidence: 0.92,
            evidence: {
              quote: (postTitle || postBody).slice(0, 220),
              sourceUrl: url,
              method: "bikeceladna_article",
              version: "1",
            },
          });
        }
      }
    }
  }

  return events;
}
