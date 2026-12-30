import * as cheerio from "cheerio";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServerSupabase } from "@/lib/supabase/server";
import { createHash } from "node:crypto";
import { clearProbe, recentlyProbed, recordProbe, type ProbeName } from "@/lib/catalog/probes";
import {
  GENERIC_MEDIA_MAX_BYTES,
  genericMediaSha256Reason,
  isGenericMediaUrl,
} from "@/lib/catalog/generic-media";
import { ACTIVE_EVENT_STATUSES } from "@/lib/event-visibility";
import { fetchBot } from "@/lib/http/fetch";
import { facebookPageUrl, hostOf, isAggregatorUrl, isCyklokalendarUrl } from "@/lib/watcher/public-url";
import { mapPool } from "@/lib/watcher/pool";
import { isRegistrationPlatformUrl } from "@/lib/watcher/registration-url";
import { extractCssMediaCandidates, extractSameOriginStylesheetUrls } from "@/lib/catalog/css-media";
import { extractOfficialWebsiteFromPortalHtml } from "@/lib/catalog/portal-official-website";
import { websiteMayBeReplaced } from "@/lib/catalog/race-completeness";

/**
 * Extract and verify public OpenGraph images and site icons from race & series websites.
 *
 * Only non-aggregator, non-social websites are read. Every candidate URL must be HTTPS,
 * non-placeholder, and pass a live image verification check (HEAD with ranged-GET fallback)
 * before being persisted.
 */

// v2 (2026-12-12): portals now lead to the race's own site and stylesheets are read, so every
// race the old reader gave up on is worth one more look.
const SITE_MEDIA_PROBE: ProbeName = "site_media_v2";
const MAX_MEDIA_URL_LENGTH = 2048;
const MIN_IMAGE_BYTES = 100;
const MAX_IMAGE_BYTES = 8_000_000;
const VERIFY_TIMEOUT_MS = 6_000;
const PAGE_FETCH_TIMEOUT_MS = 15_000;
const SERIES_RECHECK_DAYS = 30;
const SERIES_FAILED_RETRY_DAYS = 3;
const PAGE_SIZE = 1000;

const DISALLOWED_SOCIAL_HOSTS = ["facebook.com", "fb.com", "instagram.com", "cdninstagram.com", "fbcdn.net"];

export type SiteMediaResult = {
  ogImageUrl: string | null;
  iconUrl: string | null;
};

export type SiteMediaCandidates = {
  ogImageUrls: string[];
  iconUrls: string[];
};

export type FillSiteMediaOptions = {
  limit?: number;
  countries?: string[];
  dryRun?: boolean;
  force?: boolean;
  log?: (line: string) => void;
};

export type FillSiteMediaSummary = {
  attempted: number;
  filled: number;
  silent: number;
  failed: number;
  skipped?: string;
};

function isSocialHost(url: string): boolean {
  const host = hostOf(url);
  if (!host) return false;
  return DISALLOWED_SOCIAL_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
}

export function isDisallowedSiteUrl(url: string | null | undefined): boolean {
  if (!url || typeof url !== "string") return true;
  const trimmed = url.trim();
  if (!/^https?:\/\//i.test(trimmed)) return true;
  if (isAggregatorUrl(trimmed)) return true;
  if (isSocialHost(trimmed)) return true;
  if (facebookPageUrl(trimmed)) return true;
  return false;
}

/** Reject generic CMS placeholders, tracking pixels, loopback hosts, and social default images. */
export function isPlaceholderMediaUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return true;
  }
  const host = parsed.hostname.toLowerCase();
  const pathname = parsed.pathname.toLowerCase();
  const search = parsed.search.toLowerCase();

  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "0.0.0.0" ||
    host === "::1" ||
    host === "[::1]" ||
    /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)
  ) {
    return true;
  }
  if (host === "gravatar.com" || host.endsWith(".gravatar.com")) return true;
  if (host === "s.w.org" || host.endsWith(".s.w.org")) return true;
  if ((host === "wordpress.com" || host.endsWith(".wordpress.com") || host.endsWith(".wp.com")) && /\/i\/blank/.test(pathname)) {
    return true;
  }
  if ((host === "wixstatic.com" || host.endsWith(".wixstatic.com")) && /\/media\/default/.test(pathname)) {
    return true;
  }
  if ((host === "facebook.com" || host.endsWith(".facebook.com")) && /\/images(?:\/|$)/.test(pathname)) {
    return true;
  }

  if (/(?:^|\/)(?:1x1|pixel|spacer|blank)(?:[._-][^/]*)?\.(?:gif|png|jpe?g|webp|svg|ico)$/.test(pathname)) {
    return true;
  }
  if (/(?:^|[/._-])1x1(?:[/._-]|$)/.test(pathname)) return true;
  if (/\/(?:pixel|spacer)(?:\/|$)/.test(pathname)) return true;
  if (/\/blank\.gif$/.test(pathname)) return true;
  if (/[?&](?:1x1|pixel|spacer)=/.test(search)) return true;

  // Site-builder defaults and platform images (see generic-media.ts), the same check the pages use.
  if (isGenericMediaUrl(url)) return true;

  return false;
}

/** Resolve a raw HTML attribute against pageUrl and enforce HTTPS, length, and placeholder rules. */
function normalizeMediaUrl(raw: string | undefined, pageUrl: string, depth = 0): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || /[\r\n\t\x00-\x1f]/.test(trimmed)) return null;
  if (/^(?:data|javascript|vbscript|blob|mailto|tel|file):/i.test(trimmed)) return null;

  let resolved: URL;
  try {
    resolved = new URL(trimmed, pageUrl);
  } catch {
    return null;
  }
  if (resolved.protocol !== "https:") return null;
  if (resolved.username || resolved.password) return null;

  if (resolved.pathname === "/_next/image") {
    if (depth >= 2) return null;
    const inner = resolved.searchParams.get("url");
    if (!inner) return null;
    return normalizeMediaUrl(inner, pageUrl, depth + 1);
  }

  const serialized = resolved.toString();
  if (!serialized || /\s/.test(serialized) || serialized.length > MAX_MEDIA_URL_LENGTH) return null;
  if (isPlaceholderMediaUrl(serialized)) return null;
  return serialized;
}

function parseMaxIconSize(sizesAttr: string | undefined): number {
  if (!sizesAttr) return 0;
  let best = 0;
  for (const match of sizesAttr.matchAll(/(\d+)\s*[x×]\s*(\d+)/gi)) {
    const w = Number(match[1]);
    const h = Number(match[2]);
    if (Number.isFinite(w) && Number.isFinite(h)) {
      best = Math.max(best, w, h);
    }
  }
  return best;
}

function pathnameOf(url: string): string {
  try {
    return new URL(url).pathname.toLowerCase();
  } catch {
    return "";
  }
}

type RankedIconCandidate = {
  url: string;
  tier: number;
  size: number;
  precomposedPenalty: number;
  order: number;
};

function rawPathnameOf(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return "";
  }
}

function hasLogoToken(text: string): boolean {
  return (
    /(?:^|[\W_])logo(?:[\W_0-9]|$)/i.test(text) ||
    /(?:^|[\W_])logo(?=[A-Z])/.test(text) ||
    /[a-z]Logo(?:[\W_0-9A-Z]|$)/.test(text)
  );
}

const HERO_NOISE_RE =
  /(?:^|[\W_])(logo|icon|favicon|sponsor|partner|avatar|flag|badge|qr|thumb|thumbnail|widget|social|button|arrow|chevron|close|menu|search|cookie|marker|pin|spinner|loader|map)(?:[\W_]|$)/i;
const HERO_HINT_RE = /(hero|banner|cover|header|slide|slider|carousel|intro|jumbotron|featured|bg|photo|foto)/i;
const HERO_PHOTO_EXT_RE = /\.(jpe?g|webp|png|avif)(?:$|[?#])/i;
const TINY_DIMENSION_SUFFIX_RE = /-(\d+)x(\d+)\.[a-z0-9]+$/i;
const OG_NON_HERO_PATH_RE = /(?:^|[\W_])(logo|favicon|icon|placeholder|default)(?:[\W_]|$)/i;
const OG_PLACEHOLDER_PATH_RE = /(?:^|[\W_])(placeholder|default)(?:[\W_]|$)/i;
const SPONSOR_CONTAINER_RE = /(?:^|[\W_])(sponsor|sponsors|partner|partners|advert|banner-ad|partnerships)(?:[\W_]|$)/i;
const HERO_CONTAINER_RE = /(?:^|[\W_])(hero|slider|carousel|jumbotron|slideshow|gallery)(?:[\W_]|$)/i;
const BRAND_LOGO_NOISE_RE =
  /(?:^|[\W_])(sponsor|sponsors|partner|partners|avatar|flag|badge|qr|widget|social|button|arrow|chevron|close|menu|search|cookie|marker|pin|spinner|loader|placeholder|default|cart|basket|user|login|account|lang|language)(?:[\W_]|$)/i;

function hasTinyDimensionSuffix(path: string): boolean {
  const match = path.match(TINY_DIMENSION_SUFFIX_RE);
  if (!match) return false;
  const w = Number.parseInt(match[1]!, 10);
  const h = Number.parseInt(match[2]!, 10);
  return w < 360 || h < 160;
}

function pickBestSrcsetUrl(
  srcset: string | undefined,
  pageUrl: string,
): { url: string; width: number } | null {
  if (!srcset) return null;
  const entries = srcset.split(/,\s+|(?<=\d[wx]),/);
  let best: { url: string; width: number; density: number } | null = null;

  for (const entry of entries) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    const parts = trimmed.split(/\s+/);
    const url = normalizeMediaUrl(parts[0], pageUrl);
    if (!url) continue;

    let width = 0;
    let density = 1;
    const desc = parts[1];
    if (desc) {
      const wMatch = desc.match(/^(\d+)w$/i);
      const xMatch = desc.match(/^(\d+(?:\.\d+)?)x$/i);
      if (wMatch) width = Number.parseInt(wMatch[1]!, 10) || 0;
      else if (xMatch) density = Number.parseFloat(xMatch[1]!) || 1;
    }

    if (
      !best ||
      (width > 0 && best.width === 0) ||
      (width > 0 && best.width > 0 && width > best.width) ||
      (width === 0 && best.width === 0 && density > best.density)
    ) {
      best = { url, width, density };
    }
  }

  return best ? { url: best.url, width: best.width } : null;
}

function extractJsonLdLogoUrls(value: unknown, out: string[]): void {
  if (!value) return;
  if (Array.isArray(value)) {
    for (const item of value) extractJsonLdLogoUrls(item, out);
    return;
  }
  if (typeof value !== "object") return;
  const obj = value as Record<string, unknown>;

  if (Array.isArray(obj["@graph"])) {
    extractJsonLdLogoUrls(obj["@graph"], out);
  }

  const rawTypes = Array.isArray(obj["@type"])
    ? obj["@type"]
    : typeof obj["@type"] === "string"
      ? [obj["@type"]]
      : [];
  const types = rawTypes.filter((t): t is string => typeof t === "string").map((t) => t.toLowerCase());

  const pushLogoValue = (logo: unknown) => {
    if (!logo) return;
    if (Array.isArray(logo)) {
      for (const item of logo) pushLogoValue(item);
      return;
    }
    if (typeof logo === "string") {
      out.push(logo);
    } else if (typeof logo === "object") {
      const urlVal = (logo as Record<string, unknown>).url;
      if (typeof urlVal === "string") out.push(urlVal);
    }
  };

  if (types.includes("organization") || types.includes("sportsorganization")) {
    pushLogoValue(obj.logo);
  }
  if (types.includes("website") && obj.publisher && typeof obj.publisher === "object") {
    const pubs = Array.isArray(obj.publisher) ? obj.publisher : [obj.publisher];
    for (const pub of pubs) {
      if (pub && typeof pub === "object") {
        pushLogoValue((pub as Record<string, unknown>).logo);
      }
    }
  }
}

function extractHeroImageCandidates($: cheerio.CheerioAPI, pageUrl: string): string[] {
  const scored: { url: string; score: number; order: number }[] = [];
  let order = 0;

  const consider = (raw: string | undefined, hintText: string, width: number, height: number) => {
    const url = normalizeMediaUrl(raw, pageUrl);
    if (!url) return;
    const path = pathnameOf(url);
    if (!HERO_PHOTO_EXT_RE.test(path)) return;
    if (hasTinyDimensionSuffix(path)) return;

    let qWidth = 0;
    let qHeight = 0;
    try {
      const parsed = new URL(url);
      qWidth = Number.parseInt(parsed.searchParams.get("w") ?? parsed.searchParams.get("width") ?? "", 10) || 0;
      qHeight = Number.parseInt(parsed.searchParams.get("h") ?? parsed.searchParams.get("height") ?? "", 10) || 0;
    } catch {
      // keep 0
    }
    const effectiveWidth = width || qWidth;
    const effectiveHeight = height || qHeight;

    const pathForNoiseCheck =
      qWidth >= 600 && /\/thumb(?:nail)?\//i.test(path)
        ? path.replace(/\/thumb(?:nail)?\//gi, "/")
        : path;
    if (HERO_NOISE_RE.test(pathForNoiseCheck) || HERO_NOISE_RE.test(hintText) || hasLogoToken(rawPathnameOf(url))) return;
    if (effectiveWidth > 0 && effectiveWidth < 360) return;
    if (effectiveHeight > 0 && effectiveHeight < 160) return;
    if (effectiveWidth > 0 && effectiveHeight > 0 && effectiveHeight > effectiveWidth * 1.1) return;

    let score = 0;
    if (HERO_HINT_RE.test(hintText) || HERO_HINT_RE.test(path)) score += 3;
    if (/\.(jpe?g|webp|avif)(?:$|[?#])/i.test(path)) score += 2;
    if (effectiveWidth >= 600 && effectiveHeight >= 250) score += 2;
    scored.push({ url, score, order: order++ });
  };

  $("img").each((_, el) => {
    const $el = $(el);
    const srcsetPick =
      pickBestSrcsetUrl($el.attr("srcset"), pageUrl) ??
      pickBestSrcsetUrl($el.attr("data-srcset"), pageUrl);
    const raw =
      srcsetPick?.url ??
      ($el.attr("src") || $el.attr("data-src") || $el.attr("data-lazy-src"));
    const width = (Number.parseInt($el.attr("width") ?? "", 10) || 0) || (srcsetPick?.width ?? 0);
    const height = Number.parseInt($el.attr("height") ?? "", 10) || 0;
    const parentClass = $el.parent().attr("class") ?? "";
    const hint = [
      $el.attr("title") ?? "",
      $el.attr("alt") ?? "",
      $el.attr("class") ?? "",
      $el.attr("id") ?? "",
      parentClass,
    ].join(" ");
    consider(raw, hint, width, height);
  });

  $("[style*='background-image']").each((_, el) => {
    const $el = $(el);
    const style = $el.attr("style") ?? "";
    const hint = [$el.attr("class") ?? "", $el.attr("id") ?? ""].join(" ");
    for (const m of style.matchAll(/background-image\s*:\s*url\(\s*['"]?([^'")]+)['"]?\s*\)/gi)) {
      consider(m[1], `${hint} hero-bg`, 0, 0);
    }
  });

  // Preloaded LCP hero images (<link rel="preload" as="image">)
  $("link[rel='preload'][as='image']").each((_, el) => {
    const $el = $(el);
    const srcsetPick = pickBestSrcsetUrl($el.attr("imagesrcset"), pageUrl);
    consider($el.attr("href") || srcsetPick?.url, "hero preload", srcsetPick?.width ?? 0, 0);
  });

  // Lazy data-bg / data-background attributes and <picture><source srcset>
  $("[data-bg], [data-background], [data-background-image]").each((_, el) => {
    const $el = $(el);
    const raw = $el.attr("data-bg") || $el.attr("data-background") || $el.attr("data-background-image");
    const hint = [$el.attr("class") ?? "", $el.attr("id") ?? "", "hero-bg"].join(" ");
    consider(raw, hint, 0, 0);
  });

  $("picture source[srcset]").each((_, el) => {
    const $el = $(el);
    const srcsetPick = pickBestSrcsetUrl($el.attr("srcset"), pageUrl);
    const parentClass = $el.parent().attr("class") ?? "";
    consider(srcsetPick?.url, `${parentClass} photo`, srcsetPick?.width ?? 0, 0);
  });

  // Embedded <style> blocks (WordPress/Elementor/Divi/Pagespeed hero backgrounds like iprimacup.cz)
  $("style").each((_, el) => {
    const css = $(el).text();
    if (!css || !css.includes("background-image")) return;
    for (const m of css.matchAll(/background-image\s*:\s*url\(\s*['"]?([^'")]+)['"]?\s*\)/gi)) {
      consider(m[1], "hero-bg style", 0, 0);
    }
  });

  scored.sort((a, b) => b.score - a.score || a.order - b.order);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of scored) {
    if (!seen.has(item.url)) {
      seen.add(item.url);
      out.push(item.url);
      if (out.length >= 4) break;
    }
  }
  return out;
}

/**
 * Pure HTML parser returning ranked OpenGraph image (plus hero photo fallbacks) and site icon candidates.
 * Does not perform network requests or generate `/favicon.ico` fallback.
 */
export function extractSiteMediaCandidates(html: string, pageUrl: string): SiteMediaCandidates {
  if (!html || !html.trim()) return { ogImageUrls: [], iconUrls: [] };

  const $ = cheerio.load(html);

  const icons: RankedIconCandidate[] = [];
  let order = 0;

  const ogBuckets: [string[], string[], string[], string[]] = [[], [], [], []];

  $("meta").each((_, el) => {
    const $el = $(el);
    const prop = ($el.attr("property") ?? "").trim().toLowerCase();
    const name = ($el.attr("name") ?? "").trim().toLowerCase();
    const content = $el.attr("content");

    if (name === "msapplication-tileimage") {
      const tileUrl = normalizeMediaUrl(content, pageUrl);
      if (tileUrl) {
        const size = parseMaxIconSize($el.attr("sizes")) || 144;
        icons.push({ url: tileUrl, tier: 1, size, precomposedPenalty: 2, order: order++ });
      }
      return;
    }

    let bucketIndex = -1;
    if (prop === "og:image:secure_url") bucketIndex = 0;
    else if (prop === "og:image") bucketIndex = 1;
    else if (name === "twitter:image") bucketIndex = 2;
    else if (prop === "twitter:image") bucketIndex = 3;
    if (bucketIndex === -1) return;

    const url = normalizeMediaUrl(content, pageUrl);
    if (!url) return;

    const rawPath = rawPathnameOf(url);
    const path = rawPath.toLowerCase();
    const isSvg = path.endsWith(".svg");
    const isIco = path.endsWith(".ico");
    const isPlaceholderOrDefault = OG_PLACEHOLDER_PATH_RE.test(path);
    if (isPlaceholderOrDefault) return;

    const isLogoPath = hasLogoToken(rawPath);
    if ((isSvg || isLogoPath) && !isIco) {
      icons.push({
        url,
        tier: 4,
        size: 0,
        precomposedPenalty: isSvg ? 4 : 5,
        order: order++,
      });
    }

    if (isSvg || isIco) return;
    if (hasTinyDimensionSuffix(path)) return;
    if (isLogoPath || OG_NON_HERO_PATH_RE.test(path)) return;

    ogBuckets[bucketIndex]!.push(url);
  });

  const seenOg = new Set<string>();
  const ogImageUrls: string[] = [];
  for (const bucket of [...ogBuckets, extractHeroImageCandidates($, pageUrl)]) {
    for (const url of bucket) {
      if (!seenOg.has(url)) {
        seenOg.add(url);
        ogImageUrls.push(url);
      }
    }
  }

  $("link").each((_, el) => {
    const $el = $(el);
    const relTokens = ($el.attr("rel") ?? "")
      .toLowerCase()
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    const isAppleTouch =
      relTokens.includes("apple-touch-icon") || relTokens.includes("apple-touch-icon-precomposed");
    const isIcon = relTokens.includes("icon");
    if (!isAppleTouch && !isIcon) return;

    const url = normalizeMediaUrl($el.attr("href"), pageUrl);
    if (!url) return;

    const mime = ($el.attr("type") ?? "").trim().toLowerCase();
    const path = pathnameOf(url);
    const size = parseMaxIconSize($el.attr("sizes"));

    let tier = 6;
    let precomposedPenalty = 0;
    if (isAppleTouch) {
      tier = 1;
      precomposedPenalty = relTokens.includes("apple-touch-icon") ? 0 : 1;
    } else if (path.endsWith(".svg") || mime === "image/svg+xml") {
      tier = 2;
    } else if (
      path.endsWith(".png") ||
      path.endsWith(".webp") ||
      mime === "image/png" ||
      mime === "image/webp"
    ) {
      tier = size >= 64 ? 3 : 5;
    }

    icons.push({ url, tier, size, precomposedPenalty, order: order++ });
  });

  // JSON-LD Organization / SportsOrganization / WebSite.publisher logo
  $("script[type='application/ld+json']").each((_, el) => {
    const rawJson = $(el).text();
    if (!rawJson || !rawJson.trim()) return;
    try {
      const parsed = JSON.parse(rawJson) as unknown;
      const rawLogos: string[] = [];
      extractJsonLdLogoUrls(parsed, rawLogos);
      for (const rawLogo of rawLogos) {
        const url = normalizeMediaUrl(rawLogo, pageUrl);
        if (!url) continue;
        const path = pathnameOf(url);
        if (path.endsWith(".ico") || OG_PLACEHOLDER_PATH_RE.test(path)) continue;
        icons.push({
          url,
          tier: 4,
          size: 0,
          precomposedPenalty: path.endsWith(".svg") ? 0 : 1,
          order: order++,
        });
      }
    } catch {
      // Ignore malformed JSON-LD blocks.
    }
  });

  // Brand logo <img> / [style*='background-image'] inside <header>, <nav>, or logo containers
  const inspectBrandLogoElement = (
    el: ReturnType<cheerio.CheerioAPI>,
    rawUrl: string | undefined,
    width: number,
    height: number,
    extraText: string,
  ) => {
    if (!rawUrl) return;
    const node = el.get(0);
    if (!node) return;

    let isInSponsorContainer = false;
    let isInHeaderOrNav = false;
    let hasLogoMarker = false;
    let isInHeroContainer = false;

    const selfIdClass = `${el.attr("id") ?? ""} ${el.attr("class") ?? ""}`.trim();
    if (SPONSOR_CONTAINER_RE.test(selfIdClass)) isInSponsorContainer = true;
    if (hasLogoToken(selfIdClass)) hasLogoMarker = true;
    if (!hasLogoMarker && HERO_CONTAINER_RE.test(selfIdClass)) isInHeroContainer = true;

    el.parents().each((_, parent) => {
      const $p = $(parent);
      const tag = (parent as { tagName?: string }).tagName?.toLowerCase() ?? "";
      if (tag === "header" || tag === "nav") isInHeaderOrNav = true;
      const pIdClass = `${$p.attr("id") ?? ""} ${$p.attr("class") ?? ""}`.trim();
      if (SPONSOR_CONTAINER_RE.test(pIdClass)) isInSponsorContainer = true;
      if (hasLogoToken(pIdClass)) hasLogoMarker = true;
      if (!hasLogoMarker && HERO_CONTAINER_RE.test(pIdClass)) isInHeroContainer = true;
    });

    if (isInSponsorContainer || isInHeroContainer) return;
    if (!hasLogoMarker && !isInHeaderOrNav) return;

    const url = normalizeMediaUrl(rawUrl, pageUrl);
    if (!url) return;
    const rawPath = rawPathnameOf(url);
    const path = rawPath.toLowerCase();
    if (path.endsWith(".ico")) return;
    if (BRAND_LOGO_NOISE_RE.test(path) || BRAND_LOGO_NOISE_RE.test(extraText)) return;
    if ((width > 0 && width < 16) || (height > 0 && height < 16)) return;

    const hasPathLogo = hasLogoToken(rawPath);
    if (!hasLogoMarker && !hasPathLogo) {
      if ((width >= 600 && height >= 250) || HERO_HINT_RE.test(extraText) || HERO_HINT_RE.test(path)) {
        return;
      }
    }

    const isSvg = path.endsWith(".svg");
    const isExplicitLogo = hasLogoMarker || hasPathLogo;
    const subRank = isExplicitLogo ? (isSvg ? 0 : 1) : isSvg ? 2 : 3;

    icons.push({
      url,
      tier: 4,
      size: 0,
      precomposedPenalty: subRank,
      order: order++,
    });
  };

  $("img").each((_, el) => {
    const $el = $(el);
    const srcsetPick =
      pickBestSrcsetUrl($el.attr("srcset"), pageUrl) ??
      pickBestSrcsetUrl($el.attr("data-srcset"), pageUrl);
    const raw =
      srcsetPick?.url ??
      ($el.attr("src") || $el.attr("data-src") || $el.attr("data-lazy-src"));
    const width = (Number.parseInt($el.attr("width") ?? "", 10) || 0) || (srcsetPick?.width ?? 0);
    const height = Number.parseInt($el.attr("height") ?? "", 10) || 0;
    const extraText = [$el.attr("alt") ?? "", $el.attr("title") ?? "", $el.attr("class") ?? "", $el.attr("id") ?? ""].join(" ");
    inspectBrandLogoElement($el, raw, width, height, extraText);
  });

  $("[style*='background-image']").each((_, el) => {
    const $el = $(el);
    const style = $el.attr("style") ?? "";
    const extraText = [$el.attr("title") ?? "", $el.attr("class") ?? "", $el.attr("id") ?? ""].join(" ");
    for (const m of style.matchAll(/background-image\s*:\s*url\(\s*['"]?([^'")]+)['"]?\s*\)/gi)) {
      inspectBrandLogoElement($el, m[1], 0, 0, extraText);
    }
  });

  icons.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    if (a.tier === 1) {
      if (a.size !== b.size) return b.size - a.size;
      if (a.precomposedPenalty !== b.precomposedPenalty) return a.precomposedPenalty - b.precomposedPenalty;
      return a.order - b.order;
    }
    if (a.tier === 4) {
      if (a.precomposedPenalty !== b.precomposedPenalty) return a.precomposedPenalty - b.precomposedPenalty;
      return a.order - b.order;
    }
    if (a.size !== b.size) return b.size - a.size;
    return a.order - b.order;
  });

  const seenIcons = new Set<string>();
  const iconUrls: string[] = [];
  for (const item of icons) {
    if (!seenIcons.has(item.url)) {
      seenIcons.add(item.url);
      iconUrls.push(item.url);
    }
  }

  return { ogImageUrls, iconUrls };
}

/** Pure HTML parser extracting the top-ranked `og:image` and HTML `<link>` icon URL. */
export function extractSiteMedia(html: string, pageUrl: string): SiteMediaResult {
  const { ogImageUrls, iconUrls } = extractSiteMediaCandidates(html, pageUrl);
  return {
    ogImageUrl: ogImageUrls[0] ?? null,
    iconUrl: iconUrls[0] ?? null,
  };
}

/** Conventional root `/favicon.ico` fallback URL for an HTTPS page. */
export function fallbackFaviconUrl(pageUrl: string): string | null {
  try {
    const resolved = new URL("/favicon.ico", pageUrl);
    return resolved.protocol === "https:" ? resolved.toString() : null;
  } catch {
    return null;
  }
}

function parseResponseByteLength(headers: Headers): number | null {
  const contentRange = headers.get("content-range");
  if (contentRange) {
    const rangeMatch = contentRange.match(/bytes\s+\d+-\d+\/(\d+)/i);
    if (rangeMatch) {
      const total = Number(rangeMatch[1]);
      if (Number.isFinite(total)) return total;
    }
  }
  const contentLength = headers.get("content-length");
  if (contentLength && /^\d+$/.test(contentLength.trim())) {
    const length = Number(contentLength.trim());
    if (Number.isFinite(length)) return length;
  }
  return null;
}

/**
 * Verify that an extracted media URL responds 2xx with a valid image content-type and reasonable size.
 * Uses HEAD first and falls back to a ranged GET (`bytes=0-1023`) on 405/403/501.
 */
export async function verifyImageUrl(
  url: string,
  opts?: { timeoutMs?: number; fetcher?: typeof fetchBot },
): Promise<boolean> {
  if (!url || /\s/.test(url) || url.length > MAX_MEDIA_URL_LENGTH) return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  if (isDisallowedSiteUrl(url) || isPlaceholderMediaUrl(url)) return false;

  const timeoutMs = opts?.timeoutMs ?? VERIFY_TIMEOUT_MS;
  const fetcher = opts?.fetcher ?? fetchBot;

  try {
    let res = await fetcher(url, { method: "HEAD", timeoutMs });
    void res.body?.cancel().catch(() => undefined);

    if (res.status === 405 || res.status === 403 || res.status === 501) {
      res = await fetcher(url, {
        method: "GET",
        headers: { Range: "bytes=0-1023" },
        timeoutMs,
      });
      void res.body?.cancel().catch(() => undefined);
    }

    if (!res.ok) return false;

    const finalUrl = res.url || url;
    try {
      const finalParsed = new URL(finalUrl);
      if (finalParsed.protocol !== "https:") return false;
    } catch {
      return false;
    }
    if (isDisallowedSiteUrl(finalUrl) || isPlaceholderMediaUrl(finalUrl)) return false;

    const contentType = (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    const isIco = pathnameOf(finalUrl).endsWith(".ico") || pathnameOf(url).endsWith(".ico");
    const validContentType =
      contentType.startsWith("image/") ||
      (contentType === "application/octet-stream" && isIco);
    if (!validContentType) return false;

    const byteLength = parseResponseByteLength(res.headers);
    if (byteLength !== null && (byteLength < MIN_IMAGE_BYTES || byteLength > MAX_IMAGE_BYTES)) {
      return false;
    }

    // A favicon.ico on a builder subdomain looks like any other URL; only its bytes say it is the
    // builder's default. Small icons only: no default in the list is bigger than the bound.
    if (isIco && byteLength !== null && byteLength <= GENERIC_MEDIA_MAX_BYTES) {
      const sha = await smallFileSha256(finalUrl, fetcher, timeoutMs);
      if (genericMediaSha256Reason(sha)) return false;
    }

    return true;
  } catch {
    return false;
  }
}

/** SHA-256 (hex) of a small file, or null when it cannot be read. Used only to recognise default files. */
async function smallFileSha256(
  url: string,
  fetcher: typeof fetchBot,
  timeoutMs: number,
): Promise<string | null> {
  try {
    const res = await fetcher(url, { method: "GET", timeoutMs });
    if (!res.ok) {
      void res.body?.cancel().catch(() => undefined);
      return null;
    }
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length === 0 || bytes.length > GENERIC_MEDIA_MAX_BYTES) return null;
    return createHash("sha256").update(bytes).digest("hex");
  } catch {
    return null;
  }
}

async function firstVerifiedUrl(
  candidates: string[],
  opts?: { fetcher?: typeof fetchBot },
): Promise<string | null> {
  for (const candidate of candidates) {
    if (await verifyImageUrl(candidate, opts)) return candidate;
  }
  return null;
}

function normalizeSiteKey(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname.replace(/\/+$/, "") || "/";
    return `${parsed.protocol}//${host}${path}${parsed.search}`;
  } catch {
    return null;
  }
}

/**
 * Fetch a website's HTML and verify the best OG image and icon candidates.
 * If the page is a non-root subpage and any requested media field is still missing,
 * fetches the root homepage `/` once to fill only the missing field(s).
 */
export type PageMediaResult =
  | { status: "ok"; ogImageUrl: string | null; iconUrl: string | null; officialWebsite?: string | null }
  | { status: "silent" | "failed"; officialWebsite?: string | null };

/** Read the site's own stylesheets for a logo or header photo the HTML does not name. */
async function cssMediaCandidates(
  html: string,
  pageUrl: string,
  fetcher: typeof fetchBot,
): Promise<SiteMediaCandidates> {
  const out: SiteMediaCandidates = { ogImageUrls: [], iconUrls: [] };
  for (const cssUrl of extractSameOriginStylesheetUrls(html, pageUrl)) {
    try {
      const res = await fetcher(cssUrl, { timeoutMs: VERIFY_TIMEOUT_MS });
      if (!res.ok || !/css|text\/plain/i.test(res.headers.get("content-type") ?? "text/css")) {
        void res.body?.cancel().catch(() => undefined);
        continue;
      }
      const css = (await res.text()).slice(0, 600_000);
      const found = extractCssMediaCandidates(css, res.url || cssUrl);
      out.ogImageUrls.push(...found.ogImageUrls.filter((u) => !out.ogImageUrls.includes(u)));
      out.iconUrls.push(...found.iconUrls.filter((u) => !out.iconUrls.includes(u)));
    } catch {
      // A missing stylesheet only means no extra candidates.
    }
  }
  return out;
}

/**
 * Media for a race whose stored link is a registration portal (Sportchallenge, Sportsoft, …):
 * the portal's own pictures are its platform icons, so follow the portal's "web akce" link
 * to the race's own site and read that instead. Falls back to the portal page itself.
 */
export async function fetchPageMedia(
  website: string,
  needsOg: boolean,
  needsIcon: boolean,
  opts?: { fetcher?: typeof fetchBot },
): Promise<PageMediaResult> {
  const fetcher = opts?.fetcher ?? fetchBot;
  if (isCyklokalendarUrl(website)) return { status: "silent" };
  if (!isRegistrationPlatformUrl(website)) return fetchSiteMedia(website, needsOg, needsIcon, opts);

  let officialWebsite: string | null = null;
  try {
    const res = await fetcher(website, { timeoutMs: PAGE_FETCH_TIMEOUT_MS });
    if (res.ok && /html/i.test(res.headers.get("content-type") ?? "")) {
      const html = await res.text();
      officialWebsite = extractOfficialWebsiteFromPortalHtml(html, res.url || website);
    } else {
      void res.body?.cancel().catch(() => undefined);
    }
  } catch {
    officialWebsite = null;
  }

  if (officialWebsite && !isDisallowedSiteUrl(officialWebsite)) {
    // Portals often still write http://; prefer the secure address when the site answers on it.
    const secure = officialWebsite.replace(/^http:/i, "https:");
    let official = await fetchSiteMedia(secure, needsOg, needsIcon, opts);
    if (official.status === "failed" && secure !== officialWebsite) {
      official = await fetchSiteMedia(officialWebsite, needsOg, needsIcon, opts);
    } else {
      officialWebsite = secure;
    }
    if (official.status === "ok" && (official.ogImageUrl || official.iconUrl)) {
      return { ...official, officialWebsite };
    }
    // A site that does not answer is not yet a better main link than the portal.
    if (official.status === "failed") officialWebsite = null;
  }
  const portal = await fetchSiteMedia(website, needsOg, needsIcon, opts);
  return { ...portal, officialWebsite };
}

async function fetchSiteMedia(
  website: string,
  needsOg: boolean,
  needsIcon: boolean,
  opts?: { fetcher?: typeof fetchBot },
): Promise<{ status: "ok"; ogImageUrl: string | null; iconUrl: string | null } | { status: "silent" | "failed" }> {
  const fetcher = opts?.fetcher ?? fetchBot;
  const verifyOpts = opts?.fetcher ? { fetcher: opts.fetcher } : undefined;

  try {
    const res = await fetcher(website, { timeoutMs: PAGE_FETCH_TIMEOUT_MS });
    if (!res.ok) {
      void res.body?.cancel().catch(() => undefined);
      return { status: "failed" };
    }
    if (!/html/i.test(res.headers.get("content-type") ?? "")) {
      void res.body?.cancel().catch(() => undefined);
      return { status: "silent" };
    }
    const html = await res.text();
    const finalUrl = res.url || website;
    const { ogImageUrls, iconUrls } = extractSiteMediaCandidates(html, finalUrl);

    let ogImageUrl = needsOg ? await firstVerifiedUrl(ogImageUrls, verifyOpts) : null;
    let iconUrl = needsIcon ? await firstVerifiedUrl(iconUrls, verifyOpts) : null;

    if ((needsOg && !ogImageUrl) || (needsIcon && !iconUrl)) {
      const css = await cssMediaCandidates(html, finalUrl, fetcher);
      if (needsOg && !ogImageUrl) ogImageUrl = await firstVerifiedUrl(css.ogImageUrls, verifyOpts);
      if (needsIcon && !iconUrl) iconUrl = await firstVerifiedUrl(css.iconUrls, verifyOpts);
    }

    let rootFinalUrl = finalUrl;
    if ((needsOg && !ogImageUrl) || (needsIcon && !iconUrl)) {
      let rootUrl: string | null = null;
      try {
        const parsedFinal = new URL(finalUrl);
        if (parsedFinal.pathname !== "/") {
          rootUrl = new URL("/", parsedFinal).toString();
        }
      } catch {
        rootUrl = null;
      }

      if (rootUrl) {
        try {
          const rootRes = await fetcher(rootUrl, { timeoutMs: PAGE_FETCH_TIMEOUT_MS });
          if (rootRes.ok && /html/i.test(rootRes.headers.get("content-type") ?? "")) {
            const rootHtml = await rootRes.text();
            rootFinalUrl = rootRes.url || rootUrl;
            const rootCandidates = extractSiteMediaCandidates(rootHtml, rootFinalUrl);
            if (needsOg && !ogImageUrl) {
              ogImageUrl = await firstVerifiedUrl(rootCandidates.ogImageUrls, verifyOpts);
            }
            if (needsIcon && !iconUrl) {
              iconUrl = await firstVerifiedUrl(rootCandidates.iconUrls, verifyOpts);
            }
            if ((needsOg && !ogImageUrl) || (needsIcon && !iconUrl)) {
              const rootCss = await cssMediaCandidates(rootHtml, rootFinalUrl, fetcher);
              if (needsOg && !ogImageUrl) ogImageUrl = await firstVerifiedUrl(rootCss.ogImageUrls, verifyOpts);
              if (needsIcon && !iconUrl) iconUrl = await firstVerifiedUrl(rootCss.iconUrls, verifyOpts);
            }
          } else {
            void rootRes.body?.cancel().catch(() => undefined);
          }
        } catch {
          // Keep whatever the initial page already provided.
        }
      }
    }

    if (needsIcon && !iconUrl) {
      const fallbacks = [fallbackFaviconUrl(finalUrl), fallbackFaviconUrl(rootFinalUrl)].filter(
        (u): u is string => typeof u === "string" && !iconUrls.includes(u),
      );
      iconUrl = await firstVerifiedUrl([...new Set(fallbacks)], verifyOpts);
    }

    return { status: "ok", ogImageUrl, iconUrl };
  } catch {
    return { status: "failed" };
  }
}

type EventMediaRow = {
  id: string;
  name: string;
  website_url: string | null;
  series_id: string | null;
  public_revision: string;
  og_image_url: string | null;
  icon_url: string | null;
  overrides: { locked_fields: string[] | null } | { locked_fields: string[] | null }[] | null;
  series: { og_image_url: string | null; icon_url: string | null; website_url: string | null } | { og_image_url: string | null; icon_url: string | null; website_url: string | null }[] | null;
};

type SeriesMediaRow = {
  id: string;
  name: string;
  website_url: string;
  og_image_url: string | null;
  icon_url: string | null;
  media_checked_at: string | null;
};

/**
 * Fill empty `og_image_url` and `icon_url` on upcoming/active public events from their `website_url`.
 * Deduplicates fetches by normalized `website_url`, respects `catalog_probes` (`site_media`) and
 * `event_overrides.locked_fields`, and never overwrites non-null media unless `force` is true.
 */
export async function fillEventSiteMedia(options?: FillSiteMediaOptions): Promise<FillSiteMediaSummary> {
  const supabase = createServerSupabase();
  // Local untyped view for columns added alongside or ahead of database.types regeneration.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as unknown as SupabaseClient<any>;
  const limit = options?.limit ?? 150;
  const dryRun = Boolean(options?.dryRun);
  const force = Boolean(options?.force);
  const today = new Date().toISOString().slice(0, 10);
  const skip = force ? new Set<string>() : await recentlyProbed(supabase, SITE_MEDIA_PROBE);

  type EventTarget = {
    id: string;
    name: string;
    website: string | null;
    siteKey: string;
    revision: string;
    needsOg: boolean;
    needsIcon: boolean;
    mayReplaceWebsite: boolean;
    seriesOg: string | null;
    seriesIcon: string | null;
  };
  const targets: EventTarget[] = [];

  for (let from = 0; targets.length < limit; from += PAGE_SIZE) {
    const countries = options?.countries?.map((c) => c.trim().toUpperCase()).filter(Boolean);
    let query = db
      .from("events")
      .select(
        countries?.length
          ? "id, name, website_url, series_id, public_revision, og_image_url, icon_url, overrides:event_overrides(locked_fields), series:series!events_series_id_fkey(og_image_url, icon_url, website_url), location:locations!inner(country_code)"
          : "id, name, website_url, series_id, public_revision, og_image_url, icon_url, overrides:event_overrides(locked_fields), series:series!events_series_id_fkey(og_image_url, icon_url, website_url)",
      )
      .eq("visibility", "public")
      .is("merged_into_id", null)
      .in("status", [...ACTIVE_EVENT_STATUSES])
      .gte("start_date", today)
      .or("website_url.not.is.null,series_id.not.is.null")
      .order("start_date", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + PAGE_SIZE - 1);

    if (countries?.length) {
      query = query.in("location.country_code", countries);
    }

    if (!force) {
      query = query.or("og_image_url.is.null,icon_url.is.null,og_image_url.ilike.*cyklokalendar.cz/*,icon_url.ilike.*cyklokalendar.cz/*");
    }

    const { data, error } = await query;
    if (error?.code === "42703" || /og_image_url|icon_url/.test(error?.message ?? "")) {
      return { attempted: 0, filled: 0, silent: 0, failed: 0, skipped: "no media columns in this copy" };
    }
    if (error) throw error;

    const rows = (data ?? []) as unknown as EventMediaRow[];
    for (const row of rows) {
      if (skip.has(row.id)) continue;

      const override = Array.isArray(row.overrides) ? row.overrides[0] : row.overrides;
      const locked = new Set(override?.locked_fields ?? []);
      const needsOg = !locked.has("og_image_url") && (force || row.og_image_url == null || isCyklokalendarUrl(row.og_image_url));
      const needsIcon = !locked.has("icon_url") && (force || row.icon_url == null || isCyklokalendarUrl(row.icon_url));
      if (!needsOg && !needsIcon) continue;

      const series = Array.isArray(row.series) ? row.series[0] : row.series;
      const seriesOg = series?.og_image_url && !isPlaceholderMediaUrl(series.og_image_url) ? series.og_image_url : null;
      const seriesIcon = series?.icon_url && !isPlaceholderMediaUrl(series.icon_url) ? series.icon_url : null;

      const rawSite = row.website_url && !isDisallowedSiteUrl(row.website_url)
        ? row.website_url
        : series?.website_url && !isDisallowedSiteUrl(series.website_url)
          ? series.website_url
          : null;
      const hasSeriesFallback = Boolean((needsOg && seriesOg) || (needsIcon && seriesIcon));
      if (!rawSite && !hasSeriesFallback) continue;

      const siteKey = rawSite ? (normalizeSiteKey(rawSite) ?? `series:${row.series_id ?? row.id}`) : `series:${row.series_id ?? row.id}`;

      targets.push({
        id: row.id,
        name: row.name,
        website: rawSite,
        siteKey,
        revision: row.public_revision,
        needsOg,
        needsIcon,
        mayReplaceWebsite: Boolean(row.website_url) && !locked.has("website_url") && websiteMayBeReplaced(row.website_url),
        seriesOg,
        seriesIcon,
      });
      if (targets.length >= limit) break;
    }

    if (rows.length < PAGE_SIZE) break;
  }

  const result: FillSiteMediaSummary = { attempted: targets.length, filled: 0, silent: 0, failed: 0 };
  if (targets.length === 0) return result;

  const pages = new Map<string, EventTarget[]>();
  for (const t of targets) {
    const list = pages.get(t.siteKey);
    if (list) list.push(t);
    else pages.set(t.siteKey, [t]);
  }

  const recordOutcome = async (group: EventTarget[], outcome: "silent" | "failed") => {
    result[outcome] += group.length;
    if (!dryRun) {
      for (const t of group) {
        await recordProbe(supabase, t.id, SITE_MEDIA_PROBE, outcome);
      }
    }
  };

  await mapPool([...pages.values()], 8, async (group) => {
    const website = group[0]!.website;
    const anyNeedsOg = group.some((t) => t.needsOg);
    const anyNeedsIcon = group.some((t) => t.needsIcon);

    const fetched = website
      ? await fetchPageMedia(website, anyNeedsOg, anyNeedsIcon)
      : { status: "ok" as const, ogImageUrl: null, iconUrl: null, officialWebsite: null };
    const fetchedOk = fetched.status === "ok";
    const anySeriesFallback = group.some((t) => (t.needsOg && t.seriesOg) || (t.needsIcon && t.seriesIcon));
    if (!fetchedOk && !anySeriesFallback) {
      await recordOutcome(group, fetched.status);
      return;
    }

    for (const t of group) {
      const resolvedOg = (fetchedOk ? fetched.ogImageUrl : null) ?? t.seriesOg;
      const resolvedIcon = (fetchedOk ? fetched.iconUrl : null) ?? t.seriesIcon;
      const patch: Record<string, string> = {};
      if (t.needsOg && resolvedOg) patch.og_image_url = resolvedOg;
      if (t.needsIcon && resolvedIcon) patch.icon_url = resolvedIcon;
      // The race's own site, named by its registration portal, is a better main link than the portal.
      const official = fetchedOk ? fetched.officialWebsite : null;
      if (official && t.mayReplaceWebsite && official !== t.website) patch.website_url = official;

      const stillMissing =
        (t.needsOg && !resolvedOg) ||
        (t.needsIcon && !resolvedIcon);

      if (Object.keys(patch).length > 0) {
        if (dryRun) {
          options?.log?.(`DRY  event ${t.name}  → ${JSON.stringify(patch)}`);
          result.filled += 1;
          continue;
        }
        const { data, error } = await db
          .from("events")
          .update({ ...patch, updated_at: new Date().toISOString() })
          .eq("id", t.id)
          .eq("public_revision", t.revision)
          .select("id");
        if (error) throw error;
        if (data?.length) {
          result.filled += 1;
          options?.log?.(`SET  event ${t.name}  → ${JSON.stringify(patch)}`);
          if (patch.website_url) {
            await db.from("event_facts").insert({
              event_id: t.id,
              field: "website_url",
              value: patch.website_url,
              previous: t.website,
              source_url: t.website,
              quote: "The race's registration page links this as the race's own website",
              method: "portal_official_link",
              version: "1",
            });
          }
          if (stillMissing) await recordProbe(supabase, t.id, SITE_MEDIA_PROBE, "silent");
          else await clearProbe(supabase, t.id, SITE_MEDIA_PROBE);
        }
      } else {
        result.silent += 1;
        if (!dryRun) {
          await recordProbe(supabase, t.id, SITE_MEDIA_PROBE, "silent");
        }
      }
    }
  });

  return result;
}

/**
 * Fill empty `og_image_url` and `icon_url` on public series from their `website_url`.
 * Deduplicates fetches by normalized `website_url`, respects a 30-day `media_checked_at`
 * cooldown (3-day retry on fetch errors), and never overwrites existing values unless `force` is true.
 */
export async function fillSeriesSiteMedia(options?: FillSiteMediaOptions): Promise<FillSiteMediaSummary> {
  const supabase = createServerSupabase();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as unknown as SupabaseClient<any>;
  const limit = options?.limit ?? 80;
  const dryRun = Boolean(options?.dryRun);
  const force = Boolean(options?.force);
  const cutoffIso = new Date(Date.now() - SERIES_RECHECK_DAYS * 86_400_000).toISOString();

  type SeriesTarget = {
    id: string;
    name: string;
    website: string;
    siteKey: string;
    needsOg: boolean;
    needsIcon: boolean;
  };
  const targets: SeriesTarget[] = [];

  for (let from = 0; targets.length < limit; from += PAGE_SIZE) {
    let query = db
      .from("series")
      .select("id, name, website_url, og_image_url, icon_url, media_checked_at")
      .eq("visibility", "public")
      .not("website_url", "is", null)
      .order("media_checked_at", { ascending: true, nullsFirst: true })
      .order("id", { ascending: true })
      .range(from, from + PAGE_SIZE - 1);

    if (!force) {
      query = query
        .or("og_image_url.is.null,icon_url.is.null,og_image_url.ilike.*cyklokalendar.cz/*,icon_url.ilike.*cyklokalendar.cz/*")
        .or(`media_checked_at.is.null,media_checked_at.lt.${cutoffIso}`);
    }

    const { data, error } = await query;
    if (error?.code === "42703" || /og_image_url|icon_url|media_checked_at/.test(error?.message ?? "")) {
      return { attempted: 0, filled: 0, silent: 0, failed: 0, skipped: "no media columns in this copy" };
    }
    if (error) throw error;

    const rows = (data ?? []) as SeriesMediaRow[];
    for (const row of rows) {
      if (isDisallowedSiteUrl(row.website_url)) continue;

      const needsOg = force || row.og_image_url == null;
      const needsIcon = force || row.icon_url == null;
      if (!needsOg && !needsIcon) continue;

      const siteKey = normalizeSiteKey(row.website_url);
      if (!siteKey) continue;

      targets.push({
        id: row.id,
        name: row.name,
        website: row.website_url,
        siteKey,
        needsOg,
        needsIcon,
      });
      if (targets.length >= limit) break;
    }

    if (rows.length < PAGE_SIZE) break;
  }

  const result: FillSiteMediaSummary = { attempted: targets.length, filled: 0, silent: 0, failed: 0 };
  if (targets.length === 0) return result;

  const pages = new Map<string, SeriesTarget[]>();
  for (const t of targets) {
    const list = pages.get(t.siteKey);
    if (list) list.push(t);
    else pages.set(t.siteKey, [t]);
  }

  await mapPool([...pages.values()], 8, async (group) => {
    const website = group[0]!.website;
    const anyNeedsOg = group.some((t) => t.needsOg);
    const anyNeedsIcon = group.some((t) => t.needsIcon);

    const fetched = await fetchPageMedia(website, anyNeedsOg, anyNeedsIcon);
    const checkedAt =
      fetched.status === "failed"
        ? new Date(Date.now() - (SERIES_RECHECK_DAYS - SERIES_FAILED_RETRY_DAYS) * 86_400_000).toISOString()
        : new Date().toISOString();

    for (const t of group) {
      if (fetched.status !== "ok") {
        result[fetched.status] += 1;
        if (!dryRun) {
          const { error } = await db
            .from("series")
            .update({ media_checked_at: checkedAt })
            .eq("id", t.id);
          if (error) throw error;
        }
        continue;
      }

      const patch: Record<string, string> = { media_checked_at: checkedAt };
      let foundAny = false;
      if (t.needsOg && fetched.ogImageUrl) {
        patch.og_image_url = fetched.ogImageUrl;
        foundAny = true;
      }
      if (t.needsIcon && fetched.iconUrl) {
        patch.icon_url = fetched.iconUrl;
        foundAny = true;
      }

      if (foundAny) {
        result.filled += 1;
        if (dryRun) {
          options?.log?.(`DRY  series ${t.name}  → ${JSON.stringify(patch)}`);
          continue;
        }
        const { error } = await db
          .from("series")
          .update({ ...patch, updated_at: new Date().toISOString() })
          .eq("id", t.id);
        if (error) throw error;
        options?.log?.(`SET  series ${t.name}  → ${JSON.stringify(patch)}`);
      } else {
        result.silent += 1;
        if (!dryRun) {
          const { error } = await db
            .from("series")
            .update({ media_checked_at: checkedAt })
            .eq("id", t.id);
          if (error) throw error;
        }
      }
    }
  });

  return result;
}
