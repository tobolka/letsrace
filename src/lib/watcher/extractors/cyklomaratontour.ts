import * as cheerio from "cheerio";
import type { ParsedCategory, ParsedEvent } from "@/lib/domain";
import { normalizeName } from "@/lib/domain";
import { dmy, fold } from "@/lib/watcher/extractors/parse-helpers";

const SERIES_NAME = "Cyklomaraton";
const SERIES_SLUG = "cyklomaraton";
const SERIES_WEBSITE = "https://www.cyklomaratontour.cz/";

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

function parseCzechDate(raw: string): string | null {
  const numeric = raw.match(/(\d{1,2})\.\s*(\d{1,2})\.\s*(20\d{2})/);
  if (numeric) {
    return validIsoDate(numeric[1]!, numeric[2]!, numeric[3]!);
  }
  const named = fold(raw).match(/(\d{1,2})\.\s*([a-z]+)\s+(20\d{2})/);
  if (named) {
    const month = CZ_MONTHS[named[2]!];
    if (month) return validIsoDate(named[1]!, month, named[3]!);
  }
  return null;
}

function formatTitle(raw: string): string {
  const clean = raw.replace(/\s+/g, " ").trim();
  if (!clean) return "";
  // Convert all-caps titles like "DECATHLON CYKLOMARATON HRADEC KRÁLOVÉ" cleanly
  if (clean === clean.toUpperCase()) {
    return clean
      .toLowerCase()
      .split(" ")
      .filter(Boolean)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(" ");
  }
  return clean;
}

function extractCategories($: cheerio.CheerioAPI): ParsedCategory[] {
  const categories: ParsedCategory[] = [];
  const seen = new Set<string>();
  const bodyText = $("body").text().replace(/\s+/g, " ");

  if (/\b60\s*km\b/i.test(bodyText) && !seen.has("60km")) {
    seen.add("60km");
    categories.push({ name: "Cyklomaraton 60 km", distanceKm: 60, audience: "adults" });
  }
  if (/\b30\s*km\b/i.test(bodyText) && !seen.has("30km")) {
    seen.add("30km");
    categories.push({ name: "Cyklomaraton 30 km", distanceKm: 30, audience: "adults" });
  }
  if (/30\s*km[^.]{0,40}gravel|gravel[^.]{0,40}30\s*km/i.test(bodyText) && !seen.has("gravel")) {
    seen.add("gravel");
    categories.push({ name: "Gravel 30 km", distanceKm: 30, audience: "adults" });
  }
  if (/nn\s+kids\s+(?:race|cup)/i.test(bodyText) && !seen.has("kids")) {
    seen.add("kids");
    categories.push({
      name: "NN Kids Race",
      ageMin: 2,
      ageMax: 14,
      audience: "kids",
    });
  }

  return categories;
}

/**
 * Parse the active Decathlon Cyklomaraton race from `www.cyklomaratontour.cz/`.
 */
export function parseCyklomaratonTour(url: string, html: string): ParsedEvent[] {
  const $ = cheerio.load(html);

  // Extract structured fields from `.cmz-about table.propozice`
  const fields = new Map<string, string>();
  $(".cmz-about table.propozice tr, table.propozice tr").each((_, tr) => {
    const label = fold($(tr).find("th").first().text().replace(/\s+/g, " ").trim());
    const val = $(tr).find("td").last().text().replace(/\s+/g, " ").trim();
    if (label && val) fields.set(label, val);
  });

  const aboutTitle = $(".cmz-about h4").first().text().replace(/\s+/g, " ").trim();
  const heroTitle = $(".cmz-hero-title").first().text().replace(/\s+/g, " ").trim();
  const rawTitle = aboutTitle || heroTitle;
  if (!rawTitle) return [];
  const name = formatTitle(rawTitle);

  let startDate = fields.get("datum") ? parseCzechDate(fields.get("datum")!) : null;
  if (!startDate) {
    $(".cmz-facts li").each((_, li) => {
      if (startDate) return;
      startDate = parseCzechDate($(li).text());
    });
  }
  if (!startDate) return [];

  const venue = fields.get("misto") ?? "";
  const city =
    fields.get("misto prezentace") ||
    $(".cmz-fact-place").first().text().replace(/\s+/g, " ").trim() ||
    "Hradec Králové";

  const placeText =
    venue && !fold(venue).includes(fold(city)) ? `${venue}, ${city}` : venue || city;

  const regHref =
    $('.cmz-hero-btns a[href*="eventreg"]').first().attr("href") ||
    $('a[href*="eventreg.cz"]')
      .filter((_, a) => {
        const href = $(a).attr("href") ?? "";
        return !/vysledky|soubor_/i.test(href);
      })
      .first()
      .attr("href");
  const registrationUrl = resolveUrl(regHref, url);

  const rulesHref = $('a[href*="pravidla-zavodu"]').first().attr("href");
  const regulationsUrl = resolveUrl(rulesHref, url) ?? `${url.split("#")[0]!.split("?")[0]!}#propozice`;

  const bodyText = $("body").text().replace(/\s+/g, " ");
  const closeMatch = bodyText.match(/Online\s+registrace\s*[-–—]?\s*(?:jen\s*)?do\s+(\d{1,2})\.(\d{1,2})\.(20\d{2})/i);
  const registrationClosesAt = closeMatch
    ? (validIsoDate(closeMatch[1]!, closeMatch[2]!, closeMatch[3]!) ?? undefined)
    : undefined;

  const categories = extractCategories($);
  const hasGravel = /\bgravel\b/i.test(bodyText);
  const externalId = `cyklomaratontour-${startDate}-${normalizeName(name).replace(/\s+/g, "-")}`;

  return [
    {
      externalId,
      name,
      startDate,
      placeText,
      countryHint: "CZ",
      discipline: hasGravel ? ["xcm", "gravel"] : ["xcm"],
      audience: "mixed",
      ...(categories.length > 0 ? { categories } : {}),
      ...(registrationClosesAt ? { registrationClosesAt } : {}),
      seriesName: SERIES_NAME,
      seriesSlug: SERIES_SLUG,
      seriesWebsite: SERIES_WEBSITE,
      sourceUrl: url.split("?")[0]!,
      websiteUrl: SERIES_WEBSITE,
      ...(registrationUrl ? { registrationUrl } : {}),
      regulationsUrl,
      confidence: 0.94,
      evidence: {
        quote: `${name} | ${startDate} | ${placeText}`,
        sourceUrl: url,
        method: "cyklomaratontour_propozice",
        version: "1",
      },
    },
  ];
}
