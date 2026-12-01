import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  isKolarnaOderskyPoharUrl,
  parseKolarnaOderskyPohar,
  readKolarnaOderskyPohar,
} from "@/lib/watcher/extractors/kolarna";
import { extractWithAdapter } from "@/lib/watcher/extractors/adapters";

const dir = join(__dirname, "fixtures/kolarna");
const calendar2026Html = readFileSync(join(dir, "odersky-pohar-2026.html"), "utf8");
const resultsHtml = readFileSync(join(dir, "vysledky.html"), "utf8");
const listingHtml = readFileSync(join(dir, "zavody-listing.html"), "utf8");

const CALENDAR_URL = "https://www.kolarna.eu/kolarna-cba-odersky-pohar-2026/";

// Hand-verified from src/lib/__tests__/fixtures/kolarna/odersky-pohar-2026.html
const EXPECTED_2026 = [
  { startDate: "2026-09-12", name: "Oderský pohár — Rohov", placeText: "Rohov", countryHint: "CZ" },
  { startDate: "2026-09-19", name: "Oderský pohár — Žádlovice", placeText: "Žádlovice", countryHint: "CZ" },
  { startDate: "2026-09-26", name: "Oderský pohár — DK Ostrava", placeText: "Ostrava", countryHint: "CZ" },
  { startDate: "2026-09-27", name: "Oderský pohár — TJ Slezan Frýdek-Místek", placeText: "Frýdek-Místek", countryHint: "CZ" },
  { startDate: "2026-10-10", name: "Oderský pohár — Moravská Třebová", placeText: "Moravská Třebová", countryHint: "CZ" },
  { startDate: "2026-10-17", name: "Oderský pohár — Goscięcin", placeText: "Goscięcin", countryHint: "PL" },
  { startDate: "2026-10-28", name: "Oderský pohár — Krnov – Cvilín", placeText: "Krnov – Cvilín", countryHint: "CZ" },
  { startDate: "2026-10-31", name: "Oderský pohár — Zlaté Hory I.", placeText: "Zlaté Hory", countryHint: "CZ" },
  { startDate: "2026-11-01", name: "Oderský pohár — Zlaté Hory II.", placeText: "Zlaté Hory", countryHint: "CZ" },
  { startDate: "2026-11-07", name: "Oderský pohár — ACK Stará Ves n. O. I.", placeText: "Stará Ves nad Ondřejnicí", countryHint: "CZ" },
  { startDate: "2026-11-08", name: "Oderský pohár — ACK Stará Ves n. O. II.", placeText: "Stará Ves nad Ondřejnicí", countryHint: "CZ" },
  { startDate: "2026-11-28", name: "Oderský pohár — Zábřeh na Moravě – VELKÉ FINÁLE", placeText: "Zábřeh na Moravě", countryHint: "CZ" },
] as const;

describe("kolarna.eu Oderský pohár reader", () => {
  it("recognises Oderský pohár season URLs on kolarna.eu and ignores other pages", () => {
    expect(isKolarnaOderskyPoharUrl(CALENDAR_URL)).toBe(true);
    expect(isKolarnaOderskyPoharUrl("https://kolarna.eu/kolarna-odersky-pohar-2027/")).toBe(true);
    expect(isKolarnaOderskyPoharUrl("https://www.kolarna.eu/vysledky/")).toBe(false);
    expect(isKolarnaOderskyPoharUrl("https://www.kolarna.eu/k/zavody/")).toBe(false);
    expect(isKolarnaOderskyPoharUrl("https://example.com/kolarna-cba-odersky-pohar-2026/")).toBe(false);
  });

  it("extracts all 12 verified races from the 2026 calendar fixture", () => {
    const events = parseKolarnaOderskyPohar(CALENDAR_URL, calendar2026Html);
    expect(events).toHaveLength(12);
    expect(
      events.map((e) => ({
        startDate: e.startDate,
        name: e.name,
        placeText: e.placeText,
        countryHint: e.countryHint,
      })),
    ).toEqual(EXPECTED_2026);

    for (const event of events) {
      expect(event.discipline).toEqual(["cx"]);
      expect(event.seriesName).toBe("Oderský pohár");
      expect(event.seriesSlug).toBe("odersky-pohar");
      expect(event.audience).toBe("mixed");
      expect(event.sourceUrl).toBe(CALENDAR_URL);
      expect(event.evidence?.quote).toContain("2026");
    }

    // All externalIds must be unique
    expect(new Set(events.map((e) => e.externalId)).size).toBe(12);
  });

  it("returns empty with a reason for the non-calendar results page", () => {
    const result = readKolarnaOderskyPohar("https://www.kolarna.eu/vysledky/", resultsHtml);
    expect(result.events).toEqual([]);
    expect(result.reason).toBeTruthy();
  });

  it("returns empty with a reason for the ambiguous /k/zavody/ teaser archive", () => {
    const result = readKolarnaOderskyPohar("https://www.kolarna.eu/k/zavody/", listingHtml);
    expect(result.events).toEqual([]);
    expect(result.reason).toBeTruthy();
  });

  it("skips items without a full explicit day, month, and year or with invalid dates", () => {
    const synthetic = `
      <div class="entry-content">
        <h1>25. ROČNÍK KOLÁRNA – CBA ODERSKÝ POHÁR 2026</h1>
        <h2>KALENDÁŘ ZÁVODŮ 2026</h2>
        <ul>
          <li><strong>12. 09.</strong> – <strong>Rohov</strong></li>
          <li><strong>31. 02. 2026</strong> – <strong>Neexistující datum</strong></li>
          <li><strong>19. 09. 2026</strong> – <strong>Žádlovice</strong></li>
        </ul>
      </div>
    `;
    const events = parseKolarnaOderskyPohar(CALENDAR_URL, synthetic);
    expect(events).toHaveLength(1);
    expect(events[0]?.startDate).toBe("2026-09-19");
    expect(events[0]?.placeText).toBe("Žádlovice");
  });

  it("routes kolarna.eu Oderský pohár URLs through extractWithAdapter", async () => {
    const extracted = await extractWithAdapter("www.kolarna.eu", CALENDAR_URL, calendar2026Html);
    expect(extracted?.strategy).toBe("adapter:kolarna-odersky-pohar");
    expect(extracted?.events).toHaveLength(12);
  });
});
