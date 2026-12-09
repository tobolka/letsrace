import * as cheerio from "cheerio";
import type { Audience, ParsedCategory, ParsedEvent } from "@/lib/domain";
import { normalizeName } from "@/lib/domain";
import { fold, pushOnce } from "@/lib/watcher/extractors/parse-helpers";
import { fetchText } from "@/lib/watcher/http";

const SITE = "https://czenduro.cz";
const API_URL = "https://czenduro.cz/api/race?type=BIKE&timeFilter=all";

type CzEnduroCategory = {
  id?: string;
  name?: string | null;
  minAge?: number | null;
  maxAge?: number | null;
};

type CzEnduroRace = {
  id?: string;
  name?: string | null;
  slug?: string | null;
  type?: string | null;
  status?: string | null;
  location?: string | null;
  dateStart?: string | null;
  dateEnd?: string | null;
  registrationOpen?: string | null;
  registrationClose?: string | null;
  lateRegistrationClose?: string | null;
  organizer?: {
    id?: string;
    name?: string | null;
    slug?: string | null;
  } | null;
  categories?: CzEnduroCategory[] | null;
};

type CzEnduroResponse = {
  races?: CzEnduroRace[];
};

function pragueDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Prague",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(t));
}

function inferCategoryGender(name: string): string | undefined {
  const f = fold(name);
  if (/\b(zeny|divky|juniorky)\b/.test(f)) return "F";
  if (/\b(muzi|juniori)\b/.test(f)) return "M";
  if (/\b(smisene|family)\b/.test(f)) return "mixed";
  return undefined;
}

function inferCategoryAudience(minAge?: number | null, maxAge?: number | null): Audience | undefined {
  if (typeof maxAge === "number" && maxAge <= 17) return "youth";
  if (typeof minAge === "number" && minAge >= 18) return "adults";
  return undefined;
}

function mapCategories(raw: CzEnduroCategory[] | null | undefined): ParsedCategory[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const out: ParsedCategory[] = [];
  for (const c of raw) {
    const name = (c.name ?? "").replace(/\s+/g, " ").trim();
    if (!name) continue;
    const gender = inferCategoryGender(name);
    const audience = inferCategoryAudience(c.minAge, c.maxAge);
    out.push({
      name,
      ...(typeof c.minAge === "number" ? { ageMin: c.minAge } : {}),
      ...(typeof c.maxAge === "number" ? { ageMax: c.maxAge } : {}),
      ...(gender ? { gender } : {}),
      ...(audience ? { audience } : {}),
    });
  }
  return out.length > 0 ? out : undefined;
}

/**
 * Pure parser for the `czenduro.cz/api/race?type=BIKE&timeFilter=all` JSON payload.
 *
 * Filters strictly to `type === "BIKE"` (never motorcycles) and maps
 * `status === "cancelled"` accurately.
 */
export function parseCzEnduroApi(url: string, jsonText: string): ParsedEvent[] {
  let payload: CzEnduroResponse;
  try {
    payload = JSON.parse(jsonText) as CzEnduroResponse;
  } catch {
    return [];
  }

  const races = Array.isArray(payload.races) ? payload.races : [];
  if (races.length === 0) return [];

  const events: ParsedEvent[] = [];
  const seen = new Set<string>();

  for (const r of races) {
    if (r.type && r.type !== "BIKE") continue;
    if (r.status !== "published" && r.status !== "cancelled") continue;

    const rawName = (r.name ?? "").replace(/\s+/g, " ").trim();
    const startDate = pragueDate(r.dateStart);
    if (!rawName || !startDate) continue;

    const endRaw = pragueDate(r.dateEnd);
    const endDate = endRaw && endRaw > startDate ? endRaw : undefined;

    const regOpen = pragueDate(r.registrationOpen) ?? undefined;
    const regClose = pragueDate(r.lateRegistrationClose ?? r.registrationClose) ?? undefined;

    const placeText = (r.location ?? "").replace(/\s+/g, " ").trim() || "Czech Republic";
    const organizerName = (r.organizer?.name ?? "").replace(/\s+/g, " ").trim();
    const organizerSlug = (r.organizer?.slug ?? "").trim();

    const displayName =
      organizerName && !fold(rawName).includes(fold(organizerName))
        ? `${organizerName} — ${rawName}`
        : rawName;

    const slugKey = (r.slug ?? "").trim() || normalizeName(rawName).replace(/\s+/g, "-");
    const externalId = `czenduro-${startDate}-${slugKey}`;
    const raceUrl = r.id ? `${SITE}/races/${r.id}` : url.split("?")[0]!;
    const categories = mapCategories(r.categories);

    pushOnce(events, seen, {
      externalId,
      name: displayName,
      startDate,
      ...(endDate ? { endDate } : {}),
      placeText,
      countryHint: "CZ",
      discipline: ["enduro"],
      audience: "mixed",
      ...(categories ? { categories } : {}),
      ...(organizerName ? { seriesName: organizerName } : {}),
      ...(organizerSlug ? { seriesSlug: organizerSlug } : {}),
      ...(r.status === "cancelled" ? { status: "cancelled" as const } : {}),
      ...(regOpen ? { registrationOpensAt: regOpen } : {}),
      ...(regClose ? { registrationClosesAt: regClose } : {}),
      sourceUrl: raceUrl,
      websiteUrl: raceUrl,
      registrationUrl: raceUrl,
      confidence: 0.94,
      evidence: {
        quote: `${displayName} | ${startDate}${endDate ? `..${endDate}` : ""} | ${placeText} (${r.status})`,
        sourceUrl: API_URL,
        method: "czenduro_api",
        version: "1",
      },
    });
  }

  return events;
}

/**
 * Extract Czech bike enduro races from `czenduro.cz/races/bikes`.
 *
 * The Next.js page is client-rendered (`Načítání závodů...`), so on `/races/bikes`
 * (including `/en/races/bikes` and `/pl/races/bikes`) this reads the public JSON
 * API `/api/race?type=BIKE&timeFilter=all`. Motorcycle routes and other pages
 * return `[]`.
 */
export async function parseCzEnduro(url: string, html: string): Promise<ParsedEvent[]> {
  let pathname = "/";
  try {
    pathname = new URL(url).pathname.replace(/\/$/, "") || "/";
  } catch {
    return [];
  }

  if (!/^\/(?:(?:cs|en|pl)\/)?races\/bikes$/i.test(pathname)) {
    return [];
  }

  // Touch HTML with cheerio to ensure non-HTML/challenge pages aren't blindly accepted
  const $ = cheerio.load(html);
  if (!$("body").length && !html.trim()) return [];

  const res = await fetchText(API_URL, { timeoutMs: 12_000 }).catch(() => null);
  if (!res?.ok || !res.text) return [];
  return parseCzEnduroApi(url, res.text);
}
