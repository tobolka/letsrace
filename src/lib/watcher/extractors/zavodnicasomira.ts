import * as cheerio from "cheerio";
import type { Discipline, ParsedCategory, ParsedEvent } from "@/lib/domain";
import { normalizeName } from "@/lib/domain";
import { dmy, fold, pushOnce } from "@/lib/watcher/extractors/parse-helpers";

type RawVinextRace = {
  id?: string;
  name?: string;
  discipline?: string;
  place?: string;
  region?: string;
  year?: number;
  date?: string;
  editionLabel?: string;
  links?: {
    website?: string;
    registration?: string;
    startList?: string;
    results?: string;
  };
  pages?: {
    info?: { mode?: string; url?: string };
    registration?: { mode?: string; url?: string };
    results?: { mode?: string; url?: string };
  };
  details?: {
    officialWebsite?: string;
    registrationOpensAt?: string;
    registrationClosesAt?: string;
    status?: string;
    distances?: { label?: string; km?: number }[];
  };
};

const CZ_MONTHS_GEN: Record<string, string> = {
  ledna: "01",
  unora: "02",
  brezna: "03",
  dubna: "04",
  kvetna: "05",
  cervna: "06",
  cervence: "07",
  srpna: "08",
  zari: "09",
  rijna: "10",
  listopadu: "11",
  prosince: "12",
};

const NON_CYCLING_RE =
  /motokros|pitbike|rallycross|beh\b|behy\b|triatlon|duatlon|lyz|psy\b|prekazk/i;
const CYCLING_RE = /cyklist|mtb|gravel|cyklokros|\bcx\b|bmx|enduro|silnicn.*kolo/i;
const NON_RACE_RE = /vyhlaseni|soustredeni|skoleni|schuze|galavecer/i;

function isCyclingDiscipline(discipline: string): boolean {
  const f = fold(discipline);
  if (!f || NON_CYCLING_RE.test(f)) return false;
  return CYCLING_RE.test(f);
}

function inferDiscipline(discipline: string, name: string): Discipline[] {
  const f = fold(`${discipline} ${name}`);
  if (/cyklokros|\bcx\b/.test(f)) return ["cx"];
  if (/gravel/.test(f)) return ["gravel"];
  if (/enduro/.test(f)) return ["enduro"];
  if (/\bbmx\b/.test(f)) return ["bmx"];
  if (/silnic/.test(f) && /cykl/.test(f)) return ["road"];
  return ["mtb"];
}

function resolveHttpUrl(raw: unknown, base: string): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "$undefined") return undefined;
  try {
    const u = new URL(trimmed, base);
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

/** Extract a balanced JSON array starting at `[` inside a decoded RSC chunk. */
function extractJsonArrayAt(text: string, openBracketIdx: number): string | null {
  if (text[openBracketIdx] !== "[") return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = openBracketIdx; i < text.length; i++) {
    const ch = text[i]!;
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === "[") {
      depth++;
    } else if (ch === "]") {
      depth--;
      if (depth === 0) return text.slice(openBracketIdx, i + 1);
    }
  }
  return null;
}

function extractInitialRacesFromScripts($: cheerio.CheerioAPI): RawVinextRace[] {
  const out: RawVinextRace[] = [];
  $("script").each((_, el) => {
    const scriptText = $(el).html() || "";
    if (!scriptText.includes("initialRaces")) return;
    const pushRe = /\.push\("((?:[^"\\]|\\.)*)"\)/g;
    for (const m of scriptText.matchAll(pushRe)) {
      let decoded: string;
      try {
        decoded = JSON.parse(`"${m[1]}"`) as string;
      } catch {
        continue;
      }
      const keyIdx = decoded.indexOf('"initialRaces":[');
      if (keyIdx < 0) continue;
      const arrText = extractJsonArrayAt(decoded, keyIdx + '"initialRaces":'.length);
      if (!arrText) continue;
      try {
        const parsed = JSON.parse(arrText);
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (item && typeof item === "object") out.push(item as RawVinextRace);
          }
        }
      } catch {
        // ignore malformed chunk
      }
    }
  });
  return out;
}

function cleanPlace(place: unknown, region: unknown): string {
  const p = typeof place === "string" && place !== "$undefined" ? place.replace(/\s+/g, " ").trim() : "";
  if (p && !/m[ií]sto bude up[rř]esn[eě]no/i.test(p)) return p;
  const r = typeof region === "string" && region !== "$undefined" ? region.replace(/\s+/g, " ").trim() : "";
  return r || "Czech Republic";
}

function parseFromDomCards($: cheerio.CheerioAPI, url: string): ParsedEvent[] {
  const events: ParsedEvent[] = [];
  const seen = new Set<string>();
  $("article.calendar-race-card").each((_, card) => {
    const main = $(card).find(".calendar-race-main").first();
    const cardText = $(card).text().replace(/\s+/g, " ").trim();
    const nameLink = main.find("h2 a, h3 a, a").first();
    const name = nameLink.text().replace(/\s+/g, " ").trim();
    if (!name || NON_RACE_RE.test(fold(name))) return;

    const discText =
      main.find(".calendar-race-discipline, [class*=discipline], [class*=badge]").first().text().trim() ||
      cardText;
    if (!isCyclingDiscipline(discText)) return;

    const dateMatch = cardText.match(/(\d{1,2})\.\s*([a-zá-ž]+)\s+(20\d{2})/i);
    if (!dateMatch) return;
    const month = CZ_MONTHS_GEN[fold(dateMatch[2]!)];
    if (!month) return;
    const startDate = dmy(dateMatch[1]!, month, dateMatch[3]!);

    const place =
      main.find("[class*=place], [class*=location]").first().text().replace(/\s+/g, " ").trim() ||
      "Czech Republic";
    const href = nameLink.attr("href");
    const websiteUrl = resolveHttpUrl(href, url);
    const externalId = `zavodnicasomira-${startDate}-${normalizeName(name)}`;

    pushOnce(events, seen, {
      externalId,
      name,
      startDate,
      placeText: place,
      countryHint: "CZ",
      discipline: inferDiscipline(discText, name),
      audience: "mixed",
      sourceUrl: url,
      websiteUrl,
      confidence: place !== "Czech Republic" ? 0.88 : 0.78,
      evidence: {
        quote: cardText.slice(0, 300),
        sourceUrl: url,
        method: "zavodnicasomira_dom",
        version: "1",
      },
    });
  });
  return events;
}

/**
 * Parse cycling races from zavodnicasomira.cz/zavody.
 *
 * The Vinext SSR payload embeds the full multi-year `initialRaces` array inside
 * `self.__VINEXT_RSC_CHUNKS__`, while the visible DOM cards only show the active
 * year filter. Filters strictly to cycling disciplines and races with explicit
 * ISO dates, skipping non-cycling sports and undated historical placeholders.
 */
export function parseZavodniCasomira(url: string, html: string): ParsedEvent[] {
  const $ = cheerio.load(html);
  const rawRaces = extractInitialRacesFromScripts($);
  const events: ParsedEvent[] = [];
  const seen = new Set<string>();

  for (const r of rawRaces) {
    const name = typeof r.name === "string" ? r.name.replace(/\s+/g, " ").trim() : "";
    const disc = typeof r.discipline === "string" ? r.discipline.trim() : "";
    if (!name || !disc || !isCyclingDiscipline(disc)) continue;
    if (NON_RACE_RE.test(fold(name))) continue;

    const startDate = validIsoDate(r.date);
    if (!startDate) continue;

    const placeText = cleanPlace(r.place, r.region);
    const externalId = `zavodnicasomira-${startDate}-${normalizeName(name)}`;

    const officialWebsite = resolveHttpUrl(r.details?.officialWebsite, url);
    const linkWebsite = resolveHttpUrl(r.links?.website, url);
    const infoUrl = resolveHttpUrl(r.pages?.info?.url, url);
    const sourceUrl =
      linkWebsite && linkWebsite.includes("zavodnicasomira.cz")
        ? linkWebsite
        : infoUrl && infoUrl.includes("zavodnicasomira.cz")
          ? infoUrl
          : url;
    const websiteUrl = officialWebsite ?? linkWebsite ?? infoUrl;

    const registrationUrl =
      r.pages?.registration?.mode !== "none"
        ? resolveHttpUrl(r.links?.registration ?? r.pages?.registration?.url, url)
        : undefined;
    const resultsUrl =
      r.pages?.results?.mode !== "none"
        ? resolveHttpUrl(r.links?.results ?? r.pages?.results?.url, url)
        : undefined;

    const categories: ParsedCategory[] = Array.isArray(r.details?.distances)
      ? r.details.distances
          .filter((d) => d && typeof d.label === "string" && d.label.trim().length > 0)
          .map((d) => ({
            name: d.label!.replace(/\s+/g, " ").trim(),
            ...(typeof d.km === "number" && Number.isFinite(d.km) ? { distanceKm: d.km } : {}),
          }))
      : [];

    const regOpens = validIsoDate(r.details?.registrationOpensAt);
    const regCloses = validIsoDate(r.details?.registrationClosesAt);

    pushOnce(events, seen, {
      externalId,
      name,
      startDate,
      placeText,
      countryHint: "CZ",
      discipline: inferDiscipline(disc, name),
      audience: "mixed",
      ...(categories.length ? { categories } : {}),
      sourceUrl,
      ...(websiteUrl ? { websiteUrl } : {}),
      ...(registrationUrl ? { registrationUrl } : {}),
      ...(resultsUrl ? { resultsUrl } : {}),
      ...(regOpens ? { registrationOpensAt: regOpens } : {}),
      ...(regCloses ? { registrationClosesAt: regCloses } : {}),
      ...(r.details?.status === "cancelled" ? { status: "cancelled" as const } : {}),
      confidence: placeText !== "Czech Republic" ? 0.92 : 0.8,
      evidence: {
        quote: `${name} | ${disc} | ${startDate} | ${placeText}`,
        sourceUrl: url,
        method: "zavodnicasomira_rsc",
        version: "1",
      },
    });
  }

  if (events.length > 0) return events;
  return parseFromDomCards($, url);
}
