import type { Locale } from "@/lib/i18n/messages";

export type CzRegion = {
  slug: string;
  nameCs: string;
  inCs: string;
  nameEn: string;
  inEn: string;
  center: { lat: number; lng: number };
  aliases: string[];
};

export const CZ_REGIONS: readonly CzRegion[] = [
  { slug: "praha", nameCs: "Praha", inCs: "v Praze", nameEn: "Prague", inEn: "in Prague", center: { lat: 50.0755, lng: 14.4378 }, aliases: ["praha", "hlavni mesto praha", "prague"] },
  { slug: "stredocesky-kraj", nameCs: "Středočeský kraj", inCs: "ve Středočeském kraji", nameEn: "Central Bohemia", inEn: "in Central Bohemia", center: { lat: 49.95, lng: 14.55 }, aliases: ["stredocesky", "central bohemia"] },
  { slug: "jihocesky-kraj", nameCs: "Jihočeský kraj", inCs: "v Jihočeském kraji", nameEn: "South Bohemia", inEn: "in South Bohemia", center: { lat: 49.02, lng: 14.47 }, aliases: ["jihocesky", "south bohemia"] },
  { slug: "plzensky-kraj", nameCs: "Plzeňský kraj", inCs: "v Plzeňském kraji", nameEn: "Plzeň Region", inEn: "in the Plzeň Region", center: { lat: 49.55, lng: 13.38 }, aliases: ["plzensky", "plzen"] },
  { slug: "karlovarsky-kraj", nameCs: "Karlovarský kraj", inCs: "v Karlovarském kraji", nameEn: "Karlovy Vary Region", inEn: "in the Karlovy Vary Region", center: { lat: 50.17, lng: 12.75 }, aliases: ["karlovarsky", "karlovy vary"] },
  { slug: "ustecky-kraj", nameCs: "Ústecký kraj", inCs: "v Ústeckém kraji", nameEn: "Ústí nad Labem Region", inEn: "in the Ústí nad Labem Region", center: { lat: 50.56, lng: 13.95 }, aliases: ["ustecky", "usti nad labem"] },
  { slug: "liberecky-kraj", nameCs: "Liberecký kraj", inCs: "v Libereckém kraji", nameEn: "Liberec Region", inEn: "in the Liberec Region", center: { lat: 50.72, lng: 15.05 }, aliases: ["liberecky", "liberec"] },
  { slug: "kralovehradecky-kraj", nameCs: "Královéhradecký kraj", inCs: "v Královéhradeckém kraji", nameEn: "Hradec Králové Region", inEn: "in the Hradec Králové Region", center: { lat: 50.36, lng: 15.83 }, aliases: ["kralovehradecky", "hradec kralove"] },
  { slug: "pardubicky-kraj", nameCs: "Pardubický kraj", inCs: "v Pardubickém kraji", nameEn: "Pardubice Region", inEn: "in the Pardubice Region", center: { lat: 49.95, lng: 16.08 }, aliases: ["pardubicky", "pardubice"] },
  { slug: "kraj-vysocina", nameCs: "Kraj Vysočina", inCs: "na Vysočině", nameEn: "Vysočina Region", inEn: "in the Vysočina Region", center: { lat: 49.42, lng: 15.65 }, aliases: ["vysocina", "kraj vysocina"] },
  { slug: "jihomoravsky-kraj", nameCs: "Jihomoravský kraj", inCs: "v Jihomoravském kraji", nameEn: "South Moravia", inEn: "in South Moravia", center: { lat: 49.12, lng: 16.65 }, aliases: ["jihomoravsky", "south moravia"] },
  { slug: "olomoucky-kraj", nameCs: "Olomoucký kraj", inCs: "v Olomouckém kraji", nameEn: "Olomouc Region", inEn: "in the Olomouc Region", center: { lat: 49.72, lng: 17.25 }, aliases: ["olomoucky", "olomouc"] },
  { slug: "zlinsky-kraj", nameCs: "Zlínský kraj", inCs: "ve Zlínském kraji", nameEn: "Zlín Region", inEn: "in the Zlín Region", center: { lat: 49.22, lng: 17.75 }, aliases: ["zlinsky", "zlin"] },
  { slug: "moravskoslezsky-kraj", nameCs: "Moravskoslezský kraj", inCs: "v Moravskoslezském kraji", nameEn: "Moravian-Silesian Region", inEn: "in the Moravian-Silesian Region", center: { lat: 49.82, lng: 18.22 }, aliases: ["moravskoslezsky", "moravian silesian"] },
];

export type CzMonth = {
  slug: string;
  month: number;
  nameCs: string;
  inCs: string;
  nameEn: string;
  inEn: string;
};

export const CZ_MONTHS: readonly CzMonth[] = [
  { slug: "leden", month: 1, nameCs: "Leden", inCs: "v lednu", nameEn: "January", inEn: "in January" },
  { slug: "unor", month: 2, nameCs: "Únor", inCs: "v únoru", nameEn: "February", inEn: "in February" },
  { slug: "brezen", month: 3, nameCs: "Březen", inCs: "v březnu", nameEn: "March", inEn: "in March" },
  { slug: "duben", month: 4, nameCs: "Duben", inCs: "v dubnu", nameEn: "April", inEn: "in April" },
  { slug: "kveten", month: 5, nameCs: "Květen", inCs: "v květnu", nameEn: "May", inEn: "in May" },
  { slug: "cerven", month: 6, nameCs: "Červen", inCs: "v červnu", nameEn: "June", inEn: "in June" },
  { slug: "cervenec", month: 7, nameCs: "Červenec", inCs: "v červenci", nameEn: "July", inEn: "in July" },
  { slug: "srpen", month: 8, nameCs: "Srpen", inCs: "v srpnu", nameEn: "August", inEn: "in August" },
  { slug: "zari", month: 9, nameCs: "Září", inCs: "v září", nameEn: "September", inEn: "in September" },
  { slug: "rijen", month: 10, nameCs: "Říjen", inCs: "v říjnu", nameEn: "October", inEn: "in October" },
  { slug: "listopad", month: 11, nameCs: "Listopad", inCs: "v listopadu", nameEn: "November", inEn: "in November" },
  { slug: "prosinec", month: 12, nameCs: "Prosinec", inCs: "v prosinci", nameEn: "December", inEn: "in December" },
];

export const MIN_CZ_SUBHUB_RACES = 5;

const REGION_BY_SLUG = new Map(CZ_REGIONS.map((r) => [r.slug, r]));
const MONTH_BY_SLUG = new Map(CZ_MONTHS.map((m) => [m.slug, m]));

function fold(s: string): string {
  return s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
}

export function findCzRegion(slug: string): CzRegion | null {
  return REGION_BY_SLUG.get(slug.toLowerCase()) ?? null;
}

export function findCzMonth(slug: string): CzMonth | null {
  return MONTH_BY_SLUG.get(slug.toLowerCase()) ?? null;
}

/**
 * Resolves a Czech event location to one of the 14 regions:
 * 1) explicit `region` string if stored,
 * 2) explicit Prague municipality or tight Prague bbox,
 * 3) nearest regional centroid from `(lat, lng)` when geocoded inside Czechia.
 */
export function matchCzRegion(
  location: {
    countryCode?: string | null;
    region?: string | null;
    municipality?: string | null;
    name?: string | null;
    lat?: number | null;
    lng?: number | null;
  } | null | undefined,
): CzRegion | null {
  if (!location) return null;
  if (location.countryCode && location.countryCode.toUpperCase() !== "CZ") return null;

  if (location.region) {
    const f = fold(location.region);
    for (const r of CZ_REGIONS) {
      if (r.aliases.some((a) => f.includes(a))) return r;
    }
  }

  const place = fold(`${location.municipality ?? ""} ${location.name ?? ""}`);
  if (/\b(?:praha|prague)\b/.test(place)) return REGION_BY_SLUG.get("praha")!;

  const { lat, lng } = location;
  if (typeof lat === "number" && typeof lng === "number" && Number.isFinite(lat) && Number.isFinite(lng)) {
    // Tight Prague bounding box before falling back to Středočeský kraj / nearest centroid.
    if (lat >= 49.94 && lat <= 50.18 && lng >= 14.22 && lng <= 14.71) {
      return REGION_BY_SLUG.get("praha")!;
    }
    if (lat >= 48.5 && lat <= 51.1 && lng >= 12.0 && lng <= 18.9) {
      let best: CzRegion | null = null;
      let bestDist = Infinity;
      for (const r of CZ_REGIONS) {
        if (r.slug === "praha") continue;
        // Scale longitude by cos(50°) ≈ 0.643 for planar distance in Czechia.
        const dLat = lat - r.center.lat;
        const dLng = (lng - r.center.lng) * 0.643;
        const dist = dLat * dLat + dLng * dLng;
        if (dist < bestDist) {
          bestDist = dist;
          best = r;
        }
      }
      return best;
    }
  }

  return null;
}

export function czRegionName(region: CzRegion, locale: Locale): string {
  return locale === "cs" || locale === "sk" ? region.nameCs : region.nameEn;
}

export function czRegionHeading(region: CzRegion, locale: Locale): string {
  if (locale === "cs") return `Cyklistické závody ${region.inCs}`;
  if (locale === "sk") return `Cyklistické preteky ${region.inCs}`;
  return `Cycling races ${region.inEn}`;
}

export function czMonthName(month: CzMonth, locale: Locale): string {
  return locale === "cs" ? month.nameCs : month.nameEn;
}

export function czMonthHeading(month: CzMonth, locale: Locale): string {
  if (locale === "cs") return `Cyklistické závody v Česku ${month.inCs}`;
  if (locale === "sk") return `Cyklistické preteky v Česku ${month.inCs}`;
  return `Cycling races in Czechia ${month.inEn}`;
}
