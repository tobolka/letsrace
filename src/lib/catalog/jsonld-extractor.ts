import * as cheerio from "cheerio";
import { z } from "zod";
import { countryFromLabel } from "@/lib/geo/country-label";
import {
  practicalDetailsSchema,
  practicalValueSchemas,
  publicLink,
  type PracticalDetails,
} from "@/lib/practical-details";
import { isAggregatorUrl } from "@/lib/watcher/public-url";
import {
  isAccountOrNewsletterUrl,
  isRegistrationPlatformUrl,
  isSeriesRegistrationHubUrl,
  isStartListUrl,
} from "@/lib/watcher/registration-url";

export type JsonLdRaceContext = {
  name: string;
  startDate: string;
  municipality?: string | null;
  country?: string | null;
};

export type JsonLdPracticalResult = {
  details: PracticalDetails;
  registrationUrl?: string;
  method: "jsonld";
};

type JsonRecord = Record<string, unknown>;

const DAY_MS = 86_400_000;
const GENERIC_RACE_WORDS = new Set([
  "tour", "cup", "pro", "mtb", "cycling", "race", "maraton", "marathon",
  "challenge", "series", "pohar", "zavod", "grand", "prix", "gran", "fondo",
]);
const NON_REGISTRATION_HOST = /facebook\.com|instagram\.com|youtube\.com|twitter\.com|x\.com|tiktok\.com|strava\.com|komoot|garmin|linkedin\.com/i;
const REGISTRATION_PATH_HINT = /\/(?:prihlask|tickets?|vstupen|platba|checkout|shop|order|koupit|objednat|enroll|anmeldung|inscri|regist|entry)/i;

const fold = (value: string) =>
  value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();

const cleanText = (value: unknown, max = 200): string | undefined => {
  if (typeof value !== "string") return undefined;
  const trimmed = value.replace(/\s+/g, " ").trim();
  return trimmed ? trimmed.slice(0, max) : undefined;
};

function absoluteLink(raw: unknown, base: string): string | undefined {
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  try {
    const resolved = new URL(raw.trim(), base).href;
    return publicLink.safeParse(resolved).success ? resolved : undefined;
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function asArray<T>(value: T | T[] | null | undefined): T[] {
  if (value == null) return [];
  return Array.isArray(value) ? value : [value];
}

function isEventNode(node: JsonRecord): boolean {
  return asArray(node["@type"] as string | string[] | undefined).some((raw) => {
    const normalized = String(raw).replace(/^https?:\/\/schema\.org\/|^schema:/i, "").trim();
    return /^(?:Sports)?Event$/i.test(normalized);
  });
}

function collectEventNodes(root: unknown): JsonRecord[] {
  const events: JsonRecord[] = [];
  const seen = new Set<unknown>();
  const visit = (value: unknown) => {
    if (!value || typeof value !== "object" || seen.has(value)) return;
    seen.add(value);
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    const obj = value as JsonRecord;
    if (isEventNode(obj)) events.push(obj);
    for (const child of Object.values(obj)) {
      if (child && typeof child === "object") visit(child);
    }
  };
  visit(root);
  return events;
}

type ParsedNodeDate = {
  year: number;
  isoDate?: string;
  time?: string;
};

function parseNodeDate(raw: unknown): ParsedNodeDate | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(trimmed);
  if (iso) {
    const isoDate = `${iso[1]}-${iso[2]}-${iso[3]}`;
    const parsedMs = Date.parse(`${isoDate}T00:00:00Z`);
    if (Number.isNaN(parsedMs)) return null;
    let time: string | undefined;
    if (iso[4] && iso[5]) {
      const hh = Number(iso[4]);
      const mm = Number(iso[5]);
      const ss = iso[6] ? Number(iso[6]) : 0;
      if (hh <= 23 && mm <= 59 && ss <= 59 && !(hh === 0 && mm === 0 && ss === 0)) {
        time = iso[6] && iso[6] !== "00" ? `${iso[4]}:${iso[5]}:${iso[6]}` : `${iso[4]}:${iso[5]}`;
      }
    }
    return { year: Number(iso[1]), isoDate, time };
  }
  const dot = /^(\d{1,2})\.\s*(\d{1,2})\.\s*(20\d{2})$/.exec(trimmed);
  if (dot) {
    const isoDate = `${dot[3]}-${dot[2]!.padStart(2, "0")}-${dot[1]!.padStart(2, "0")}`;
    const parsedMs = Date.parse(`${isoDate}T00:00:00Z`);
    if (Number.isNaN(parsedMs)) return null;
    return { year: Number(dot[3]), isoDate };
  }
  const yearOnly = /^(20\d{2})$/.exec(trimmed);
  if (yearOnly) return { year: Number(yearOnly[1]) };
  return null;
}

function dateMatchesRace(parsed: ParsedNodeDate, raceStartDate: string): { matches: boolean; exact: boolean } {
  const raceYear = Number(raceStartDate.slice(0, 4));
  if (parsed.year !== raceYear) return { matches: false, exact: false };
  if (!parsed.isoDate) return { matches: true, exact: false };
  const diff = Math.abs(Date.parse(`${parsed.isoDate}T00:00:00Z`) - Date.parse(`${raceStartDate}T00:00:00Z`));
  return { matches: diff <= 3 * DAY_MS, exact: parsed.isoDate === raceStartDate };
}

function raceWords(name: string): string[] {
  return (fold(name).replace(/\b20\d{2}\b/g, "").match(/[\p{L}\p{N}]{3,}/gu) ?? [])
    .filter((word) => !GENERIC_RACE_WORDS.has(word));
}

function locationSearchText(location: unknown): string {
  if (typeof location === "string") return fold(location);
  if (!isRecord(location)) return "";
  const parts = [cleanText(location.name)];
  if (typeof location.address === "string") parts.push(cleanText(location.address));
  else if (isRecord(location.address)) {
    parts.push(cleanText(location.address.addressLocality), cleanText(location.address.streetAddress));
  }
  return fold(parts.filter(Boolean).join(" "));
}

/** Skip past a single JSON string or nested value inside raw JSON-LD text so quotes stay verbatim. */
function scanJsonValueEnd(text: string, valueStart: number): number {
  let i = valueStart;
  while (i < text.length && /\s/.test(text[i]!)) i++;
  if (i >= text.length) return i;
  const first = text[i];
  if (first === '"') {
    i++;
    while (i < text.length) {
      if (text[i] === "\\") { i += 2; continue; }
      if (text[i] === '"') return i + 1;
      i++;
    }
    return text.length;
  }
  if (first === "{" || first === "[") {
    let depth = 0;
    let inString = false;
    while (i < text.length) {
      const ch = text[i]!;
      if (inString) {
        if (ch === "\\") { i += 2; continue; }
        if (ch === '"') inString = false;
      } else {
        if (ch === '"') inString = true;
        else if (ch === "{" || ch === "[") depth++;
        else if (ch === "}" || ch === "]") {
          depth--;
          if (depth === 0) return i + 1;
        }
      }
      i++;
    }
    return text.length;
  }
  while (i < text.length && !/[,}\]\n]/.test(text[i]!)) i++;
  return i;
}

function findNodeSlice(rawScript: string, node: JsonRecord): string {
  const anchors = [
    typeof node.name === "string" ? node.name : null,
    typeof node.startDate === "string" ? node.startDate : null,
    typeof node["@id"] === "string" ? node["@id"] : null,
  ].filter((a): a is string => Boolean(a && a.length >= 4));

  for (const anchor of anchors) {
    const pos = rawScript.indexOf(anchor);
    if (pos < 0) continue;
    // Walk backwards to the enclosing '{' outside strings at depth 0.
    let depth = 0;
    let inString = false;
    for (let i = pos; i >= 0; i--) {
      const ch = rawScript[i]!;
      if (ch === '"' && rawScript[i - 1] !== "\\") inString = !inString;
      if (inString) continue;
      if (ch === "}" || ch === "]") depth++;
      else if (ch === "[") depth = Math.max(0, depth - 1);
      else if (ch === "{") {
        if (depth === 0) {
          const end = scanJsonValueEnd(rawScript, i);
          const candidate = rawScript.slice(i, end);
          if (anchors.every((a) => candidate.includes(a))) return candidate;
        } else {
          depth--;
        }
      }
    }
  }
  return rawScript;
}

function verbatimPropertyQuote(scope: string, prop: string, fallbackValue: unknown): string {
  const escapedProp = prop.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`"${escapedProp}"\\s*:`).exec(scope);
  if (match) {
    const end = scanJsonValueEnd(scope, match.index + match[0].length);
    const slice = scope.slice(match.index, end).trim();
    if (slice.length >= 8) return slice.slice(0, 1500);
  }
  const serialized = JSON.stringify({ [prop]: fallbackValue });
  return serialized.length >= 8 ? serialized.slice(0, 1500) : serialized.padEnd(8, " ");
}

function verbatimItemQuote(scope: string, item: unknown): string {
  if (isRecord(item)) {
    const keyVal = [item.name, item.price, item.url].find((v) => typeof v === "string" || typeof v === "number");
    if (keyVal !== undefined) {
      const token = String(keyVal);
      const at = scope.indexOf(token);
      if (at >= 0) {
        let depth = 0;
        for (let i = at; i >= 0; i--) {
          if (scope[i] === "}") depth++;
          else if (scope[i] === "{") {
            if (depth === 0) {
              const slice = scope.slice(i, scanJsonValueEnd(scope, i)).trim();
              if (slice.length >= 5) return slice.slice(0, 1500);
              break;
            }
            depth--;
          }
        }
      }
    }
  }
  const serialized = JSON.stringify(item);
  return serialized.length >= 5 ? serialized.slice(0, 1500) : serialized.padEnd(5, " ");
}

function normalizeCurrency(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const upper = raw.trim().toUpperCase().replace(/\.$/, "");
  const aliases: Record<string, string> = {
    "€": "EUR",
    "EURO": "EUR",
    "KČ": "CZK",
    "KC": "CZK",
    "ZŁ": "PLN",
    "ZL": "PLN",
    "SFR": "CHF",
    "FR": "CHF",
  };
  const code = aliases[upper] ?? upper;
  return /^[A-Z]{3}$/.test(code) ? code : undefined;
}

function resolveCountryCode(raw: unknown): string | undefined {
  const text = cleanText(isRecord(raw) ? raw.name : raw, 80);
  if (!text) return undefined;
  const mapped = countryFromLabel(text);
  if (mapped) return mapped;
  return /^[A-Z]{2}$/i.test(text) ? text.toUpperCase() : undefined;
}

function isValidRegistrationUrl(candidate: string, pageUrl: string): boolean {
  if (!publicLink.safeParse(candidate).success) return false;
  if (
    isAccountOrNewsletterUrl(candidate) ||
    isSeriesRegistrationHubUrl(candidate) ||
    isStartListUrl(candidate) ||
    NON_REGISTRATION_HOST.test(candidate)
  ) {
    return false;
  }
  if (isRegistrationPlatformUrl(candidate)) return true;
  if (isAggregatorUrl(candidate)) return false;
  try {
    const parsed = new URL(candidate);
    const page = new URL(pageUrl);
    if (REGISTRATION_PATH_HINT.test(`${parsed.pathname}${parsed.search}`)) return true;
    const hasNonRootPath = parsed.pathname.replace(/\/+$/, "").length > 0;
    return parsed.hostname !== page.hostname && hasNonRootPath;
  } catch {
    return false;
  }
}

function extractVenue(node: JsonRecord, scope: string) {
  const candidates = asArray(node.location as unknown);
  for (const loc of candidates) {
    if (typeof loc === "string") {
      const name = cleanText(loc);
      if (!name || /^https?:\/\//i.test(name) || /^(?:online|virtual)$/i.test(name)) continue;
      const value = { name, precision: "venue" as const };
      if (practicalValueSchemas.venue.safeParse(value).success) {
        return { value, quote: verbatimPropertyQuote(scope, "location", loc) };
      }
      continue;
    }
    if (!isRecord(loc)) continue;
    const addr = isRecord(loc.address) ? loc.address : undefined;
    const rawName = cleanText(loc.name);
    const streetAddress = cleanText(addr?.streetAddress) ?? (typeof loc.address === "string" ? cleanText(loc.address) : undefined);
    const locality = cleanText(addr?.addressLocality);
    const postalCode = addr?.postalCode !== undefined ? cleanText(String(addr.postalCode), 20) : undefined;
    const countryCode = resolveCountryCode(addr?.addressCountry);

    const geoObj = asArray(loc.geo as unknown).find(isRecord);
    const lat = geoObj?.latitude !== undefined ? Number(String(geoObj.latitude).replace(",", ".")) : NaN;
    const lng = geoObj?.longitude !== undefined ? Number(String(geoObj.longitude).replace(",", ".")) : NaN;
    const hasGeo =
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      lat >= -90 &&
      lat <= 90 &&
      lng >= -180 &&
      lng <= 180 &&
      !(lat === 0 && lng === 0);

    const name = rawName ?? locality ?? streetAddress;
    if (!name || /^https?:\/\//i.test(name) || /^(?:online|virtual)$/i.test(name)) continue;

    const precision: "venue" | "municipality" =
      !rawName && locality && !streetAddress && !hasGeo
        ? "municipality"
        : rawName && locality && fold(rawName) === fold(locality) && !streetAddress && !hasGeo
          ? "municipality"
          : "venue";

    const candidateValue = {
      name,
      ...(streetAddress ? { streetAddress } : {}),
      ...(postalCode ? { postalCode } : {}),
      ...(locality ? { locality } : {}),
      ...(countryCode ? { countryCode } : {}),
      precision,
      ...(hasGeo ? { lat, lng } : {}),
    };
    const parsed = practicalValueSchemas.venue.safeParse(candidateValue);
    if (parsed.success) {
      return { value: parsed.data, quote: verbatimPropertyQuote(scope, "location", loc) };
    }
  }
  return null;
}

function extractOrganizer(node: JsonRecord, scope: string, base: string) {
  for (const org of asArray(node.organizer as unknown)) {
    if (typeof org === "string") {
      const name = cleanText(org);
      if (!name) continue;
      const parsed = practicalValueSchemas.organizer.safeParse({ name });
      if (parsed.success) return { value: parsed.data, quote: verbatimPropertyQuote(scope, "organizer", org) };
      continue;
    }
    if (!isRecord(org)) continue;
    const name = cleanText(org.name);
    if (!name) continue;
    const rawEmail = typeof org.email === "string" ? org.email.replace(/^mailto:/i, "").trim() : undefined;
    const email = rawEmail && z.string().trim().email().max(200).safeParse(rawEmail).success ? rawEmail : undefined;
    const orgUrl = absoluteLink(org.url, base);
    const rawPhone = typeof org.telephone === "string" ? org.telephone.trim() : undefined;
    const phone = rawPhone && z.string().trim().min(5).max(40).safeParse(rawPhone).success ? rawPhone : undefined;
    const parsed = practicalValueSchemas.organizer.safeParse({
      name,
      ...(orgUrl ? { url: orgUrl } : {}),
      ...(phone ? { phone } : {}),
      ...(email ? { email } : {}),
    });
    if (parsed.success) {
      return { value: parsed.data, quote: verbatimPropertyQuote(scope, "organizer", org) };
    }
  }
  return null;
}

function flattenOffers(rawOffers: unknown): JsonRecord[] {
  const out: JsonRecord[] = [];
  for (const item of asArray(rawOffers as unknown)) {
    if (!isRecord(item)) continue;
    if (Array.isArray(item.offers)) {
      for (const nested of item.offers) if (isRecord(nested)) out.push(nested);
    } else {
      out.push(item);
    }
  }
  return out;
}

function extractFeesAndRegistration(
  node: JsonRecord,
  scope: string,
  pageUrl: string,
  base: string,
  checkedAt: string,
) {
  const offers = flattenOffers(node.offers);
  if (!offers.length) return { fees: null, registrationUrl: undefined };

  const offerScope = verbatimPropertyQuote(scope, "offers", node.offers);
  const rows: z.infer<typeof practicalValueSchemas.fees> = [];
  let registrationUrl: string | undefined;

  for (const offer of offers) {
    const offerUrl = absoluteLink(offer.url, base);
    if (offerUrl && !registrationUrl && isValidRegistrationUrl(offerUrl, pageUrl)) {
      registrationUrl = offerUrl;
    }

    const rawPrice = offer.price ?? offer.lowPrice;
    const amount =
      typeof rawPrice === "number"
        ? rawPrice
        : typeof rawPrice === "string"
          ? Number(rawPrice.replace(/\s+/g, "").replace(",", "."))
          : NaN;
    const currency = normalizeCurrency(offer.priceCurrency);
    if (!Number.isFinite(amount) || amount < 0 || amount > 1_000_000 || !currency) continue;

    const label = cleanText(offer.name) ?? cleanText(offer.category) ?? cleanText(offer.description) ?? "Entry fee";
    const rawUntil = offer.validThrough ?? offer.priceValidUntil;
    const validUntilMatch = typeof rawUntil === "string" ? /^(\d{4}-\d{2}-\d{2})/.exec(rawUntil.trim()) : null;
    const validUntil = validUntilMatch && z.iso.date().safeParse(validUntilMatch[1]).success ? validUntilMatch[1] : undefined;

    rows.push({
      label,
      amount,
      currency,
      ...(validUntil ? { validUntil } : {}),
      ...(offerUrl ? { url: offerUrl } : {}),
      sourceQuote: verbatimItemQuote(offerScope, offer),
      sourceUrl: pageUrl,
      checkedAt,
    });
  }

  const deduped = [...new Map(rows.map((r) => [JSON.stringify([r.label, r.amount, r.currency, r.validUntil ?? null]), r])).values()].slice(0, 100);
  const parsed = deduped.length ? practicalValueSchemas.fees.safeParse(deduped) : null;
  return {
    fees: parsed?.success ? { value: parsed.data, quote: offerScope } : null,
    registrationUrl,
  };
}

function extractSchedule(
  node: JsonRecord,
  scope: string,
  pageUrl: string,
  raceStartDate: string,
  checkedAt: string,
) {
  const items: z.infer<typeof practicalValueSchemas.schedule> = [];
  const quotes: string[] = [];

  const doorTime = parseNodeDate(node.doorTime);
  if (doorTime?.time && dateMatchesRace(doorTime, raceStartDate).matches) {
    const date = doorTime.isoDate ?? raceStartDate;
    const quote = verbatimPropertyQuote(scope, "doorTime", node.doorTime);
    quotes.push(quote);
    items.push({
      label: "Doors open",
      date,
      time: doorTime.time,
      sourceQuote: quote,
      sourceUrl: pageUrl,
      checkedAt,
    });
  }

  const start = parseNodeDate(node.startDate ?? node.start_date);
  if (start?.time && dateMatchesRace(start, raceStartDate).matches) {
    const date = start.isoDate ?? raceStartDate;
    const quote = verbatimPropertyQuote(scope, "startDate", node.startDate ?? node.start_date);
    quotes.push(quote);
    items.push({
      label: cleanText(node.name) ?? "Start",
      date,
      time: start.time,
      sourceQuote: quote,
      sourceUrl: pageUrl,
      checkedAt,
    });
  }

  if (!items.length) return null;
  const parsed = practicalValueSchemas.schedule.safeParse(items);
  if (!parsed.success) return null;
  const combinedQuote = quotes[0]!;
  return { value: parsed.data, quote: combinedQuote.length >= 8 ? combinedQuote.slice(0, 1500) : combinedQuote.padEnd(8, " ") };
}

/**
 * Deterministically extract Schema.org `SportsEvent` / `Event` JSON-LD facts
 * from raw HTML, strictly matching `PracticalDetails` provenance and schemas.
 */
export function extractJsonLdPractical(
  html: string,
  url: string,
  race: JsonLdRaceContext,
): JsonLdPracticalResult {
  if (!html || !publicLink.safeParse(url).success) {
    return { details: {}, method: "jsonld" };
  }

  const $ = cheerio.load(html);
  const base = absoluteLink($("base[href]").first().attr("href"), url) ?? url;
  const raceTokenWords = raceWords(race.name);
  const municipalityFold = fold(race.municipality ?? "");

  type Candidate = { node: JsonRecord; rawScript: string; score: number; matchedIdentity: boolean };
  const candidates: Candidate[] = [];

  $("script").each((_, el) => {
    const scriptType = ($(el).attr("type") ?? "").split(";")[0]!.trim().toLowerCase();
    if (scriptType !== "application/ld+json") return;
    const rawScript = $(el).contents().text();
    if (!rawScript.trim()) return;

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawScript);
    } catch {
      return;
    }

    for (const node of collectEventNodes(parsed)) {
      const parsedDate = parseNodeDate(node.startDate ?? node.start_date);
      if (!parsedDate) continue;
      const dateMatch = dateMatchesRace(parsedDate, race.startDate);
      if (!dateMatch.matches) continue;

      const nodeNameFold = fold(cleanText(node.name) ?? "");
      const nameOverlap = raceTokenWords.filter((word) => nodeNameFold.includes(word)).length;
      const locText = locationSearchText(node.location);
      const townMatch = municipalityFold.length >= 3 && locText.includes(municipalityFold);
      const isSports = asArray(node["@type"] as string | string[] | undefined).some((t) =>
        /SportsEvent$/i.test(String(t)),
      );
      const richness =
        Number(Boolean(node.location)) +
        Number(Boolean(node.organizer)) +
        Number(Boolean(node.offers)) +
        Number(Boolean(parsedDate.time || node.doorTime));

      const score =
        (dateMatch.exact ? 10 : parsedDate.isoDate ? 0 : -2) +
        nameOverlap * 4 +
        (townMatch ? 3 : 0) +
        (isSports ? 1 : 0) +
        richness;

      candidates.push({
        node,
        rawScript,
        score,
        matchedIdentity: nameOverlap > 0 || townMatch,
      });
    }
  });

  if (!candidates.length) return { details: {}, method: "jsonld" };
  candidates.sort((a, b) => b.score - a.score);
  const winner = candidates[0]!;
  if (candidates.length > 1 && raceTokenWords.length > 0 && !winner.matchedIdentity) {
    return { details: {}, method: "jsonld" };
  }

  const scope = findNodeSlice(winner.rawScript, winner.node);
  const checkedAt = new Date().toISOString();
  const editionYear = Number(race.startDate.slice(0, 4));
  const meta = {
    sourceUrl: url,
    checkedAt,
    editionYear,
    status: "current" as const,
    method: "jsonld" as const,
  };

  const venue = extractVenue(winner.node, scope);
  const organizer = extractOrganizer(winner.node, scope, base);
  const { fees, registrationUrl } = extractFeesAndRegistration(winner.node, scope, url, base, checkedAt);
  const schedule = extractSchedule(winner.node, scope, url, race.startDate, checkedAt);

  const rawDetails: PracticalDetails = {
    ...(venue ? { venue: { ...meta, ...venue } } : {}),
    ...(organizer ? { organizer: { ...meta, ...organizer } } : {}),
    ...(fees ? { fees: { ...meta, ...fees } } : {}),
    ...(schedule ? { schedule: { ...meta, ...schedule } } : {}),
  };

  const details = practicalDetailsSchema.parse(rawDetails);
  return {
    details,
    ...(registrationUrl ? { registrationUrl } : {}),
    method: "jsonld",
  };
}
