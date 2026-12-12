import * as cheerio from "cheerio";
import type { AnyNode } from "domhandler";
import { isAggregatorUrl } from "@/lib/watcher/public-url";
import { isRegistrationPlatformUrl } from "@/lib/watcher/registration-url";

const SOCIAL_HOSTS = [
  "facebook.com",
  "fb.com",
  "instagram.com",
  "youtube.com",
  "youtu.be",
  "twitter.com",
  "x.com",
  "tiktok.com",
  "strava.com",
  "linkedin.com",
];

const PAYMENT_HOSTS = [
  "comgate.cz",
  "gopay.cz",
  "gopay.com",
  "stripe.com",
  "paypal.com",
  "payu.com",
  "payu.pl",
  "przelewy24.pl",
  "tpay.com",
  "dotpay.pl",
  "thepay.cz",
  "barion.com",
  "gpwebpay.com",
];

const MAPS_WEATHER_HOSTS = [
  "goo.gl",
  "mapy.cz",
  "mapy.com",
  "openstreetmap.org",
  "windy.com",
  "yr.no",
];

const DOCUMENT_EXT_RE = /\.(pdf|doc|docx|xls|xlsx|gpx|zip)$/i;

const REJECT_SIGNAL_RE =
  /(sponsor|sponzor|partner|footer|cookie|gdpr|privacy|terms|obchodni|podminky|comgate|payment|platb|platebn)/i;

const SPECIFIC_WEBSITE_LABEL_RE =
  /(?:^|[^a-z0-9])(web akce|web zavodu|oficialni web|webove stranky|stranky zavodu|official website|event website|race website|strona www|strona zawodow|oficjalna strona|sito web|sito ufficiale)(?=$|[^a-z0-9])/i;

const GENERAL_WEBSITE_LABEL_RE =
  /(?:^|[^a-z0-9])(website|homepage|webseite|veranstalter|web|www)(?=$|[^a-z0-9.])/i;

const VISIBLE_URL_RE = /^(?:https?:\/\/|www\.)[^\s]+$/i;

const MULTI_PART_SLDS = new Set(["co", "com", "org", "net", "edu", "gov", "ac", "priv"]);

function fold(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeHost(hostname: string): string {
  return hostname.replace(/^www\./i, "").toLowerCase();
}

function rootDomain(hostname: string): string {
  const parts = normalizeHost(hostname).split(".").filter(Boolean);
  if (parts.length <= 2) return parts.join(".");
  const secondLast = parts[parts.length - 2]!;
  if (parts.length >= 3 && MULTI_PART_SLDS.has(secondLast) && parts[parts.length - 1]!.length === 2) {
    return parts.slice(-3).join(".");
  }
  return parts.slice(-2).join(".");
}

function hostMatchesList(host: string, list: string[]): boolean {
  return list.some((h) => host === h || host.endsWith(`.${h}`));
}

function isSameSite(candidateHost: string, portalHost: string): boolean {
  if (
    candidateHost === portalHost ||
    candidateHost.endsWith(`.${portalHost}`) ||
    portalHost.endsWith(`.${candidateHost}`)
  ) {
    return true;
  }
  return rootDomain(candidateHost) === rootDomain(portalHost);
}

function isMapsOrWeatherUrl(u: URL, host: string): boolean {
  if (/^maps\.google\./.test(host)) return true;
  if (/^google\.[a-z.]+$/.test(host) && /^\/maps(\/|$)/i.test(u.pathname)) return true;
  return hostMatchesList(host, MAPS_WEATHER_HOSTS);
}

function resolveCandidateUrl(rawHref: string | undefined, portalUrl: string, portalHost: string): string | null {
  const href = (rawHref ?? "").trim();
  if (!href || href.startsWith("#")) return null;
  if (/^(mailto|tel|javascript|data):/i.test(href)) return null;

  let parsed: URL;
  try {
    parsed = new URL(href, portalUrl);
  } catch {
    return null;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  const host = normalizeHost(parsed.hostname);
  if (!host) return null;
  if (isSameSite(host, portalHost)) return null;

  if (hostMatchesList(host, SOCIAL_HOSTS)) return null;
  if (hostMatchesList(host, PAYMENT_HOSTS)) return null;
  if (isMapsOrWeatherUrl(parsed, host)) return null;
  if (DOCUMENT_EXT_RE.test(parsed.pathname)) return null;

  const normalized = parsed.toString();
  if (isAggregatorUrl(normalized)) return null;
  if (isRegistrationPlatformUrl(normalized)) return null;

  return normalized;
}

function hasRejectSignal(text: string | undefined): boolean {
  if (!text) return false;
  return REJECT_SIGNAL_RE.test(fold(text));
}

function isRejectedElement($: cheerio.CheerioAPI, el: cheerio.Cheerio<AnyNode>): boolean {
  const linkText = el.text();
  const title = el.attr("title");
  const ariaLabel = el.attr("aria-label");
  const cls = el.attr("class");
  const id = el.attr("id");

  if (
    hasRejectSignal(linkText) ||
    hasRejectSignal(title) ||
    hasRejectSignal(ariaLabel) ||
    hasRejectSignal(cls) ||
    hasRejectSignal(id)
  ) {
    return true;
  }

  const imgAlt = el.find("img[alt]").first().attr("alt");
  if (hasRejectSignal(imgAlt)) return true;

  let blocked = false;
  el.parents().each((_, parent) => {
    const tag = parent.tagName?.toLowerCase();
    if (tag === "footer") {
      blocked = true;
      return false;
    }
    const $p = $(parent);
    if (hasRejectSignal($p.attr("class")) || hasRejectSignal($p.attr("id"))) {
      blocked = true;
      return false;
    }
  });
  return blocked;
}

function scoreWebsiteLabel(raw: string | undefined): number {
  if (!raw) return 0;
  const text = fold(raw);
  if (!text || text.length > 80) return 0;
  if (VISIBLE_URL_RE.test(text)) return 0;
  if (SPECIFIC_WEBSITE_LABEL_RE.test(text)) return 100;
  if (GENERAL_WEBSITE_LABEL_RE.test(text)) return 80;
  return 0;
}

function extractTextBeforeAnchor($: cheerio.CheerioAPI, container: cheerio.Cheerio<AnyNode>, anchorEl: AnyNode): string {
  const anchorNode = $(anchorEl);
  // Walk contents of immediate parent up to anchorEl (or previous a/br)
  const parent = anchorNode.parent();
  if (parent.length) {
    const nodes = parent.contents().toArray();
    const idx = nodes.indexOf(anchorEl);
    if (idx > 0) {
      const chunks: string[] = [];
      for (let i = idx - 1; i >= 0; i--) {
        const node = nodes[i]!;
        if (node.type === "tag") {
          const tag = node.tagName.toLowerCase();
          if (tag === "a" || tag === "br") break;
        }
        chunks.unshift($(node).text());
      }
      const joined = chunks.join(" ").replace(/\s+/g, " ").trim();
      if (joined) return joined;
    }
  }

  // Fallback for single-link container with nested label element (e.g. <div class="row"><div class="lbl">Web</div><div class="val"><a/></div></div>)
  if (container.find("a").length === 1) {
    const full = container.text().replace(/\s+/g, " ").trim();
    const link = anchorNode.text().replace(/\s+/g, " ").trim();
    const withoutLink = link ? full.replace(link, "").trim() : full;
    if (withoutLink && withoutLink.length <= 80) return withoutLink;
  }

  return "";
}

function collectContextLabels($: cheerio.CheerioAPI, el: cheerio.Cheerio<AnyNode>, anchorEl: AnyNode): string[] {
  const labels: string[] = [];

  // 1. Table row context: preceding <td>/<th> in same <tr> or text in same cell
  const cell = el.closest("td, th");
  if (cell.length) {
    const sameCellBefore = extractTextBeforeAnchor($, cell, anchorEl);
    if (sameCellBefore) labels.push(sameCellBefore);
    const prevCell = cell.prev("td, th");
    if (prevCell.length) {
      const prevText = prevCell.text().replace(/\s+/g, " ").trim();
      if (prevText) labels.push(prevText);
    }
  }

  // 2. Definition list context: nearest preceding <dt> in <dl>
  const dd = el.closest("dd");
  if (dd.length) {
    const dt = dd.prevAll("dt").first();
    if (dt.length) {
      const dtText = dt.text().replace(/\s+/g, " ").trim();
      if (dtText) labels.push(dtText);
    }
  }

  // 3. Labeled container context: <li>, <p>, or up to two closest <div> levels
  const container = el.closest("li, p, div");
  if (container.length) {
    const text = extractTextBeforeAnchor($, container, anchorEl);
    if (text) labels.push(text);
    const parentDiv = container.parent("div, li, p");
    if (parentDiv.length) {
      const parentText = extractTextBeforeAnchor($, parentDiv, anchorEl);
      if (parentText) labels.push(parentText);
    }
  }

  return labels;
}

/**
 * Extract the official race website URL from a registration portal's HTML page.
 * Keeps precision high: only returns links with an explicit website label (Tier 1)
 * or bare URL text inside main content (Tier 2).
 */
export function extractOfficialWebsiteFromPortalHtml(html: string, portalUrl: string): string | null {
  let portalHost: string;
  try {
    portalHost = normalizeHost(new URL(portalUrl).hostname);
  } catch {
    return null;
  }

  const $ = cheerio.load(html);

  let bestUrl: string | null = null;
  let bestScore = 0;

  $("a[href]").each((_, node) => {
    const $el = $(node);
    const resolved = resolveCandidateUrl($el.attr("href"), portalUrl, portalHost);
    if (!resolved) return;

    if (isRejectedElement($, $el)) return;

    const contextLabels = collectContextLabels($, $el, node);
    if (contextLabels.some((lbl) => hasRejectSignal(lbl))) return;

    const linkText = $el.text().replace(/\s+/g, " ").trim();
    const title = $el.attr("title") ?? "";
    const ariaLabel = $el.attr("aria-label") ?? "";
    const imgAlt = !linkText ? ($el.find("img[alt]").first().attr("alt") ?? "") : "";

    let score = 0;
    for (const signal of [linkText, title, ariaLabel, imgAlt, ...contextLabels]) {
      score = Math.max(score, scoreWebsiteLabel(signal));
    }

    if (score === 0 && VISIBLE_URL_RE.test(linkText)) {
      score = 50;
    }

    if (score > bestScore) {
      bestScore = score;
      bestUrl = resolved;
    }
  });

  return bestUrl;
}

/**
 * Returns true if the URL belongs to a registration/timing portal where we should
 * inspect the portal page for a link to the race's own official website.
 */
export function isPortalHostForWebsiteDiscovery(url: string): boolean {
  return isRegistrationPlatformUrl(url);
}
