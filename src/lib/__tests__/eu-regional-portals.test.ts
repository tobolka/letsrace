import { describe, expect, it } from "vitest";
import {
  isTribeCyclingRace,
  kronoServiceParsedEvent,
  parseKronoServiceList,
  tribeEventApiUrl,
  tribeParsedEvent,
  tribePracticalDetails,
  tribeSourceFromExternalId,
  type TribeEventItem,
} from "@/lib/catalog/eu-regional-portals";
import { quoteStatesDate } from "@/lib/catalog/quoted-date";
import { practicalDetailsSchema } from "@/lib/practical-details";

const sampleTribe: TribeEventItem = {
  id: 14448,
  title: "Otwarte Mistrzostwa Kalisza w kolarstwie MTB",
  url: "https://wzkol.pl/wydarzenie/otwarte-mistrzostwa-kalisza-w-kolarstwie-mtb-2/",
  start_date: "2027-03-06 00:00:00",
  end_date: "2027-03-06 23:59:59",
  venue: { venue: "Stadion Miejski w Kaliszu", city: "Kalisz", zip: "62-800" },
  organizer: [{ organizer: "KTK Kalisz", email: "info@ktk.pl" }],
};

describe("EU regional portal readers (WZKOL, Niedersachsen, Krono Service)", () => {
  it("parses Tribe Events API items and filters out non-race courses/camps", () => {
    expect(isTribeCyclingRace(sampleTribe)).toBe(true);
    expect(isTribeCyclingRace({ ...sampleTribe, title: "Trainingslager Mallorca 2027" })).toBe(false);
    expect(isTribeCyclingRace({ ...sampleTribe, title: "Szkolenie sędziowskie" })).toBe(false);

    const ev = tribeParsedEvent("wzkol", sampleTribe)!;
    expect(ev).not.toBeNull();
    expect(ev.externalId).toBe("tribe:wzkol:14448");
    expect(ev.countryHint).toBe("PL");
    expect(ev.discipline).toEqual(["mtb"]);
    expect(ev.placeText).toBe("62-800 Kalisz");
    expect(quoteStatesDate(ev.evidence!.quote, "2027-03-06")).toBe(true);
    expect(tribeSourceFromExternalId(ev.externalId)).toEqual({ key: "wzkol", id: 14448 });
    expect(tribeEventApiUrl("wzkol", 14448)).toBe("https://wzkol.pl/wp-json/tribe/events/v1/events/14448");

    const pd = tribePracticalDetails(sampleTribe, "2026-12-29T09:00:00.000Z");
    expect(practicalDetailsSchema.safeParse(pd).success).toBe(true);
    expect(pd.organizer?.value.name).toBe("KTK Kalisz");
  });

  it("parses Krono Service cycling events and skips non-cycling sports", () => {
    const html = `<div>
      <div class="card"><a href="/it/eventi/dettaglio_gara?id=4022">03/01/2027 Trofeo Conca Village -5 Emilia Romagna - Cattolica (RN) CX</a></div>
      <div class="card"><a href="/it/eventi/dettaglio_gara?id=3996">10/01/2027 Canicross AgriLeisureTime -12 Umbria - Terraia (PG) CANIX</a></div>
      <div class="card"><a href="http://127.0.0.1/it/eventi/dettaglio_gara?id=9999">10/01/2027 SSRF -12 Umbria - Rome CX</a></div>
    </div>`;
    const rows = parseKronoServiceList(html, "https://www.kronoservice.com/it/eventi");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: "4022",
      name: "Trofeo Conca Village",
      startDate: "2027-01-03",
      place: "Cattolica",
      discipline: "cx",
    });
    const ev = kronoServiceParsedEvent(rows[0]!);
    expect(ev.countryHint).toBe("IT");
    expect(ev.discipline).toEqual(["cx"]);
  });
});
