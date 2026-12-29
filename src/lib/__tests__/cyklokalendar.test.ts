import { describe, expect, it } from "vitest";
import {
  cyklokalendarApiUrl,
  cyklokalendarId,
  cyklokalendarParsedEvent,
  cyklokalendarPracticalDetails,
  cyklokalendarWebUrl,
  isCyklokalendarRace,
  mapCyklokalendarDiscipline,
  type CyklokalendarRace,
} from "@/lib/catalog/cyklokalendar";
import { practicalDetailsSchema } from "@/lib/practical-details";
import { quoteStatesDate } from "@/lib/catalog/quoted-date";

const sampleRace: CyklokalendarRace = {
  id: "vbfv52t947",
  slug: "silvestrovsky-zavod-horskych-kol-vbfv52t947",
  name: "Silvestrovský závod horských kol",
  discipline: "mtb",
  format: "cross_country",
  status: "confirmed",
  startDate: "2026-12-31",
  startTime: "10:00",
  country: "CZ",
  region: "Ústecký kraj",
  place: "Varnsdorf",
  lat: 50.912,
  lon: 14.618,
  placePrecision: "town",
  organiser: "CC Varnsdorf",
  url: "https://ccvarnsdorf.cz/silvestrovsky-zavod-horskych-kol/",
  registrationUrl: "https://sportt.cz/register/123",
  registrationCloses: "2026-12-30",
  parking: "Parkoviště u stadionu",
  courses: [
    { name: "6 kol", distanceKm: 15, climbM: 320, routeUrl: "https://mapy.cz/s/abc" },
    { name: "3 kola", distanceKm: 7.5 },
  ],
};

describe("cyklokalendar.cz reader", () => {
  it("extracts ids and builds canonical URLs", () => {
    expect(cyklokalendarId("https://cyklokalendar.cz/cs/race/mistrovstvi-cr-g4gwyrmj4r")).toBe("g4gwyrmj4r");
    expect(cyklokalendarId("https://cyklokalendar.cz/cs/race/g4gwyrmj4r")).toBe("g4gwyrmj4r");
    expect(cyklokalendarId("https://example.com/race/g4gwyrmj4r")).toBeNull();
    expect(cyklokalendarApiUrl("g4gwyrmj4r")).toBe("https://cyklokalendar.cz/api/races/g4gwyrmj4r");
    expect(cyklokalendarWebUrl(sampleRace.slug)).toBe(
      "https://cyklokalendar.cz/cs/race/silvestrovsky-zavod-horskych-kol-vbfv52t947",
    );
  });

  it("maps discipline and format pairs accurately", () => {
    expect(mapCyklokalendarDiscipline({ discipline: "cyclocross", format: "other" })).toBe("cx");
    expect(mapCyklokalendarDiscipline({ discipline: "gravel", format: "ultra" })).toBe("gravel");
    expect(mapCyklokalendarDiscipline({ discipline: "mtb", format: "cross_country" })).toBe("xco");
    expect(mapCyklokalendarDiscipline({ discipline: "mtb", format: "marathon" })).toBe("xcm");
    expect(mapCyklokalendarDiscipline({ discipline: "mtb", format: "enduro" })).toBe("enduro");
    expect(mapCyklokalendarDiscipline({ discipline: "mtb", format: "downhill" })).toBe("dh");
    expect(mapCyklokalendarDiscipline({ discipline: "road", format: "time_trial" })).toBe("tt");
    expect(mapCyklokalendarDiscipline({ discipline: "road", format: "criterium" })).toBe("criterium");
    expect(mapCyklokalendarDiscipline({ discipline: "road", format: "hill_climb" })).toBe("hill_climb");
    expect(mapCyklokalendarDiscipline({ discipline: "road", format: "gran_fondo" })).toBe("gran_fondo");
    expect(mapCyklokalendarDiscipline({ discipline: "road", format: "road_race" })).toBe("road_race");
  });

  it("rejects cancelled or placeless entries", () => {
    expect(isCyklokalendarRace({ ...sampleRace, status: "cancelled" })).toBe(false);
    expect(isCyklokalendarRace({ ...sampleRace, place: null, region: null })).toBe(false);
    expect(isCyklokalendarRace({ ...sampleRace, place: null, region: "Jihočeský kraj" })).toBe(true);
    expect(isCyklokalendarRace({ ...sampleRace, status: "provisional" })).toBe(true);
  });

  it("builds a verified ParsedEvent with organiser website or PDF regulations", () => {
    const ev = cyklokalendarParsedEvent(sampleRace);
    expect(ev).not.toBeNull();
    expect(ev!.externalId).toBe("cyklokalendar:vbfv52t947");
    expect(ev!.discipline).toEqual(["xco"]);
    expect(ev!.websiteUrl).toBe("https://ccvarnsdorf.cz/silvestrovsky-zavod-horskych-kol/");
    expect(ev!.registrationUrl).toBe("https://sportt.cz/register/123");
    expect(ev!.registrationClosesAt).toBe("2026-12-30");
    expect(ev!.lat).toBe(50.912);
    expect(ev!.lng).toBe(14.618);
    expect(ev!.evidence?.method).toBe("cyklokalendar");

    const pdfEv = cyklokalendarParsedEvent({
      ...sampleRace,
      url: "https://zpn-timing.de/uploads/Ausschreibung_2027.pdf",
    });
    expect(pdfEv!.websiteUrl).toBeUndefined();
    expect(pdfEv!.regulationsUrl).toBe("https://zpn-timing.de/uploads/Ausschreibung_2027.pdf");

    const fbEv = cyklokalendarParsedEvent({
      ...sampleRace,
      url: "https://www.facebook.com/events/12345",
    });
    expect(fbEv!.websiteUrl).toBeUndefined();

    const multiDay = cyklokalendarParsedEvent({
      ...sampleRace,
      startDate: "2027-09-10",
      endDate: "2027-09-12",
    });
    expect(quoteStatesDate(multiDay!.evidence!.quote, "2027-09-10")).toBe(true);
    expect(quoteStatesDate(multiDay!.evidence!.quote, "2027-09-12", { role: "end" })).toBe(true);
  });

  it("produces schema-valid PracticalDetails", () => {
    const pd = cyklokalendarPracticalDetails(sampleRace, "2026-12-29T08:00:00.000Z");
    const parsed = practicalDetailsSchema.safeParse(pd);
    expect(parsed.success).toBe(true);
    expect(pd.organizer?.value.name).toBe("CC Varnsdorf");
    expect(pd.routes?.value).toHaveLength(2);
    expect(pd.routes?.value[0]?.elevationM).toBe(320);
    expect(pd.schedule?.value[0]?.time).toBe("10:00");
    expect(pd.parking?.value.note).toBe("Parkoviště u stadionu");
  });
});

it("uses a unique official federation detail when the primary URL points back to Cyklokalendar", () => {
  const url = "https://www.czechcyclingfederation.com/events/skoda-cup/";
  const race = {
    ...sampleRace,
    url: cyklokalendarWebUrl(sampleRace.slug),
    sources: [{ id: "cup", url }, { id: "index", url: "https://www.czechcyclingfederation.com/events/" }],
  };
  expect(cyklokalendarParsedEvent(race)?.websiteUrl).toBe(url);
  expect(cyklokalendarParsedEvent({ ...race, sources: [...race.sources, {
    id: "other", url: "https://www.czechcyclingfederation.com/events/other/",
  }] })?.websiteUrl).toBeUndefined();
});
