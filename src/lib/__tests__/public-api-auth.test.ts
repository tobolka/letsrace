import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const listEvents = vi.fn();
const getPublicEventBySlug = vi.fn();
const listSeries = vi.fn();
const getSeriesBySlug = vi.fn();
const upcomingCatalogue = vi.fn();

vi.mock("@/lib/events", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/events")>()),
  listEvents: (...args: unknown[]) => listEvents(...args),
  getPublicEventBySlug: (...args: unknown[]) => getPublicEventBySlug(...args),
  listSeries: (...args: unknown[]) => listSeries(...args),
  getSeriesBySlug: (...args: unknown[]) => getSeriesBySlug(...args),
}));
vi.mock("next/cache", () => ({ unstable_cache: (fn: unknown) => fn, revalidateTag: vi.fn() }));
vi.mock("@/lib/upcoming-catalogue", () => ({
  upcomingCatalogue: () => upcomingCatalogue(),
}));

import {
  extractApiKey,
  hasValidApiKey,
  isSameOriginSiteRequest,
  parseConfiguredApiKeys,
  requireApiKey,
  requireSiteOrApiKey,
} from "@/lib/api/public-api-auth";
import { GET as getEvents } from "@/app/api/events/route";
import { GET as getEventBySlug } from "@/app/api/events/[slug]/route";
import { GET as getSeries } from "@/app/api/series/route";
import { GET as getSeriesBySlugRoute } from "@/app/api/series/[slug]/route";
import { GET as getV1Events } from "@/app/api/v1/events/route";
import { GET as getV1EventBySlug } from "@/app/api/v1/events/[slug]/route";
import { GET as getV1Series } from "@/app/api/v1/series/route";
import { GET as getV1SeriesBySlug } from "@/app/api/v1/series/[slug]/route";
import { GET as getOpenApi } from "@/app/openapi.json/route";
import { GET as getAuthMd } from "@/app/auth.md/route";

function req(url = "https://letsrace.cz/api/v1/events", headers: Record<string, string> = {}) {
  return new NextRequest(url, { headers });
}

beforeEach(() => {
  vi.clearAllMocks();
  listEvents.mockResolvedValue([{ id: "e1", slug: "race-1" }]);
  getPublicEventBySlug.mockResolvedValue({ id: "e1", slug: "race-1" });
  listSeries.mockResolvedValue([{ id: "s1", slug: "cup-1" }]);
  getSeriesBySlug.mockResolvedValue({ series: { id: "s1", slug: "cup-1" }, events: [] });
  upcomingCatalogue.mockResolvedValue([{ id: "e1", slug: "race-1" }]);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("parseConfiguredApiKeys", () => {
  it("splits comma-separated keys, trims whitespace, and drops empty entries", () => {
    expect(parseConfiguredApiKeys(undefined)).toEqual([]);
    expect(parseConfiguredApiKeys("")).toEqual([]);
    expect(parseConfiguredApiKeys(" ,  , ")).toEqual([]);
    expect(parseConfiguredApiKeys(" key-one , key-two ,, key-three ")).toEqual([
      "key-one",
      "key-two",
      "key-three",
    ]);
  });
});

describe("extractApiKey", () => {
  it("reads X-API-Key and Authorization Bearer tokens", () => {
    expect(extractApiKey(req(undefined, { "x-api-key": "  secret-1  " }))).toBe("secret-1");
    expect(extractApiKey(req(undefined, { authorization: "Bearer secret-2" }))).toBe("secret-2");
    expect(extractApiKey(req(undefined, { authorization: "bearer   secret-3  " }))).toBe("secret-3");
    expect(extractApiKey(req(undefined, { authorization: "Basic abc" }))).toBeNull();
    expect(extractApiKey(req(undefined, { authorization: "Bearer   " }))).toBeNull();
    expect(extractApiKey(req())).toBeNull();
  });

  it("prefers X-API-Key when both headers are set", () => {
    expect(
      extractApiKey(req(undefined, { "x-api-key": "primary", authorization: "Bearer secondary" })),
    ).toBe("primary");
  });
});

describe("hasValidApiKey", () => {
  it("validates against configured API_KEYS in constant time", () => {
    vi.stubEnv("API_KEYS", "alpha-key, beta-key");
    expect(hasValidApiKey(req(undefined, { "x-api-key": "alpha-key" }))).toBe(true);
    expect(hasValidApiKey(req(undefined, { authorization: "Bearer beta-key" }))).toBe(true);
    expect(hasValidApiKey(req(undefined, { "x-api-key": "alpha-ke" }))).toBe(false);
    expect(hasValidApiKey(req(undefined, { "x-api-key": "alpha-key-extra" }))).toBe(false);
    expect(hasValidApiKey(req())).toBe(false);
  });

  it("fails closed when API_KEYS is missing or empty", () => {
    vi.stubEnv("API_KEYS", "");
    expect(hasValidApiKey(req(undefined, { "x-api-key": "anything" }))).toBe(false);
  });
});

describe("isSameOriginSiteRequest", () => {
  it("allows sec-fetch-site=same-origin and trusted Origin/Referer hosts", () => {
    expect(isSameOriginSiteRequest(req(undefined, { "sec-fetch-site": "same-origin" }))).toBe(true);
    expect(isSameOriginSiteRequest(req(undefined, { origin: "https://letsrace.cz" }))).toBe(true);
    expect(isSameOriginSiteRequest(req(undefined, { origin: "https://www.letsrace.cz" }))).toBe(true);
    expect(isSameOriginSiteRequest(req(undefined, { origin: "http://localhost:3000" }))).toBe(true);
    expect(isSameOriginSiteRequest(req(undefined, { origin: "http://127.0.0.1:8787" }))).toBe(true);
    expect(isSameOriginSiteRequest(req(undefined, { origin: "https://letsrace.radek.workers.dev" }))).toBe(true);
    expect(isSameOriginSiteRequest(req(undefined, { referer: "https://letsrace.cz/cs/seznam" }))).toBe(true);
  });

  it("rejects external, missing, or malformed origins and referers", () => {
    expect(isSameOriginSiteRequest(req())).toBe(false);
    expect(isSameOriginSiteRequest(req(undefined, { "sec-fetch-site": "cross-site" }))).toBe(false);
    expect(isSameOriginSiteRequest(req(undefined, { origin: "https://scraper.example.com" }))).toBe(false);
    expect(isSameOriginSiteRequest(req(undefined, { referer: "https://evilworkers.dev/foo" }))).toBe(false);
    expect(isSameOriginSiteRequest(req(undefined, { origin: "null" }))).toBe(false);
    expect(isSameOriginSiteRequest(req(undefined, { referer: "not a url" }))).toBe(false);
  });
});

describe("requireApiKey & requireSiteOrApiKey", () => {
  it("returns structured 401 with no-store and WWW-Authenticate headers", async () => {
    vi.stubEnv("API_KEYS", "paid-123");
    const denied = requireApiKey(req(undefined, { "sec-fetch-site": "same-origin" }));
    expect(denied).not.toBeNull();
    expect(denied!.status).toBe(401);
    expect(denied!.headers.get("cache-control")).toBe("private, no-store");
    expect(denied!.headers.get("cdn-cache-control")).toBe("no-store");
    expect(denied!.headers.get("www-authenticate")).toBe('Bearer realm="letsrace-api"');
    expect(await denied!.json()).toEqual({
      error: "API key required",
      message:
        "The Let's Race JSON API requires a paid API key. Pass it via X-API-Key or Authorization: Bearer. Contact info@letsrace.cz for access.",
      docs: "https://letsrace.cz/docs/api",
      contact: "mailto:info@letsrace.cz",
    });

    expect(requireApiKey(req(undefined, { "x-api-key": "paid-123" }))).toBeNull();
  });

  it("allows same-origin or API key for requireSiteOrApiKey", () => {
    vi.stubEnv("API_KEYS", "paid-123");
    expect(requireSiteOrApiKey(req(undefined, { "sec-fetch-site": "same-origin" }))).toBeNull();
    expect(requireSiteOrApiKey(req(undefined, { authorization: "Bearer paid-123" }))).toBeNull();
    expect(requireSiteOrApiKey(req())?.status).toBe(401);
  });
});

describe("paid /api/v1/* and protected /api/* routes", () => {
  it("enforces API key on all /api/v1/* routes and prevents caching", async () => {
    vi.stubEnv("API_KEYS", "paid-123");

    expect((await getV1Events(req("https://letsrace.cz/api/v1/events", { "sec-fetch-site": "same-origin" }))).status).toBe(401);
    expect((await getV1EventBySlug(req("https://letsrace.cz/api/v1/events/race-1"), { params: Promise.resolve({ slug: "race-1" }) })).status).toBe(401);
    expect((await getV1Series(req("https://letsrace.cz/api/v1/series"))).status).toBe(401);
    expect((await getV1SeriesBySlug(req("https://letsrace.cz/api/v1/series/cup-1"), { params: Promise.resolve({ slug: "cup-1" }) })).status).toBe(401);

    const eventsRes = await getV1Events(req("https://letsrace.cz/api/v1/events?country=CZ", { "x-api-key": "paid-123" }));
    expect(eventsRes.status).toBe(200);
    expect(eventsRes.headers.get("cache-control")).toBe("private, no-store");
    expect(eventsRes.headers.get("cdn-cache-control")).toBe("no-store");

    const eventRes = await getV1EventBySlug(
      req("https://letsrace.cz/api/v1/events/race-1", { authorization: "Bearer paid-123" }),
      { params: Promise.resolve({ slug: "race-1" }) },
    );
    expect(eventRes.status).toBe(200);
    expect(eventRes.headers.get("cdn-cache-control")).toBe("no-store");

    const seriesRes = await getV1Series(req("https://letsrace.cz/api/v1/series", { "x-api-key": "paid-123" }));
    expect(seriesRes.status).toBe(200);
    expect(seriesRes.headers.get("cdn-cache-control")).toBe("no-store");

    const seriesSlugRes = await getV1SeriesBySlug(
      req("https://letsrace.cz/api/v1/series/cup-1", { "x-api-key": "paid-123" }),
      { params: Promise.resolve({ slug: "cup-1" }) },
    );
    expect(seriesSlugRes.status).toBe(200);
    expect(seriesSlugRes.headers.get("cdn-cache-control")).toBe("no-store");
  });

  it("blocks external unauthenticated calls on /api/events* and /api/series* while allowing same-origin", async () => {
    expect((await getEvents(req("https://letsrace.cz/api/events"))).status).toBe(401);
    expect((await getEventBySlug(req("https://letsrace.cz/api/events/race-1"), { params: Promise.resolve({ slug: "race-1" }) })).status).toBe(401);
    expect((await getSeries(req("https://letsrace.cz/api/series"))).status).toBe(401);
    expect((await getSeriesBySlugRoute(req("https://letsrace.cz/api/series/cup-1"), { params: Promise.resolve({ slug: "cup-1" }) })).status).toBe(401);

    const siteHeaders = { "sec-fetch-site": "same-origin" };
    const ev = await getEvents(req("https://letsrace.cz/api/events?catalogue=1", siteHeaders));
    expect(ev.status).toBe(200);
    expect(ev.headers.get("cdn-cache-control")).toBe("no-store");
    expect((await getEventBySlug(req("https://letsrace.cz/api/events/race-1", siteHeaders), { params: Promise.resolve({ slug: "race-1" }) })).status).toBe(200);
    expect((await getSeries(req("https://letsrace.cz/api/series", siteHeaders))).status).toBe(200);
    expect((await getSeriesBySlugRoute(req("https://letsrace.cz/api/series/cup-1", siteHeaders), { params: Promise.resolve({ slug: "cup-1" }) })).status).toBe(200);
  });
});

describe("OpenAPI and auth.md", () => {
  it("documents /api/v1/* endpoints and API key authentication", async () => {
    const spec = (await getOpenApi().json()) as {
      paths: Record<string, unknown>;
      components: { securitySchemes: Record<string, unknown> };
      security: unknown[];
    };
    expect(Object.keys(spec.paths)).toEqual(
      expect.arrayContaining([
        "/api/v1/events",
        "/api/v1/events/{slug}",
        "/api/v1/series",
        "/api/v1/series/{slug}",
        "/api/races.ics",
        "/api/places",
      ]),
    );
    expect(spec.components.securitySchemes).toHaveProperty("ApiKeyHeader");
    expect(spec.components.securitySchemes).toHaveProperty("BearerAuth");
    expect(spec.security.length).toBeGreaterThan(0);

    const authMd = await getAuthMd().text();
    expect(authMd).toContain("/api/v1/events");
    expect(authMd).toContain("X-API-Key");
    expect(authMd).toContain("Authorization: Bearer");
    expect(authMd).toContain("info@letsrace.cz");
  });
});
