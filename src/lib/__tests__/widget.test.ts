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
  it("parses and clamps embed params with safe defaults and backwards compatibility", () => {
    expect(parseEmbedParams({})).toEqual({
      lang: "cs",
      countries: [],
      disciplines: [],
      categories: [],
      levels: [],
      series: undefined,
      q: undefined,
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
      countries: ["CZ"],
      disciplines: ["mtb"],
      categories: ["kids"],
      levels: [],
      series: undefined,
      q: undefined,
      limit: 20,
      theme: "dark",
    });

    expect(
      parseEmbedParams({
        lang: "cs",
        countries: "cz,SK,xx,CZ",
        disciplines: "mtb,xco,invalid",
        categories: "kids,youth,nope",
        levels: "national,world_cup,bad",
        series: " Kolo-Pro-Zivot ",
        q: `  ${"a".repeat(90)}  `,
      }),
    ).toEqual({
      lang: "cs",
      countries: ["CZ", "SK"],
      disciplines: ["mtb", "xco"],
      categories: ["kids", "youth"],
      levels: ["national", "world_cup"],
      series: "kolo-pro-zivot",
      q: "a".repeat(80),
      limit: 8,
      theme: "light",
    });

    expect(parseEmbedParams({ lang: "xx", country: "US", discipline: "swim", limit: "1" })).toEqual({
      lang: "cs",
      countries: [],
      disciplines: [],
      categories: [],
      levels: [],
      series: undefined,
      q: undefined,
      limit: 3,
      theme: "light",
    });
  });

  it("maps filters to the matching series, collection, or hub URL", () => {
    expect(widgetHubUrl({ lang: "cs", countries: [], disciplines: [], categories: [] })).toBe(
      "https://letsrace.cz/cs/zavody",
    );
    expect(
      widgetHubUrl({
        lang: "cs",
        countries: ["CZ"],
        disciplines: ["mtb"],
        categories: ["kids"],
        series: "kolo-pro-zivot",
      }),
    ).toBe("https://letsrace.cz/cs/serie/kolo-pro-zivot");
    expect(widgetHubUrl({ lang: "en", countries: [], disciplines: [], categories: [], series: "cup-2027" })).toBe(
      "https://letsrace.cz/en/series/cup-2027",
    );
    expect(widgetHubUrl({ lang: "cs", countries: ["CZ"], disciplines: [], categories: [] })).toBe(
      "https://letsrace.cz/cs/zavody/cz",
    );
    expect(widgetHubUrl({ lang: "cs", countries: ["CZ", "SK"], disciplines: ["mtb"], categories: [] })).toBe(
      "https://letsrace.cz/cs/zavody",
    );
    expect(widgetHubUrl({ lang: "cs", countries: ["CZ"], disciplines: ["mtb"], categories: [] })).toBe(
      "https://letsrace.cz/cs/zavody/cz/mtb",
    );
    // Leaf discipline (not a top-level hub) falls back to the country hub
    expect(widgetHubUrl({ lang: "cs", countries: ["CZ"], disciplines: ["xco"], categories: [] })).toBe(
      "https://letsrace.cz/cs/zavody/cz",
    );
    expect(widgetHubUrl({ lang: "en", countries: [], disciplines: [], categories: ["kids"] })).toBe(
      "https://letsrace.cz/en/races/kids",
    );
    expect(widgetHubUrl({ lang: "cs", countries: ["SK"], disciplines: [], categories: ["kids"] })).toBe(
      "https://letsrace.cz/cs/zavody/deti/sk",
    );
    // Multi-country kids falls back to browse hub
    expect(widgetHubUrl({ lang: "cs", countries: ["CZ", "SK"], disciplines: [], categories: ["kids"] })).toBe(
      "https://letsrace.cz/cs/zavody",
    );
  });

  it("builds an embed snippet containing all active filters and visible HTML backlink", () => {
    const opts = parseEmbedParams({
      lang: "cs",
      countries: "CZ,SK",
      disciplines: "gravel,xcm",
      categories: "amateur",
      levels: "national",
      series: "kolo-pro-zivot",
      q: "Brno",
      limit: "8",
    });
    const qs = buildEmbedQuery(opts);
    expect(qs).toBe(
      "lang=cs&country=CZ%2CSK&disciplines=gravel%2Cxcm&categories=amateur&levels=national&series=kolo-pro-zivot&q=Brno&limit=8&theme=light",
    );

    const snippet = buildEmbedSnippet(opts);
    expect(snippet).toContain(
      '<iframe src="https://letsrace.cz/embed/races?lang=cs&amp;country=CZ%2CSK&amp;disciplines=gravel%2Cxcm&amp;categories=amateur&amp;levels=national&amp;series=kolo-pro-zivot&amp;q=Brno&amp;limit=8&amp;theme=light"',
    );
    expect(snippet).toContain('href="https://letsrace.cz/cs/serie/kolo-pro-zivot"');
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
