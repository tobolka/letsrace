import * as cheerio from "cheerio";
import type { Discipline, ParsedCategory, ParsedEvent } from "@/lib/domain";
import { normalizeName } from "@/lib/domain";
import { dmy, fold, pushOnce } from "@/lib/watcher/extractors/parse-helpers";
import { fetchText } from "@/lib/watcher/http";

const SERIES_NAME = "L'Etape Czech Republic";
const SERIES_SLUG = "letape-czech-republic";
const SERIES_WEBSITE = "https://www.letapeczech.cz/";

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

function titleCaseCity(raw: string): string {
  return raw
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
    .split(" ")
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

function normalizeStageTitle(rawTitle: string, place: string): string {
  const withoutDate = rawTitle
    .replace(/\s+\d{1,2}\.\s*\d{1,2}\.\s*20\d{2}\s*$/, "")
    .replace(/\s+/g, " ")
    .trim();
  if (/^L['’]ETAPE\s+[A-ZÁ-Ž\s]+\s+BY\s+TOUR\s+DE\s+FRANCE$/i.test(withoutDate)) {
    return `L'Etape ${place} by Tour de France`;
  }
  return withoutDate || `L'Etape ${place} by Tour de France`;
}

/**
 * Parse all L'Etape Czech Republic stages from the homepage `letapeczech.cz/`.
 *
 * Reads the `.card-grid-tiles a.card` stage cards (e.g. Pardubice, Praha,
 * Prachatice for 2027), falls back to the `.hero h2` date|city schedule, and
 * retains compatibility with the 2026 "Kopcovitá etapa Praha" / "Rovinatá etapa"
 * format.
 */
export function parseLetapeCzech(url: string, html: string): ParsedEvent[] {
  const $ = cheerio.load(html);
  const events: ParsedEvent[] = [];
  const seen = new Set<string>();

  const regHref = $('.hero a[href*="registrace"], a[href*="/registrace/"]').first().attr("href");
  const registrationUrl = resolveUrl(regHref, url);

  // 1. Primary: stage cards on homepage
  $("a.card[href]").each((_, el) => {
    const card = $(el);
    const titleRaw = (card.find(".card-title").first().text() || card.text())
      .replace(/\s+/g, " ")
      .trim();
    const dateMatch = titleRaw.match(/(\d{1,2})\.\s*(\d{1,2})\.\s*(20\d{2})/);
    if (!dateMatch) return;

    const placeMatch = titleRaw.match(/L['’]?\s*Etape\s+([A-ZÁ-Ža-zá-ž][A-ZÁ-Ža-zá-ž\s-]{1,30}?)\s+(?:by\s+Tour|\d{1,2}\.)/i);
    if (!placeMatch) return;

    const startDate = validIsoDate(dateMatch[1]!, dateMatch[2]!, dateMatch[3]!);
    if (!startDate) return;

    const placeText = titleCaseCity(placeMatch[1]!);
    const name = normalizeStageTitle(titleRaw, placeText);
    const detailUrl = resolveUrl(card.attr("href"), url) ?? SERIES_WEBSITE;
    const externalId = `letape-cz-${startDate}-${normalizeName(placeText).replace(/\s+/g, "-")}`;

    pushOnce(events, seen, {
      externalId,
      name,
      startDate,
      placeText,
      countryHint: "CZ",
      discipline: ["gran_fondo"],
      audience: "mixed",
      seriesName: SERIES_NAME,
      seriesSlug: SERIES_SLUG,
      seriesWebsite: SERIES_WEBSITE,
      sourceUrl: detailUrl,
      websiteUrl: detailUrl,
      ...(registrationUrl ? { registrationUrl } : {}),
      confidence: 0.94,
      evidence: {
        quote: titleRaw,
        sourceUrl: url,
        method: "letape_cz_cards",
        version: "2",
      },
    });
  });

  if (events.length > 0) return events;

  // 2. Fallback: hero schedule lines like "8. 5. 2027 | PARDUBICE"
  const heroHtml = $(".hero h2").html() ?? "";
  const heroText = heroHtml.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, " ");
  for (const line of heroText.split(/\r?\n/)) {
    const m = line.replace(/\s+/g, " ").trim().match(/(\d{1,2})\.\s*(\d{1,2})\.\s*(20\d{2})\s*\|\s*([A-ZÁ-Ža-zá-ž][A-ZÁ-Ža-zá-ž\s-]{1,35})/);
    if (!m) continue;
    const startDate = validIsoDate(m[1]!, m[2]!, m[3]!);
    if (!startDate) continue;
    const placeText = titleCaseCity(m[4]!);
    const externalId = `letape-cz-${startDate}-${normalizeName(placeText).replace(/\s+/g, "-")}`;
    pushOnce(events, seen, {
      externalId,
      name: `L'Etape ${placeText} by Tour de France`,
      startDate,
      placeText,
      countryHint: "CZ",
      discipline: ["gran_fondo"],
      audience: "mixed",
      seriesName: SERIES_NAME,
      seriesSlug: SERIES_SLUG,
      seriesWebsite: SERIES_WEBSITE,
      sourceUrl: url.split("?")[0]!,
      websiteUrl: SERIES_WEBSITE,
      ...(registrationUrl ? { registrationUrl } : {}),
      confidence: 0.9,
      evidence: {
        quote: line.replace(/\s+/g, " ").trim(),
        sourceUrl: url,
        method: "letape_cz_hero",
        version: "2",
      },
    });
  }

  if (events.length > 0) return events;

  // 3. Legacy 2026 fallback ("Kopcovitá etapa Praha", "Rovinatá etapa")
  const text = $("body").text().replace(/\s+/g, " ");
  const hilly = text.match(/Kopcovitá etapa Praha[^\d]{0,40}(\d{1,2})\.\s*(\d{1,2})\.\s*(20\d{2})/i);
  const flat = text.match(/Rovinatá etapa[^\d]{0,40}(\d{1,2})\.\s*(\d{1,2})\.\s*(20\d{2})/i);
  if (hilly) {
    const startDate = validIsoDate(hilly[1]!, hilly[2]!, hilly[3]!);
    if (startDate) {
      pushOnce(events, seen, {
        externalId: `letape-cz-praha-${startDate}`,
        name: "L'Etape Czech Republic — Praha",
        startDate,
        placeText: "Praha",
        countryHint: "CZ",
        discipline: ["gran_fondo"],
        audience: "mixed",
        seriesName: SERIES_NAME,
        seriesSlug: SERIES_SLUG,
        seriesWebsite: SERIES_WEBSITE,
        sourceUrl: url.split("?")[0]!,
        websiteUrl: SERIES_WEBSITE,
        confidence: 0.88,
      });
    }
  }
  if (flat) {
    const startDate = validIsoDate(flat[1]!, flat[2]!, flat[3]!);
    if (startDate) {
      pushOnce(events, seen, {
        externalId: `letape-cz-pardubice-${startDate}`,
        name: "L'Etape Czech Republic — Pardubice",
        startDate,
        placeText: "Pardubice",
        countryHint: "CZ",
        discipline: ["gran_fondo"],
        audience: "mixed",
        seriesName: SERIES_NAME,
        seriesSlug: SERIES_SLUG,
        seriesWebsite: SERIES_WEBSITE,
        sourceUrl: url.split("?")[0]!,
        websiteUrl: SERIES_WEBSITE,
        confidence: 0.88,
      });
    }
  }

  return events;
}

/**
 * Extract discipline refinement (e.g. mountain time trial in Prachatice) and
 * route distances from a single stage detail page.
 */
export function parseLetapeCzechDetail(html: string): {
  discipline?: Discipline[];
  categories?: ParsedCategory[];
} {
  const $ = cheerio.load(html);
  const text = $("body").text().replace(/\s+/g, " ").trim();
  const f = fold(text);

  const isTt = /individualni\s+casovka|horska\s+casovka/.test(f);
  const discipline: Discipline[] | undefined = isTt
    ? ["tt", "hill_climb", "gran_fondo"]
    : undefined;

  const categories: ParsedCategory[] = [];
  const seen = new Set<string>();
  const namedRouteRe = /(Krátká|Střední|Dlouhá)\s+trasa\s*\(\s*(\d+(?:[.,]\d+)?)\s*km\s*\)/gi;
  let m: RegExpExecArray | null;
  while ((m = namedRouteRe.exec(text)) !== null) {
    const km = Number(m[2]!.replace(",", "."));
    const label = `${m[1]!} trasa (${m[2]!} km)`;
    if (Number.isFinite(km) && !seen.has(label)) {
      seen.add(label);
      categories.push({ name: label, distanceKm: km });
    }
  }
  if (isTt && categories.length === 0) {
    const ttMatch = text.match(/(\d+(?:[.,]\d+)?)\s*KM\s*\|\s*\+?(\d[\d\s]*)\s*M/i);
    if (ttMatch) {
      const km = Number(ttMatch[1]!.replace(",", "."));
      const elev = Number(ttMatch[2]!.replace(/\s+/g, ""));
      categories.push({
        name: "Horská časovka",
        ...(Number.isFinite(km) ? { distanceKm: km } : {}),
        ...(Number.isFinite(elev) ? { elevationM: elev } : {}),
      });
    }
  }

  return {
    ...(discipline ? { discipline } : {}),
    ...(categories.length > 0 ? { categories } : {}),
  };
}

/**
 * Optionally enrich L'Etape Czech Republic events from their dedicated stage
 * pages (identifies Prachatice's individual hill-climb time trial & distances).
 */
export async function enrichLetapeCzech(events: ParsedEvent[]): Promise<ParsedEvent[]> {
  return Promise.all(
    events.map(async (ev) => {
      const detailUrl = ev.websiteUrl;
      if (!detailUrl || detailUrl === SERIES_WEBSITE) return ev;
      const res = await fetchText(detailUrl, { timeoutMs: 10_000 }).catch(() => null);
      if (!res?.ok || !res.text) return ev;
      const detail = parseLetapeCzechDetail(res.text);
      return {
        ...ev,
        ...(detail.discipline ? { discipline: detail.discipline } : {}),
        ...(detail.categories && !ev.categories ? { categories: detail.categories } : {}),
      };
    }),
  );
}
