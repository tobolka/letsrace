import { NextRequest, NextResponse } from "next/server";

const ALLOWED_SITE_HOSTS = new Set([
  "letsrace.cz",
  "www.letsrace.cz",
  "localhost",
  "127.0.0.1",
]);

const encoder = new TextEncoder();

/** Parse comma-separated `API_KEYS` into non-empty trimmed tokens. */
export function parseConfiguredApiKeys(raw = process.env.API_KEYS): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((key) => key.trim())
    .filter(Boolean);
}

/** Read an API key from `X-API-Key` or `Authorization: Bearer <token>`. */
export function extractApiKey(req: NextRequest | Request): string | null {
  const headerKey = req.headers.get("x-api-key")?.trim();
  if (headerKey) return headerKey;

  const auth = req.headers.get("authorization")?.trim();
  if (!auth) return null;

  const match = /^Bearer\s+(.+)$/i.exec(auth);
  const token = match?.[1]?.trim();
  return token ? token : null;
}

/** Pure-JS constant-time comparison safe for both Cloudflare Workers and Node. */
function constantTimeEqual(a: string, b: string): boolean {
  const left = encoder.encode(a);
  const right = encoder.encode(b);
  const maxLength = Math.max(left.length, right.length);
  let diff = left.length ^ right.length;
  for (let i = 0; i < maxLength; i += 1) {
    diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  }
  return diff === 0;
}

/** Check whether the request carries a valid configured paid API key. */
export function hasValidApiKey(req: NextRequest | Request): boolean {
  const configured = parseConfiguredApiKeys();
  if (configured.length === 0) return false;

  const presented = extractApiKey(req);
  if (!presented) return false;

  let valid = 0;
  for (const key of configured) {
    if (constantTimeEqual(presented, key)) valid = 1;
  }
  return valid === 1;
}

function isAllowedSiteUrl(raw: string | null): boolean {
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
    const host = parsed.hostname.toLowerCase();
    if (ALLOWED_SITE_HOSTS.has(host)) return true;
    return host.endsWith(".workers.dev") && host.length > ".workers.dev".length;
  } catch {
    return false;
  }
}

/** Allow requests originating from the Let's Race site (browsers and Googlebot). */
export function isSameOriginSiteRequest(req: NextRequest | Request): boolean {
  const fetchSite = req.headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (fetchSite === "same-origin") return true;
  if (isAllowedSiteUrl(req.headers.get("origin"))) return true;
  if (isAllowedSiteUrl(req.headers.get("referer"))) return true;
  return false;
}

function unauthorizedApiKeyResponse(): NextResponse {
  return NextResponse.json(
    {
      error: "API key required",
      message:
        "The Let's Race JSON API requires a paid API key. Pass it via X-API-Key or Authorization: Bearer. Contact info@letsrace.cz for access.",
      docs: "https://letsrace.cz/docs/api",
      contact: "mailto:info@letsrace.cz",
    },
    {
      status: 401,
      headers: {
        "Cache-Control": "private, no-store",
        "CDN-Cache-Control": "no-store",
        "WWW-Authenticate": 'Bearer realm="letsrace-api"',
      },
    },
  );
}

/** Require a paid API key on `/api/v1/*` endpoints. */
export function requireApiKey(req: NextRequest | Request): NextResponse | null {
  return hasValidApiKey(req) ? null : unauthorizedApiKeyResponse();
}

/** Allow either a same-origin site request or a paid API key on internal `/api/*` feeds. */
export function requireSiteOrApiKey(req: NextRequest | Request): NextResponse | null {
  if (hasValidApiKey(req) || isSameOriginSiteRequest(req)) return null;
  return unauthorizedApiKeyResponse();
}
