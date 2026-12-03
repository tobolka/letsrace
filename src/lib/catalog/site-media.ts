import * as cheerio from "cheerio";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServerSupabase } from "@/lib/supabase/server";
import { clearProbe, recentlyProbed, recordProbe, type ProbeName } from "@/lib/catalog/probes";
import { ACTIVE_EVENT_STATUSES } from "@/lib/event-visibility";
import { fetchBot } from "@/lib/http/fetch";
import { facebookPageUrl, hostOf, isAggregatorUrl } from "@/lib/watcher/public-url";
import { mapPool } from "@/lib/watcher/pool";

/**
 * Extract and verify public OpenGraph images and site icons from race & series websites.
 *
 * Only non-aggregator, non-social websites are read. Every candidate URL must be HTTPS,
 * non-placeholder, and pass a live image verification check (HEAD with ranged-GET fallback)
 * before being persisted.
 */

const SITE_MEDIA_PROBE = "site_media" as ProbeName;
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

/** Reject generic CMS placeholders, tracking pixels, and social default images. */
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

  return false;
}

/** Resolve a raw HTML attribute against pageUrl and enforce HTTPS, length, and placeholder rules. */
function normalizeMediaUrl(raw: string | undefined, pageUrl: string): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  if (/^(?:data|javascript|vbscript|blob|mailto|tel|file):/i.test(trimmed)) return null;

  let resolved: URL;
  try {
    resolved = new URL(trimmed, pageUrl);
  } catch {
    return null;
  }
  if (resolved.protocol !== "https:") return null;
  if (resolved.username || resolved.password) return null;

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

const HERO_NOISE_RE =
  /(?:^|[\W_])(logo|icon|favicon|sponsor|partner|avatar|flag|badge|qr|thumb|thumbnail|widget|social|button|arrow|chevron|close|menu|search|cookie|marker|pin|spinner|loader|map)(?:[\W_]|$)/i;
const HERO_HINT_RE = /(hero|banner|cover|header|slide|slider|carousel|intro|jumbotron|featured|bg|photo|foto)/i;
const HERO_PHOTO_EXT_RE = /\.(jpe?g|webp|png)(?:$|[?#])/i;

function extractHeroImageCandidates($: cheerio.CheerioAPI, pageUrl: string): string[] {
  const scored: { url: string; score: number; order: number }[] = [];
  let order = 0;

  const consider = (raw: string | undefined, hintText: string, width: number, height: number) => {
    const url = normalizeMediaUrl(raw, pageUrl);
    if (!url) return;
    const path = pathnameOf(url);
    if (!HERO_PHOTO_EXT_RE.test(path)) return;
    if (HERO_NOISE_RE.test(path) || HERO_NOISE_RE.test(hintText)) return;
    if (width > 0 && width < 360) return;
    if (height > 0 && height < 160) return;
    if (width > 0 && height > 0 && height > width * 1.1) return;

    let score = 0;
    if (HERO_HINT_RE.test(hintText) || HERO_HINT_RE.test(path)) score += 3;
    if (/\.(jpe?g|webp)(?:$|[?#])/i.test(path)) score += 2;
    if (width >= 600 && height >= 250) score += 2;
    scored.push({ url, score, order: order++ });
  };

  $("img").each((_, el) => {
    const $el = $(el);
    const raw = $el.attr("src") || $el.attr("data-src") || $el.attr("data-lazy-src");
    const width = Number.parseInt($el.attr("width") ?? "", 10) || 0;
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
    consider($el.attr("href") || $el.attr("imagesrcset")?.split(",")[0]?.trim().split(/\s+/)[0], "hero preload", 0, 0);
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
    const first = $el.attr("srcset")?.split(",")[0]?.trim().split(/\s+/)[0];
    const parentClass = $el.parent().attr("class") ?? "";
    consider(first, `${parentClass} photo`, 0, 0);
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

  const ogBuckets: [string[], string[], string[], string[]] = [[], [], [], []];
  $("meta").each((_, el) => {
    const $el = $(el);
    const prop = ($el.attr("property") ?? "").trim().toLowerCase();
    const name = ($el.attr("name") ?? "").trim().toLowerCase();
    const content = $el.attr("content");
    const url = normalizeMediaUrl(content, pageUrl);
    if (!url) return;

    if (prop === "og:image:secure_url") ogBuckets[0].push(url);
    else if (prop === "og:image") ogBuckets[1].push(url);
    else if (name === "twitter:image") ogBuckets[2].push(url);
    else if (prop === "twitter:image") ogBuckets[3].push(url);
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

  const icons: RankedIconCandidate[] = [];
  let order = 0;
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

    let tier = 4;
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
      tier = 3;
    }

    icons.push({ url, tier, size, precomposedPenalty, order: order++ });
  });

  icons.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    if (a.tier === 1) {
      if (a.size !== b.size) return b.size - a.size;
      if (a.precomposedPenalty !== b.precomposedPenalty) return a.precomposedPenalty - b.precomposedPenalty;
      return a.order - b.order;
    }
    if (a.tier === 3) {
      const aPreferred = a.size >= 64 ? 1 : 0;
      const bPreferred = b.size >= 64 ? 1 : 0;
      if (aPreferred !== bPreferred) return bPreferred - aPreferred;
      if (a.size !== b.size) return b.size - a.size;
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

    return true;
  } catch {
    return false;
  }
}

async function firstVerifiedUrl(candidates: string[]): Promise<string | null> {
  for (const candidate of candidates) {
    if (await verifyImageUrl(candidate)) return candidate;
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

async function fetchPageMedia(
  website: string,
  needsOg: boolean,
  needsIcon: boolean,
): Promise<{ status: "ok"; ogImageUrl: string | null; iconUrl: string | null } | { status: "silent" | "failed" }> {
  try {
    const res = await fetchBot(website, { timeoutMs: PAGE_FETCH_TIMEOUT_MS });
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

    const ogImageUrl = needsOg ? await firstVerifiedUrl(ogImageUrls) : null;

    let iconUrl: string | null = null;
    if (needsIcon) {
      const fallback = fallbackFaviconUrl(finalUrl);
      const iconCandidates = fallback && !iconUrls.includes(fallback)
        ? [...iconUrls, fallback]
        : iconUrls;
      iconUrl = await firstVerifiedUrl(iconCandidates);
    }

    return { status: "ok", ogImageUrl, iconUrl };
  } catch {
    return { status: "failed" };
  }
}

type EventMediaRow = {
  id: string;
  name: string;
  website_url: string;
  public_revision: string;
  og_image_url: string | null;
  icon_url: string | null;
  overrides: { locked_fields: string[] | null } | { locked_fields: string[] | null }[] | null;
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
    website: string;
    siteKey: string;
    revision: string;
    needsOg: boolean;
    needsIcon: boolean;
  };
  const targets: EventTarget[] = [];

  for (let from = 0; targets.length < limit; from += PAGE_SIZE) {
    let query = db
      .from("events")
      .select("id, name, website_url, public_revision, og_image_url, icon_url, overrides:event_overrides(locked_fields)")
      .eq("visibility", "public")
      .is("merged_into_id", null)
      .in("status", [...ACTIVE_EVENT_STATUSES])
      .gte("start_date", today)
      .not("website_url", "is", null)
      .order("start_date", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + PAGE_SIZE - 1);

    if (!force) {
      query = query.or("og_image_url.is.null,icon_url.is.null");
    }

    const { data, error } = await query;
    if (error?.code === "42703" || /og_image_url|icon_url/.test(error?.message ?? "")) {
      return { attempted: 0, filled: 0, silent: 0, failed: 0, skipped: "no media columns in this copy" };
    }
    if (error) throw error;

    const rows = (data ?? []) as unknown as EventMediaRow[];
    for (const row of rows) {
      if (skip.has(row.id)) continue;
      if (isDisallowedSiteUrl(row.website_url)) continue;

      const override = Array.isArray(row.overrides) ? row.overrides[0] : row.overrides;
      const locked = new Set(override?.locked_fields ?? []);
      const needsOg = !locked.has("og_image_url") && (force || row.og_image_url == null);
      const needsIcon = !locked.has("icon_url") && (force || row.icon_url == null);
      if (!needsOg && !needsIcon) continue;

      const siteKey = normalizeSiteKey(row.website_url);
      if (!siteKey) continue;

      targets.push({
        id: row.id,
        name: row.name,
        website: row.website_url,
        siteKey,
        revision: row.public_revision,
        needsOg,
        needsIcon,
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

  await mapPool([...pages.values()], 4, async (group) => {
    const website = group[0]!.website;
    const anyNeedsOg = group.some((t) => t.needsOg);
    const anyNeedsIcon = group.some((t) => t.needsIcon);

    const fetched = await fetchPageMedia(website, anyNeedsOg, anyNeedsIcon);
    if (fetched.status !== "ok") {
      await recordOutcome(group, fetched.status);
      return;
    }

    for (const t of group) {
      const patch: Record<string, string> = {};
      if (t.needsOg && fetched.ogImageUrl) patch.og_image_url = fetched.ogImageUrl;
      if (t.needsIcon && fetched.iconUrl) patch.icon_url = fetched.iconUrl;

      const stillMissing =
        (t.needsOg && !fetched.ogImageUrl) ||
        (t.needsIcon && !fetched.iconUrl);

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
        .or("og_image_url.is.null,icon_url.is.null")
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

  await mapPool([...pages.values()], 4, async (group) => {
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
