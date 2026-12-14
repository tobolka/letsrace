import { isNonRegulationDocument } from "@/lib/catalog/non-regulations";
import * as cheerio from "cheerio";
import { isRegistrationPlatformUrl } from "@/lib/watcher/registration-url";
import { linkLabel } from "@/lib/watcher/link-label";

/** Path / filename looks like race regulations (page or PDF). */
const REGULATIONS_PATH =
  /propoz[ií]c|ausschreibung|nennung|regulamin|regulations?\b|regolamento|reglement|technical[-_/]?guide|race[-_/]?(guide|pack|info|brief)|notice[-_/]?of[-_/]?race|bulletin|pokyny|pravidla|rassegna|rozpis/i;

const REGULATIONS_TEXT =
  /propoz[ií]c|ausschreibung|nennung|regulamin|regulations?\b|regolamento|r[eè]glement|technical\s*guide|race\s*(guide|pack|info)|pokyny|pravidla|rozpis\s+kategori/i;

const SKIP =
  /facebook|instagram|youtube|youtu\.be|vysledk|výsled|fotogal|galerie|prihlask|prihlas|registrac|anmeld|zapisy|entrywall|eztiming|datasport|raceresult|startovk|gdpr|privacy|cookie|osobn[ií]ch.{0,24}[uú]daj|ochrane-osobnich|prohlaseni-o-ochrane|obchodn[ií].{0,12}podm/i;

const AGGREGATOR_HOST =
  /(?:^|\.)(sumator\.cz|hynekmusil\.cz|eventivsport\.com|mtbs\.cz|velokal\.de|radsport-events\.de|radmarathon\.at)$/i;

/** Known wrong / leaked regulations pages that got attached across unrelated races. */
const REGULATIONS_BLOCKLIST =
  /(?:^|\.)volynskytriatlon\.cz$/i;

/**
 * maraton.cz files each race's terms under its place, and its list once attached Velešín's terms
 * to races far away. A file named for a place must be for a race that names that place.
 */
export function regulationsNameAnotherPlace(url: string, raceText: string): boolean {
  const file = url.match(/maraton\.cz\/terms\/\d{8}_([a-z0-9-]+)\.pdf/i)?.[1];
  if (!file) return false;
  const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const text = fold(raceText);
  return !fold(file).split("-").some(word => word.length >= 4 && text.includes(word));
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./i, "").toLowerCase();
  } catch {
    return null;
  }
}

function absUrl(href: string, base: string): string | null {
  try {
    const u = new URL(href, base);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    u.hash = "";
    return u.toString();
  } catch {
    return null;
  }
}

function isPdf(url: string): boolean {
  return /\.pdf(\?|#|$)/i.test(url);
}

function isAggregatorHost(url: string): boolean {
  const host = hostOf(url);
  return Boolean(host && AGGREGATOR_HOST.test(host));
}

/** MTBS publishes race-specific rules inside its dated race article. */
export function isMtbsRulesSection(url: string): boolean {
  try {
    const u = new URL(url);
    return /^(www\.)?mtbs\.cz$/i.test(u.hostname)
      && /^\/clanek\/[^/]+\/kategorie\/[^/]+\/?$/i.test(u.pathname)
      && u.hash.toLowerCase() === "#propozice";
  } catch { return false; }
}

export function isRegulationsUrl(url: string | null | undefined): boolean {
  const u = (url || "").trim();
  if (!u || !/^https?:\/\//i.test(u)) return false;
  if (isMtbsRulesSection(u)) return true;
  if (isNonRegulationDocument(u) || isAggregatorHost(u) || isRegistrationPlatformUrl(u) || SKIP.test(u)) return false;
  const host = hostOf(u);
  if (host && REGULATIONS_BLOCKLIST.test(host)) return false;
  return REGULATIONS_PATH.test(u) || isPdf(u);
}

function scoreCandidate(url: string, text: string, pageHost: string): number {
  const blob = `${url} ${text}`;
  if (isNonRegulationDocument(url) || SKIP.test(blob) || SKIP.test(url)) return -100;
  if (isRegistrationPlatformUrl(url)) return -100;
  if (isAggregatorHost(url)) return -50;
  const host = hostOf(url);
  if (host && REGULATIONS_BLOCKLIST.test(host)) return -100;
  let s = 0;
  if (REGULATIONS_PATH.test(url)) s += 6;
  if (REGULATIONS_TEXT.test(text)) s += 5;
  // A same-host PDF alone is not evidence. Keep opaque files whose link says "Propozice".
  if (isPdf(url) && s > 0) s += 4;
  if (host && host === pageHost) s += 1;
  return s;
}

function sameDocument(a: string, b: string): boolean {
  try {
    const ua = new URL(a);
    const ub = new URL(b);
    const path = (p: string) => p.replace(/\/+$/, "") || "/";
    return (
      ua.protocol === ub.protocol &&
      ua.host.replace(/^www\./i, "") === ub.host.replace(/^www\./i, "") &&
      path(ua.pathname) === path(ub.pathname)
    );
  } catch {
    return false;
  }
}

function collectHits(pageUrl: string, html: string): { url: string; score: number }[] {
  const $ = cheerio.load(html);
  const pageHost = hostOf(pageUrl) ?? "";
  const byUrl = new Map<string, number>();

  const consider = (href: string | undefined, text: string) => {
    if (!href) return;
    const abs = absUrl(href, pageUrl);
    if (!abs) return;
    if (sameDocument(abs, pageUrl) && !isPdf(abs) && !REGULATIONS_PATH.test(abs)) return;
    const score = scoreCandidate(abs, text.replace(/\s+/g, " ").trim(), pageHost);
    if (score < 5) return;
    byUrl.set(abs, Math.max(byUrl.get(abs) ?? 0, score));
  };

  $("a[href]").each((_, el) => {
    consider($(el).attr("href"), linkLabel($(el)));
  });
  $("iframe[src], embed[src], object[data]").each((_, el) => {
    consider($(el).attr("src") || $(el).attr("data"), "pdf");
  });

  return [...byUrl.entries()]
    .map(([url, score]) => ({ url, score }))
    .sort((a, b) => b.score - a.score);
}

/**
 * Best regulations / propozice link on a race page (HTML page or PDF).
 * Returns null on busy calendars with many different documents (ambiguous).
 */
export function findRegulationsUrl(pageUrl: string, html: string): string | null {
  if (isRegulationsUrl(pageUrl)) return pageUrl.split("#")[0] ?? pageUrl;
  const hits = collectHits(pageUrl, html);
  if (!hits.length) return null;
  const urls = [...new Set(hits.map((h) => h.url))];
  if (urls.length > 3) return null;
  return hits[0]?.url ?? null;
}

export function preferRegulationsUrl(
  incoming: string | null | undefined,
  existing: string | null | undefined,
): string | null {
  const clean = (u: string | null | undefined) => {
    const t = (u || "").trim() || null;
    if (!t || isNonRegulationDocument(t)) return null;
    const host = hostOf(t);
    if (host && REGULATIONS_BLOCKLIST.test(host)) return null;
    return t;
  };
  const a = clean(incoming);
  const b = clean(existing);
  if (!a) return b;
  if (!b) return a;
  // The organiser's own rules take precedence over a copy on MTBS.
  if (isMtbsRulesSection(b) && isRegulationsUrl(a) && !isMtbsRulesSection(a)) return a;
  if (isPdf(a) && !isPdf(b)) return a;
  return b;
}

/**
 * A link found somewhere on a page belongs to a race only when the page is about
 * that one race, or about one series whose rules all its races share. On a
 * calendar it is some other race's document: one Choceň PDF reached 138 races
 * from the mtbs.cz calendar this way. Rows that carry their own link keep it.
 */
export function attachRegulationsUrl<T extends { regulationsUrl?: string; seriesName?: string }>(
  pageUrl: string,
  html: string,
  events: T[],
): T[] {
  if (events.length > 1) {
    const series = events[0]?.seriesName;
    if (!series || !events.every((e) => e.seriesName === series)) return events;
  }
  const found = findRegulationsUrl(pageUrl, html);
  if (!found) return events;
  return events.map((e) => (e.regulationsUrl ? e : { ...e, regulationsUrl: found }));
}
