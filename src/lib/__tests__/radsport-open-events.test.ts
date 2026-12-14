import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { radsportEventToParsed, type ApiEvent } from "@/lib/watcher/extractors/radsport";

function ev(overrides: Partial<ApiEvent>): ApiEvent {
  return {
    id: 1,
    title: "Rennen",
    eventDate: "2026-06-06",
    city: "Kassel",
    country: "DE",
    category: "ROAD",
    ...overrides,
  } as ApiEvent;
}

/**
 * 123 upcoming German races carried no categories at all, and the API has no
 * category field — but its event type is the organiser saying who may start.
 */
describe("radsport age categories", () => {
  it("reads an open event type as amateur", () => {
    for (const eventType of ["RTF", "CTF", "JEDERMANN", "RADMARATHON", "MTB_MARATHON", "BREVET"]) {
      expect(radsportEventToParsed(ev({ eventType }))?.ageCategories, eventType).toEqual([
        "amateur",
      ]);
    }
  });

  it("says nothing about a licensed race", () => {
    for (const eventType of ["STRASSENRENNEN", "CROSSCOUNTRY", "KRITERIUM", "ENDURO"]) {
      expect(radsportEventToParsed(ev({ eventType }))?.ageCategories, eventType).toBeUndefined();
    }
  });

  it("says nothing when the type is missing", () => {
    expect(radsportEventToParsed(ev({ eventType: null }))?.ageCategories).toBeUndefined();
  });

  it("still marks a tour as a ride rather than a race", () => {
    const parsed = radsportEventToParsed(ev({ eventType: "RTF" }));
    expect(parsed?.eventType).toBe("ride");
    expect(parsed?.ageCategories).toEqual(["amateur"]);
  });
});

it("keeps the source's explicit GRAVEL_RIDE out of competitive race imports", () => {
  expect(radsportEventToParsed(ev({title:"Ronde von Rheinhessen",eventType:"GRAVEL_RIDE",eventDate:"2027-03-27"}))?.eventType).toBe("ride");
});

describe("public Radsport Events records", () => {
  function readEvent(id: number): ApiEvent {
    const file = new URL(`./fixtures/radsport-events/${id}.json`, import.meta.url);
    return JSON.parse(readFileSync(file, "utf8")) as ApiEvent;
  }

  it.each([1400, 28027])("skips online vRTF %i even when it lists a Frankfurt address", (id) => {
    expect(radsportEventToParsed(readEvent(id))).toBeNull();
  });

  it("keeps the dated Crossmania race and the in-person Warendorf RTF", () => {
    expect(radsportEventToParsed(readEvent(26694))).toMatchObject({
      name: "Crossmania Series #5 - Berlin Karlshorst",
      startDate: "2026-12-20",
      placeText: "Trabrennbahn Karlshorst, Berlin",
      discipline: ["cx"],
    });
    expect(radsportEventToParsed(readEvent(26781))).toMatchObject({
      name: "RTF - Rund um den Münsterländer Bauerndom - TMT",
      startDate: "2027-03-07",
      placeText: "Gesamtschule, Warendorf",
      eventType: "ride",
    });
  });
});
