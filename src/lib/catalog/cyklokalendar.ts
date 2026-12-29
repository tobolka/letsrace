import { isCyklokalendarUrl, isFederationEventWebsite } from "@/lib/watcher/public-url";
import type { Discipline, ParsedEvent } from "@/lib/domain";
import type { PracticalDetails } from "@/lib/practical-details";

export type CyklokalendarCourse = {
  name?: string | null;
  distanceKm?: number | null;
  climbM?: number | null;
  routeUrl?: string | null;
  gpxUrl?: string | null;
  places?: number | null;
  full?: boolean | null;
};

export type CyklokalendarSource = {
  id: string;
  name?: string | null;
  url?: string | null;
  calendar?: boolean;
};

export type CyklokalendarRace = {
  id: string;
  eventId?: string;
  slug: string;
  name: string;
  discipline?: string | null;
  format?: string | null;
  levels?: string[] | null;
  ages?: string[] | null;
  status?: string | null;
  startDate: string;
  endDate?: string | null;
  startTime?: string | null;
  country?: string | null;
  region?: string | null;
  place?: string | null;
  lat?: number | null;
  lon?: number | null;
  placePrecision?: string | null;
  courses?: CyklokalendarCourse[] | null;
  organiser?: string | null;
  series?: string | null;
  url?: string | null;
  registrationUrl?: string | null;
  registrationOpens?: string | null;
  registrationCloses?: string | null;
  price?: string | null;
  parking?: string | null;
  sources?: CyklokalendarSource[] | null;
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const SOCIAL_HOST = /(^|\.)(facebook\.com|fb\.com|instagram\.com|strava\.com|cyklokalendar\.cz)$/i;

export function isCyklokalendarRace(item: CyklokalendarRace): boolean {
  if (!item.id || !item.slug || !item.name?.trim() || !item.startDate) return false;
  if (!ISO_DATE.test(item.startDate.slice(0, 10))) return false;
  if (item.status === "cancelled") return false;
  const place = (item.place || item.region || "").trim();
  if (!place) return false;
  return true;
}

export function cyklokalendarId(url: string): string | null {
  const m = url.match(/^https:\/\/cyklokalendar\.cz\/[a-z]{2}\/race\/(?:.*-)?([a-z0-9]{8,16})(?:\/|$|\?)/i);
  return m ? m[1]! : null;
}

export function cyklokalendarApiUrl(id: string): string {
  return `https://cyklokalendar.cz/api/races/${encodeURIComponent(id)}`;
}

export function cyklokalendarWebUrl(slugOrId: string): string {
  return `https://cyklokalendar.cz/cs/race/${slugOrId}`;
}

export function mapCyklokalendarDiscipline(item: Pick<CyklokalendarRace, "discipline" | "format">): Discipline {
  const disc = (item.discipline ?? "").toLowerCase();
  const fmt = (item.format ?? "").toLowerCase();
  if (disc === "cyclocross") return "cx";
  if (disc === "gravel") return "gravel";
  if (disc === "mtb") {
    switch (fmt) {
      case "cross_country": return "xco";
      case "marathon": return "xcm";
      case "enduro": return "enduro";
      case "downhill": return "dh";
      default: return "mtb";
    }
  }
  if (disc === "road") {
    switch (fmt) {
      case "time_trial":
      case "team_time_trial": return "tt";
      case "criterium": return "criterium";
      case "hill_climb": return "hill_climb";
      case "gran_fondo": return "gran_fondo";
      case "road_race": return "road_race";
      default: return "road";
    }
  }
  return "other";
}

function publicUrl(u: string | null | undefined): string | undefined {
  if (!u) return undefined;
  const s = u.trim();
  if (!/^https?:\/\//i.test(s)) return undefined;
  try {
    const parsed = new URL(s);
    if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password) return undefined;
    if (isCyklokalendarUrl(s)) return undefined;
    return parsed.toString();
  } catch {
    return undefined;
  }
}

function isNonSocialWebsite(u: string): boolean {
  try {
    const host = new URL(u).hostname.toLowerCase().replace(/^www\./, "");
    return !SOCIAL_HOST.test(host);
  } catch {
    return false;
  }
}

function isPdfUrl(u: string): boolean {
  try {
    return /\.pdf$/i.test(new URL(u).pathname);
  } catch {
    return false;
  }
}

export function cyklokalendarParsedEvent(item: CyklokalendarRace): ParsedEvent | null {
  if (!isCyklokalendarRace(item)) return null;
  const place = (item.place || item.region || "").trim();
  const webUrl = cyklokalendarWebUrl(item.slug);
  const startDate = item.startDate.slice(0, 10);
  const endDateRaw = item.endDate?.slice(0, 10);
  const endDate = endDateRaw && ISO_DATE.test(endDateRaw) && endDateRaw > startDate ? endDateRaw : undefined;
  const country = item.country?.trim().toUpperCase();
  const discipline = mapCyklokalendarDiscipline(item);

  const primaryUrl = publicUrl(item.url);
  const regulationsUrl = primaryUrl && isPdfUrl(primaryUrl) ? primaryUrl : undefined;
  const federationPages = new Set((item.sources ?? [])
    .map(source => publicUrl(source.url))
    .filter((url): url is string => !!url && isFederationEventWebsite(url)));
  const websiteUrl = primaryUrl && !isPdfUrl(primaryUrl) && isNonSocialWebsite(primaryUrl)
    ? primaryUrl
    : federationPages.size === 1 ? [...federationPages][0] : undefined;
  const registrationUrl = publicUrl(item.registrationUrl);
  const regOpens = item.registrationOpens && ISO_DATE.test(item.registrationOpens.slice(0, 10))
    ? item.registrationOpens.slice(0, 10)
    : undefined;
  const regCloses = item.registrationCloses && ISO_DATE.test(item.registrationCloses.slice(0, 10))
    ? item.registrationCloses.slice(0, 10)
    : undefined;

  const hasReliableCoords =
    (item.placePrecision === "exact" || item.placePrecision === "town") &&
    typeof item.lat === "number" && Number.isFinite(item.lat) &&
    typeof item.lon === "number" && Number.isFinite(item.lon);

  const fmtDate = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;
  const datePart = endDate ? `${fmtDate(startDate)} - ${fmtDate(endDate)}` : startDate;
  const quote = `${item.name.trim()} | ${datePart} | ${place}${country ? ` (${country})` : ""} | ${item.discipline ?? "cycling"}${item.format && item.format !== "other" ? `/${item.format}` : ""}`.slice(0, 280);

  return {
    externalId: `cyklokalendar:${item.id}`,
    name: item.name.trim(),
    startDate,
    ...(endDate ? { endDate } : {}),
    placeText: place,
    ...(country && /^[A-Z]{2}$/.test(country) ? { countryHint: country } : {}),
    discipline: [discipline],
    sourceUrl: webUrl,
    ...(websiteUrl ? { websiteUrl } : {}),
    ...(registrationUrl ? { registrationUrl } : {}),
    ...(regulationsUrl ? { regulationsUrl } : {}),
    ...(regOpens ? { registrationOpensAt: regOpens } : {}),
    ...(regCloses ? { registrationClosesAt: regCloses } : {}),
    ...(hasReliableCoords ? { lat: item.lat!, lng: item.lon! } : {}),
    confidence: 0.85,
    evidence: {
      quote,
      sourceUrl: webUrl,
      method: "cyklokalendar",
      version: "cyklokalendar-v1",
    },
  };
}

export function cyklokalendarPracticalDetails(item: CyklokalendarRace, now = new Date().toISOString()): PracticalDetails {
  const webUrl = cyklokalendarWebUrl(item.slug);
  const year = Number(item.startDate.slice(0, 4));
  const out: PracticalDetails = {};

  const primaryUrl = publicUrl(item.url);
  const organizerUrl = primaryUrl && !isPdfUrl(primaryUrl) && isNonSocialWebsite(primaryUrl) ? primaryUrl : undefined;

  if (item.organiser?.trim()) {
    const org = item.organiser.trim().slice(0, 200);
    out.organizer = {
      value: {
        name: org,
        ...(organizerUrl ? { url: organizerUrl } : {}),
      },
      sourceUrl: webUrl,
      quote: `Pořadatel: ${org}`.slice(0, 300),
      checkedAt: now,
      editionYear: year,
      status: "current",
    };
  }

  const routes = (item.courses ?? [])
    .filter(c => (typeof c.distanceKm === "number" && c.distanceKm > 0 && c.distanceKm <= 20000) || Boolean(c.name?.trim()))
    .slice(0, 30)
    .map(c => {
      const dist = typeof c.distanceKm === "number" && c.distanceKm > 0 && c.distanceKm <= 20000 ? c.distanceKm : undefined;
      const elev = typeof c.climbM === "number" && c.climbM >= 0 && c.climbM <= 300000 ? c.climbM : undefined;
      const name = (c.name?.trim() || (dist ? `${dist} km` : "Trasa")).slice(0, 200);
      const mapUrl = publicUrl(c.routeUrl);
      const gpxUrl = publicUrl(c.gpxUrl);
      return {
        name,
        ...(dist !== undefined ? { distanceKm: dist } : {}),
        ...(elev !== undefined && elev > 0 ? { elevationM: elev } : {}),
        ...(mapUrl ? { mapUrl } : {}),
        ...(gpxUrl ? { gpxUrl } : {}),
        sourceUrl: webUrl,
        sourceQuote: `${name}${dist ? `: ${dist} km` : ""}${elev && elev > 0 ? ` / ${elev} m` : ""}`.slice(0, 300),
        checkedAt: now,
      };
    });

  if (routes.length) {
    out.routes = {
      value: routes,
      sourceUrl: webUrl,
      quote: routes.slice(0, 4).map(r => r.sourceQuote).join("\n").slice(0, 600),
      checkedAt: now,
      editionYear: year,
      status: "current",
    };
  }

  if (item.startTime && /^(?:[01]\d|2[0-3]):[0-5]\d/.test(item.startTime)) {
    const time = item.startTime.slice(0, 5);
    const date = item.startDate.slice(0, 10);
    out.schedule = {
      value: [
        {
          label: "Start",
          date,
          time,
          sourceUrl: webUrl,
          sourceQuote: `Start ${date} ${time}`,
          checkedAt: now,
        },
      ],
      sourceUrl: webUrl,
      quote: `Start ${date} ${time}`,
      checkedAt: now,
      editionYear: year,
      status: "current",
    };
  }

  if (item.parking?.trim() && item.parking.trim().length >= 3) {
    const note = item.parking.trim().slice(0, 400);
    out.parking = {
      value: { note },
      sourceUrl: webUrl,
      quote: `Parkování: ${note}`.slice(0, 400),
      checkedAt: now,
      editionYear: year,
      status: "current",
    };
  }

  return out;
}
