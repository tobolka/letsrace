import { createServerSupabase } from "@/lib/supabase/server";
import { UPCOMING_EVENT_STATUSES } from "@/lib/event-visibility";
import { calendarDayDiff } from "@/lib/plan-changes";
import { PUBLIC_COUNTRY_CODES } from "@/lib/geo/europe";
import type { EventListItem } from "@/lib/events";

export type RawFeeItem = {
  label?: string | null;
  amount?: number | null;
  currency?: string | null;
  validUntil?: string | null;
};

export type EarlyBirdOffer = {
  /** ISO date YYYY-MM-DD when the current cheaper fee ends. */
  deadline: string;
  /** Days remaining from `today` (0 = ends today). */
  daysLeft: number;
  currentAmount: number;
  currency: string;
  /** Next wave price if published, or null when only "higher later" is known. */
  nextAmount: number | null;
  savings: number | null;
  label: string | null;
};

export type EarlyBirdRace = {
  event: EventListItem;
  offer: EarlyBirdOffer;
};

const MONTH_MAP: Record<string, number> = {
  ledna: 1, leden: 1, jan: 1, january: 1, januar: 1, stycznia: 1,
  unora: 2, unor: 2, feb: 2, february: 2, februar: 2, lutego: 2,
  brezna: 3, brezen: 3, mar: 3, march: 3, marz: 3, marca: 3,
  dubna: 4, duben: 4, apr: 4, april: 4, kwietnia: 4,
  kvetna: 5, kveten: 5, may: 5, mai: 5, maja: 5,
  cervna: 6, cerven: 6, jun: 6, june: 6, juni: 6, czerwca: 6,
  cervence: 7, cervenec: 7, jul: 7, july: 7, juli: 7, lipca: 7,
  srpna: 8, srpen: 8, aug: 8, august: 8, sierpnia: 8,
  zari: 9, sep: 9, sept: 9, september: 9, wrzesnia: 9,
  rijna: 10, rijen: 10, oct: 10, october: 10, oktober: 10, pazdziernika: 10,
  listopadu: 11, listopad: 11, nov: 11, november: 11, listopada: 11,
  prosince: 12, prosinec: 12, dec: 12, december: 12, dezember: 12, grudnia: 12,
};

function foldAscii(input: string): string {
  return input
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase();
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function validIsoDate(year: number, month: number, day: number): string | null {
  if (year < 2024 || year > 2035 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const iso = `${year}-${pad2(month)}-${pad2(day)}`;
  const d = new Date(`${iso}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  if (d.getUTCFullYear() !== year || d.getUTCMonth() + 1 !== month || d.getUTCDate() !== day) return null;
  return iso;
}

function inferYearForMonthDay(month: number, day: number, startDate: string): number {
  const startYear = Number(startDate.slice(0, 4));
  const startMonth = Number(startDate.slice(5, 7));
  const startDay = Number(startDate.slice(8, 10));
  if (!Number.isFinite(startYear)) return new Date().getUTCFullYear();
  if (month > startMonth || (month === startMonth && day > startDay)) {
    return startYear - 1;
  }
  return startYear;
}

/**
 * Parse a fee deadline date from `validUntil` or a human-written fee `label`
 * (e.g. "Do 31. prosince 2026", "Trasa A (Do 15. 3.)", "16. 3.–2. 4.", "bis 31.01.2027").
 */
export function parseFeeDeadline(item: RawFeeItem, startDate: string): string | null {
  if (item.validUntil && /^\d{4}-\d{2}-\d{2}$/.test(item.validUntil.trim())) {
    return item.validUntil.trim();
  }
  const label = item.label?.trim();
  if (!label) return null;
  const folded = foldAscii(label);

  // Open-ended post-deadline labels ("od 9. 4. / na místě", "from 1. 5.") are not deadlines.
  if (/\b(?:na miste|on[- ]?site|vor ort|od \d|from \d|ab \d)\b/.test(folded) && !/\b(?:do|bis|until|to)\b/.test(folded)) {
    return null;
  }

  // Range like "16. 3.–2. 4." or "3.–8. 4." -> end of range is the deadline
  const rangeFull = folded.match(/(\d{1,2})\.\s*(\d{1,2})\.\s*[–—-]\s*(\d{1,2})\.\s*(\d{1,2})\.(?:\s*(20\d{2}))?/);
  if (rangeFull) {
    const day = Number(rangeFull[3]);
    const month = Number(rangeFull[4]);
    const year = rangeFull[5] ? Number(rangeFull[5]) : inferYearForMonthDay(month, day, startDate);
    return validIsoDate(year, month, day);
  }
  const rangeSameMonth = folded.match(/(\d{1,2})\.\s*[–—-]\s*(\d{1,2})\.\s*(\d{1,2})\.(?:\s*(20\d{2}))?/);
  if (rangeSameMonth) {
    const day = Number(rangeSameMonth[2]);
    const month = Number(rangeSameMonth[3]);
    const year = rangeSameMonth[4] ? Number(rangeSameMonth[4]) : inferYearForMonthDay(month, day, startDate);
    return validIsoDate(year, month, day);
  }

  // Named month: "do 31. prosince 2026", "until 31 Dec 2026"
  const named = folded.match(/\b(?:do|bis|until|by|to)\s+(\d{1,2})\.?\s+([a-z]{3,12})(?:\s+(20\d{2}))?/);
  if (named) {
    const day = Number(named[1]);
    const month = MONTH_MAP[named[2]!];
    if (month) {
      const year = named[3] ? Number(named[3]) : inferYearForMonthDay(month, day, startDate);
      return validIsoDate(year, month, day);
    }
  }

  // Numeric: "do 31. 12. 2026", "bis 31.01.2027", "do 15. 3."
  const numeric = folded.match(/\b(?:do|bis|until|by|to)\s+(\d{1,2})\.\s*(\d{1,2})\.(?:\s*(20\d{2}))?/);
  if (numeric) {
    const day = Number(numeric[1]);
    const month = Number(numeric[2]);
    const year = numeric[3] ? Number(numeric[3]) : inferYearForMonthDay(month, day, startDate);
    return validIsoDate(year, month, day);
  }

  return null;
}

function trackKey(label: string | null | undefined): string {
  if (!label) return "";
  return foldAscii(label)
    .replace(/\b(?:do|bis|until|od|ab|from)\s+\d{1,2}\.\s*(?:\d{1,2}\.|[a-z]+)(?:\s*20\d{2})?/g, " ")
    .replace(/\d{1,2}\.\s*(?:\d{1,2}\.)?\s*[–—-]\s*\d{1,2}\.\s*\d{1,2}\.(?:\s*20\d{2})?/g, " ")
    .replace(/\d[\d\s]*\s*(?:kc|czk|eur|pln|€)/g, " ")
    .replace(/na miste|v kancelari zavodu|online|v roce 20\d{2}/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function isMinorTier(label: string | null | undefined): boolean {
  if (!label) return false;
  return /\b(?:deti|detske|kids|schuler|jugend|junior|1\/2|trasa b)\b/.test(foldAscii(label));
}

/**
 * Extracts the best upcoming early-bird fee deadline for a race, if any.
 * Returns null if the race has no active fee deadline within `maxDays` or if
 * the deadline is essentially race day (no genuine early-bird advantage).
 */
export function extractEarlyBirdOffer(
  fees: RawFeeItem[] | null | undefined,
  startDate: string,
  today: string,
  maxDays = 60,
): EarlyBirdOffer | null {
  if (!Array.isArray(fees) || fees.length === 0) return null;

  type ParsedTier = {
    amount: number;
    currency: string;
    deadline: string | null;
    label: string | null;
    track: string;
    minor: boolean;
  };

  const parsed: ParsedTier[] = [];
  for (const item of fees) {
    if (typeof item.amount !== "number" || !Number.isFinite(item.amount) || item.amount <= 0) continue;
    const currency = (item.currency || "CZK").toUpperCase();
    const deadline = parseFeeDeadline(item, startDate);
    parsed.push({
      amount: item.amount,
      currency,
      deadline,
      label: item.label?.trim() || null,
      track: trackKey(item.label),
      minor: isMinorTier(item.label),
    });
  }

  if (parsed.length === 0) return null;

  // Candidate active tiers: deadline >= today, within maxDays, and at least 5 days before race start
  // (or has a strictly higher subsequent tier — so we filter out "race-day closing" fees that don't actually rise).
  const active = parsed.filter((t) => {
    if (!t.deadline) return false;
    const daysLeft = calendarDayDiff(today, t.deadline);
    if (daysLeft < 0 || daysLeft > maxDays) return false;
    const daysBeforeRace = calendarDayDiff(t.deadline, startDate);
    return daysBeforeRace >= 5;
  });

  if (active.length === 0) return null;

  // Find soonest deadline; prefer adult/main tiers at that deadline.
  active.sort((a, b) => {
    const cmp = a.deadline!.localeCompare(b.deadline!);
    if (cmp !== 0) return cmp;
    if (a.minor !== b.minor) return a.minor ? 1 : -1;
    return b.amount - a.amount;
  });

  // Check if any candidate has a known next higher price; prefer one with a clear price jump at the soonest deadline.
  const soonestDeadline = active[0]!.deadline!;
  const atSoonest = active.filter((t) => t.deadline === soonestDeadline);

  let chosen = atSoonest[0]!;
  let chosenNext: number | null = null;

  for (const candidate of atSoonest) {
    const laterSameTrack = parsed
      .filter(
        (other) =>
          other.currency === candidate.currency &&
          other.amount > candidate.amount &&
          (!other.deadline || other.deadline > candidate.deadline!) &&
          (candidate.track ? other.track === candidate.track : true),
      )
      .sort((a, b) => a.amount - b.amount);

    const laterAny =
      laterSameTrack.length > 0
        ? laterSameTrack
        : parsed
            .filter(
              (other) =>
                other.currency === candidate.currency &&
                other.amount > candidate.amount &&
                other.minor === candidate.minor &&
                (!other.deadline || other.deadline > candidate.deadline!),
            )
            .sort((a, b) => a.amount - b.amount);

    const nextAmount = laterAny[0]?.amount ?? null;
    if (nextAmount != null) {
      chosen = candidate;
      chosenNext = nextAmount;
      break;
    }
  }

  // If no explicit next price exists AND the deadline is within 14 days of the race, it's probably just registration closing, not an early-bird discount.
  if (chosenNext == null && calendarDayDiff(chosen.deadline!, startDate) < 14) {
    return null;
  }

  const daysLeft = calendarDayDiff(today, chosen.deadline!);
  return {
    deadline: chosen.deadline!,
    daysLeft,
    currentAmount: chosen.amount,
    currency: chosen.currency,
    nextAmount: chosenNext,
    savings: chosenNext != null ? chosenNext - chosen.amount : null,
    label: chosen.label,
  };
}

export function formatFeeAmount(amount: number, currency: string, locale = "cs"): string {
  const num = new Intl.NumberFormat(locale === "en" ? "en-GB" : "cs-CZ", { maximumFractionDigits: 0 }).format(amount);
  const c = currency.toUpperCase();
  if (c === "CZK") return `${num} Kč`;
  if (c === "EUR") return `${num} €`;
  if (c === "PLN") return `${num} zł`;
  if (c === "CHF") return `${num} CHF`;
  return `${num} ${c}`;
}

/**
 * Loads upcoming public races with active early-bird fee deadlines from Supabase.
 */
export async function listEarlyBirdRaces(opts: {
  today: string;
  countryCode?: string | null;
  maxDays?: number;
  limit?: number;
}): Promise<EarlyBirdRace[]> {
  const supabase = createServerSupabase();
  const maxDays = opts.maxDays ?? 60;
  const listedSet = new Set<string>(PUBLIC_COUNTRY_CODES);

  const { data, error } = opts.countryCode
    ? await supabase
        .from("events")
        .select(
          "id, slug, name, start_date, end_date, disciplines, level, competition_type, status, registration_url, website_url, icon_url, og_image_url, practical_details, location:locations!inner(id, name, municipality, country_code, lat, lng)",
        )
        .eq("visibility", "public")
        .in("status", [...UPCOMING_EVENT_STATUSES])
        .eq("location.country_code", opts.countryCode.toUpperCase())
        .gte("start_date", opts.today)
        .not("practical_details->fees", "is", null)
        .order("start_date", { ascending: true })
        .limit(1000)
    : await supabase
        .from("events")
        .select(
          "id, slug, name, start_date, end_date, disciplines, level, competition_type, status, registration_url, website_url, icon_url, og_image_url, practical_details, location:locations(id, name, municipality, country_code, lat, lng)",
        )
        .eq("visibility", "public")
        .in("status", [...UPCOMING_EVENT_STATUSES])
        .gte("start_date", opts.today)
        .not("practical_details->fees", "is", null)
        .order("start_date", { ascending: true })
        .limit(1000);

  if (error || !data) return [];

  const results: EarlyBirdRace[] = [];
  for (const row of data) {
    const loc = Array.isArray(row.location) ? row.location[0] : row.location;
    const cc = loc?.country_code?.toUpperCase() ?? null;
    if (cc && !listedSet.has(cc)) continue;
    const rawFees = (row.practical_details as { fees?: { value?: RawFeeItem[] } } | null)?.fees?.value;
    const offer = extractEarlyBirdOffer(rawFees, String(row.start_date), opts.today, maxDays);
    if (!offer) continue;

    const event: EventListItem = {
      id: String(row.id),
      slug: String(row.slug),
      name: String(row.name),
      startDate: String(row.start_date),
      endDate: (row.end_date as string | null) ?? null,
      disciplines: (row.disciplines as string[] | null) ?? [],
      formats: [],
      audience: "all",
      ageCategories: [],
      ageConfidence: null,
      level: String(row.level ?? "amateur"),
      competitionType: String(row.competition_type ?? "race"),
      eventType: "race",
      visibility: "public",
      season: String(row.start_date).slice(0, 4),
      classLabel: null,
      uciClass: null,
      sourceKind: "official",
      lastSeenAt: null,
      status: String(row.status),
      registrationUrl: (row.registration_url as string | null) ?? null,
      websiteUrl: (row.website_url as string | null) ?? null,
      regulationsUrl: null,
      resultsUrl: null,
      listingUrl: null,
      iconUrl: (row.icon_url as string | null) ?? null,
      ogImageUrl: (row.og_image_url as string | null) ?? null,
      series: null,
      location:
        loc && cc
          ? {
              id: String(loc.id),
              name: (loc.name as string | null) ?? (loc.municipality as string | null) ?? cc,
              municipality: (loc.municipality as string | null) ?? null,
              countryCode: cc,
              lat: typeof loc.lat === "number" ? loc.lat : null,
              lng: typeof loc.lng === "number" ? loc.lng : null,
            }
          : null,
    };

    results.push({ event, offer });
  }

  results.sort((a, b) => {
    const d = a.offer.deadline.localeCompare(b.offer.deadline);
    if (d !== 0) return d;
    return a.event.startDate.localeCompare(b.event.startDate);
  });

  return opts.limit ? results.slice(0, opts.limit) : results;
}
