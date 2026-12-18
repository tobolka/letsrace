import * as cheerio from "cheerio";
import type { Element } from "domhandler";
import { z } from "zod";
import { createServerSupabase } from "@/lib/supabase/server";
import { readAllRows } from "@/lib/supabase/read-all";
import { recentlyProbed, recordProbe, type ProbeName } from "@/lib/catalog/probes";
import { savePracticalDetails } from "@/lib/catalog/practical-enrichment";
import { asksToVerifyVisitor } from "@/lib/catalog/practical-sources";
import { ACTIVE_EVENT_STATUSES } from "@/lib/event-visibility";
import { fetchBot } from "@/lib/http/fetch";
import {
  practicalValueSchemas,
  publicLink,
  readPracticalDetails,
  type PracticalDetails,
} from "@/lib/practical-details";
import { hostnameOf, mapPool, withHostGate } from "@/lib/watcher/pool";
import {
  facebookPageUrl,
  hostOf,
  isAggregatorUrl,
  isCalendarPage,
  isDumpListingUrl,
} from "@/lib/watcher/public-url";
import { isAccountOrNewsletterUrl, isRegistrationPlatformUrl } from "@/lib/watcher/registration-url";

export type RouteItem = z.infer<typeof practicalValueSchemas.routes>[number];

export type ExtractedRouteLink = {
  kind: "gpx" | "map";
  url: string;
  label: string;
  distanceKm?: number;
  elevationM?: number;
  quote: string;
  sourceUrl: string;
  confirmedEdition: boolean;
};

const fold = (text: string) =>
  text
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "");

const safeDecode = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

const ROUTE_LINK_PROBE: ProbeName = "route_links";

const NON_GPX_EXT =
  /\.(?:pdf|jpe?g|png|webp|gif|svg|ico|mp4|mp3|avi|mov|docx?|xlsx?|pptx?|zip|rar|7z|tar|gz|csv|txt)\/?$/i;

const GPX_FILE_EXT = /\.(?:gpx|kml|kmz|fit)\/?$/i;
const GPX_QUERY_EXT = /\.(?:gpx|kml|kmz|fit)(?:$|[?&#])/i;

const DOWNLOAD_PATH_HINT =
  /(?:^|\/)(?:subor|soubor|download|downloads|dl|files?|attachments?|wpdmpro|wp-content\/uploads|uploads|media\/files|stahnout|stiahnut|herunterladen|pobierz|scarica)(?:\/|$|\?)|[?&](?:download|wpdmdl|file|attachment|force_download)=/i;

const DOWNLOAD_ANCHOR_HINT =
  /\b(?:stahnout|stiahnut|download|herunterladen|pobierz|scarica|traccia)\b/i;

const ROUTE_MAP_HOSTS =
  /(?:^|\.)(?:mapy\.(?:cz|com)|strava\.com|komoot\.(?:com|de)|ridewithgps\.com|connect\.garmin\.com|bikemap\.net|alltrails\.com|outdooractive\.com|plotaroute\.com|cykloserver\.cz|wikiloc\.com|trailforks\.com|gpx\.studio|brouter\.de|nakarte\.me|veloplanner\.com)$/i;

const TRACKING_PARAMS = new Set([
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "fbclid",
  "gclid",
]);

function parsePublicHttpUrl(raw: string): URL | null {
  const trimmed = raw.trim().replace(/&amp;/g, "&");
  if (!trimmed || trimmed.startsWith("#")) return null;
  if (!publicLink.safeParse(trimmed).success) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password) return null;
    return parsed;
  } catch {
    return null;
  }
}

function stripTrackingParams(url: URL): void {
  for (const key of [...url.searchParams.keys()]) {
    if (TRACKING_PARAMS.has(key.toLowerCase())) url.searchParams.delete(key);
  }
}

/**
 * True when a URL points to a downloadable GPX/KML/KMZ/FIT track file
 * or a CMS/WordPress download endpoint for a GPX file.
 */
export function isGpxFileUrl(url: string, anchorText?: string): boolean {
  const parsed = parsePublicHttpUrl(url);
  if (!parsed) return false;
  if (isAccountOrNewsletterUrl(url)) return false;

  const decodedPath = fold(safeDecode(parsed.pathname));
  if (/\/(?:login|signin|sign-in|wp-login|account|my-account)(?:\.php)?(?:\/|$)/i.test(decodedPath)) {
    return false;
  }
  if (NON_GPX_EXT.test(decodedPath)) return false;

  if (GPX_FILE_EXT.test(decodedPath)) return true;

  for (const value of parsed.searchParams.values()) {
    if (GPX_QUERY_EXT.test(fold(safeDecode(value)))) return true;
  }
  const decodedSearch = fold(safeDecode(parsed.search));
  if (/[?&][^=]*\.(?:gpx|kml|kmz|fit)(?:&|$)/i.test(decodedSearch)) return true;

  // Never treat route-map web viewers (Strava, Komoot, RideWithGPS, etc.) as GPX file downloads
  // unless they actually end in .gpx/.kml/.kmz/.fit above.
  const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
  if (ROUTE_MAP_HOSTS.test(host)) return false;

  const pathAndQuery = `${decodedPath}${decodedSearch}`;
  if (!/\bgpx\b|gpx/i.test(pathAndQuery)) return false;

  const foldedAnchor = fold(anchorText ?? "");
  return DOWNLOAD_PATH_HINT.test(pathAndQuery) || DOWNLOAD_ANCHOR_HINT.test(foldedAnchor);
}

/**
 * Validate and normalize a route-map platform URL to a clean viewable URL.
 * Rejects homepages, profiles, clubs, login pages, and generic venue pins.
 */
export function normalizeRouteMapUrl(raw: string): string | null {
  const parsed = parsePublicHttpUrl(raw);
  if (!parsed) return null;
  if (isAccountOrNewsletterUrl(raw)) return null;

  stripTrackingParams(parsed);
  const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
  const path = parsed.pathname.replace(/\/+$/, "") || "/";

  // Mapy.cz / Mapy.com: accept short /s/ links and explicit route-planning URLs; reject single-place POI/venue pins.
  if (/^(?:(?:en|de|cs|sk|pl|frame)\.)?mapy\.(?:cz|com)$/.test(host)) {
    const cleanHost = host.startsWith("frame.") ? host.slice(6) : host;
    const target = new URL(parsed.toString());
    target.protocol = "https:";
    target.hostname = cleanHost;
    target.searchParams.delete("frame");
    target.searchParams.delete("embed");
    if (/^\/s\/[^/]+$/i.test(path)) {
      return `${target.origin}${path}${target.search}`;
    }
    const hasRoutePlan =
      target.searchParams.has("mrp") ||
      target.searchParams.has("rc") ||
      target.searchParams.has("rs") ||
      target.searchParams.has("ri") ||
      target.searchParams.has("gpx") ||
      /^\/(?:[a-z]{2}\/)?planovani-trasy$/i.test(path);
    const isPoiPin =
      target.searchParams.has("source") && !hasRoutePlan;
    if (isPoiPin) return null;
    if (
      hasRoutePlan &&
      (/^\/(?:[a-z]{2}\/)?(?:planovani-trasy|zakladni|turisticka|cykloturisticka|letecka|zimni|outdoor)$/i.test(path) ||
        /^\/fnc\/v1\/showmap$/i.test(path)) &&
      target.search.length > 1
    ) {
      return `${target.origin}${path}${target.search}`;
    }
    return null;
  }

  // Strava routes & segments only
  if (host === "strava.com") {
    const m = path.match(/^\/(routes|segments)\/([a-z0-9-]+)(?:\/embed)?$/i);
    if (!m) return null;
    return `https://www.strava.com/${m[1]!.toLowerCase()}/${m[2]}`;
  }

  // Komoot tours & collections (strip /embed)
  if (host === "komoot.com" || host === "komoot.de") {
    const cleanPath = path.replace(/\/embed$/i, "");
    const m = cleanPath.match(/^(?:\/([a-z]{2}(?:-[a-z]{2})?))?\/(tour|collection)\/([^/]+(?:\/[^/]+)?)$/i);
    if (!m) return null;
    const langPrefix = m[1] ? `/${m[1].toLowerCase()}` : "";
    const kind = m[2]!.toLowerCase();
    const id = m[3]!;
    const shareToken = parsed.searchParams.get("share_token");
    const qs = shareToken ? `?share_token=${encodeURIComponent(shareToken)}` : "";
    return `https://www.${host}${langPrefix}/${kind}/${id}${qs}`;
  }

  // RideWithGPS routes, trips, events, and /embeds?type=...&id=...
  if (host === "ridewithgps.com") {
    if (path === "/embeds") {
      const type = parsed.searchParams.get("type")?.toLowerCase();
      const id = parsed.searchParams.get("id");
      if ((type === "route" || type === "trip" || type === "event") && id && /^\d+$/.test(id)) {
        const privacy = parsed.searchParams.get("privacy_code");
        const qs = privacy ? `?privacy_code=${encodeURIComponent(privacy)}` : "";
        return `https://ridewithgps.com/${type}s/${id}${qs}`;
      }
      return null;
    }
    const m = path.match(/^\/(routes|trips|events)\/([a-z0-9-]+)(?:\/embed)?$/i);
    if (!m) return null;
    const privacy = parsed.searchParams.get("privacy_code");
    const qs = privacy ? `?privacy_code=${encodeURIComponent(privacy)}` : "";
    return `https://ridewithgps.com/${m[1]!.toLowerCase()}/${m[2]}${qs}`;
  }

  // Garmin Connect courses
  if (host === "connect.garmin.com") {
    const m = path.match(/^\/(modern|app)\/course\/(?:embed\/)?([a-z0-9-]+)$/i);
    if (!m) return null;
    return `https://connect.garmin.com/${m[1]!.toLowerCase()}/course/${m[2]}`;
  }

  // Bikemap
  if (host === "bikemap.net") {
    const m = path.match(/^(?:\/([a-z]{2}(?:-[a-z]{2})?))?\/(r|routes)\/([a-z0-9-]+)(?:\/(?:widget|embed))?$/i);
    if (!m) return null;
    const langPrefix = m[1] ? `/${m[1].toLowerCase()}` : "";
    return `https://www.bikemap.net${langPrefix}/${m[2]!.toLowerCase()}/${m[3]}`;
  }

  // AllTrails
  if (host === "alltrails.com") {
    if (/^(?:\/[a-z]{2}(?:-[a-z]{2})?)?\/(?:explore\/map|trail)\/.+/.test(path)) {
      return `https://www.alltrails.com${path}${parsed.search}`;
    }
    return null;
  }

  // Outdooractive
  if (host === "outdooractive.com" || host.endsWith(".outdooractive.com")) {
    if (/^(?:\/[a-z]{2})?\/(?:r|route)\/.+/.test(path)) {
      return `https://${parsed.hostname.toLowerCase()}${path}${parsed.search}`;
    }
    return null;
  }

  // Plotaroute
  if (host === "plotaroute.com") {
    const m = path.match(/^\/route\/([a-z0-9-]+)(?:\/embed)?$/i);
    if (!m) return null;
    return `https://www.plotaroute.com/route/${m[1]}`;
  }

  // Cykloserver
  if (host === "cykloserver.cz") {
    if (
      /^\/f\/[^/]+/.test(path) ||
      (/^\/cykloatlas(?:\/.*)?$/i.test(path) && (path !== "/cykloatlas" || parsed.search.length > 1 || parsed.hash.length > 1)) ||
      (/^\/tipy-na-vylety\/detail(?:\/.*)?$/i.test(path) && (parsed.search.length > 1 || path.length > "/tipy-na-vylety/detail".length))
    ) {
      return `https://www.cykloserver.cz${path}${parsed.search}${parsed.hash}`;
    }
    return null;
  }

  // Wikiloc
  if (/^(?:[a-z]{2}\.)?wikiloc\.com$/.test(host)) {
    if (/(?:^|\/|-)trails\/[^/]+/i.test(path) || (/^\/wikiloc\/view\.do$/i.test(path) && parsed.search.length > 1)) {
      return `https://${parsed.hostname.toLowerCase()}${path}${parsed.search}`;
    }
    return null;
  }

  // Trailforks
  if (host === "trailforks.com") {
    if (/^\/route\/[^/]+/.test(path)) {
      return `https://www.trailforks.com${path}${parsed.search}`;
    }
    return null;
  }

  // Direct route tools with non-empty path/query/hash
  if (host === "gpx.studio" || host === "brouter.de" || host === "nakarte.me" || host === "veloplanner.com") {
    if (path !== "/" || parsed.search.length > 1 || parsed.hash.length > 1) {
      return `https://${host}${path === "/" ? "/" : path}${parsed.search}${parsed.hash}`;
    }
    return null;
  }

  // Google My Maps ONLY (/maps/d/...)
  if (/^google\.[a-z.]+$/.test(host) || host === "maps.google.com") {
    const myMaps = path.match(/^\/maps\/d\/(?:(u\/\d+)\/)?(viewer|edit|embed|kml)(?:\/(.*))?$/i);
    if (myMaps) {
      const hasMid = parsed.searchParams.has("mid");
      const tail = myMaps[3] ? `/${myMaps[3]}` : "";
      if (!hasMid && !tail) return null;
      const uPrefix = myMaps[1] ? `/${myMaps[1]}` : "";
      const mode = myMaps[2]!.toLowerCase() === "embed" ? "viewer" : myMaps[2]!.toLowerCase();
      return `https://www.google.com/maps/d${uPrefix}/${mode}${tail}${parsed.search}`;
    }
    if (/^\/maps\/d\/.+/.test(path)) {
      return `https://www.google.com${path}${parsed.search}`;
    }
    return null;
  }

  return null;
}

function yearsInText(text: string): number[] {
  const years = [...text.matchAll(/(?<!\d)(20[1-3]\d)(?!\d)/g)].map((m) => Number(m[1]));
  return [...new Set(years)];
}

function isOnlyEarlierYear(text: string, editionYear?: number): boolean {
  if (!editionYear) return false;
  const years = yearsInText(text);
  return years.length > 0 && !years.includes(editionYear) && Math.max(...years) < editionYear;
}

const SUBPAGE_NON_HTML_EXT =
  /\.(?:pdf|gpx|kml|kmz|fit|jpe?g|png|webp|gif|svg|ico|zip|rar|7z|tar|gz|docx?|xlsx?|pptx?|mp3|mp4|avi|mov|css|js|json|xml)\/?$/i;

const SUBPAGE_STRONG_KEYWORDS =
  /(?:^|[^a-z0-9])(trasy|trasa|trat|trate|gpx|routes?|courses?|strecken?|parcours|percors[oi])(?:[^a-z0-9]|$)/;

const SUBPAGE_MAP_KEYWORDS =
  /(?:^|[^a-z0-9])(mapa|mapy|okruh|profil)(?:[^a-z0-9]|$)/;

const SUBPAGE_REJECT_KEYWORDS =
  /(?:^|[^a-z0-9])(archiv|archive|vysledk[ya]?|results?|ergebniss?e?|wyniki|classifica|galeri[ea]?|gallery|fotogalerie|foto|fotky|photos?|bilder|zdjecia|novinky|aktualit[ya]?|news|blog|clanky|ochrana|privacy|gdpr|rodo|cookie|impressum|kontakt|contact|e-?shop|obchod|store|kosik|cart|login|signin|sign-in|anmelden|prihlaseni|logowanie|wp-login|account|ucet)(?:[^a-z0-9]|$)/;

function normalizedSamePageKey(raw: string): string | null {
  const parsed = parsePublicHttpUrl(raw);
  if (!parsed) return null;
  const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
  const path = parsed.pathname.replace(/\/+$/, "") || "/";
  return `${host}${path}${parsed.search}`;
}

/**
 * Find up to 4 same-host route/map/GPX subpage links on a race website
 * (inspecting all links including nav, header, and footer), ranked best-first.
 */
export function extractRouteSubpageLinks(
  html: string,
  pageUrl: string,
  editionYear?: number,
): string[] {
  const base = parsePublicHttpUrl(pageUrl);
  if (!base) return [];
  const baseHost = base.hostname.toLowerCase().replace(/^www\./, "");
  const baseKey = normalizedSamePageKey(pageUrl);

  const $ = cheerio.load(html);
  const candidates = new Map<string, { url: string; score: number; order: number }>();
  let order = 0;

  $("a[href]").each((_, el) => {
    const rawHref = ($(el).attr("href") ?? "").trim();
    if (!rawHref || rawHref.startsWith("#") || /^(?:mailto|tel|javascript):/i.test(rawHref)) return;

    let abs: string;
    try {
      abs = new URL(rawHref, base.toString()).toString();
    } catch {
      return;
    }

    const parsed = parsePublicHttpUrl(abs);
    if (!parsed) return;

    const linkHost = parsed.hostname.toLowerCase().replace(/^www\./, "");
    if (linkHost !== baseHost) return;
    if (isAccountOrNewsletterUrl(abs)) return;

    const decodedPath = fold(safeDecode(parsed.pathname));
    if (SUBPAGE_NON_HTML_EXT.test(decodedPath)) return;

    // Strip hash for canonical subpage identity
    parsed.hash = "";
    const cleanUrl = parsed.toString();
    const key = normalizedSamePageKey(cleanUrl);
    if (!key || key === baseKey) return;

    const anchorText = fold($(el).text().replace(/\s+/g, " ").trim());
    const pathAndQuery = fold(safeDecode(`${parsed.pathname}${parsed.search}`));
    const blob = `${pathAndQuery} ${anchorText}`;

    if (SUBPAGE_REJECT_KEYWORDS.test(blob)) return;
    if (isOnlyEarlierYear(blob, editionYear)) return;

    const strong = SUBPAGE_STRONG_KEYWORDS.test(blob);
    const mapLike = SUBPAGE_MAP_KEYWORDS.test(blob);
    if (!strong && !mapLike) return;

    let score = 0;
    const years = yearsInText(blob);
    if (editionYear && years.includes(editionYear)) score += 100;
    if (strong) score += 50;
    else if (mapLike) score += 10;

    const segments = decodedPath.split("/").filter(Boolean);
    if (segments.some((s) => /^(?:trasy|trasa|trat|trate|gpx|routes?|courses?|strecken?|parcours|percors[oi])$/.test(s))) {
      score += 20;
    }
    if (segments.length > 3) score -= 5;

    const existing = candidates.get(key);
    if (!existing || score > existing.score) {
      candidates.set(key, { url: cleanUrl, score, order: existing?.order ?? order++ });
    }
  });

  return [...candidates.values()]
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .slice(0, 4)
    .map((c) => c.url);
}

const GENERIC_LINK_LABELS = new Set([
  "gpx",
  "kml",
  "kmz",
  "fit",
  "stahnout",
  "stiahnut",
  "download",
  "herunterladen",
  "pobierz",
  "scarica",
  "stahnout gpx",
  "stiahnut gpx",
  "download gpx",
  "gpx download",
  "pobierz gpx",
  "gpx herunterladen",
  "scarica gpx",
  "traccia gpx",
  "mapa",
  "map",
  "mapa trasy",
  "route map",
  "streckenkarte",
  "zobrazit mapu",
  "view map",
  "mapa na mapy cz",
  "mapy cz",
  "strava",
  "komoot",
  "ridewithgps",
  "garmin",
  "google maps",
  "odkaz",
  "link",
  "zde",
  "here",
  "klikni",
  "detail",
  "trasa gpx",
]);

function isGenericLabel(text: string): boolean {
  const cleaned = fold(text)
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  if (!cleaned || GENERIC_LINK_LABELS.has(cleaned)) return true;
  // Never use a bare measurement like "430 m", "1200 hm" or a bare number as a route name.
  if (/^\d+(?:\s+\d+)?\s*(?:m|hm|kc|czk|eur)?$/.test(cleaned)) return true;
  return false;
}

const AMBIGUOUS_MAP_HOST = /(?:^|\.)(?:mapy\.(?:cz|com)|google\.[a-z.]+|maps\.google\.com)$/i;
const NON_ROUTE_MAP_CONTEXT =
  /\b(?:parkov\w*|parking|parkplatz|parken|parchegg\w*|zazemi|areal|start\s*[,/&a]\s*cil|prezenc\w*|prezentac\w*|ubytovan\w*|accommodat\w*|kancelar\w*|office|sidlo|kontakt\w*|adresa|sraz|misto konani|miesto konania|sportovni hal\w*|namesti)\b/i;
const EXPLICIT_ROUTE_CONTEXT =
  /(?:^|[^a-z0-9])(?:trasa|trasy|trat|trate|mapa trasy|okruh|route|routes|course|courses|strecke|strecken|parcours|percorso|percorsi|profil|gpx|kml|\d+(?:[.,]\d+)?\s*km)(?:[^a-z0-9]|$)/i;

function isAmbiguousNonRouteMap(
  finalUrl: string,
  anchorText: string,
  headingText: string,
  containerText: string,
  pageUrl: string,
): boolean {
  let host = "";
  try {
    host = new URL(finalUrl).hostname.toLowerCase();
  } catch {
    return true;
  }
  if (!AMBIGUOUS_MAP_HOST.test(host)) return false;
  const anchorFolded = fold(anchorText);
  const localFolded = fold(`${anchorText} ${headingText} ${containerText}`);
  const anchorHasRoute = EXPLICIT_ROUTE_CONTEXT.test(anchorFolded);
  if (NON_ROUTE_MAP_CONTEXT.test(anchorFolded) && !anchorHasRoute) return true;
  if (NON_ROUTE_MAP_CONTEXT.test(localFolded) && !anchorHasRoute) return true;
  let pagePath = "";
  try {
    pagePath = fold(safeDecode(new URL(pageUrl).pathname));
  } catch {
    /* ignore */
  }
  return !EXPLICIT_ROUTE_CONTEXT.test(`${localFolded} ${pagePath}`);
}

function cleanRouteLabel(raw: string): string {
  return raw
    .replace(/\b(?:st[áa]hnout|stiahnu[ťt]|download|herunterladen|pobierz|scarica)\s*(?:gpx|kml|kmz|fit|soubor|s[úu]bor|map[uy]?)?\b/gi, " ")
    .replace(/\(\s*(?:gpx|kml|kmz|fit|mapa|map)\s*\)/gi, " ")
    .replace(/[-–—:|]+\s*(?:gpx|kml|kmz|fit|mapa|map)\s*$/i, "")
    .replace(/^(?:gpx|kml|kmz|fit|mapa|map)\s*[-–—:|]+\s*/i, "")
    .replace(/\s+/g, " ")
    .replace(/^[-–—:|\s]+|[-–—:|\s]+$/g, "")
    .trim()
    .slice(0, 200);
}

function extractDistanceKm(text: string): number | undefined {
  const matches = [...text.matchAll(/\b(\d+(?:[.,]\d+)?)\s*km\b/gi)];
  const values = matches
    .map((m) => Number(m[1]!.replace(",", ".")))
    .filter((n) => Number.isFinite(n) && n >= 0.3 && n <= 1500);
  if (values.length === 1) return values[0];
  return values[0];
}

function extractAllDistancesKm(text: string): number[] {
  return [...text.matchAll(/\b(\d+(?:[.,]\d+)?)\s*km\b/gi)]
    .map((m) => Number(m[1]!.replace(",", ".")))
    .filter((n) => Number.isFinite(n) && n >= 0.3 && n <= 1500);
}

function extractElevationM(text: string): number | undefined {
  const keywordMatch = text.match(
    /(?:p[rř]ev[yý][sš]en[ií]|nastoup[aá]n[oí]|elevation(?:\s+gain)?|gain|h[oö]henmeter|dislivello|przewy[zż]szenie|d\+|uphill)\s*[:=]?\s*(\d{2,5})\s*(?:m\b|hm\b|m\s*n\.?\s*m\.?)?/i,
  );
  if (keywordMatch) {
    const val = Number(keywordMatch[1]);
    if (val >= 10 && val <= 25000) return val;
  }
  const unitMatch = text.match(/\b(\d{2,5})\s*(?:hm|m\s*(?:p[rř]ev[yý][sš]en[ií]|elevation|gain|d\+))\b/i);
  if (unitMatch) {
    const val = Number(unitMatch[1]);
    if (val >= 10 && val <= 25000) return val;
  }
  const pairedMatch = text.match(/\b\d+(?:[.,]\d+)?\s*km\s*[/,|–—-]\s*(\d{2,5})\s*m\b/i);
  if (pairedMatch) {
    const val = Number(pairedMatch[1]);
    if (val >= 10 && val <= 25000) return val;
  }
  return undefined;
}

function nearestContext($: cheerio.CheerioAPI, el: Element): {
  containerText: string;
  headingText: string;
  rowCellText: string;
} {
  const $el = $(el);

  // If inside a table row, capture the row and non-link cells
  const $tr = $el.closest("tr");
  if ($tr.length) {
    const rowText = $tr.text().replace(/\s+/g, " ").trim();
    const cellTexts = $tr
      .find("td, th")
      .toArray()
      .map((cell) => $(cell).text().replace(/\s+/g, " ").trim())
      .filter((t) => t && !isGenericLabel(t));
    const heading = $tr.closest("table").prevAll("h1,h2,h3,h4,h5").first().text().replace(/\s+/g, " ").trim();
    return {
      containerText: rowText.slice(0, 400),
      headingText: heading,
      rowCellText: cellTexts[0] ?? "",
    };
  }

  // Otherwise pick the tightest meaningful container (li, p, article, section, div, figure)
  const $box = $el.closest("li, p, article, figure, section, div");
  let containerText = $box.text().replace(/\s+/g, " ").trim();
  // If the immediate container is just a wrapper around the link (or iframe), climb once if tiny
  if (containerText.length < 12 && $box.parent().length) {
    const parentText = $box.parent().text().replace(/\s+/g, " ").trim();
    if (parentText.length <= 500) containerText = parentText;
  }

  // Look for heading inside the container (if small single-route card) or immediately preceding it
  let headingText = "";
  if ($box.length) {
    const innerHeadings = $box.find("h1,h2,h3,h4,h5,strong").toArray();
    if (innerHeadings.length === 1) {
      headingText = $(innerHeadings[0]!).text().replace(/\s+/g, " ").trim();
    }
    if (!headingText) {
      const prevEl = $el.prevAll("h1,h2,h3,h4,h5,strong").first();
      if (prevEl.length) headingText = prevEl.text().replace(/\s+/g, " ").trim();
    }
    if (!headingText) {
      const prevBox = $box.prevAll("h1,h2,h3,h4,h5").first();
      if (prevBox.length) headingText = prevBox.text().replace(/\s+/g, " ").trim();
    }
  }

  return {
    containerText: containerText.slice(0, 400),
    headingText,
    rowCellText: "",
  };
}

function buildQuote(
  containerText: string,
  headingText: string,
  anchorText: string,
  pageTitle: string,
  fallbackLabel: string,
): string {
  const candidates = [
    containerText,
    [headingText, anchorText].filter(Boolean).join(" — "),
    [pageTitle, anchorText].filter(Boolean).join(" — "),
    [pageTitle, fallbackLabel].filter(Boolean).join(" — "),
  ];
  for (const cand of candidates) {
    const clean = cand.replace(/\s+/g, " ").trim().slice(0, 400);
    if (clean.length >= 8) return clean;
  }
  return `${fallbackLabel} route link`.slice(0, 400).padEnd(8, ".");
}

/**
 * Deterministically extract GPX file downloads and route-map links from a race webpage's HTML.
 * Inspects `<a href>`, `<a data-href>`, `<iframe src>`, and `<iframe data-src>`.
 */
export function extractRouteLinksFromHtml(
  html: string,
  pageUrl: string,
  editionYear?: number,
  opts?: { parentConfirmsEdition?: boolean },
): ExtractedRouteLink[] {
  const base = parsePublicHttpUrl(pageUrl);
  if (!base) return [];

  const $ = cheerio.load(html);
  const pageTitle = $("title").first().text().replace(/\s+/g, " ").trim();
  const h1Text = $("h1").first().text().replace(/\s+/g, " ").trim();
  const bodyText = ($("body").text() || $.root().text()).replace(/\s+/g, " ").trim();

  if (asksToVerifyVisitor(`${pageTitle} ${bodyText}`)) return [];

  const headText = `${pageTitle} ${h1Text} ${bodyText.slice(0, 1500)}`;
  const pageOnlyEarlier = isOnlyEarlierYear(`${pageTitle} ${h1Text}`, editionYear);
  const pageMentionsEdition = Boolean(editionYear && headText.includes(String(editionYear)));
  const siteConfirmsEdition = pageMentionsEdition || Boolean(opts?.parentConfirmsEdition && !pageOnlyEarlier);

  const results: ExtractedRouteLink[] = [];
  const seen = new Set<string>();

  const considerCandidate = (
    el: Element,
    rawUrl: string,
    rawAnchor: string,
    isIframe: boolean,
  ) => {
    const trimmed = rawUrl.trim();
    if (!trimmed || trimmed.startsWith("#") || /^(?:mailto|tel|javascript):/i.test(trimmed)) return;

    let abs: string;
    try {
      abs = new URL(trimmed, base.toString()).toString();
    } catch {
      return;
    }

    let kind: "gpx" | "map" | null = null;
    let finalUrl: string | null = null;

    if (!isIframe && isGpxFileUrl(abs, rawAnchor)) {
      const parsed = parsePublicHttpUrl(abs);
      if (!parsed) return;
      parsed.hash = "";
      kind = "gpx";
      finalUrl = parsed.toString();
    } else {
      const normalizedMap = normalizeRouteMapUrl(abs);
      if (normalizedMap) {
        kind = "map";
        finalUrl = normalizedMap;
      }
    }

    if (!kind || !finalUrl) return;
    const dedupKey = `${kind}:${finalUrl}`;
    if (seen.has(dedupKey)) return;

    const { containerText, headingText, rowCellText } = nearestContext($, el);
    if (kind === "map" && isAmbiguousNonRouteMap(finalUrl, rawAnchor, headingText, containerText, base.toString())) {
      return;
    }
    const localYearBlob = `${safeDecode(finalUrl)} ${rawAnchor} ${rowCellText} ${containerText}`;
    if (isOnlyEarlierYear(localYearBlob, editionYear)) return;
    if (pageOnlyEarlier && (!editionYear || !localYearBlob.includes(String(editionYear)))) return;

    const localYears = yearsInText(`${localYearBlob} ${headingText}`);
    const confirmedEdition = Boolean(
      editionYear &&
        (localYears.includes(editionYear) || siteConfirmsEdition) &&
        !isOnlyEarlierYear(localYearBlob, editionYear),
    );

    // Distance & elevation: prefer anchor/label/heading/rowCell first, then unambiguous container
    const primaryDistText = [rawAnchor, rowCellText, headingText].filter(Boolean).join(" ");
    let distanceKm = extractDistanceKm(primaryDistText);
    if (distanceKm === undefined) {
      const containerDists = extractAllDistancesKm(containerText);
      if (containerDists.length === 1) distanceKm = containerDists[0];
    }
    if (distanceKm === undefined && kind === "gpx") {
      const fileName = safeDecode(new URL(finalUrl).pathname.split("/").pop() ?? "");
      distanceKm = extractDistanceKm(fileName.replace(/[_-]+/g, " "));
    }

    const elevationM =
      extractElevationM(primaryDistText) ??
      (extractAllDistancesKm(containerText).length <= 1 ? extractElevationM(containerText) : undefined);

    // Meaningful label (never a raw URL)
    const cleanedAnchor = cleanRouteLabel(rawAnchor);
    let label = !isGenericLabel(cleanedAnchor) && !/^https?:\/\//i.test(cleanedAnchor) ? cleanedAnchor : "";
    if (!label && rowCellText) {
      const cleanedCell = cleanRouteLabel(rowCellText);
      if (!isGenericLabel(cleanedCell)) label = cleanedCell;
    }
    if (!label && headingText) {
      const cleanedHeading = cleanRouteLabel(headingText);
      if (!isGenericLabel(cleanedHeading)) label = cleanedHeading;
    }
    if (!label && containerText.length <= 120) {
      const cleanedContainer = cleanRouteLabel(containerText);
      if (!isGenericLabel(cleanedContainer) && !/^https?:\/\//i.test(cleanedContainer)) {
        label = cleanedContainer;
      }
    }
    if (!label && distanceKm !== undefined) {
      label = `Trasa ${distanceKm} km`;
    }
    if (!label && h1Text && !isGenericLabel(h1Text)) {
      label = cleanRouteLabel(h1Text);
    }
    if (!label) {
      label = "Trasa závodu";
    }
    if (/^https?:\/\//i.test(label)) {
      label = distanceKm !== undefined ? `Trasa ${distanceKm} km` : "Trasa závodu";
    }

    const quote = buildQuote(containerText, headingText, rawAnchor, pageTitle, label);

    seen.add(dedupKey);
    results.push({
      kind,
      url: finalUrl,
      label: label.slice(0, 200),
      ...(distanceKm !== undefined ? { distanceKm } : {}),
      ...(elevationM !== undefined ? { elevationM } : {}),
      quote,
      sourceUrl: base.toString(),
      confirmedEdition,
    });
  };

  $("a[href], a[data-href]").each((_, el) => {
    const rawUrl = $(el).attr("href") ?? $(el).attr("data-href") ?? "";
    const anchor =
      $(el).text().replace(/\s+/g, " ").trim() ||
      $(el).attr("title")?.trim() ||
      $(el).attr("aria-label")?.trim() ||
      "";
    considerCandidate(el, rawUrl, anchor, false);
  });

  $("iframe[src], iframe[data-src]").each((_, el) => {
    const rawUrl = $(el).attr("src") ?? $(el).attr("data-src") ?? "";
    const title = $(el).attr("title")?.trim() ?? "";
    considerCandidate(el, rawUrl, title, true);
  });

  return results;
}

const GENERIC_ROUTE_TOKENS = new Set([
  "trasa",
  "trasy",
  "trat",
  "trate",
  "route",
  "routes",
  "course",
  "courses",
  "strecke",
  "strecken",
  "parcours",
  "percorso",
  "percorsi",
  "zavod",
  "zavodu",
  "race",
  "km",
]);

function distinctiveTokens(name: string): Set<string> {
  const folded = fold(name).replace(/\b\d+(?:[.,]\d+)?\s*km\b/g, " ");
  const tokens = new Set<string>();
  const words = folded.split(/[^a-z0-9]+/).filter(Boolean);
  for (const w of words) {
    if (w.length >= 3 && !GENERIC_ROUTE_TOKENS.has(w)) tokens.add(w);
  }
  for (const m of folded.matchAll(/\b(?:trasa|trat|route|course|strecke|okruh)\s+([a-z0-9]{1,3})\b/g)) {
    tokens.add(`letter:${m[1]}`);
  }
  return tokens;
}

function distancesCompatible(a: number | undefined, b: number | undefined): boolean {
  if (a === undefined || b === undefined) return true;
  return Math.abs(a - b) <= Math.max(1.5, Math.max(a, b) * 0.04);
}

function distancesConflict(a: number | undefined, b: number | undefined): boolean {
  if (a === undefined || b === undefined) return false;
  return Math.abs(a - b) > Math.max(5, Math.max(a, b) * 0.2);
}

/**
 * Additively merge extracted GPX and route-map links into existing `routes`.
 * Never drops or modifies existing route fields and never overwrites an existing `gpxUrl` or `mapUrl`.
 */
export function mergeRouteLinksIntoRoutes(
  existingRoutes: RouteItem[] | undefined,
  extracted: ExtractedRouteLink[],
  meta: {
    editionYear: number;
    checkedAt: string;
    existingStatus?: "current" | "year_neutral" | "inherited";
  },
): {
  routes: RouteItem[];
  changed: boolean;
  status: "current";
  quote: string;
  sourceUrl: string;
} | null {
  if (!extracted.length) return null;

  const status = "current" as const;
  const eligible =
    meta.existingStatus === "current"
      ? extracted
      : extracted.filter((l) => l.confirmedEdition);
  if (!eligible.length) return null;

  const routes: RouteItem[] = (existingRoutes ?? []).map((r) => ({ ...r }));
  let changed = false;
  const appliedLinks: ExtractedRouteLink[] = [];

  const alreadyHasUrl = (link: ExtractedRouteLink) =>
    routes.some((r) => (link.kind === "gpx" ? r.gpxUrl === link.url : r.mapUrl === link.url));

  const fieldFree = (route: RouteItem, kind: "gpx" | "map") =>
    kind === "gpx" ? !route.gpxUrl : !route.mapUrl;

  const unmatched: ExtractedRouteLink[] = [];

  // Single-route shortcut check
  const singleExisting = routes.length === 1;
  const gpxCount = eligible.filter((l) => l.kind === "gpx").length;
  const mapCount = eligible.filter((l) => l.kind === "map").length;
  const singleRouteBatch =
    singleExisting &&
    gpxCount <= 1 &&
    mapCount <= 1 &&
    eligible.every((l) => distancesCompatible(routes[0]!.distanceKm, l.distanceKm));

  for (const link of eligible) {
    if (alreadyHasUrl(link)) continue;

    if (singleRouteBatch) {
      const target = routes[0]!;
      if (fieldFree(target, link.kind)) {
        if (link.kind === "gpx") target.gpxUrl = link.url;
        else target.mapUrl = link.url;
        changed = true;
        appliedLinks.push(link);
      }
      continue;
    }

    // 1. Distance match within tolerance
    let matchedIndex: number | null = null;
    if (link.distanceKm !== undefined) {
      const distCandidates = routes
        .map((r, idx) => ({
          idx,
          route: r,
          diff: r.distanceKm !== undefined ? Math.abs(r.distanceKm - link.distanceKm!) : Infinity,
        }))
        .filter(
          (c) =>
            c.route.distanceKm !== undefined &&
            c.diff <= Math.max(1.5, Math.max(c.route.distanceKm, link.distanceKm!) * 0.04),
        )
        .sort((a, b) => a.diff - b.diff);

      if (distCandidates.length === 1) {
        matchedIndex = distCandidates[0]!.idx;
      } else if (distCandidates.length > 1) {
        const [first, second] = distCandidates;
        if (first!.diff + 0.5 < second!.diff) {
          matchedIndex = first!.idx;
        } else {
          // Tie-break by distinctive tokens
          const linkTokens = distinctiveTokens(link.label);
          const tied = distCandidates.filter((c) => Math.abs(c.diff - first!.diff) <= 0.5);
          const scored = tied
            .map((c) => ({
              idx: c.idx,
              overlap: [...distinctiveTokens(c.route.name)].filter((t) => linkTokens.has(t)).length,
            }))
            .sort((a, b) => b.overlap - a.overlap);
          if (scored[0] && scored[0].overlap > (scored[1]?.overlap ?? 0)) {
            matchedIndex = scored[0].idx;
          }
        }
      }
    }

    // 2. Distinctive name token match
    if (matchedIndex === null) {
      const linkTokens = distinctiveTokens(link.label);
      if (linkTokens.size > 0) {
        const tokenCandidates = routes
          .map((r, idx) => {
            if (distancesConflict(r.distanceKm, link.distanceKm)) return { idx, overlap: 0 };
            const rTokens = distinctiveTokens(r.name);
            const overlap = [...linkTokens].filter((t) => rTokens.has(t)).length;
            return { idx, overlap };
          })
          .filter((c) => c.overlap > 0)
          .sort((a, b) => b.overlap - a.overlap);

        if (tokenCandidates[0] && tokenCandidates[0].overlap > (tokenCandidates[1]?.overlap ?? 0)) {
          matchedIndex = tokenCandidates[0].idx;
        }
      }
    }

    if (matchedIndex !== null) {
      const target = routes[matchedIndex]!;
      if (fieldFree(target, link.kind)) {
        if (link.kind === "gpx") target.gpxUrl = link.url;
        else target.mapUrl = link.url;
        changed = true;
        appliedLinks.push(link);
      }
    } else {
      unmatched.push(link);
    }
  }

  // Pair unmatched GPX + map links into unified new route items when compatible
  const usedUnmatched = new Set<number>();
  for (let i = 0; i < unmatched.length; i++) {
    if (usedUnmatched.has(i)) continue;
    if (routes.length >= 30) break;

    const first = unmatched[i]!;
    let partnerIdx = -1;
    const firstTokens = distinctiveTokens(first.label);

    for (let j = i + 1; j < unmatched.length; j++) {
      if (usedUnmatched.has(j)) continue;
      const cand = unmatched[j]!;
      if (cand.kind === first.kind) continue;

      const sameDist =
        first.distanceKm !== undefined &&
        cand.distanceKm !== undefined &&
        distancesCompatible(first.distanceKm, cand.distanceKm);
      const candTokens = distinctiveTokens(cand.label);
      const sameTokens =
        firstTokens.size > 0 &&
        [...firstTokens].some((t) => candTokens.has(t)) &&
        !distancesConflict(first.distanceKm, cand.distanceKm);
      const exactSameLabel =
        fold(first.label) === fold(cand.label) && !distancesConflict(first.distanceKm, cand.distanceKm);

      if (sameDist || sameTokens || exactSameLabel) {
        partnerIdx = j;
        break;
      }
    }

    usedUnmatched.add(i);
    if (partnerIdx >= 0) usedUnmatched.add(partnerIdx);
    const partner = partnerIdx >= 0 ? unmatched[partnerIdx]! : null;

    const gpx = first.kind === "gpx" ? first : partner?.kind === "gpx" ? partner : null;
    const map = first.kind === "map" ? first : partner?.kind === "map" ? partner : null;
    const name =
      cleanRouteLabel(first.label).length >= cleanRouteLabel(partner?.label ?? "").length
        ? first.label
        : partner!.label;
    const distanceKm = first.distanceKm ?? partner?.distanceKm;
    const elevationM = first.elevationM ?? partner?.elevationM;
    const sourceQuote = (first.quote || partner?.quote || name).slice(0, 1500);

    const newItem: RouteItem = {
      name: name.slice(0, 200),
      ...(distanceKm !== undefined ? { distanceKm } : {}),
      ...(elevationM !== undefined ? { elevationM } : {}),
      ...(gpx ? { gpxUrl: gpx.url } : {}),
      ...(map ? { mapUrl: map.url } : {}),
      sourceQuote: sourceQuote.length >= 5 ? sourceQuote : `${name} route`.slice(0, 1500).padEnd(5, "."),
      sourceUrl: first.sourceUrl,
      checkedAt: meta.checkedAt,
    };

    routes.push(newItem);
    changed = true;
    appliedLinks.push(first);
    if (partner) appliedLinks.push(partner);
  }

  if (!changed) return null;

  const bestEvidence =
    appliedLinks.find((l) => l.confirmedEdition) ??
    appliedLinks[0]!;

  const quote = bestEvidence.quote.trim().slice(0, 1500).padEnd(8, ".");

  return {
    routes,
    changed,
    status,
    quote,
    sourceUrl: bestEvidence.sourceUrl,
  };
}

function smartRecheckDays(startDate: string, outcome: string, nowMs: number): number {
  if (outcome === "failed") return 3;
  const daysToRace = (Date.parse(`${startDate}T00:00:00Z`) - nowMs) / 86_400_000;
  if (daysToRace <= 21) return 3;
  if (daysToRace <= 60) return 10;
  return 30;
}

function isDisallowedRaceWebsite(url: string): boolean {
  return (
    isAggregatorUrl(url) ||
    isCalendarPage(url) ||
    isDumpListingUrl(url) ||
    isRegistrationPlatformUrl(url) ||
    Boolean(facebookPageUrl(url)) ||
    /(?:^|\.)instagram\.com$/i.test(hostOf(url) ?? "")
  );
}

/**
 * Collect deterministic GPX and route-map links from upcoming races' official websites
 * and additively enrich `practical_details.routes`.
 */
export async function fillRouteLinks(opts?: {
  max?: number;
  ids?: string[];
  dryRun?: boolean;
  log?: (line: string) => void;
}): Promise<{
  checked: number;
  enriched: number;
  gpxAdded: number;
  mapAdded: number;
  unchanged: number;
  failed: number;
  dryRun: boolean;
}> {
  const supabase = createServerSupabase();
  const max = opts?.max ?? 30;
  const dryRun = opts?.dryRun ?? false;
  const nowMs = Date.now();
  const today = new Date(nowMs).toISOString().slice(0, 10);

  // Load probe history with custom per-race re-check window
  const probeMap = new Map<string, { outcome: string; last_attempt_at: string }>();
  if (!opts?.ids?.length) {
    const probes = await readAllRows((from, to) =>
      supabase
        .from("catalog_probes")
        .select("event_id, outcome, last_attempt_at")
        .eq("probe", ROUTE_LINK_PROBE)
        .order("event_id", { ascending: true })
        .range(from, to),
    );
    for (const p of probes as { event_id: string; outcome: string; last_attempt_at: string }[]) {
      probeMap.set(p.event_id, p);
    }
  }

  type EventRow = {
    id: string;
    name: string;
    start_date: string;
    website_url: string;
    public_revision: string;
    practical_details: unknown;
    location: { country_code: string | null; municipality: string | null } | null;
    overrides: { locked_fields: string[] | null } | { locked_fields: string[] | null }[] | null;
  };

  const rows = (await readAllRows((from, to) => {
    let query = supabase
      .from("events")
      .select(
        "id, name, start_date, website_url, public_revision, practical_details, location:locations(country_code, municipality), overrides:event_overrides(locked_fields)",
      )
      .eq("visibility", "public")
      .is("merged_into_id", null)
      .in("status", [...ACTIVE_EVENT_STATUSES])
      .gte("start_date", today)
      .not("website_url", "is", null)
      .order("start_date", { ascending: true })
      .order("id", { ascending: true });
    if (opts?.ids?.length) query = query.in("id", opts.ids);
    return query.range(from, to);
  })) as unknown as EventRow[];

  // Shared series/club URLs used by multiple distinct upcoming races must not attribute
  // one shared /trasy page blindly to every round.
  const sharedUrlCounts = new Map<string, Set<string>>();
  for (const row of rows) {
    const key = normalizedSamePageKey(row.website_url);
    if (!key) continue;
    const races = sharedUrlCounts.get(key) ?? new Set<string>();
    races.add(`${row.start_date}|${fold(row.name)}`);
    sharedUrlCounts.set(key, races);
  }

  const candidates = rows
    .filter((row) => {
      if (!row.website_url || isDisallowedRaceWebsite(row.website_url)) return false;
      if (!opts?.ids?.length) {
        const key = normalizedSamePageKey(row.website_url);
        if (key && (sharedUrlCounts.get(key)?.size ?? 0) > 1) return false;
      }
      const overridesList = Array.isArray(row.overrides) ? row.overrides : row.overrides ? [row.overrides] : [];
      const locks = new Set(overridesList.flatMap((o) => o.locked_fields ?? []));
      if (locks.has("practical_details") || locks.has("practical.routes")) return false;

      if (!opts?.ids?.length) {
        const practical = readPracticalDetails(row.practical_details);
        const editionYear = Number(row.start_date.slice(0, 4));
        if (
          practical.routes?.editionYear === editionYear &&
          practical.routes.value.some((r) => Boolean(r.gpxUrl))
        ) {
          return false;
        }
        const probed = probeMap.get(row.id);
        if (probed) {
          const retryDays = smartRecheckDays(row.start_date, probed.outcome, nowMs);
          if (nowMs - Date.parse(probed.last_attempt_at) < retryDays * 86_400_000) return false;
        }
      }
      return true;
    })
    .sort((a, b) => {
      const aPri = a.location?.country_code === "CZ" || a.location?.country_code === "SK" ? 0 : 1;
      const bPri = b.location?.country_code === "CZ" || b.location?.country_code === "SK" ? 0 : 1;
      if (aPri !== bPri) return aPri - bPri;
      return a.start_date.localeCompare(b.start_date) || a.id.localeCompare(b.id);
    })
    .slice(0, max);

  const stats = {
    checked: 0,
    enriched: 0,
    gpxAdded: 0,
    mapAdded: 0,
    unchanged: 0,
    failed: 0,
    dryRun,
  };

  type FetchedPage = { ok: boolean; finalUrl: string; html: string | null };
  const pageCache = new Map<string, Promise<FetchedPage>>();

  const fetchCachedHtml = (rawUrl: string): Promise<FetchedPage> => {
    const key = rawUrl.replace(/#.*$/, "");
    const existing = pageCache.get(key);
    if (existing) return existing;

    const task = withHostGate(hostnameOf(key), 250, async (): Promise<FetchedPage> => {
      try {
        const res = await fetchBot(key, { timeoutMs: 15_000 });
        if (!res.ok) return { ok: false, finalUrl: res.url || key, html: null };
        if (!/html/i.test(res.headers.get("content-type") ?? "")) {
          return { ok: true, finalUrl: res.url || key, html: null };
        }
        return { ok: true, finalUrl: res.url || key, html: await res.text() };
      } catch {
        return { ok: false, finalUrl: key, html: null };
      }
    });
    pageCache.set(key, task);
    return task;
  };

  await mapPool(candidates, 4, async (row) => {
    stats.checked++;
    const editionYear = Number(row.start_date.slice(0, 4));
    const home = await fetchCachedHtml(row.website_url);
    if (!home.ok) {
      stats.failed++;
      opts?.log?.(`FAIL ${row.name} (${row.website_url})`);
      if (!dryRun) await recordProbe(supabase, row.id, ROUTE_LINK_PROBE, "failed");
      return;
    }

    const extracted: ExtractedRouteLink[] = [];
    const seenLinks = new Set<string>();
    const addLinks = (links: ExtractedRouteLink[]) => {
      for (const l of links) {
        const k = `${l.kind}:${l.url}`;
        if (!seenLinks.has(k)) {
          seenLinks.add(k);
          extracted.push(l);
        }
      }
    };

    if (home.html) {
      const home$ = cheerio.load(home.html);
      const homeText = fold(
        `${home$("title").text()} ${home$("h1,h2").text()} ${home$("body").text().slice(0, 4000)}`,
      );
      const homePath = (() => {
        try {
          return new URL(home.finalUrl).pathname.replace(/\/+$/, "");
        } catch {
          return "";
        }
      })();
      const homeHost = fold(hostOf(home.finalUrl) ?? "").replace(/[^a-z0-9]/g, "");
      const raceTokens = fold(row.name)
        .replace(/\b20\d{2}\b/g, " ")
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length >= 4 && !GENERIC_ROUTE_TOKENS.has(w) && !/^(?:cyklokros|maraton|marathon|pohar|memorial|cup|mtb|gravel|bike)$/.test(w));
      const muni = fold(row.location?.municipality ?? "").trim();
      const homepageMatchesRace =
        homePath.length > 0 ||
        (raceTokens.length > 0 && raceTokens.some((w) => homeHost.includes(w) || homeText.includes(w))) ||
        (muni.length >= 4 && homeText.includes(muni));

      if (homepageMatchesRace) {
        const homeHeadText = `${home$("title").text()} ${home$("h1").text()} ${home$("body").text().slice(0, 1500)}`;
        const homeOnlyEarlier = isOnlyEarlierYear(`${home$("title").text()} ${home$("h1").text()}`, editionYear);
        const parentConfirmsEdition = !homeOnlyEarlier && homeHeadText.includes(String(editionYear));

        addLinks(extractRouteLinksFromHtml(home.html, home.finalUrl, editionYear));
        const subpages = extractRouteSubpageLinks(home.html, home.finalUrl, editionYear).slice(0, 4);
        for (const subUrl of subpages) {
          const sub = await fetchCachedHtml(subUrl);
          if (sub.ok && sub.html) {
            addLinks(
              extractRouteLinksFromHtml(sub.html, sub.finalUrl, editionYear, {
                parentConfirmsEdition,
              }),
            );
          }
        }
      }
    }

    const practical = readPracticalDetails(row.practical_details);
    const sameEdition = practical.routes?.editionYear === editionYear;
    const existingRoutes = sameEdition ? practical.routes?.value : undefined;
    const existingStatus = sameEdition ? practical.routes?.status : undefined;

    const merged = mergeRouteLinksIntoRoutes(existingRoutes, extracted, {
      editionYear,
      checkedAt: new Date().toISOString(),
      existingStatus,
    });

    if (!merged) {
      stats.unchanged++;
      opts?.log?.(`NONE ${row.name} (${row.website_url})`);
      if (!dryRun) await recordProbe(supabase, row.id, ROUTE_LINK_PROBE, "silent");
      return;
    }

    const prevGpx = new Set((existingRoutes ?? []).map((r) => r.gpxUrl).filter(Boolean));
    const prevMap = new Set((existingRoutes ?? []).map((r) => r.mapUrl).filter(Boolean));
    const addedGpxCount = merged.routes.filter((r) => r.gpxUrl && !prevGpx.has(r.gpxUrl)).length;
    const addedMapCount = merged.routes.filter((r) => r.mapUrl && !prevMap.has(r.mapUrl)).length;

    if (dryRun) {
      stats.enriched++;
      stats.gpxAdded += addedGpxCount;
      stats.mapAdded += addedMapCount;
      opts?.log?.(
        `DRY  ${row.name} (+${addedGpxCount} gpx, +${addedMapCount} map, status=${merged.status}) <- ${merged.sourceUrl}`,
      );
      return;
    }

    const details: PracticalDetails = {
      routes: {
        value: merged.routes,
        sourceUrl: merged.sourceUrl,
        quote: merged.quote,
        checkedAt: new Date().toISOString(),
        editionYear,
        status: merged.status,
        method: "route_links",
      },
    };

    const saved = await savePracticalDetails(row.id, row.public_revision, details);
    if (saved.status === "saved") {
      stats.enriched++;
      stats.gpxAdded += addedGpxCount;
      stats.mapAdded += addedMapCount;
      opts?.log?.(
        `SET  ${row.name} (+${addedGpxCount} gpx, +${addedMapCount} map, status=${merged.status}) <- ${merged.sourceUrl}`,
      );
      await recordProbe(supabase, row.id, ROUTE_LINK_PROBE, "silent");
    } else {
      stats.unchanged++;
      opts?.log?.(`SKIP ${row.name} (revision changed)`);
    }
  });

  return stats;
}

// Keep `recentlyProbed` referenced if callers inspect standard probe helpers
export { recentlyProbed };
