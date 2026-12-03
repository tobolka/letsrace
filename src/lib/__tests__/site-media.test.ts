import { describe, expect, it, vi } from "vitest";
import {
  extractSiteMedia,
  extractSiteMediaCandidates,
  fallbackFaviconUrl,
  isDisallowedSiteUrl,
  verifyImageUrl,
} from "@/lib/catalog/site-media";

describe("extractSiteMedia", () => {
  it("extracts og:image and resolves relative URLs against pageUrl", () => {
    const html = `
      <html>
        <head>
          <meta property="og:image" content="/assets/hero-race.jpg" />
        </head>
      </html>
    `;
    expect(extractSiteMedia(html, "https://mtbrace.cz/2027/")).toEqual({
      ogImageUrl: "https://mtbrace.cz/assets/hero-race.jpg",
      iconUrl: null,
    });
  });

  it("prefers og:image:secure_url over og:image and twitter:image", () => {
    const html = `
      <html>
        <head>
          <meta name="twitter:image" content="https://mtbrace.cz/twitter.jpg" />
          <meta property="og:image" content="https://mtbrace.cz/og.jpg" />
          <meta property="og:image:secure_url" content="https://cdn.mtbrace.cz/og-secure.jpg" />
        </head>
      </html>
    `;
    expect(extractSiteMedia(html, "https://mtbrace.cz/")).toEqual({
      ogImageUrl: "https://cdn.mtbrace.cz/og-secure.jpg",
      iconUrl: null,
    });
  });

  it("falls back to twitter:image (name or property) when og:image is absent", () => {
    const withName = `<meta name="twitter:image" content="https://race.de/tw-name.png">`;
    expect(extractSiteMedia(withName, "https://race.de/").ogImageUrl).toBe(
      "https://race.de/tw-name.png",
    );

    const withProperty = `<meta property="twitter:image" content="/tw-prop.webp">`;
    expect(extractSiteMedia(withProperty, "https://race.de/sub/").ogImageUrl).toBe(
      "https://race.de/tw-prop.webp",
    );
  });

  it("rejects http:// URLs, whitespace, and overly long URLs", () => {
    const html = `
      <meta property="og:image:secure_url" content="http://insecure.cz/og.jpg" />
      <meta property="og:image" content="https://race.cz/has space.jpg" />
      <meta name="twitter:image" content="https://race.cz/${"a".repeat(2050)}.jpg" />
      <link rel="icon" href="http://insecure.cz/favicon.ico" />
      <link rel="apple-touch-icon" href="/valid-icon.png" />
    `;
    expect(extractSiteMedia(html, "https://race.cz/")).toEqual({
      ogImageUrl: null,
      iconUrl: "https://race.cz/valid-icon.png",
    });

    // Relative URL on an http:// page resolves to http:// and must also be rejected.
    expect(
      extractSiteMedia(`<meta property="og:image" content="/og.jpg" />`, "http://race.cz/"),
    ).toEqual({ ogImageUrl: null, iconUrl: null });
  });

  it("prioritizes apple-touch-icon (largest size first) over SVG, PNG, and favicon.ico", () => {
    const html = `
      <link rel="shortcut icon" href="/favicon.ico" />
      <link rel="icon" type="image/png" sizes="192x192" href="/icon-192.png" />
      <link rel="icon" type="image/svg+xml" href="/logo.svg" />
      <link rel="apple-touch-icon" sizes="120x120" href="/apple-120.png" />
      <link rel="apple-touch-icon" sizes="180x180" href="/apple-180.png" />
    `;
    const candidates = extractSiteMediaCandidates(html, "https://race.cz/");
    expect(candidates.iconUrls).toEqual([
      "https://race.cz/apple-180.png",
      "https://race.cz/apple-120.png",
      "https://race.cz/logo.svg",
      "https://race.cz/icon-192.png",
      "https://race.cz/favicon.ico",
    ]);
    expect(extractSiteMedia(html, "https://race.cz/").iconUrl).toBe(
      "https://race.cz/apple-180.png",
    );
  });

  it("prioritizes SVG icon over PNG and favicon.ico when no apple-touch-icon exists", () => {
    const html = `
      <link rel="shortcut icon" href="/favicon.ico" />
      <link rel="icon" sizes="32x32" href="/icon-32.png" />
      <link rel="icon" sizes="192x192" href="/icon-192.png" />
      <link rel="icon" href="/brand.svg" />
    `;
    expect(extractSiteMediaCandidates(html, "https://race.cz/").iconUrls).toEqual([
      "https://race.cz/brand.svg",
      "https://race.cz/icon-192.png",
      "https://race.cz/icon-32.png",
      "https://race.cz/favicon.ico",
    ]);
  });

  it("filters placeholder, tracker, CMS blank, and data: URLs", () => {
    const placeholders = [
      "data:image/png;base64,iVBORw0KGgo=",
      "https://www.gravatar.com/avatar/000000",
      "https://s.w.org/images/core/emoji/14.0.0/72x72/1f6b4.png",
      "https://wordpress.com/i/blank.jpg",
      "https://static.wixstatic.com/media/default.png",
      "https://www.facebook.com/images/fb_icon_325x325.png",
      "https://race.cz/assets/1x1.gif",
      "https://race.cz/assets/pixel.png",
      "https://race.cz/assets/spacer.gif",
      "https://race.cz/assets/blank.gif",
    ];
    for (const url of placeholders) {
      const html = `
        <meta property="og:image" content="${url}" />
        <link rel="icon" href="${url}" />
      `;
      expect(extractSiteMedia(html, "https://race.cz/")).toEqual({
        ogImageUrl: null,
        iconUrl: null,
      });
    }

    // Legitimate paths containing /images/ on the race's own domain must not be filtered.
    const valid = `<meta property="og:image" content="https://race.cz/images/poster-2027.jpg" />`;
    expect(extractSiteMedia(valid, "https://race.cz/").ogImageUrl).toBe(
      "https://race.cz/images/poster-2027.jpg",
    );
  });

  it("returns nulls for empty HTML", () => {
    expect(extractSiteMedia("", "https://race.cz/")).toEqual({
      ogImageUrl: null,
      iconUrl: null,
    });
    expect(extractSiteMedia("   \n\t ", "https://race.cz/")).toEqual({
      ogImageUrl: null,
      iconUrl: null,
    });
  });

  it("computes /favicon.ico fallback only for HTTPS URLs", () => {
    expect(fallbackFaviconUrl("https://race.cz/2027/propozice")).toBe(
      "https://race.cz/favicon.ico",
    );
    expect(fallbackFaviconUrl("http://race.cz/")).toBeNull();
  });
});

describe("isDisallowedSiteUrl", () => {
  it("blocks aggregators, facebook, and instagram", () => {
    expect(isDisallowedSiteUrl("https://www.facebook.com/myrace")).toBe(true);
    expect(isDisallowedSiteUrl("https://instagram.com/myrace")).toBe(true);
    expect(isDisallowedSiteUrl("https://maraton.cz/race/123")).toBe(true);
    expect(isDisallowedSiteUrl("https://myrace.cz/")).toBe(false);
  });
});

describe("verifyImageUrl", () => {
  it("accepts a valid HEAD response with image/* content-type and reasonable size", async () => {
    const fetcher = vi.fn(async () =>
      new Response(null, {
        status: 200,
        headers: { "content-type": "image/jpeg; charset=utf-8", "content-length": "42000" },
      }),
    );

    await expect(
      verifyImageUrl("https://race.cz/og.jpg", { fetcher: fetcher as never }),
    ).resolves.toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledWith(
      "https://race.cz/og.jpg",
      expect.objectContaining({ method: "HEAD" }),
    );
  });

  it("falls back to ranged GET when HEAD returns 405, 403, or 501", async () => {
    for (const status of [405, 403, 501]) {
      const fetcher = vi
        .fn()
        .mockResolvedValueOnce(new Response(null, { status }))
        .mockResolvedValueOnce(
          new Response(new Uint8Array(1024), {
            status: 206,
            headers: {
              "content-type": "image/png",
              "content-length": "1024",
              "content-range": "bytes 0-1023/25000",
            },
          }),
        );

      await expect(
        verifyImageUrl("https://race.cz/icon.png", { fetcher: fetcher as never }),
      ).resolves.toBe(true);
      expect(fetcher).toHaveBeenCalledTimes(2);
      expect(fetcher.mock.calls[1]?.[1]).toMatchObject({
        method: "GET",
        headers: { Range: "bytes=0-1023" },
      });
    }
  });

  it("rejects non-image content-type, tiny pixels, oversized files, and disallowed hosts", async () => {
    const htmlFetcher = vi.fn(async () =>
      new Response(null, { status: 200, headers: { "content-type": "text/html" } }),
    );
    await expect(
      verifyImageUrl("https://race.cz/not-an-image", { fetcher: htmlFetcher as never }),
    ).resolves.toBe(false);

    const tinyFetcher = vi.fn(async () =>
      new Response(null, {
        status: 200,
        headers: { "content-type": "image/gif", "content-length": "43" },
      }),
    );
    await expect(
      verifyImageUrl("https://race.cz/tiny.gif", { fetcher: tinyFetcher as never }),
    ).resolves.toBe(false);

    const hugeFetcher = vi.fn(async () =>
      new Response(null, {
        status: 200,
        headers: { "content-type": "image/png", "content-length": "9500000" },
      }),
    );
    await expect(
      verifyImageUrl("https://race.cz/huge.png", { fetcher: hugeFetcher as never }),
    ).resolves.toBe(false);

    const icoOctetFetcher = vi.fn(async () =>
      new Response(null, {
        status: 200,
        headers: { "content-type": "application/octet-stream", "content-length": "1150" },
      }),
    );
    await expect(
      verifyImageUrl("https://race.cz/favicon.ico", { fetcher: icoOctetFetcher as never }),
    ).resolves.toBe(true);
    await expect(
      verifyImageUrl("https://race.cz/image.png", { fetcher: icoOctetFetcher as never }),
    ).resolves.toBe(false);

    const blockedFetcher = vi.fn();
    await expect(
      verifyImageUrl("https://www.facebook.com/og.jpg", { fetcher: blockedFetcher as never }),
    ).resolves.toBe(false);
    await expect(
      verifyImageUrl("https://maraton.cz/og.jpg", { fetcher: blockedFetcher as never }),
    ).resolves.toBe(false);
    expect(blockedFetcher).not.toHaveBeenCalled();
  });
});
