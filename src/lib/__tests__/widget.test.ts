import { describe, expect, it } from "vitest";
import {
  buildEmbedQuery,
  buildEmbedSnippet,
  buildOrganizerBadgeHtml,
  normalizeOrganizerBadgeUrl,
  parseEmbedParams,
  widgetHubUrl,
} from "@/lib/widget";

describe("widget helpers", () => {
  it("parses and clamps embed params with safe defaults", () => {
    expect(parseEmbedParams({})).toEqual({
      lang: "cs",
      country: undefined,
      discipline: undefined,
      kids: false,
      limit: 8,
      theme: "light",
    });

    expect(
      parseEmbedParams({
        lang: "en",
        country: "cz",
        discipline: "MTB",
        kids: "1",
        limit: "99",
        theme: "dark",
      }),
    ).toEqual({
      lang: "en",
      country: "CZ",
      discipline: "mtb",
      kids: true,
      limit: 20,
      theme: "dark",
    });

    expect(parseEmbedParams({ lang: "xx", country: "US", discipline: "swim", limit: "1" })).toEqual({
      lang: "cs",
      country: undefined,
      discipline: undefined,
      kids: false,
      limit: 3,
      theme: "light",
    });
  });

  it("maps filters to the matching hub or collection URL", () => {
    expect(widgetHubUrl({ lang: "cs", kids: false })).toBe("https://letsrace.cz/cs/zavody");
    expect(widgetHubUrl({ lang: "cs", country: "CZ", kids: false })).toBe("https://letsrace.cz/cs/zavody/cz");
    expect(widgetHubUrl({ lang: "cs", country: "CZ", discipline: "mtb", kids: false })).toBe(
      "https://letsrace.cz/cs/zavody/cz/mtb",
    );
    expect(widgetHubUrl({ lang: "en", kids: true })).toBe("https://letsrace.cz/en/races/kids");
    expect(widgetHubUrl({ lang: "cs", country: "SK", kids: true })).toBe("https://letsrace.cz/cs/zavody/deti/sk");
  });

  it("builds an embed snippet containing the iframe and visible HTML backlink", () => {
    const opts = parseEmbedParams({ lang: "cs", country: "CZ", discipline: "gravel", limit: "8" });
    const qs = buildEmbedQuery(opts);
    expect(qs).toBe("lang=cs&country=CZ&discipline=gravel&limit=8&theme=light");

    const snippet = buildEmbedSnippet(opts);
    expect(snippet).toContain('<iframe src="https://letsrace.cz/embed/races?lang=cs&amp;country=CZ&amp;discipline=gravel&amp;limit=8&amp;theme=light"');
    expect(snippet).toContain('href="https://letsrace.cz/cs/zavody/cz/gravel"');
    expect(snippet).toContain("Kalendář závodů:");
    expect(snippet).toContain(">Let's Race</a></p>");
  });

  it("validates organizer badge URLs and escapes attributes", () => {
    expect(normalizeOrganizerBadgeUrl("", "cs")).toEqual({
      url: "https://letsrace.cz/cs",
      valid: true,
      isCustom: false,
    });
    expect(normalizeOrganizerBadgeUrl("https://evil.example/race", "en")).toEqual({
      url: "https://letsrace.cz/en",
      valid: false,
      isCustom: false,
    });
    expect(normalizeOrganizerBadgeUrl("https://letsrace.cz/cs/zavod/test", "cs")).toEqual({
      url: "https://letsrace.cz/cs/zavod/test",
      valid: true,
      isCustom: true,
    });

    const badge = buildOrganizerBadgeHtml("dark", 'https://letsrace.cz/cs/zavod/a"b', "cs");
    expect(badge).toContain('href="https://letsrace.cz/cs/zavod/a&quot;b"');
    expect(badge).toContain("Let's Race");
  });
});
