import { describe, expect, it } from "vitest";
import { cacheable, cacheKey, edgeSeconds } from "@/lib/cloudflare-edge-cache";

describe("cloudflare edge cache guard", () => {
  it("never caches Next.js RSC or router prefetch requests", () => {
    const url = "https://letsrace.cz/cs/zavod/peklo-severu-road-n-2-2027";
    expect(cacheable(new Request(url, { headers: { rsc: "1" } }))).toBe(false);
    expect(cacheable(new Request(url, { headers: { "next-router-prefetch": "1" } }))).toBe(false);
    expect(cacheable(new Request(url, { headers: { "next-router-segment-prefetch": "/_tree" } }))).toBe(false);
    expect(cacheable(new Request(url, { headers: { "next-router-state-tree": "%5B%22%22%5D" } }))).toBe(false);
    expect(cacheable(new Request(url, { headers: { "x-middleware-prefetch": "1" } }))).toBe(false);
    expect(cacheable(new Request(url, { headers: { accept: "text/x-component" } }))).toBe(false);
    expect(cacheable(new Request(`${url}?_rsc=abc123`))).toBe(false);
  });

  it("caches normal HTML GET requests for public race pages", () => {
    const req = new Request("https://letsrace.cz/cs/zavod/peklo-severu-road-n-2-2027", {
      headers: { accept: "text/html,application/xhtml+xml" },
    });
    expect(cacheable(req)).toBe(true);
    expect(cacheKey(req, "v1").url).toBe("https://edge-cache.invalid/v1/cs/zavod/peklo-severu-road-n-2-2027");
  });

  it("keeps gated /api/events, /api/series, /api/v1/*, and keyed requests out of public edge cache while caching public feeds", () => {
    expect(cacheable(new Request("https://letsrace.cz/api/events?country=CZ", { headers: { accept: "application/json" } }))).toBe(false);
    expect(cacheable(new Request("https://letsrace.cz/api/series/cup", { headers: { accept: "application/json" } }))).toBe(false);
    expect(cacheable(new Request("https://letsrace.cz/api/v1/events?country=CZ", { headers: { accept: "application/json" } }))).toBe(false);
    expect(cacheable(new Request("https://letsrace.cz/api/places?q=Praha", { headers: { "x-api-key": "k" } }))).toBe(false);
    expect(cacheable(new Request("https://letsrace.cz/api/races.ics?lang=cs"))).toBe(true);
    expect(cacheable(new Request("https://letsrace.cz/api/places?q=Praha", { headers: { accept: "application/json" } }))).toBe(true);
    expect(cacheable(new Request("https://letsrace.cz/.well-known/ai-catalog.json", { headers: { accept: "application/json" } }))).toBe(true);
    expect(cacheable(new Request("https://letsrace.cz/openapi.json", { headers: { accept: "application/json" } }))).toBe(true);

    expect(cacheable(new Request("https://letsrace.cz/cs", { headers: { accept: "text/markdown" } }))).toBe(false);
    expect(cacheable(new Request("https://letsrace.cz/cs/zavod/race-1", { headers: { accept: "application/json" } }))).toBe(false);
    expect(cacheable(new Request("https://letsrace.cz/en", { headers: { accept: "text/plain" } }))).toBe(false);
    expect(cacheable(new Request("https://letsrace.cz/cs", { headers: { accept: "text/html, text/markdown" } }))).toBe(true);
  });

  it("strips query params on localized race, list, schedule, and non-deep-link locale home routes", () => {
    for (const path of [
      "/en/race/cup-2027?utm_source=x&foo=bar",
      "/cs/zavod/cup-2027?foo=bar",
      "/sk/pretek/cup-2027?foo=bar",
      "/pl/wyscig/cup-2027?foo=bar",
      "/de/rennen/cup-2027?foo=bar",
      "/en/list?country=CZ&dateFrom=2027-01-01",
      "/cs/seznam?disciplines=mtb&q=praha",
      "/sk/zoznam?west=14",
      "/de/liste?levels=amateur",
      "/pl/lista?country=PL",
      "/en/calendar?country=CZ",
      "/cs/kalendar?dateFrom=2027-05-01",
      "/sk/kalendar?country=SK",
      "/de/kalender?disciplines=road",
      "/pl/kalendarz?country=PL",
      "/en/schedule?country=CZ",
      "/cs?country=CZ&dateFrom=2027-01-01",
      "/en/?west=12&east=18",
    ]) {
      const cleanPath = path.split("?")[0];
      expect(cacheKey(new Request(`https://letsrace.cz${path}`), "v1").url).toBe(`https://edge-cache.invalid/v1${cleanPath}`);
    }

    // Locale home deep link (?e=...) must retain its query params (minus tracking).
    expect(cacheKey(new Request("https://letsrace.cz/cs?e=race-1&dateFrom=2027-05-01&utm_source=ig"), "v1").url)
      .toBe("https://edge-cache.invalid/v1/cs?dateFrom=2027-05-01&e=race-1");

    // Paginated country hubs in SK/PL must preserve ?page=N.
    expect(cacheKey(new Request("https://letsrace.cz/sk/preteky/sk?page=2&fbclid=abc"), "v1").url)
      .toBe("https://edge-cache.invalid/v1/sk/preteky/sk?page=2");
    expect(cacheKey(new Request("https://letsrace.cz/pl/wyscigi/pl?page=3"), "v1").url)
      .toBe("https://edge-cache.invalid/v1/pl/wyscigi/pl?page=3");
  });

  it("refuses to store text/x-component responses even when CDN-Cache-Control is public", () => {
    const rscRes = new Response('5:[["children",{"s":"__PAGE__"}]]', {
      status: 200,
      headers: {
        "content-type": "text/x-component",
        "cdn-cache-control": "public, s-maxage=1800",
      },
    });
    expect(edgeSeconds(rscRes)).toBe(0);

    const htmlRes = new Response("<!doctype html>", {
      status: 200,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cdn-cache-control": "public, s-maxage=3600",
      },
    });
    expect(edgeSeconds(htmlRes)).toBe(1800);

    const prefetchShell = new Response("{}", {
      status: 200,
      headers: {
        "x-middleware-skip": "1",
        "cdn-cache-control": "public, s-maxage=900",
      },
    });
    expect(edgeSeconds(prefetchShell)).toBe(0);

    const typeless200 = new Response(new Uint8Array([123, 125]), {
      status: 200,
      headers: {
        "cdn-cache-control": "public, s-maxage=900",
      },
    });
    expect(edgeSeconds(typeless200)).toBe(0);
  });

  it("caches 308 and 404 responses with public CDN-Cache-Control and caps 404 TTL at 300s", () => {
    const redirect308 = new Response(null, {
      status: 308,
      headers: {
        location: "https://letsrace.cz/cs/zavod/cup-2027",
        "cdn-cache-control": "public, s-maxage=604800",
      },
    });
    expect(edgeSeconds(redirect308)).toBe(1800);

    const redirect307 = new Response(null, {
      status: 307,
      headers: {
        location: "https://letsrace.cz/cs",
        "cdn-cache-control": "public, s-maxage=604800",
      },
    });
    expect(edgeSeconds(redirect307)).toBe(0);

    const notFoundHigh = new Response("Not found", {
      status: 404,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cdn-cache-control": "public, s-maxage=604800",
      },
    });
    expect(edgeSeconds(notFoundHigh)).toBe(300);

    const notFoundLow = new Response("Not found", {
      status: 404,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cdn-cache-control": "public, s-maxage=60",
      },
    });
    expect(edgeSeconds(notFoundLow)).toBe(60);

    const notFoundWithCookie = new Response("Not found", {
      status: 404,
      headers: {
        "set-cookie": "a=b",
        "cdn-cache-control": "public, s-maxage=600",
      },
    });
    expect(edgeSeconds(notFoundWithCookie)).toBe(0);
  });

  it("never caches auth or account routes at the edge", () => {
    for (const path of [
      "/cs/auth/reset-password",
      "/en/auth/reset-password",
      "/auth/callback",
      "/cs/ucet",
      "/en/account",
      "/de/konto",
    ]) {
      expect(cacheable(new Request(`https://letsrace.cz${path}`))).toBe(false);
    }
  });

  it("keeps /embed/races cacheable across arbitrary headers and strips unknown query params", () => {
    const withJunkHeaders = new Request("https://letsrace.cz/embed/races?country=CZ&campaign=foo&rand=999", {
      headers: {
        authorization: "Bearer bogus",
        "x-api-key": "bogus",
        accept: "application/json",
      },
    });
    expect(cacheable(withJunkHeaders)).toBe(true);
    expect(cacheKey(withJunkHeaders, "v1").url).toBe("https://edge-cache.invalid/v1/embed/races?country=CZ");
    expect(cacheable(new Request("https://letsrace.cz/embed/races", { headers: { rsc: "1" } }))).toBe(false);
  });
});
