import { expect, it } from "vitest";
import { extractJsonLdEvents } from "@/lib/watcher/extractors/jsonld";
import { isCountryOnlyPlace } from "@/lib/catalog/overview-quality";
import { countryFromVenue } from "@/lib/geo/country-label";
it("keeps a structured Cyprus assertion even when the footer names Switzerland", () => {
  const html = `<script type="application/ld+json">${JSON.stringify({ "@type": "SportsEvent", name: "UCI Cyprus Gran Fondo", startDate: "2027-04-02", location: { name: "Cyprus", address: { addressCountry: "CY" } } })}</script><footer>Switzerland Austria Czechia</footer>`;
  expect(extractJsonLdEvents("https://event.test/race", html)[0]).toMatchObject({ countryHint: "CY", placeText: "Cyprus" });
  expect(isCountryOnlyPlace("Cyprus")).toBe(true);
  expect(isCountryOnlyPlace("Söll")).toBe(false);
});

it("ignores Italian 2-letter province codes in parentheses when countryHint is IT", () => {
  for (const place of [
    "51011 BUGGIANO (PT)",
    "LUCCA (LU)",
    "CIVITANOVA MARCHE (MC)",
    "BERGAMO (BG)",
    "ALATRI (FR)",
    "VARESE (VA)",
    "CHIETI (CH)",
    "ASTI (AT)",
  ]) {
    expect(countryFromVenue(place, "IT"), place).toBeUndefined();
  }
  expect(countryFromVenue("Garmisch (DE)", "IT")).toBe("DE");
  expect(countryFromVenue("Wien (AT)", "CZ")).toBe("AT");
  expect(countryFromVenue("Waldkirchen (DE)")).toBe("DE");
  expect(countryFromVenue("Chamonix (FR)")).toBe("FR");
});
