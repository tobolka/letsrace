import * as cheerio from "cheerio";
import type { ParsedEvent } from "@/lib/domain";
import { normalizeName } from "@/lib/domain";

export function isRoadCupUrl(url: string): boolean {
  return /roadcycling\.cz\/roadcup\/rocnik-20\d{2}(?:\/|$)/i.test(url);
}

/**
 * Parse RoadCup season calendar pages on roadcycling.cz (e.g. /roadcup/rocnik-2027).
 * Each race is a `.panel-roadcup` card with an `<h2>` containing the name, distance tag,
 * and `<small>DD.MM.YYYY</small>`, plus action buttons (Rozpis / Přihlášky / Výsledky).
 */
export function parseRoadCup(url: string, html: string): ParsedEvent[] {
  const $ = cheerio.load(html);
  const events: ParsedEvent[] = [];
  const seen = new Set<string>();

  $(".panel-roadcup").each((_, el) => {
    const card = $(el);
    const h2 = card.find("h2").first();
    const dateText = h2.find("small").first().text().trim();
    const dm = dateText.match(/^(\d{1,2})\.(\d{1,2})\.(20\d{2})$/);
    if (!dm) return;
    const startDate = `${dm[3]}-${dm[2].padStart(2, "0")}-${dm[1].padStart(2, "0")}`;

    // Extract title lines excluding <small> date
    const h2Clone = h2.clone();
    h2Clone.find("small").remove();
    const rawTitle = h2Clone
      .html()
      ?.replace(/<br\s*\/?>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim() ?? h2Clone.text().replace(/\s+/g, " ").trim();
    if (!rawTitle || rawTitle.length < 3) return;

    // Clean distance suffixes like "RR 60,6 km" or "RM 106 km" into discipline hints
    const isMarathon = /\bRM\b|maraton|marathon/i.test(rawTitle);
    const isTt = /\bTT\b|časovka|casovka/i.test(rawTitle);
    const discipline: ParsedEvent["discipline"] = isTt ? ["tt", "road"] : isMarathon ? ["road", "gran_fondo"] : ["road", "road_race"];

    let regulationsUrl: string | undefined;
    let registrationUrl: string | undefined;
    let websiteUrl: string | undefined;
    card.find("a[href]").each((__, a) => {
      const href = $(a).attr("href")?.trim();
      const label = $(a).text().trim().toLowerCase();
      if (!href || !/^https?:\/\//i.test(href)) return;
      if (/rozpis|propozice|web|detail/i.test(label)) {
        regulationsUrl ??= href;
        websiteUrl ??= href;
      } else if (/přihlášky|prihlasky|registrace/i.test(label)) {
        registrationUrl ??= href;
      }
    });

    const commentMatch = card.html()?.match(/ff\|article\|(\d+)/);
    const extId = commentMatch
      ? `roadcup-${commentMatch[1]}-${startDate}`
      : `roadcup-${normalizeName(rawTitle)}-${startDate}`;
    if (seen.has(extId)) return;
    seen.add(extId);

    events.push({
      externalId: extId,
      name: rawTitle.slice(0, 120),
      startDate,
      placeText: "Czechia",
      countryHint: "CZ",
      discipline,
      audience: "mixed",
      seriesName: "RoadCup",
      seriesSlug: "roadcup",
      sourceUrl: url,
      websiteUrl,
      regulationsUrl,
      registrationUrl,
      confidence: 0.86,
    });
  });

  return events;
}
