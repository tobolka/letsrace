import { raceLinkKey } from "@/lib/race-link-key";
import { isNonRegulationDocument } from "@/lib/catalog/non-regulations";
import {
  pickRegistrationUrl,
  isAccountOrNewsletterUrl,
  isRegistrationPlatformUrl,
} from "@/lib/watcher/registration-url";
import { isRegulationsUrl } from "@/lib/watcher/regulations-url";

/** Aggregator calendars — never show these as the race “Website” link. */
const AGGREGATOR_HOSTS = [
  "cyklokalendar.cz",
  "sumator.cz",
  "hynekmusil.cz",
  "eventivsport.com",
  "jihoceskymtbpohar.cz",
  "maraton.cz",
  "mtbs.cz",
  "velokal.de",
  "radsport-events.de",
  "jiskra.potocky.cz",
  "mso.swiss",
  "rideandrest.net",
  "trevisomtb.it",
  "radmarathon.at",
  // An entry platform, not a race's own page: sportt.cz/race/1540 is where you
  // pay, and it took the place of the organiser's own site on the one race it
  // touched before this was here.
  "sportt.cz",
];

/** Federation / media dumps — a pin, not an official race page. */
const DUMP_HOSTS = [
  ...AGGREGATOR_HOSTS,
  "cyclingaustria.at",
  "portal.cyclingaustria.at",
  "portal.czechcyclingfederation.com",
  "czechcyclingfederation.com",
  "data.ceskysvazcyklistiky.cz",
  "bikeguideaustria.at",
  "swiss-cycling.ch",
  "cyklistikaszc.sk",
  "federciclismo.it",
  "uci.org",
  "tech.uci.ch",
  "uec.ch",
  "granfondoguide.com",
  "velowire.com",
  "cyclinghero.cc",
  "cyclingstage.com",
  "sportivebreaks.com",
  "domestiquecycling.com",
  "finishers.com",
  "kalendar.sportsoft.cz",
  "soof.sk",
  "rad-net.de",
  "static.rad-net.de",
];

const SOCIAL_HOSTS = ["facebook.com", "instagram.com", "twitter.com", "x.com", "youtube.com"];

const HUB_OR_LOGIN =
  /members\.federciclismo\.it|uci\.org\/competition-details|mijn\.knwu\.nl|kenniscentrum\.knwu\.nl|swiss-cycling\.ch\/.*\/kalender|cyclingaustria\.at\/.*kalender/i;

export function hostOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return null;
  }
}

export function isAggregatorUrl(url: string | null | undefined): boolean {
  return hostMatches(url, AGGREGATOR_HOSTS);
}

/** These public pages identify a specific cup or race, unlike a federation calendar index. */
export function isFederationEventWebsite(url: string): boolean {
  try {
    const u = new URL(url);
    if (!isHttpUrl(url) || u.username || u.password) return false;
    switch (u.hostname.replace(/^www\./, "")) {
      case "czechcyclingfederation.com":
        return /^\/events\/[a-z0-9-]+\/?$/i.test(u.pathname);
      case "federciclismo.it":
        return /^\/ricerca-gare\/dettaglio-gara\/?$/i.test(u.pathname)
          && /^\d+$/.test(u.searchParams.get("raceid") ?? "");
      case "cyclingaustria.at":
        return u.pathname === "/index.php" && u.searchParams.get("option") === "com_events"
          && u.searchParams.get("view") === "event" && /^[a-f0-9]+$/i.test(u.searchParams.get("id") ?? "");
      default:
        return false;
    }
  } catch {
    return false;
  }
}

export function isCyklokalendarUrl(url: string | null | undefined): boolean {
  return hostMatches(url, ["cyklokalendar.cz"]);
}

export function isDumpListingUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  if (HUB_OR_LOGIN.test(url)) return true;
  if (isAccountOrNewsletterUrl(url)) return true;
  if (isFederationEventWebsite(url)) return false;
  return hostMatches(url, DUMP_HOSTS) || hostMatches(url, SOCIAL_HOSTS);
}

function hostMatches(url: string | null | undefined, hosts: string[]): boolean {
  const host = hostOf(url);
  if (!host) return false;
  return hosts.some((h) => host === h || host.endsWith(`.${h}`));
}

function isHttpUrl(url: string): boolean {
  return /^https?:\/\//i.test(url) && !/[\x00-\x1f\x7f]/.test(url);
}

/** Prefer an official race URL; drop aggregator calendars. Official homepages are allowed. */
export function publicRaceUrl(
  ...candidates: (string | null | undefined)[]
): string | null {
  for (const c of candidates) {
    const u = (c || "").trim();
    if (!u || !isHttpUrl(u)) continue;
    if (isDumpListingUrl(u)) continue;
    return u;
  }
  return null;
}

function isFederationRegulationsUrl(url: string): boolean {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    if (host === "members.federciclismo.it") {
      return /^\/race\/detail\/\d+\/?$/i.test(u.pathname);
    }
    if (host === "rad-net.de" || host === "www.rad-net.de" || host === "static.rad-net.de") {
      return /ascr_detail|ausschreibung|\.pdf|id_veranstaltung/i.test(`${u.pathname}${u.search}`);
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Prefer a public regulations URL; drops social, login/account, and generic dump/aggregator hosts,
 * while allowing official federation race-detail/regulations URLs (FCI, rad-net).
 */
export function publicRegulationsUrl(
  ...candidates: (string | null | undefined)[]
): string | null {
  for (const c of candidates) {
    const u = (c || "").trim();
    if (!u || !isHttpUrl(u) || isNonRegulationDocument(u)) continue;
    if (hostMatches(u, SOCIAL_HOSTS) || isAccountOrNewsletterUrl(u)) continue;
    if (isDumpListingUrl(u) && !isFederationRegulationsUrl(u)) continue;
    return u;
  }
  return null;
}

function officialDepth(url: string): number {
  try {
    const path = new URL(url).pathname.replace(/\/+$/, "") || "/";
    if (path === "/") return 1;
    if (
      /^\/(zavody-?\d*|kalendar|kalendare|termine|prihlaseni|prihlasky|anmeldung)$/i.test(
        path,
      )
    ) {
      return 2;
    }
    if (isRegulationsUrl(url)) return 3;
    return 10 + path.split("/").filter(Boolean).length * 8;
  } catch {
    return 0;
  }
}

/** Keep a same-host race page (`/26-hk/`) over a listing, homepage, or /prihlaseni. */
/** Calendars and listings that give each race a page of their own. */
const CALENDAR_PAGE_HOSTS = /(^|\.)(kalendar\.winspace\.cz|odjazd\.pl|kalendarzrowerowy\.pl|eventivsport\.com|granfondoguide\.com|finishers\.com|bikeboard\.at|radmarathon\.at|radsport-events\.de|rideandrest\.net|trevisomtb\.it|cyklistikaszc\.sk|sumator\.cz|maraton\.cz|velokal\.de)$/i;

export function isCalendarPage(url: string | null | undefined): boolean {
  try {
    return isCyklokalendarUrl(url) || CALENDAR_PAGE_HOSTS.test(new URL(url ?? "").hostname.replace(/^www\./, ""));
  } catch {
    return false;
  }
}

export function preferDeeperOfficialUrl(
  incoming: string | null | undefined,
  existing: string | null | undefined,
): string | null {
  const next = publicRaceUrl(incoming);
  const prev = publicRaceUrl(existing);
  if (!next) return prev;
  if (!prev) return next;
  if (isRegulationsUrl(prev) && !isRegulationsUrl(next)) return next;
  if (isRegulationsUrl(next) && !isRegulationsUrl(prev)) return prev;
  // Two calendars that both carry a race used to take turns: radsport-events
  // wrote the organiser's site, raceresult's next crawl wrote its own entry
  // page back over it, and the card lost its only "more info" link. An entry
  // platform already has the Register button; the website slot is for the
  // organiser.
  // A calendar's page for the race is a stand-in: once the organiser's own
  // site is known, the next crawl of the calendar must not write it back.
  if (isCalendarPage(prev) && !isCalendarPage(next)) return next;
  if (isCalendarPage(next) && !isCalendarPage(prev)) return prev;
  if (isRegistrationPlatformUrl(prev) && !isRegistrationPlatformUrl(next)) return next;
  if (isRegistrationPlatformUrl(next) && !isRegistrationPlatformUrl(prev)) return prev;
  try {
    const a = new URL(next);
    const b = new URL(prev);
    const hostA = a.hostname.replace(/^www\./i, "").toLowerCase();
    const hostB = b.hostname.replace(/^www\./i, "").toLowerCase();
    // Sites of different owners: only a clearly better kind of page may replace the one we have.
    // Taking the latest instead let calendars overwrite a race's own page in turn, on every read.
    if (hostA !== hostB) return Math.min(officialDepth(next), 10) > Math.min(officialDepth(prev), 10) ? next : prev;
    return officialDepth(next) >= officialDepth(prev) ? next : prev;
  } catch {
    /* ignore */
  }
  return next;
}

/** Last-resort outbound link (aggregator calendar listing) when no official site exists. */
/**
 * Per-race pages on a federation's own portal.
 *
 * `HUB_OR_LOGIN` blocks the whole `members.federciclismo.it` host, which is
 * right for the "Website" slot — it is not the organiser's page. It also meant
 * an Italian race with no organiser link got *no* link at all, when the FCI's
 * own race page is public and carries the date, venue, class, admitted
 * categories and organiser. A detail page is a listing, so let it be one.
 * The UCI's page for one competition is the same kind of page.
 */
const FEDERATION_RACE_PAGE =
  /members\.federciclismo\.it\/race\/detail\/\d+|federciclismo\.it\/.*\/gara\/|uci\.org\/competition-details\/\d{4}\/[a-z]+\/\d+/i;

/** True for a federation's public page about one specific race. */
export function isFederationRacePage(url: string | null | undefined): boolean {
  return Boolean(url && FEDERATION_RACE_PAGE.test(url));
}

export function calendarListingUrl(
  ...candidates: (string | null | undefined)[]
): string | null {
  const urls = candidates
    .map((c) => (c || "").trim())
    .filter((u) => u && isHttpUrl(u) && !isCyklokalendarUrl(u) && (isFederationRacePage(u) || !HUB_OR_LOGIN.test(u)));
  if (!urls.length) return null;
  // The federation's own page about the race before any calendar's.
  urls.sort((a, b) => Number(isFederationRacePage(b)) - Number(isFederationRacePage(a)) || scoreListing(b) - scoreListing(a));
  return urls[0] ?? null;
}

function scoreListing(url: string): number {
  try {
    const u = new URL(url);
    return u.pathname.replace(/\/+$/, "").length + u.search.length;
  } catch {
    return 0;
  }
}

/** Timing companies publish results where they took the entries. */
const RESULTS_SERVERS: Record<string, string | null> = { "maraton.cz": "https://maraton.cz/", "marathon.cz": "https://www.marathon.cz/", "sumator.cz": "https://sumator.cz/", "racetime.sk": "https://www.racetime.sk/", "sportsoft.cz": "https://www.sportsoft.cz/", "my.raceresult.com": null, "stopsport.cz": null, "time-sport.cz": null, "sportstiming.dk": null, "endu.net": null, "onreg.datasport.com": null, "datasport.com": null, "zpn-timing.de": null, "njuko.com": null, "maratonczykpomiarczasu.pl": null, "competit.pl": null, "mso.swiss": null };
export function resultsServerOf(registrationUrl: string | null | undefined): string | null {
  const host = hostOf(registrationUrl);
  const known = host && Object.keys(RESULTS_SERVERS).find(server => host === server || host.endsWith(`.${server}`));
  if (!known) return null;
  return RESULTS_SERVERS[known] ?? registrationUrl ?? null;
}

/** Pages of a race's site that are not the page to send a rider to first. */
const SIDE_PAGE = /\/(ceny|cena|faq|faq-s|kontakt|contact|impressum|clanky|clanek|aktuality|news|blog|post|galerie|gallery|sponzor[a-z]*|registrace|anmeldung|zapisy[a-z-]*|prihlas[a-z]*|krok\d)(\/|$|-)/i;

export function resolveEventOutboundUrls(input: {
  websiteUrl?: string | null;
  registrationUrl?: string | null;
  regulationsUrl?: string | null;
  resultsUrl?: string | null;
  seriesWebsiteUrl?: string | null;
  sourceUrls?: (string | null | undefined)[];
  /** Once a race has started, its timing server is where results are, even without a link of their own. */
  startDate?: string | null;
  today?: string;
}): {
  websiteUrl: string | null;
  registrationUrl: string | null;
  listingUrl: string | null;
  regulationsUrl: string | null;
  resultsUrl: string | null;
} {
  const sources = input.sourceUrls ?? [];
  let websiteUrl = publicRaceUrl(input.websiteUrl);
  // A race's own stored page stands. Sources only help when there is none yet: going through them
  // regardless let the last calendar win on every page view, and could even show another race's page.
  const needsBetterPage = (url: string | null) => !url || isCalendarPage(url) || officialDepth(url) < 10;
  if (needsBetterPage(websiteUrl)) {
    for (const c of sources) {
      if (/\/(ergebnisse|results|vysledk|výsled)/i.test(c || "")) continue;
      const u = publicRaceUrl(c);
      if (!u) continue;
      // An organiser's homepage gives way only to a page about the race on that same site.
      if (websiteUrl && !isCalendarPage(websiteUrl) && (hostOf(u) !== hostOf(websiteUrl) || SIDE_PAGE.test(u))) continue;
      websiteUrl = preferDeeperOfficialUrl(u, websiteUrl);
    }
  }
  if (!websiteUrl) websiteUrl = publicRaceUrl(input.seriesWebsiteUrl);
  const registrationUrl = pickRegistrationUrl(input.registrationUrl, ...sources);
  let regulationsUrl = publicRegulationsUrl(input.regulationsUrl);
  const today = input.today ?? new Date().toISOString().slice(0, 10);
  const resultsUrl = publicRaceUrl(input.resultsUrl) ?? (input.startDate && input.startDate <= today ? resultsServerOf(registrationUrl) : null);

  if (websiteUrl && registrationUrl && websiteUrl === registrationUrl) {
    websiteUrl = null;
  }

  if (websiteUrl && isRegulationsUrl(websiteUrl)) {
    regulationsUrl = regulationsUrl || websiteUrl;
    websiteUrl = publicRaceUrl(
      input.seriesWebsiteUrl,
      ...sources.filter((s) => s && s !== websiteUrl && !isRegulationsUrl(s)),
    );
    if (websiteUrl && regulationsUrl && websiteUrl === regulationsUrl) websiteUrl = null;
  }

  if (regulationsUrl) {
    const key = raceLinkKey(regulationsUrl);
    if ([registrationUrl, websiteUrl].some(url => url && raceLinkKey(url) === key)) regulationsUrl = null;
  }

  const websiteClean = websiteUrl;
  // With nothing of the organiser's, a page that carries the race is better than no link at all.
  // The stored addresses count too: a website slot holding a calendar's page or a federation's
  // race page is rejected as the organiser's site, and the map's list has no sources to fall back on.
  const listingUrl =
    websiteClean || registrationUrl
      ? null
      : calendarListingUrl(input.websiteUrl, isNonRegulationDocument(input.regulationsUrl) ? null : input.regulationsUrl, input.registrationUrl, ...sources);
  if (regulationsUrl && regulationsUrl === listingUrl && !isFederationRegulationsUrl(regulationsUrl)) {
    regulationsUrl = null;
  }
  return { websiteUrl: websiteClean, registrationUrl, listingUrl, regulationsUrl, resultsUrl };
}

/**
 * A Facebook page or post as one tidy address (`https://www.facebook.com/…`),
 * or null when the value is not one. Mobile and web hosts become www, tracking
 * parameters go; `profile.php?id=` and the ids of a post or photo stay.
 */
export function facebookPageUrl(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  let url: URL;
  try {
    url = new URL(value.trim().replace(/^http:\/\//i, "https://"));
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== "https:" || !(host === "facebook.com" || host.endsWith(".facebook.com") || host === "fb.com")) return null;
  const path = url.pathname.replace(/\/+$/, "");
  if (!path || path === "/") return null;
  const keep = new URLSearchParams();
  for (const key of ["id", "fbid", "set", "story_fbid"]) {
    const v = url.searchParams.get(key);
    if (v) keep.set(key, v);
  }
  const query = keep.toString();
  return `https://www.facebook.com${path}${query ? `?${query}` : ""}`;
}
