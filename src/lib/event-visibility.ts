import { allowsUnlinkedPublicListing, UNLINKED_LISTING_CODES } from "@/lib/coverage";
import { publicRaceUrl } from "@/lib/watcher/public-url";

/** A race that has not happened yet. TBC stays in admin until confirmed. */
export const UPCOMING_EVENT_STATUSES = ["scheduled", "postponed", "registration_open"] as const;

/**
 * Statuses the public sees.
 *
 * `completed` is here so that marking a race as run does not delete it. Every
 * race that has already taken place used to sit at `scheduled` for ever — the
 * catalogue claimed fifteen hundred races were going to happen in the past —
 * and the obvious fix, writing `completed`, would have 404'd every one of
 * their pages, all of them indexed. A race that happened is still a race that
 * happened; the map hides it by date, not by status.
 */
export const PUBLIC_EVENT_STATUSES = [...UPCOMING_EVENT_STATUSES, "completed", "cancelled"] as const;

/**
 * Statuses the catalogue still works on: fills ages, merges duplicates, checks
 * freshness. Seven jobs each carried their own copy of this list, so adding a
 * status meant finding all seven.
 */
export const ACTIVE_EVENT_STATUSES = [...UPCOMING_EVENT_STATUSES, "tbc"] as const;

/**
 * Home map: keep listing even without an official enter link.
 * Everywhere else (especially thin federation dumps like Italy/FCI) needs a website
 * or registration URL so unverified pins don't starve the weekend view.
 *
 * Sourced from `coverage.ts` so a new neighbor is one market row, not a rewrite.
 */
export const HOME_MAP_COUNTRIES = UNLINKED_LISTING_CODES;

export function isHomeMapCountry(code: string | null | undefined): boolean {
  return allowsUnlinkedPublicListing(code);
}

export function isPublicMapWorthy(event: {
  websiteUrl?: string | null;
  registrationUrl?: string | null;
  location?: { countryCode?: string | null } | null;
}): boolean {
  if (isHomeMapCountry(event.location?.countryCode)) return true;
  return Boolean(publicRaceUrl(event.websiteUrl) || publicRaceUrl(event.registrationUrl));
}

/**
 * FCI / UCI dumps outside home markets. Skip inserting new rows so the catalog
 * does not grow with pins the map already refuses. Missing country stays
 * ingestible (many CZ sources omit a hint).
 */
export function shouldSkipUnlinkedDumpInsert(event: {
  websiteUrl?: string | null;
  registrationUrl?: string | null;
  location?: { countryCode?: string | null } | null;
}): boolean {
  const cc = event.location?.countryCode?.trim();
  if (!cc) return false;
  return !isPublicMapWorthy(event);
}

export type PublicEventStatus = (typeof PUBLIC_EVENT_STATUSES)[number];

export const PUBLIC_VISIBILITY = "public" as const;

/**
 * Camps, awards nights, prize-givings — not races.
 * Avoids Italian/Spanish "campionato/campeonato" (championship) false positives.
 */
export function isNonRaceEventName(name: string): boolean {
  const t = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

  // Place / championship false positives
  if (/campionat|campeonato|campione|campus\b|campania|campos\b/.test(t)) return false;

  if (isJunkListingName(name)) return true;

  // Headings of a race page read as races: "Partneři závodu …" (its sponsors), "Partnerská akce - …"
  // (someone else's event it advertises), and a title with the page's "Proběhl" (took place) badge stuck to it.
  if (/^partneri zavodu\b|^partnerska akce\b|\bprobehl$/.test(t.trim())) return true;

  // "Kemp Ejpovice - GOLF OPEN BIKE RACE - Časovka": the camp site is the
  // venue, and the rest of the name says it is a race.
  if (/\bkemp\b/.test(t) && /\b(race|xco|xcc|xcm|casovka|zavod)\b/.test(t)) return false;

  return (
    /\bkemp(y|u|ik)?\b/.test(t) ||
    /(^|[^a-z])camps?([^a-z]|$)/.test(t) ||
    /soustreden/.test(t) ||
    /training\s*camp|bike\s*camp|cycling\s*camp|mtb\s*camp|gravel\s*camp|ebike\s*camp/.test(t) ||
    /\bdirectors?\s*meeting\b/.test(t) ||
    /\bslavnostn/.test(t) ||
    /\bvyhlasen/.test(t) ||
    /\bsiegerehrung\b/.test(t) ||
    /\bpreisverleihung\b/.test(t) ||
    /\bpremiazione\b/.test(t) ||
    /\b(prize[\s-]?giv|awards?\s+(ceremon|night|dinner|evening|gala))\b/.test(t) ||
    /\bgala\s*(night|dinner|evening|abend)\b/.test(t) ||
    /\b(vecirek|after[\s-]?part[yi])\b/.test(t) ||
    // A riding course, an add-on to book with an entry, a triathlon: listed
    // by the same calendars, but nothing a rider enters as a bike race.
    /fahrtechnik|technikkurs|techniktraining|zusatzbuchung/.test(t) ||
    /\btriathl?on\b|triathlon/.test(t)
  );
}

/** Page titles that are calendars/hubs, not a race. */
export function isJunkListingName(name: string): boolean {
  const t = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  if (t.length < 3) return true;
  // A calendar page's own heading, taken for a race: "Kalendář závodů v
  // Karlovarském kraji", "Rennkalender 2026", "Kalendarz imprez".
  if (/^(kalendar|kalendarz|kalender|calendar|calendario|rennkalender|terminovka|terminy|termine|seznam)\b.*\b(zavod|zavodu|zavody|race|races|rennen|wyscig|wyscigow|imprez|events?|gare|corse|akci)\b/.test(t)) return true;
  return /^(kalendar|calendar|terminovka|termine|rennkalender|race calendar|zavody|races|events|home|uvod|unknown|o zavode|hynek musil|aktuell|aktuelles|pripravuje se|bude upresneno|in vorbereitung|coming soon|to be announced|tba|tbd|neurceno|neznamo)$/.test(
    t,
  );
}

export function shouldHideFromMap(
  name: string,
  status?: string | null,
  visibility?: string | null,
): boolean {
  if (visibility === "hidden") return true;
  if (status === "hidden" || status === "cancelled" || status === "tbc") return true;
  return isNonRaceEventName(name);
}

