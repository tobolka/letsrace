export const MAX_EDGE_SECONDS = 1800;
const MAX_404_EDGE_SECONDS = 300;

const TRACKING_PARAM = /^(?:utm_[a-z0-9_]+|fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|srsltid|_gl)$/i;
const QUERYLESS_ROUTE =
  /^\/(?:(?:cs|en|sk|de|pl)\/(?:e|race|zavod|pretek|rennen|wyscig|series|serie|seria|list|seznam|zoznam|liste|lista|schedule|calendar|kalendar|kalender|kalendarz|about|o-projektu|o-projekte|ueber|o-projekcie|privacy|soukromi|sukromie|datenschutz|prywatnosc|terms|podminky|podmienky|nutzungsbedingungen|regulamin)(?:\/|$)|robots\.txt$|sitemap\.xml$|sitemaps\/)/;
const LOCALE_HOME = /^\/(?:cs|en|sk|de|pl)\/?$/;
const EMBED_ROUTE = /^\/embed\/races\/?$/;
const EMBED_ALLOWED_PARAMS = new Set([
  "lang",
  "countries",
  "country",
  "disciplines",
  "discipline",
  "categories",
  "kids",
  "levels",
  "series",
  "q",
  "limit",
  "theme",
]);
const PRIVATE_ROUTE = /^\/(?:(?:cs|en|sk|de|pl)\/)?(?:auth|account|ucet|konto)(?:\/|$)/;
const MACHINE_ROUTE = /^\/(?:api(?:\/|$)|\.well-known(?:\/|$)|openapi\.json$)/;
// Gated JSON endpoints depend on Origin/Referer/Sec-Fetch-Site or X-API-Key/Authorization,
// which are not part of the edge cache key; keep them out of the shared public cache.
const GATED_API_ROUTE = /^\/api\/(?:v1|events|series)(?:\/|$)/;

const RSC_HEADERS = [
  "rsc",
  "next-router-prefetch",
  "next-router-segment-prefetch",
  "next-router-state-tree",
  "next-url",
  "x-middleware-prefetch",
];

export function edgeSeconds(response: Response): number {
  if (
    (response.status !== 200 && response.status !== 308 && response.status !== 404) ||
    response.headers.has("set-cookie") ||
    response.headers.has("x-middleware-skip")
  ) {
    return 0;
  }
  // Never store Next.js RSC flight payloads or empty middleware-prefetch shells under the HTML page's cache key.
  const contentType = response.headers.get("content-type") ?? "";
  if (/text\/x-component/i.test(contentType)) return 0;
  if (response.status === 200 && !contentType.trim()) return 0;
  const control = response.headers.get("cdn-cache-control") ?? "";
  if (!/\bpublic\b/i.test(control)) return 0;
  const seconds = Number(/s-maxage=(\d+)/i.exec(control)?.[1] ?? 0);
  const cap = response.status === 404 ? Math.min(MAX_EDGE_SECONDS, MAX_404_EDGE_SECONDS) : MAX_EDGE_SECONDS;
  return Math.min(seconds, cap);
}

export function cacheKey(request: Request, version = "dev"): Request {
  const url = new URL(request.url);
  const queryless =
    QUERYLESS_ROUTE.test(url.pathname) ||
    (LOCALE_HOME.test(url.pathname) && !url.searchParams.has("e"));
  let search = "";
  if (url.search && !queryless) {
    const isEmbed = EMBED_ROUTE.test(url.pathname);
    const kept = new URLSearchParams();
    for (const [k, v] of [...url.searchParams.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      if (isEmbed) {
        if (EMBED_ALLOWED_PARAMS.has(k)) kept.append(k, v);
      } else if (!TRACKING_PARAM.test(k)) {
        kept.append(k, v);
      }
    }
    const qs = kept.toString();
    if (qs) search = `?${qs}`;
  }
  return new Request(`https://edge-cache.invalid/${version}${url.pathname}${search}`);
}

export function cacheable(request: Request): boolean {
  if (request.method !== "GET") return false;
  // Next.js App Router RSC/prefetch requests share the page URL (and QUERYLESS_ROUTE
  // strips ?_rsc=...), so caching them here would poison HTML page entries with text/x-component.
  for (const header of RSC_HEADERS) {
    if (request.headers.has(header)) return false;
  }
  const url = new URL(request.url);
  if (PRIVATE_ROUTE.test(url.pathname)) return false;
  if (GATED_API_ROUTE.test(url.pathname)) return false;
  if (url.searchParams.has("_rsc")) return false;
  const accept = request.headers.get("accept") ?? "";
  if (/text\/x-component/i.test(accept)) return false;
  // /embed/races is an anonymous HTML widget that ignores auth headers and Accept negotiation;
  // keeping it cacheable prevents trivial header-based cache bypasses.
  if (EMBED_ROUTE.test(url.pathname)) return true;
  if (request.headers.has("authorization") || request.headers.has("x-api-key")) return false;
  // Markdown, RSC flight and other content negotiation share a URL with the HTML page.
  if (
    !MACHINE_ROUTE.test(url.pathname) &&
    /markdown|json|text\/plain/i.test(accept) &&
    !/text\/html/i.test(accept)
  ) {
    return false;
  }
  return true;
}
