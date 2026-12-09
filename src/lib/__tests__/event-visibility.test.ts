import { describe, expect, it } from "vitest";
import { isHomeMapCountry, isNonRaceEventName, isPublicMapWorthy, PUBLIC_EVENT_STATUSES, shouldHideFromMap, shouldSkipUnlinkedDumpInsert } from "@/lib/event-visibility";
import { isIsoDay } from "@/lib/events";

describe("public map quality gate", () => {
  it("keeps home-country races without an enter link", () => {
    expect(isHomeMapCountry("CZ")).toBe(true);
    expect(
      isPublicMapWorthy({
        websiteUrl: null,
        registrationUrl: null,
        location: { countryCode: "CZ" },
      }),
    ).toBe(true);
    expect(
      isPublicMapWorthy({
        websiteUrl: null,
        registrationUrl: null,
        location: { countryCode: "SK" },
      }),
    ).toBe(true);
    expect(
      isPublicMapWorthy({
        websiteUrl: null,
        registrationUrl: null,
        location: { countryCode: "CH" },
      }),
    ).toBe(true);
    expect(
      isPublicMapWorthy({
        websiteUrl: null,
        registrationUrl: null,
        location: { countryCode: "SI" },
      }),
    ).toBe(false);
  });

  it("parks thin rows from roadmap markets without a website or registration URL", () => {
    // France is still listing-only; Italy now carries its own FCI race pages.
    expect(
      isPublicMapWorthy({
        websiteUrl: null,
        registrationUrl: null,
        location: { countryCode: "FR" },
      }),
    ).toBe(false);
    expect(
      isPublicMapWorthy({
        websiteUrl: "https://vangillerncup.cz",
        registrationUrl: null,
        location: { countryCode: "FR" },
      }),
    ).toBe(true);
    expect(
      isPublicMapWorthy({
        websiteUrl: null,
        registrationUrl: null,
        location: { countryCode: "IT" },
      }),
    ).toBe(true);
  });

  it("does not treat federation dumps as an official enter link", () => {
    expect(
      isPublicMapWorthy({
        websiteUrl: "https://www.federciclismo.it/it/event/123",
        registrationUrl: null,
        location: { countryCode: "FR" },
      }),
    ).toBe(false);
    expect(
      isPublicMapWorthy({
        websiteUrl: "https://www.uci.org/competition-details/123",
        registrationUrl: null,
        location: { countryCode: "FR" },
      }),
    ).toBe(false);
    expect(
      isPublicMapWorthy({
        websiteUrl: null,
        registrationUrl: "https://my.raceresult.com/379367/registration",
        location: { countryCode: "IT" },
      }),
    ).toBe(true);
  });

  it("skips inserting unlinked dumps when the country is known", () => {
    expect(
      shouldSkipUnlinkedDumpInsert({
        websiteUrl: null,
        registrationUrl: null,
        location: { countryCode: "FR" },
      }),
    ).toBe(true);
    expect(
      shouldSkipUnlinkedDumpInsert({
        websiteUrl: "https://www.federciclismo.it/it/event/123",
        registrationUrl: null,
        location: { countryCode: "FR" },
      }),
    ).toBe(true);
    // Italy is a listing market now — its rows are inserted, not skipped.
    expect(
      shouldSkipUnlinkedDumpInsert({
        websiteUrl: null,
        registrationUrl: null,
        location: { countryCode: "IT" },
      }),
    ).toBe(false);
    expect(
      shouldSkipUnlinkedDumpInsert({
        websiteUrl: null,
        registrationUrl: null,
        location: { countryCode: "CZ" },
      }),
    ).toBe(false);
    expect(
      shouldSkipUnlinkedDumpInsert({
        websiteUrl: null,
        registrationUrl: null,
        location: { countryCode: null },
      }),
    ).toBe(false);
    expect(
      shouldSkipUnlinkedDumpInsert({
        websiteUrl: "https://maratona.it",
        registrationUrl: null,
        location: { countryCode: "IT" },
      }),
    ).toBe(false);
  });

  it("keeps unconfirmed TBC dates off the public map", () => {
    expect(PUBLIC_EVENT_STATUSES).not.toContain("tbc");
    expect(PUBLIC_EVENT_STATUSES).toContain("scheduled");
    expect(PUBLIC_EVENT_STATUSES).toContain("postponed");
  });
});

describe("non-race listings", () => {
  it("hides awards nights and ceremonies", () => {
    expect(isNonRaceEventName("Slavnostní večer")).toBe(true);
    // Headings of a Kolo pro život race page that an old read turned into races.
    for (const heading of ["Partneři závodu Mladá Boleslav Tour ŠKODA AUTO", "Partneři Závodu DIRECT Bikemaraton Beroun", "Partnerská akce - Salzkammergut Trophy 18/7", "ODERSKÁ MLÝNICE VEOLIA Proběhl"]) expect(isNonRaceEventName(heading)).toBe(true);
    for (const race of ["Mladá Boleslav Tour", "Oderská mlýnice", "Bikemaraton Beroun"]) expect(isNonRaceEventName(race)).toBe(false);
    expect(isNonRaceEventName("Slavnostní vyhlášení")).toBe(true);
    expect(shouldHideFromMap("Slavnostní večer", "scheduled", "public")).toBe(true);
    expect(isNonRaceEventName("Siegerehrung Pražský pohár MTB")).toBe(true);
  });

  it("keeps real races", () => {
    expect(isNonRaceEventName("Van Gillern Cup 2026")).toBe(false);
    expect(isNonRaceEventName("Přestavlcký Vlk MTB 2026")).toBe(false);
    expect(isNonRaceEventName("Campionato Italiano XCO")).toBe(false);
    expect(shouldHideFromMap("Van Gillern Cup 2026", "scheduled", "public")).toBe(false);
  });
});

describe("isIsoDay", () => {
  // `?dateFrom=notadate` reached PostgREST as a date and came back a 500,
  // taking the whole race list with it.
  it("takes a real calendar day", () => {
    expect(isIsoDay("2026-09-08")).toBe(true);
    expect(isIsoDay("2028-02-29")).toBe(true); // 2028 is a leap year
  });

  it("refuses anything else", () => {
    for (const bad of [
      "notadate",
      "2026-13-45",
      "2026-02-29", // 2026 is not a leap year
      "2026-02-30",
      "2026-9-8",
      "2026-09-08T00:00:00Z",
      "",
      null,
      undefined,
    ]) {
      expect(isIsoDay(bad), String(bad)).toBe(false);
    }
  });
});

describe("camp sites as venues", () => {
  it("keeps a race whose venue is a campground", () => {
    expect(isNonRaceEventName("Kemp Ejpovice - GOLF OPEN BIKE RACE - Časovka")).toBe(false);
    expect(isNonRaceEventName("MTB kemp pro děti Ejpovice")).toBe(true);
  });
});

describe("listings that are not bike races", () => {
  it("hides riding courses, add-on bookings and triathlons", async () => {
    const { isNonRaceEventName } = await import("@/lib/event-visibility");
    expect(isNonRaceEventName('MTB-Fahrtechnikkurs "Allround", Nürnberg #5')).toBe(true);
    expect(isNonRaceEventName("OchsenkopfGravel 2026 - Zusatzbuchungen")).toBe(true);
    expect(isNonRaceEventName("Frankfurt Citytriathlon")).toBe(true);
    expect(isNonRaceEventName("Hugenotten Duathlon")).toBe(false);
    expect(isNonRaceEventName("Magstadter Radcross")).toBe(false);
  });
});

describe("a calendar's heading is not a race", () => {
  it("rejects German news headings without rejecting race names containing them", async () => {
    const { isJunkListingName, shouldHideFromMap } = await import("@/lib/event-visibility");
    for (const title of ["Aktuell", "Aktuelles", " AKTUELLES "]) {
      expect(isJunkListingName(title)).toBe(true);
      expect(shouldHideFromMap(title, "scheduled", "public")).toBe(true);
    }
    expect(isJunkListingName("Aktuelles Crossrennen")).toBe(false);
  });

  it("rejects calendar page titles", async () => {
    const { isJunkListingName } = await import("@/lib/event-visibility");
    expect(isJunkListingName("Kalendář závodů v Karlovarském kraji")).toBe(true);
    expect(isJunkListingName("Kalendarz imprez rowerowych 2026")).toBe(true);
    expect(isJunkListingName("Kalendář Cup Brno")).toBe(false);
  });

  it("rejects placeholder titles like (připravuje se) and TBA", async () => {
    const { isJunkListingName, shouldHideFromMap } = await import("@/lib/event-visibility");
    for (const title of ["(připravuje se)", "Připravuje se", "TBA", "TBD", "coming soon", "In Vorbereitung"]) {
      expect(isJunkListingName(title)).toBe(true);
      expect(shouldHideFromMap(title, "scheduled", "public")).toBe(true);
    }
  });
});
