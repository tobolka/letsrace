import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WORDMARK_SVG } from "@/lib/og/wordmark-svg";
import { DEFAULT_OG_IMAGE_PATH, localeOgImagePath } from "@/lib/seo";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("OG image paths", () => {
  it("point directly to static /og/ assets and fall back to defaultLocale for unknown locales", () => {
    expect(DEFAULT_OG_IMAGE_PATH).toBe("/og/home-en.jpg?v=2");
    for (const locale of ["en", "cs", "pl", "sk", "de"]) {
      expect(localeOgImagePath(locale)).toBe(`/og/home-${locale}.jpg?v=2`);
    }
    expect(localeOgImagePath("fr")).toBe("/og/home-cs.jpg?v=2");
    expect(localeOgImagePath("../etc")).toBe("/og/home-cs.jpg?v=2");
  });
});

describe("race OG image wordmark", () => {
  it("matches public/brand/lets-race.svg exactly without runtime fs reads", () => {
    const diskSvg = readFileSync(join(process.cwd(), "public/brand/lets-race.svg"), "utf8");
    expect(WORDMARK_SVG).toBe(diskSvg);
    const source = readFileSync(join(process.cwd(), "src/lib/og/race-opengraph-image.tsx"), "utf8");
    expect(source).not.toMatch(/node:fs|node:path|readFileSync/);
  });

  it("renders a PNG card when imported without fs access", async () => {
    vi.doMock("@/lib/events", () => ({
      getPublicEventBySlug: vi.fn().mockResolvedValue({
        name: "Test Race 2027",
        startDate: "2027-05-10",
        location: { municipality: "Jihlava", name: "Jihlava", countryCode: "CZ" },
      }),
    }));
    const { renderRaceOgImage } = await import("@/lib/og/race-opengraph-image");
    const response = await renderRaceOgImage("cs", "test-race-2027");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("image/png");
  });
});

describe("home OG image handler", () => {
  it("serves the static JPEG bytes from disk in Node", async () => {
    const { default: HomeOpenGraphImage } = await import("@/lib/og/home-opengraph-image");
    const response = await HomeOpenGraphImage({ params: Promise.resolve({ locale: "en" }) });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/jpeg");
    const body = Buffer.from(await response.arrayBuffer());
    const expected = readFileSync(join(process.cwd(), "public/og/home-en.jpg"));
    expect(body.equals(expected)).toBe(true);
  });

  it("serves from Cloudflare ASSETS when running in Cloudflare-Workers", async () => {
    const fakeBytes = new Uint8Array([1, 2, 3, 4]);
    const assetFetch = vi.fn().mockResolvedValue(new Response(fakeBytes, { status: 200 }));
    vi.stubGlobal("navigator", { userAgent: "Cloudflare-Workers" });
    vi.doMock("@opennextjs/cloudflare", () => ({
      getCloudflareContext: vi.fn().mockResolvedValue({ env: { ASSETS: { fetch: assetFetch } } }),
    }));

    const { default: HomeOpenGraphImage } = await import("@/lib/og/home-opengraph-image");
    const response = await HomeOpenGraphImage({ params: Promise.resolve({ locale: "sk" }) });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/jpeg");
    expect(assetFetch).toHaveBeenCalledTimes(1);
    const req = assetFetch.mock.calls[0]?.[0] as Request;
    expect(new URL(req.url).pathname).toBe("/og/home-sk.jpg");
    expect(Buffer.from(await response.arrayBuffer())).toEqual(Buffer.from(fakeBytes));
  });

  it("redirects instead of throwing ENOENT when neither disk nor ASSETS can serve the file", async () => {
    vi.stubGlobal("navigator", { userAgent: "Cloudflare-Workers" });
    vi.doMock("@opennextjs/cloudflare", () => ({
      getCloudflareContext: vi.fn().mockRejectedValue(new Error("no cf context")),
    }));

    const { default: HomeOpenGraphImage } = await import("@/lib/og/home-opengraph-image");
    const response = await HomeOpenGraphImage({ params: Promise.resolve({ locale: "de" }) });
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("https://letsrace.cz/og/home-de.jpg?v=2");
  });
});
