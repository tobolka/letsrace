import { describe, expect, it, vi } from "vitest";
import {
  extractSiteMedia,
  extractSiteMediaCandidates,
  fallbackFaviconUrl,
  fetchPageMedia,
  isDisallowedSiteUrl,
  isPlaceholderMediaUrl,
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

  it("rejects http:// URLs, control whitespace, and overly long URLs", () => {
    const html = `
      <meta property="og:image:secure_url" content="http://insecure.cz/og.jpg" />
      <meta property="og:image" content="https://race.cz/has\ttab.jpg" />
      <meta property="twitter:image" content="https://race.cz/has\nnewline.jpg" />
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

  it("encodes regular spaces in raw URLs as %20", () => {
    const html = `
      <meta property="og:image" content="k clanku/449.jpg" />
      <img class="hero" src="/PKK HK 2027 UVODKA.png" width="1200" height="630" />
    `;
    expect(extractSiteMediaCandidates(html, "https://ppkbike.cz/").ogImageUrls).toEqual([
      "https://ppkbike.cz/k%20clanku/449.jpg",
      "https://ppkbike.cz/PKK%20HK%202027%20UVODKA.png",
    ]);
  });

  it("rejects loopback/local hosts and unwraps Next.js /_next/image proxy URLs", async () => {
    const localUrls = [
      "https://localhost:3000/images/news-placeholder.png",
      "https://127.0.0.1:8080/hero.jpg",
      "https://[::1]:3000/hero.jpg",
      "https://0.0.0.0/hero.jpg",
    ];
    for (const url of localUrls) {
      expect(isPlaceholderMediaUrl(url)).toBe(true);
      expect(
        extractSiteMedia(`<meta property="og:image" content="${url}" />`, "https://race.cz/")
          .ogImageUrl,
      ).toBeNull();
      const fetcher = vi.fn();
      await expect(verifyImageUrl(url, { fetcher: fetcher as never })).resolves.toBe(false);
      expect(fetcher).not.toHaveBeenCalled();
    }

    const nextHtml = `
      <meta property="og:image" content="/_next/image?url=http%3A%2F%2Flocalhost%3A3000%2Fnews.png&w=1200&q=75" />
      <img class="hero" src="/_next/image?url=%2Fimages%2Fmtb-hero.jpg&w=1920&q=75" />
      <img class="slide" src="/_next/image?url=https%3A%2F%2Fcdn.race.cz%2Fslide.avif&w=1600&q=80" />
    `;
    expect(extractSiteMediaCandidates(nextHtml, "https://race.cz/").ogImageUrls).toEqual([
      "https://race.cz/images/mtb-hero.jpg",
      "https://cdn.race.cz/slide.avif",
    ]);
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

describe("og:image and hero filtering", () => {
  it("excludes .svg, .ico, placeholder, default, and tiny WP suffixes from ogImageUrls and routes og logos to iconUrls", () => {
    const html = `
      <meta property="og:image:secure_url" content="https://race.cz/assets/placeholder-og.jpg" />
      <meta property="og:image" content="https://race.cz/assets/default-share.png" />
      <meta property="og:image" content="https://race.cz/assets/junior-race-1-215x215.jpg" />
      <meta name="twitter:image" content="https://race.cz/assets/logoMtbCupNew.svg" />
      <meta property="twitter:image" content="https://race.cz/assets/favicon.ico" />
      <meta property="og:image" content="https://race.cz/assets/site-logo.png" />
      <meta property="og:image" content="https://race.cz/assets/footerLogo.png" />
      <link rel="shortcut icon" href="/favicon.ico" />
      <img class="hero" src="/images/mtbCupHero.webp" width="1600" height="700" />
    `;
    const candidates = extractSiteMediaCandidates(html, "https://race.cz/");
    expect(candidates.ogImageUrls).toEqual([
      "https://race.cz/images/mtbCupHero.webp",
    ]);
    expect(candidates.iconUrls).toEqual([
      "https://race.cz/assets/logoMtbCupNew.svg",
      "https://race.cz/assets/site-logo.png",
      "https://race.cz/assets/footerLogo.png",
      "https://race.cz/favicon.ico",
    ]);
  });

  it("extracts .avif heroes, srcset/data-srcset largest HTTPS candidate, and large /thumb/ rotators", () => {
    const html = `
      <img src="http://spac-os.cz/banner-insecure.jpg"
           srcset="http://spac-os.cz/banner-2000.jpg 2000w, https://spac-os.cz/banner-300.jpg 300w, https://spac-os.cz/banner-1200.jpg 1200w" />
      <img src="/placeholder.gif" data-srcset="https://polandbike.pl/hero-800.avif 800w, https://polandbike.pl/hero-1600.avif 1600w" class="hero" />
      <img src="/thumb/images/rotator/rotator_01.jpg?w=2500&h=564" class="slider" />
      <img src="/thumb/images/rotator/small_02.jpg?w=300&h=150" class="slider" />
      <img src="/wp-content/uploads/thumb-150x150.jpg" class="hero" />
    `;
    const candidates = extractSiteMediaCandidates(html, "https://spac-os.cz/");
    expect(candidates.ogImageUrls).toEqual([
      "https://spac-os.cz/thumb/images/rotator/rotator_01.jpg?w=2500&h=564",
      "https://spac-os.cz/banner-1200.jpg",
      "https://polandbike.pl/hero-1600.avif",
    ]);
  });
});

describe("brand logo and icon extraction", () => {
  it("extracts msapplication-TileImage as tier 1 (size 144 default)", () => {
    const html = `
      <meta name="msapplication-TileImage" content="/mstile-144x144.png" />
      <link rel="apple-touch-icon" sizes="120x120" href="/apple-120.png" />
      <link rel="icon" type="image/svg+xml" href="/icon.svg" />
    `;
    expect(extractSiteMediaCandidates(html, "https://race.cz/").iconUrls).toEqual([
      "https://race.cz/mstile-144x144.png",
      "https://race.cz/apple-120.png",
      "https://race.cz/icon.svg",
    ]);

    const htmlWithLargerApple = `
      <meta name="msapplication-TileImage" content="/mstile-144x144.png" />
      <link rel="apple-touch-icon" sizes="180x180" href="/apple-180.png" />
    `;
    expect(extractSiteMediaCandidates(htmlWithLargerApple, "https://race.cz/").iconUrls).toEqual([
      "https://race.cz/apple-180.png",
      "https://race.cz/mstile-144x144.png",
    ]);
  });

  it("extracts JSON-LD logos and header/nav/logo container brand logos while excluding sponsors", () => {
    const html = `
      <head>
        <link rel="shortcut icon" href="/favicon.ico" />
        <link rel="icon" sizes="32x32" href="/icon-32.png" />
        <link rel="icon" sizes="192x192" href="/icon-192.png" />
        <script type="application/ld+json">
          {
            "@context": "https://schema.org",
            "@graph": [
              { "@type": "SportsOrganization", "logo": { "@type": "ImageObject", "url": "/org-logo.png" } },
              { "@type": "WebSite", "publisher": { "name": "Cup", "logo": "/publisher-logo.svg" } }
            ]
          }
        </script>
      </head>
      <body>
        <header>
          <div class="sponsors"><img src="/sponsor-logo.png" /></div>
          <nav><a class="logo" href="/"><img src="/logoMtbCupNew.svg" alt="Detsky MTB Cup" /></a></nav>
          <div class="site-logo" style="background-image: url('/bg-logo.webp')"></div>
          <img class="hero" src="/mtbCupHero.webp" />
        </header>
      </body>
    `;
    const result = extractSiteMediaCandidates(html, "https://detskymtbcup.cz/");
    expect(result.ogImageUrls).toEqual(["https://detskymtbcup.cz/mtbCupHero.webp"]);
    expect(result.iconUrls).toEqual([
      "https://detskymtbcup.cz/icon-192.png",
      "https://detskymtbcup.cz/publisher-logo.svg",
      "https://detskymtbcup.cz/logoMtbCupNew.svg",
      "https://detskymtbcup.cz/org-logo.png",
      "https://detskymtbcup.cz/bg-logo.webp",
      "https://detskymtbcup.cz/icon-32.png",
      "https://detskymtbcup.cz/favicon.ico",
    ]);
    expect(result.iconUrls).not.toContain("https://detskymtbcup.cz/sponsor-logo.png");
  });
});

describe("fetchPageMedia subpage to root fallback", () => {
  it("fetches / once when a subpage is missing ogImageUrl or iconUrl, filling only missing fields", async () => {
    const subpageHtml = `
      <html><head>
        <link rel="apple-touch-icon" href="/sub-apple.png" />
      </head></html>
    `;
    const rootHtml = `
      <html><head>
        <meta property="og:image" content="/root-hero.jpg" />
        <link rel="apple-touch-icon" href="/root-apple.png" />
      </head></html>
    `;

    const requestedUrls: string[] = [];
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      requestedUrls.push(`${init?.method ?? "GET"} ${url}`);
      if (url === "https://spac-os.cz/sezona-2026/" && !init?.method) {
        return new Response(subpageHtml, { status: 200, headers: { "content-type": "text/html" } });
      }
      if (url === "https://spac-os.cz/" && !init?.method) {
        return new Response(rootHtml, { status: 200, headers: { "content-type": "text/html" } });
      }
      if (init?.method === "HEAD") {
        return new Response(null, {
          status: 200,
          headers: { "content-type": "image/png", "content-length": "5000" },
        });
      }
      return new Response(null, { status: 404 });
    });

    const result = await fetchPageMedia("https://spac-os.cz/sezona-2026/", true, true, {
      fetcher: fetcher as never,
    });
    expect(result).toEqual({
      status: "ok",
      ogImageUrl: "https://spac-os.cz/root-hero.jpg",
      iconUrl: "https://spac-os.cz/sub-apple.png",
    });
    expect(requestedUrls.filter((r) => r.startsWith("GET https://spac-os.cz/"))).toEqual([
      "GET https://spac-os.cz/sezona-2026/",
      "GET https://spac-os.cz/",
    ]);
  });

  it("does not fetch / when subpage already satisfies requested fields or when already at /", async () => {
    const subpageHtml = `
      <html><head>
        <meta property="og:image" content="/hero.jpg" />
        <link rel="icon" type="image/svg+xml" href="/logo.svg" />
      </head></html>
    `;
    const pageGets: string[] = [];
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      if (!init?.method) pageGets.push(url);
      if (!init?.method) {
        return new Response(subpageHtml, { status: 200, headers: { "content-type": "text/html" } });
      }
      return new Response(null, {
        status: 200,
        headers: { "content-type": "image/jpeg", "content-length": "5000" },
      });
    });

    const res = await fetchPageMedia("https://amaterskaliga.cz/zavody/2026", true, true, {
      fetcher: fetcher as never,
    });
    expect(res).toEqual({
      status: "ok",
      ogImageUrl: "https://amaterskaliga.cz/hero.jpg",
      iconUrl: "https://amaterskaliga.cz/logo.svg",
    });
    expect(pageGets).toEqual(["https://amaterskaliga.cz/zavody/2026"]);
  });

  it("checks / for icon before falling back to /favicon.ico", async () => {
    const emptySubpage = `<html><head></head><body>No media</body></html>`;
    const rootWithLogo = `<html><head><link rel="icon" type="image/svg+xml" href="/brand.svg" /></head></html>`;

    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "https://cyklistikaszc.sk/sk/calendar" && !init?.method) {
        return new Response(emptySubpage, { status: 200, headers: { "content-type": "text/html" } });
      }
      if (url === "https://cyklistikaszc.sk/" && !init?.method) {
        return new Response(rootWithLogo, { status: 200, headers: { "content-type": "text/html" } });
      }
      if (init?.method === "HEAD") {
        return new Response(null, {
          status: 200,
          headers: { "content-type": "image/svg+xml", "content-length": "2500" },
        });
      }
      return new Response(null, { status: 404 });
    });

    const res = await fetchPageMedia("https://cyklistikaszc.sk/sk/calendar", true, true, {
      fetcher: fetcher as never,
    });
    expect(res).toEqual({
      status: "ok",
      ogImageUrl: null,
      iconUrl: "https://cyklistikaszc.sk/brand.svg",
    });
  });
});
