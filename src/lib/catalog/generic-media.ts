/**
 * Images that are never a race's or a series' own logo or photo.
 *
 * Three kinds, all found in the catalogue's own data (see the audit in the commit notes):
 * - site-builder defaults: the icon a hosting company serves for a site that never uploaded one
 *   (Webnode, Wix, IONOS, WordPress.com). Matched by the URL, which is the default file's own path.
 * - platform images on a race that is only a hosted profile on a multi-organiser platform
 *   (RadGate, ENDU, UCI competitions, the federation member pages, RaceTime, Winningtime,
 *   and the federation calendars where every race links to one listing page). Matched by the exact
 *   path of the platform's own icon or share image, never by the whole host.
 * - default bytes served from a URL that cannot tell on its own (a `/favicon.ico` on a builder
 *   subdomain). Matched by the SHA-256 of the file. Only the collector can read the bytes.
 *
 * A club's own upload is never matched: uploads live on the builders' image CDNs under other paths
 * (Webnode `clvaw-cdnwnd.com`, Wix `wixstatic.com/media/...`), and only the exact default paths listed
 * here count.
 *
 * One module, used when media is collected (`site-media.ts`), when it is shown (`events.ts`) and when
 * the stored values are cleared (`scripts/clear-generic-site-media.ts`). It has no imports, so the
 * plain Node scripts can load it too.
 */

type Rule = { why: string; host: RegExp; path: RegExp };

const RULES: readonly Rule[] = [
  { why: "Cyklokalendar preview and branding", host: /(^|\.)cyklokalendar\.cz$/, path: /^\// },
  { why: "Webnode default icon", host: /(^|\.)webnode\.[a-z.]+$/, path: /^\/favicon16\.svg$/ },
  { why: "Webnode default icon (Webnode image CDN)", host: /^duyn491kcolsw\.cloudfront\.net$/, path: /^\/files\/2s\/2sd\/2sd9d9\.ico$/ },
  { why: "Wix default favicon", host: /^static\.parastorage\.com$/, path: /^\/client\/pfavico\.ico$/ },
  { why: "IONOS / website-start empty placeholder icon", host: /^cdn\.website-start\.de$/, path: /^\/favicon\.ico$/ },
  { why: "WordPress.com default site icon (W)", host: /^s[0-2]?\.wp\.com$/, path: /^\/i\/webclip\.png$/ },
  { why: "RadGate platform icon and share image", host: /^radgate\.de$/, path: /^\/(apple-touch-icon\.png|og-default\.png)$/ },
  { why: "ENDU platform icon", host: /^(www\.)?endu\.net$/, path: /^\/apple-touch-icon\.png$/ },
  { why: "UCI competition platform icon", host: /^uci-competition\.tech\.uci\.ch$/, path: /^\/icons\/favicon-32x32\.png$/ },
  { why: "Federation member-page platform icon", host: /^members\.federciclismo\.it$/, path: /^\/css\/img\/favicon-300x300\.png$/i },
  { why: "RaceTime platform image", host: /^racetime\.sk$/, path: /^\/assets\/img\/(stopwatch\.png|default\.jpg)$/ },
  { why: "Winningtime sign-up platform icon", host: /^iscrizioni\.winningtime\.it$/, path: /^\/icon\.svg$/ },
  { why: "Swiss Cycling calendar brand (one listing page for every race)", host: /^www\.swiss-cycling\.ch$/, path: /^\/app\/uploads\/(2025\/03\/cropped-Favicon_48x48px|2021\/05\/Swiss_Cycling_Logo_CMYK\.jpg)/ },
  { why: "Cycling Austria placeholder", host: /^(www\.)?cyclingaustria\.at$/, path: /^\/images\/Design\/cycling-austria-event-platzhalter-\d+\.jpg$/i },
  { why: "Cycling Austria calendar brand (one listing page for every race)", host: /^cyclingaustria\.at$/, path: /^\/images\/Design\/(apple-touch-icon\.png|socialmedia-preview-cyclingaustria\.jpg)$/ },
  { why: "bikeboard calendar icon (listing pages)", host: /^bikeboard\.at$/, path: /^\/favicon\.ico$/ },
  { why: "Sportchallenge platform icon and category icons", host: /^(www\.)?sportchallenge\.cz$/, path: /^\/(favicon\.png|img\/icons\/)/ },
];

/** SHA-256 (hex) of default files that a URL alone cannot tell apart from a club's upload. */
const GENERIC_SHA256: ReadonlyMap<string, string> = new Map([
  ["33c1436f8c40ca2582d091c449fccc34ed9bf73f02526c5fdef44f4f06c6321b", "Wix default favicon"],
  ["c9bd23202fc42a7c687e721ea28b8d0d50837903f0ebc3e6ec75a7fecabc364b", "Webnode default icon"],
  ["17bf068c76eb2d552b4eea51a7f9c02d251c4a9c3b30c6a9aa322cc8eea70529", "IONOS / website-start empty placeholder icon"],
  ["7512aec5e595511db6e207e103498b3f6fead2599bfcb560f982ae371fd4d6b5", "Webnode default icon"],
]);

/** Largest default file in the set above; anything bigger cannot be one of them. */
export const GENERIC_MEDIA_MAX_BYTES = 65_536;

/** Why a URL is a generic builder or platform image, or null when it may be a race's own image. */
export function genericMediaReason(url: string | null | undefined): string | null {
  if (!url || typeof url !== "string") return null;
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  for (const rule of RULES) {
    if (rule.host.test(host) && rule.path.test(parsed.pathname)) return rule.why;
  }
  return null;
}

/** True when the URL is a generic builder or platform image; the one check used everywhere. */
export function isGenericMediaUrl(url: string | null | undefined): boolean {
  return genericMediaReason(url) !== null;
}

/** Why a file with this SHA-256 (hex, lower case) is a generic default, or null. */
export function genericMediaSha256Reason(sha256Hex: string | null | undefined): string | null {
  if (!sha256Hex) return null;
  return GENERIC_SHA256.get(sha256Hex.toLowerCase()) ?? null;
}

/** Some organisers use a transparent wordmark as their social preview. */
export function isLogoFile(url: string): boolean {
  const name = url.split(/[?#]/, 1)[0].split("/").pop() ?? "";
  return /(?:^|[-_.])(logo|favicon|apple-touch-icon)(?:[-_.0-9]|$)/i.test(name);
}
