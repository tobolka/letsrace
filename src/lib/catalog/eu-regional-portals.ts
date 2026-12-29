import { load } from "cheerio";
import type { Discipline, ParsedEvent } from "@/lib/domain";
import type { PracticalDetails } from "@/lib/practical-details";

function clean(raw: string): string {
  return raw.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
}

function fold(raw: string): string {
  return raw.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

function decodeHtml(raw: string): string {
  return clean(load(`<span>${raw}</span>`).text());
}

function publicHttpsUrl(u: string | null | undefined): string | undefined {
  if (!u) return undefined;
  const s = u.trim();
  if (!/^https?:\/\//i.test(s)) return undefined;
  try {
    const parsed = new URL(s);
    if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password) return undefined;
    return parsed.toString();
  } catch {
    return undefined;
  }
}

function inferDiscipline(text: string): Discipline {
  const f = fold(text);
  if (/\b(?:cx|cyclocross|cyklokros|przelaj\w*|querfeldein)\b/.test(f)) return "cx";
  if (/\bgravel\b/.test(f)) return "gravel";
  if (/\benduro\b/.test(f)) return "enduro";
  if (/\b(?:downhill|dh|zjazd)\b/.test(f)) return "dh";
  if (/\b(?:bmx|pumptrack)\b/.test(f)) return "bmx";
  if (/\b(?:xco|cross[\s-]*country)\b/.test(f)) return "xco";
  if (/\b(?:xcm|mtb[\s-]*marat\w*|bikemarat\w*)\b/.test(f)) return "xcm";
  if (/\bmtb\b/.test(f)) return "mtb";
  if (/\b(?:zeitfahren|czasowk\w*|casovk\w*|time\s*trial|crono)\b/.test(f)) return "tt";
  if (/\b(?:kriterium|kryterium|criterium)\b/.test(f)) return "criterium";
  if (/\b(?:gran\s*fondo|granfondo)\b/.test(f)) return "gran_fondo";
  if (/\b(?:szos\w*|strassen\w*|road|strada)\b/.test(f)) return "road_race";
  return "road";
}

// ── 1. WordPress The Events Calendar (wzkol.pl, radsportverband-niedersachsen.de) ──

export const TRIBE_SOURCES = {
  wzkol: {
    host: "wzkol.pl",
    apiBase: "https://wzkol.pl/wp-json/tribe/events/v1/events",
    country: "PL" as const,
    label: "Wielkopolski Związek Kolarski",
  },
  niedersachsen: {
    host: "radsportverband-niedersachsen.de",
    apiBase: "https://radsportverband-niedersachsen.de/wp-json/tribe/events/v1/events",
    country: "DE" as const,
    label: "Radsportverband Niedersachsen",
  },
} as const;

export type TribeSourceKey = keyof typeof TRIBE_SOURCES;

export type TribeEventItem = {
  id: number;
  title: string;
  url: string;
  start_date: string;
  end_date?: string | null;
  website?: string | null;
  venue?: {
    venue?: string | null;
    address?: string | null;
    city?: string | null;
    zip?: string | null;
    country?: string | null;
  } | null;
  organizer?: Array<{
    organizer?: string | null;
    phone?: string | null;
    email?: string | null;
    website?: string | null;
  }> | null;
  categories?: Array<{ name?: string | null; slug?: string | null }> | null;
};

const TRIBE_NON_RACE = /\b(?:szkoleni\w*|kurs\b|zebrani\w*|kongres|gala|lehrgang|tagung|sitzung|versammlung|fortbildung|ausbildung|trainingslager|s[uú]stredenie|workshop|seminar|rtf\b|ctf\b|brevet|ausfahrt|radtouristik)\b/i;

export function isTribeCyclingRace(item: TribeEventItem): boolean {
  if (!item.id || !item.title || !item.url || !item.start_date) return false;
  const title = decodeHtml(item.title);
  if (!title || TRIBE_NON_RACE.test(title)) return false;
  const catText = (item.categories ?? []).map((c) => c.name ?? "").join(" ");
  if (TRIBE_NON_RACE.test(catText)) return false;
  return true;
}

export function tribeSourceFromExternalId(externalId: string | undefined): { key: TribeSourceKey; id: number } | null {
  if (!externalId) return null;
  const m = externalId.match(/^tribe:(wzkol|niedersachsen):(\d+)$/);
  if (!m) return null;
  return { key: m[1] as TribeSourceKey, id: Number(m[2]) };
}

export function tribeEventApiUrl(key: TribeSourceKey, id: number): string {
  return `${TRIBE_SOURCES[key].apiBase}/${id}`;
}

export function tribeParsedEvent(key: TribeSourceKey, item: TribeEventItem): ParsedEvent | null {
  if (!isTribeCyclingRace(item)) return null;
  const cfg = TRIBE_SOURCES[key];
  const title = decodeHtml(item.title);
  const startDate = item.start_date.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) return null;
  const endRaw = item.end_date?.slice(0, 10);
  const endDate = endRaw && /^\d{4}-\d{2}-\d{2}$/.test(endRaw) && endRaw > startDate ? endRaw : undefined;

  const place = clean(item.venue?.city || item.venue?.venue || "");
  if (!place) return null;
  const placeText = item.venue?.zip ? clean(`${item.venue.zip} ${place}`) : place;

  const catText = (item.categories ?? []).map((c) => c.name ?? "").join(" ");
  const disc = inferDiscipline(`${title} ${catText}`);
  const websiteUrl = publicHttpsUrl(item.website) ?? publicHttpsUrl(item.url);
  const fmtDate = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;
  const datePart = endDate ? `${fmtDate(startDate)} - ${fmtDate(endDate)}` : startDate;
  const quote = `${title} | ${datePart} | ${place} (${cfg.country}) | ${cfg.label}`.slice(0, 280);

  return {
    externalId: `tribe:${key}:${item.id}`,
    name: title,
    startDate,
    ...(endDate ? { endDate } : {}),
    placeText,
    countryHint: cfg.country,
    discipline: [disc],
    sourceUrl: item.url,
    ...(websiteUrl ? { websiteUrl } : {}),
    confidence: 0.88,
    evidence: {
      quote,
      sourceUrl: item.url,
      method: "tribe_events",
      version: "tribe-events-v1",
    },
  };
}

export function tribePracticalDetails(item: TribeEventItem, now = new Date().toISOString()): PracticalDetails {
  const year = Number(item.start_date.slice(0, 4));
  const out: PracticalDetails = {};
  const org = item.organizer?.[0];
  if (org?.organizer?.trim()) {
    const orgName = decodeHtml(org.organizer).slice(0, 200);
    const orgUrl = publicHttpsUrl(org.website);
    out.organizer = {
      value: {
        name: orgName,
        ...(orgUrl ? { url: orgUrl } : {}),
        ...(org.phone?.trim() && org.phone.trim().length >= 5 ? { phone: org.phone.trim().slice(0, 40) } : {}),
        ...(org.email?.trim() && /@/.test(org.email) ? { email: org.email.trim().slice(0, 200) } : {}),
      },
      sourceUrl: item.url,
      quote: `Organiser: ${orgName}`.slice(0, 300),
      checkedAt: now,
      editionYear: year,
      status: "current",
    };
  }
  return out;
}

// ── 2. Krono Service (kronoservice.com/it/eventi — Italy) ────────────────────

export type KronoServiceRow = {
  id: string;
  name: string;
  startDate: string;
  place: string;
  sportCode: string;
  discipline: Discipline;
  url: string;
  rawQuote: string;
};

const KRONO_CYCLING_CODES: Record<string, Discipline> = {
  CX: "cx",
  MTB: "mtb",
  XCO: "xco",
  XCM: "xcm",
  GF: "gran_fondo",
  STR: "road_race",
  CICL: "road",
  GRV: "gravel",
  GRAVEL: "gravel",
  END: "enduro",
  DH: "dh",
  CRONO: "tt",
};

export function parseKronoServiceList(html: string, listUrl: string): KronoServiceRow[] {
  const $ = load(html);
  const out: KronoServiceRow[] = [];
  const seen = new Set<string>();

  $('a[href*="dettaglio_gara?id="]').each((_, a) => {
    const href = $(a).attr("href");
    if (!href) return;
    let abs: string;
    try {
      const u = new URL(href, listUrl);
      if (u.protocol !== "https:" || !/(?:^|\.)kronoservice\.com$/i.test(u.hostname)) return;
      abs = u.toString();
    } catch {
      return;
    }
    const idMatch = abs.match(/[?&]id=(\d+)/);
    if (!idMatch) return;
    const id = idMatch[1]!;
    if (seen.has(id)) return;

    const card = $(a).closest("article, .card, .item, tr, li, div").first();
    const text = clean(card.text());
    const dateMatch = text.match(/\b(\d{2})\/(\d{2})\/(20\d{2})\b/);
    if (!dateMatch) return;
    const startDate = `${dateMatch[3]}-${dateMatch[2]}-${dateMatch[1]}`;

    const codeMatch = text.match(/\b([A-Z]{2,6})\s*$/);
    const sportCode = codeMatch?.[1] ?? "";
    const discipline = KRONO_CYCLING_CODES[sportCode];
    if (!discipline) return;

    // Extract title between date and "-<days>" countdown or region
    const afterDate = clean(text.slice(dateMatch.index! + dateMatch[0].length));
    const withoutCode = clean(afterDate.replace(/\s+[A-Z]{2,6}\s*$/, ""));
    const splitCountdown = withoutCode.match(/^(.+?)\s+-\d+\s+(.+)$/);
    const name = clean(splitCountdown?.[1] ?? withoutCode);
    const locationPart = clean(splitCountdown?.[2] ?? "");
    const townMatch = locationPart.match(/(?:^|-\s*)([^-(]+?)(?:\s*\([A-Z]{2}\))?$/);
    const place = clean(townMatch?.[1] ?? locationPart);
    if (!name || !place) return;

    seen.add(id);
    out.push({
      id,
      name,
      startDate,
      place,
      sportCode,
      discipline,
      url: abs,
      rawQuote: text.slice(0, 260),
    });
  });

  return out;
}

export function kronoServiceParsedEvent(row: KronoServiceRow): ParsedEvent {
  return {
    externalId: `kronoservice:${row.id}`,
    name: row.name,
    startDate: row.startDate,
    placeText: row.place,
    countryHint: "IT",
    discipline: [row.discipline],
    sourceUrl: row.url,
    websiteUrl: row.url,
    confidence: 0.88,
    evidence: {
      quote: row.rawQuote,
      sourceUrl: row.url,
      method: "kronoservice",
      version: "kronoservice-v1",
    },
  };
}
