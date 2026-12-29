import { describe, expect, it } from "vitest";
import { CZ_MONTHS, CZ_REGIONS, findCzMonth, findCzRegion, matchCzRegion } from "@/lib/geo/cz-hubs";

describe("Czech region and month hubs", () => {
  it("defines all 14 Czech regions and 12 months", () => {
    expect(CZ_REGIONS).toHaveLength(14);
    expect(CZ_MONTHS).toHaveLength(12);
    expect(findCzRegion("stredocesky-kraj")?.inCs).toBe("ve Středočeském kraji");
    expect(findCzMonth("kveten")?.month).toBe(5);
  });

  it("matches region by explicit name, Prague municipality, or coordinates", () => {
    expect(matchCzRegion({ countryCode: "CZ", region: "Jihomoravský kraj" })?.slug).toBe("jihomoravsky-kraj");
    expect(matchCzRegion({ countryCode: "CZ", municipality: "Praha-Motol" })?.slug).toBe("praha");
    expect(matchCzRegion({ countryCode: "CZ", lat: 50.08, lng: 14.42 })?.slug).toBe("praha");
    expect(matchCzRegion({ countryCode: "CZ", lat: 49.19, lng: 16.61 })?.slug).toBe("jihomoravsky-kraj");
    expect(matchCzRegion({ countryCode: "CZ", lat: 49.83, lng: 18.28 })?.slug).toBe("moravskoslezsky-kraj");
    expect(matchCzRegion({ countryCode: "DE", lat: 50.08, lng: 14.42 })).toBeNull();
  });
});
