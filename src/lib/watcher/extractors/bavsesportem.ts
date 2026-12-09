import * as cheerio from "cheerio";
import type { Discipline, ParsedEvent } from "@/lib/domain";
import { normalizeName } from "@/lib/domain";
import { dmy, fold, pushOnce } from "@/lib/watcher/extractors/parse-helpers";
import { fetchText } from "@/lib/watcher/http";

const SKIP_PATH_RE =
  /^\/(?:archiv-akci|blog|o-nas|sluzby-pro-poradatele|kontaktujte-nas|prehled-prihlasenych|podminky-ucasti-na-sportovni-akci|informace-o-ochrane-vasich-osobnich-udaju|zasady-cookies-eu)(?:\/|$)/i;

const EXCLUDED_SPORT_RE =
  /\b(?:triatlon\w*|duatlon\w*|kvadriatlon\w*|aquatlon\w*|bezeck\w*\s+(?:1\/2\s*)?(?:pul)?maraton\w*|lesn[ií]\s+pulmaraton|half[\s-]?marathon|beh\s*[·•-]\s*mtb|stafeta\s+ve\s+slozeni\s+beh|plavani|canicross|trailrun)\b/i;

const TITLE_EXCLUDED_RE =
  /\b(?:triatlon\w*|duatlon\w*|pulmaraton\w*|1\/2\s*maraton\w*|beh\b|bezeck\w*|orlice\s*cup)\b/i;

const CYCLING_SIGNAL_RE =
  /\b(?:cyklist\w*|mtb|xco|xcm|gravel|silnicn\w*|cyklokros|enduro|biker\w*|kolo)\b/i;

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

function inferDiscipline(text: string): Discipline[] {
  const f = fold(text);
  if (/\bgravel\b/.test(f)) return ["gravel"];
  if (/\b(?:1\/2\s*maraton|pulmaraton|maraton|50\s*km)\b/.test(f)) return ["xcm"];
  if (/\bxco\b/.test(f)) return ["xco"];
  if (/\bsilnic/.test(f)) return ["road_race"];
  return ["xcm"];
}

function stripHeaderFooterText($: cheerio.CheerioAPI): string {
  const clone = $("body").clone();
  clone.find("header, footer, nav, style, script").remove();
  const main = clone.find("main, .entry-content, article").first();
  const target = main.length ? main : clone;
  return target.text().replace(/\s+/g, " ").trim();
}

function parseHeroDetailPage(
  url: string,
  $: cheerio.CheerioAPI,
  minYear: number,
): ParsedEvent[] {
  const hero = $(".sak-race-hero").first();
  if (!hero.length) return [];

  const title = $("h1.entry-title, h1").first().text().replace(/\s+/g, " ").trim();
  if (!title) return [];

  const metaItems = hero
    .find(".sak-race-hero__meta-item")
    .toArray()
    .map((el) => $(el).text().replace(/\s+/g, " ").trim());

  let startDate: string | null = null;
  let placeText = "";
  for (const item of metaItems) {
    if (/^term[ií]n:/i.test(item)) {
      startDate = parseDotDate(item, minYear);
    } else if (/^m[ií]sto:/i.test(item)) {
      placeText = item.replace(/^m[ií]sto:\s*/i, "").trim();
    }
  }
  if (!startDate) return [];

  const contentText = stripHeaderFooterText($);
  const foldedTitle = fold(title);
  const foldedAll = fold(`${title} ${contentText.slice(0, 4000)}`);

  // Exclude running races & multisport relays/triathlons/duathlons (e.g. Orlice Cup, Choceňský půlmaraton)
  if (TITLE_EXCLUDED_RE.test(foldedTitle) && !CYCLING_SIGNAL_RE.test(foldedTitle)) return [];
  if (EXCLUDED_SPORT_RE.test(foldedAll)) return [];
  if (!CYCLING_SIGNAL_RE.test(foldedAll)) return [];

  const canonical =
    resolveUrl($('link[rel="canonical"]').attr("href"), url) ?? url;

  let registrationUrl: string | undefined;
  hero.find("a.sak-race-hero__button[href]").each((_, a) => {
    const btnText = fold($(a).text().replace(/\s+/g, " ").trim());
    const href = $(a).attr("href")?.trim() ?? "";
    if (!/registrovat/.test(btnText)) return;
    if (href.startsWith("#")) {
      registrationUrl = `${canonical.split("#")[0]}${href}`;
    } else {
      registrationUrl = resolveUrl(href, url);
    }
  });

  const hasPropozice = $("h2, h3, summary")
    .toArray()
    .some((el) => /\bpropozice\b/i.test($(el).text()));
  const regulationsUrl = hasPropozice ? canonical : undefined;

  const cleanName = title.replace(/\s+20\d{2}\s*$/, "").trim() || title;
  const externalId = `bavsesportem-${startDate}-${normalizeName(cleanName)}`;

  return [
    {
      externalId,
      name: cleanName,
      startDate,
      placeText: placeText || "Choceň",
      countryHint: "CZ",
      discipline: inferDiscipline(`${cleanName} ${contentText.slice(0, 2000)}`),
      audience: "mixed",
      sourceUrl: canonical,
      websiteUrl: canonical,
      ...(registrationUrl ? { registrationUrl } : {}),
      ...(regulationsUrl ? { regulationsUrl } : {}),
      confidence: 0.94,
      evidence: {
        quote: `${cleanName} | ${metaItems.join(" | ")}`.slice(0, 220),
        sourceUrl: canonical,
        method: "bavsesportem_hero",
        version: "1",
      },
    },
  ];
}

function parseCardListing(
  url: string,
  $: cheerio.CheerioAPI,
  minYear: number,
): ParsedEvent[] {
  const events: ParsedEvent[] = [];
  const seen = new Set<string>();

  $(".sak-race-card").each((_, el) => {
    const card = $(el);
    const rawTitle = card.find(".sak-race-card__title").text().replace(/\s+/g, " ").trim();
    const dateRaw = card.find(".sak-race-card__date").text().replace(/\s+/g, " ").trim();
    const placeText = card.find(".sak-race-card__location").text().replace(/\s+/g, " ").trim();
    const excerpt = card.find(".sak-race-card__excerpt").text().replace(/\s+/g, " ").trim();
    const href = resolveUrl(card.attr("href"), url) ?? url;

    if (!rawTitle) return;
    const folded = fold(`${rawTitle} ${excerpt} ${href}`);
    if (TITLE_EXCLUDED_RE.test(fold(rawTitle)) && !CYCLING_SIGNAL_RE.test(fold(rawTitle))) return;
    if (EXCLUDED_SPORT_RE.test(folded)) return;
    if (!CYCLING_SIGNAL_RE.test(folded)) return;

    const startDate = parseDotDate(dateRaw, minYear);
    if (!startDate) return;

    const cleanName = rawTitle.replace(/\s+20\d{2}\s*$/, "").trim() || rawTitle;
    const externalId = `bavsesportem-${startDate}-${normalizeName(cleanName)}`;

    pushOnce(events, seen, {
      externalId,
      name: cleanName,
      startDate,
      placeText: placeText || "Choceň",
      countryHint: "CZ",
      discipline: inferDiscipline(`${rawTitle} ${excerpt}`),
      audience: "mixed",
      sourceUrl: href,
      websiteUrl: href,
      confidence: 0.9,
      evidence: {
        quote: `${rawTitle} | ${dateRaw} | ${placeText}`.slice(0, 220),
        sourceUrl: url,
        method: "bavsesportem_card",
        version: "1",
      },
    });
  });

  return events;
}

/**
 * Synchronous parser for a `bavsesportem.cz` race page (`.sak-race-hero`) or
 * upcoming-races listing (`.sak-race-card`). Filters out running and
 * multisport events (triathlon/duathlon/relay).
 */
export function parseBavsesportemPage(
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
  if ($(".sak-race-hero").length > 0) {
    return parseHeroDetailPage(url, $, minYear);
  }
  if ($(".sak-race-card").length > 0) {
    return parseCardListing(url, $, minYear);
  }
  return [];
}

/**
 * Extract cycling races from `bavsesportem.cz`.
 * On `/` or `/nase-akce/`, follows each `.sak-race-card` page so multisport
 * relays/triathlons (e.g. Orlice Cup) and running races are reliably filtered
 * out based on their full Propozice text, and cycling races get registration
 * and regulations links.
 */
export async function parseBavsesportem(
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

  const $ = cheerio.load(html);
  if ($(".sak-race-hero").length > 0) {
    return parseHeroDetailPage(url, $, minYear);
  }

  const cardLinks = new Set<string>();
  $(".sak-race-card[href]").each((_, el) => {
    const abs = resolveUrl($(el).attr("href"), url);
    if (!abs) return;
    const rawTitle = $(el).find(".sak-race-card__title").text().replace(/\s+/g, " ").trim();
    if (EXCLUDED_SPORT_RE.test(fold(rawTitle))) return;
    cardLinks.add(abs);
  });

  if (cardLinks.size === 0) return [];

  const fetched = await Promise.all(
    [...cardLinks].map(async (link) => {
      const res = await fetchText(link, { timeoutMs: 12_000 }).catch(() => null);
      return res?.ok && res.text ? parseBavsesportemPage(link, res.text, minYear) : null;
    }),
  );

  // If network fetch failed for all cards, fall back to synchronous card extraction
  if (fetched.every((r) => r === null)) {
    return parseCardListing(url, $, minYear);
  }

  const events: ParsedEvent[] = [];
  const seen = new Set<string>();
  for (const ev of fetched.flatMap((r) => r ?? [])) {
    pushOnce(events, seen, ev);
  }
  return events;
}
