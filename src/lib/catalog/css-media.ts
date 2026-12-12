import * as cheerio from "cheerio";
import { isGenericMediaUrl } from "@/lib/catalog/generic-media";

/**
 * Logos and header photos that a site only names in its stylesheet.
 *
 * Older race sites (jicinska50.cz and many like it) draw the logo as the
 * background of `#hlavicka` or `a.logo` in `style.css`; the HTML has no `<img>`
 * and no icon tag. These helpers read the site's own stylesheets for them.
 */

const SKIP_STYLESHEET_RE =
  /(bootstrap|fontawesome|font-awesome|normalize|reset|animate|swiper|slick|owl|magnific|lightbox|fancybox|cookie|gdpr|fonts?[./_-]|google-fonts|woocommerce|elementor-icons|dashicons|wp-block-library|jquery-ui)/i;

const IMAGE_EXT_RE = /\.(svg|png|webp|avif|jpe?g)$/i;
const PHOTO_EXT_RE = /\.(png|webp|avif|jpe?g)$/i;
const LOGO_RE = /(?:^|[^a-z])logo/i;
const SPONSOR_RE = /(sponsor|sponzor|partner|advert)/i;
const NOISE_RE =
  /(?:^|[\W_])(social|cookie|flag|arrow|chevron|icons?|button|btn|menu|bg|back|pattern|texture|sprite|loader|spinner|cart|login|search|shadow|gradient|bullet|dot|line|separator|placeholder|blank|spacer|pixel|1x1)(?:[\W_0-9]|$)/i;
const HERO_RE = /(hero|banner|cover|slider|carousel|jumbotron|hlavick|intro|header|title|uvod|main-?image|photo|foto)/i;
const TILED_RE = /repeat-x|repeat-y|background-repeat\s*:\s*repeat\b|(?:^|[\s:])repeat(?:\s|;|$)/i;

function sameSite(a: string, b: string): boolean {
  const strip = (h: string) => h.replace(/^www\./i, "").toLowerCase();
  return strip(a) === strip(b);
}

/** Same-site stylesheets worth reading, without frameworks, fonts and plugins. */
export function extractSameOriginStylesheetUrls(html: string, pageUrl: string, maxLinks = 3): string[] {
  if (!html) return [];
  let page: URL;
  try {
    page = new URL(pageUrl);
  } catch {
    return [];
  }
  const $ = cheerio.load(html);
  const out: string[] = [];
  $("link[href]").each((_, el) => {
    const rel = ($(el).attr("rel") ?? "").toLowerCase().split(/\s+/);
    if (!rel.includes("stylesheet")) return;
    let url: URL;
    try {
      url = new URL($(el).attr("href")!.trim(), page);
    } catch {
      return;
    }
    if (url.protocol !== "https:" && page.protocol === "https:") url.protocol = "https:";
    if (url.protocol !== "https:") return;
    if (!sameSite(url.hostname, page.hostname)) return;
    if (SKIP_STYLESHEET_RE.test(url.pathname)) return;
    const s = url.toString();
    if (!out.includes(s)) out.push(s);
  });
  return out.slice(0, maxLinks);
}

function resolveImage(raw: string, cssUrl: string): string | null {
  const trimmed = raw.trim().replace(/^['"]|['"]$/g, "").trim();
  if (!trimmed || /^(data|javascript|blob):/i.test(trimmed)) return null;
  let url: URL;
  try {
    url = new URL(trimmed, cssUrl);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (!IMAGE_EXT_RE.test(url.pathname)) return null;
  const s = url.toString();
  if (s.length > 2048 || isGenericMediaUrl(s)) return null;
  return s;
}

function iconRank(url: string): number {
  const path = new URL(url).pathname.toLowerCase();
  if (path.endsWith(".svg")) return 0;
  if (path.endsWith(".png") || path.endsWith(".webp")) return 1;
  return 2;
}

/** Logo (icon) and header photo candidates from one stylesheet's background images. */
export function extractCssMediaCandidates(css: string, cssUrl: string): { ogImageUrls: string[]; iconUrls: string[] } {
  const ogImageUrls: string[] = [];
  const icons: { url: string; rank: number; order: number }[] = [];
  if (!css) return { ogImageUrls, iconUrls: [] };

  const clean = css
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/@font-face\s*\{[^}]*\}/gi, "")
    .replace(/@keyframes[^{]*\{(?:[^{}]*\{[^}]*\})*[^}]*\}/gi, "");

  let order = 0;
  for (const rule of clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = rule[1]!.trim();
    const body = rule[2]!;
    if (!/background/i.test(body) || !/url\(/i.test(body)) continue;
    if (selector.startsWith("@")) continue;
    if (TILED_RE.test(body)) continue;
    if (SPONSOR_RE.test(selector)) continue;

    for (const decl of body.matchAll(/background(?:-image)?\s*:([^;]*)/gi)) {
      for (const m of decl[1]!.matchAll(/url\(\s*([^)]+?)\s*\)/gi)) {
        const url = resolveImage(m[1]!, cssUrl);
        if (!url) continue;
        const path = decodeURIComponent(new URL(url).pathname);
        const file = path.split("/").pop() ?? "";
        if (SPONSOR_RE.test(path)) continue;
        const isLogo = LOGO_RE.test(selector) || LOGO_RE.test(file);
        if (isLogo) {
          if (NOISE_RE.test(file.replace(/logo/gi, ""))) continue;
          icons.push({ url, rank: iconRank(url), order: order++ });
          continue;
        }
        if (NOISE_RE.test(file) || NOISE_RE.test(selector.replace(/header|hlavick/gi, ""))) continue;
        if (!PHOTO_EXT_RE.test(path)) continue;
        if (HERO_RE.test(selector) || HERO_RE.test(file)) {
          if (!ogImageUrls.includes(url)) ogImageUrls.push(url);
        }
      }
    }
  }

  icons.sort((a, b) => a.rank - b.rank || a.order - b.order);
  const iconUrls = [...new Set(icons.map((i) => i.url))];
  return { ogImageUrls: ogImageUrls.slice(0, 4), iconUrls: iconUrls.slice(0, 6) };
}
