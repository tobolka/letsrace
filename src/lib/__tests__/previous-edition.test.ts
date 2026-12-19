import { describe, expect, it } from "vitest";
import { editionKey } from "@/lib/catalog/previous-edition";
import { findNextEdition, findPreviousEdition, type EditionIdentity } from "@/lib/catalog/edition-identity";

const identity = (id: string, date: string, name = "Koolna"): EditionIdentity => ({ id, name, start_date: date, series_id: null, disciplines: ["xco"], location: { lat: 50, lng: 14, country_code: "CZ", municipality: "Praha" } });
describe("shared annual identity", () => {
  it("links back from an older edition to the uniquely identified later one", () => {
    const old = identity("old", "2026-06-01", "31. ročník Českopetrovická koolna 2026");
    const next = identity("new", "2027-05-30", "32. ročník Českopetrovická koolna 2027");
    expect(findNextEdition(old, [old, next])).toEqual(next);
    expect(findNextEdition(old, [next])).toEqual(next);
    expect(findNextEdition(old, [old])).toBeNull();
    expect(findNextEdition(old, [old, next, { ...next, id: "ambiguous" }])).toBeNull();
    expect(findNextEdition(old, [old, { ...old, id: "other-old" }, next])).toBeNull();
    expect(findNextEdition(old, [identity("later", "2028-06-01", "33. ročník Českopetrovická koolna 2028")], 2)?.id).toBe("later");
  });
  it("does not link a different round, country, place or discipline as the next edition", () => {
    const old = { ...identity("old", "2026-06-01", "Cup kolo 1"), series_id: "cup" };
    const next = { ...identity("new", "2027-06-01", "Cup kolo 2"), series_id: "cup" };
    expect(findNextEdition(old, [old, next])).toBeNull();
    expect(findNextEdition(old, [{ ...old, id: "new", start_date: "2027-06-01", disciplines: ["road"] }])).toBeNull();
    expect(findNextEdition(old, [{ ...old, id: "new", start_date: "2027-06-01", location: { ...old.location!, country_code: "DE" } }])).toBeNull();
    expect(findNextEdition(old, [{ ...old, id: "new", start_date: "2027-06-01", location: { ...old.location!, lat: 51 } }])).toBeNull();
  });
  it("uses the same unique match for inheritance and older-edition links", () => {
    const current = identity("new", "2027-06-01", "32. ročník Českopetrovická koolna 2027");
    const previous = identity("old", "2026-05-30", "31. ročník Českopetrovická koolna 2026");
    expect(findPreviousEdition(current, [previous])).toEqual(previous);
    expect(findPreviousEdition(current, [previous, { ...previous, id: "uncertain" }])).toBeNull();
    expect(findPreviousEdition(current, [identity("older", "2025-06-01", "30. ročník Českopetrovická koolna 2025")], 2)?.id).toBe("older");
  });
  it("keeps rounds, disciplines and annual records distinct", () => {
    const current = { ...identity("new", "2027-06-01", "Cup kolo 2"), series_id: "cup" };
    expect(findPreviousEdition(current, [{ ...identity("old", "2026-06-01", "Cup kolo 1"), series_id: "cup" }])).toBeNull();
    expect(findPreviousEdition(identity("new", "2027-06-01"), [{ ...identity("old", "2026-06-01"), disciplines: ["road"] }])).toBeNull();
  });
  it("matches compatible discipline families like mtb/xco and road/road_race", () => {
    const oldMtb = { ...identity("old-mtb", "2026-06-01", "Velká cena Touškova"), disciplines: ["mtb"] };
    const newXco = { ...identity("new-xco", "2027-06-05", "Velká cena Touškova"), disciplines: ["xco"] };
    expect(findNextEdition(oldMtb, [newXco])).toEqual(newXco);
    const oldRoad = { ...identity("old-road", "2026-08-09", "Most - Lesná 2026"), disciplines: ["road"] };
    const newRoadRace = { ...identity("new-road", "2027-08-08", "Most - Lesná"), disciplines: ["road_race"] };
    expect(findNextEdition(oldRoad, [newRoadRace])).toEqual(newRoadRace);
  });
  it("matches recurring races across sponsor prefixes, discipline tags and subtitles at the same venue", () => {
    expect(
      findNextEdition(
        identity("old-1", "2026-06-13", "Krakonošův cyklomaraton"),
        [identity("new-1", "2027-06-12", "CASIA Krakonošův cyklomaraton")],
      )?.id,
    ).toBe("new-1");
    expect(
      findNextEdition(
        identity("old-2", "2026-03-28", "34. Internationale KTM Kamptal Trophy"),
        [identity("new-2", "2027-04-04", "35. KTM Kamptal Trophy - UCI XCO C1")],
      )?.id,
    ).toBe("new-2");
    expect(
      findNextEdition(
        identity("old-3", "2026-06-13", "Rusavská 50ka"),
        [identity("new-3", "2027-06-12", "Rusavská 50")],
      )?.id,
    ).toBe("new-3");
    // Generic cycling words alone must never match two different races in the same town.
    expect(
      findNextEdition(
        identity("old-4", "2026-06-01", "MTB Cup Praha"),
        [identity("new-4", "2027-06-02", "MTB Marathon Brno")],
      ),
    ).toBeNull();
    // Country words alone must never match two different races in the same country.
    expect(
      findNextEdition(
        { ...identity("old-5", "2026-08-15", "Grand Prix of Poland"), location: { lat: 52.17, lng: 20.81, country_code: "PL", municipality: "Pruszków" } },
        [{ ...identity("new-5", "2027-06-26", "Race Around Poland"), location: { lat: 52.23, lng: 21.01, country_code: "PL", municipality: "Warszawa" } }],
      ),
    ).toBeNull();
  });
  it("matches recurring venue rounds across changed round numbers, compound spellings, and multi-day weekends", () => {
    const winterberg26: EditionIdentity = {
      id: "vpace-26", name: "VPACE Kids Cup #1 - Winterberg (GER)", start_date: "2026-05-08",
      series_id: "vpace", disciplines: ["dh"],
      location: { lat: 51.19, lng: 8.53, country_code: "DE", municipality: "Winterberg" },
    };
    const winterberg27: EditionIdentity = {
      id: "vpace-27", name: "VPACE Kids Cup #6 - Winterberg (GER)", start_date: "2027-05-09",
      series_id: "vpace", disciplines: ["dh"],
      location: { lat: 51.19, lng: 8.53, country_code: "DE", municipality: "Winterberg" },
    };
    expect(findNextEdition(winterberg26, [winterberg26, winterberg27])?.id).toBe("vpace-27");

    // Unknown "other" discipline matches concrete discipline; German ß -> ss & compound words match.
    expect(
      findNextEdition(
        { ...identity("picin-26", "2026-06-07", "BSK GIRO Pičín 2026"), disciplines: ["other"] },
        [{ ...identity("picin-27", "2027-06-20", "BSK Giro Pičín"), disciplines: ["xcm"] }],
      )?.id,
    ).toBe("picin-27");
    expect(
      findNextEdition(
        { ...identity("walding-26", "2026-04-25", "Rundstreckenrennen Walding"), disciplines: ["road_race"], location: { lat: 48.35, lng: 14.16, country_code: "AT", municipality: "Walding" } },
        [{ ...identity("walding-27", "2027-04-24", "5. Waldinger Rundstreckenrennen"), disciplines: ["road"], location: { lat: 48.35, lng: 14.16, country_code: "AT", municipality: "Walding" } }],
      )?.id,
    ).toBe("walding-27");

    // Two-day weekend in 2027 (adjacent days) picks closest to annual cadence instead of returning null.
    const erlauf26 = { ...identity("erlauf-26", "2026-05-02", "53. Int. Erlauftaler Radsporttage 2026"), disciplines: ["criterium"] };
    const erlauf27a = { ...identity("erlauf-27a", "2027-05-15", "54. Int. Erlauftaler Radsporttage"), disciplines: ["criterium"] };
    const erlauf27b = { ...identity("erlauf-27b", "2027-05-16", "54. Int. Erlauftaler Radsporttage"), disciplines: ["road"] };
    expect(findNextEdition(erlauf26, [erlauf26, erlauf27a, erlauf27b])?.id).toBe("erlauf-27a");
  });

  it("handles UCI class codes, Polish ł, decimal editions, Radmarathon disciplines, Ersatztermin, and same-series narrowing", () => {
    expect(editionKey("Dookoła Mazowsza UCI 2.2")).toBe(editionKey("Dookola Mazowsza"));
    expect(editionKey("5.0 SHADES OF SPEED 2026")).toBe(editionKey("6.0 SHADES OF SPEED 2027"));
    expect(editionKey("E-Bike Weltmeisterschaft für Jedermann")).toBe(editionKey("E-Bike WM für Jedermann"));

    // Radmarathon tagged xcm in 2026 and road/gran_fondo in 2027.
    expect(
      findNextEdition(
        { ...identity("rosen-26", "2026-06-28", "33. Rosenheimer Radmarathon 2026"), disciplines: ["xcm"] },
        [{ ...identity("rosen-27", "2027-06-27", "Rosenheimer Radmarathon"), disciplines: ["road", "gran_fondo"] }],
      )?.id,
    ).toBe("rosen-27");

    // Primary date beats explicit Ersatztermin backup date.
    const hugel26 = identity("hugel-26", "2026-06-14", "17. Hügellandtrophy");
    const hugel27 = identity("hugel-27", "2027-06-19", "18. Hügelland Trophy");
    const hugel27Backup = identity("hugel-27b", "2027-06-26", "18. Hügelland Trophy (Ersatztermin)");
    expect(findNextEdition(hugel26, [hugel26, hugel27, hugel27Backup])?.id).toBe("hugel-27");

    // Nearby rounds of the same series narrow by similar name instead of returning null.
    const sobotka26 = { ...identity("sob-26", "2026-04-26", "Dětský MTB Cup — Sobotka"), series_id: "dmc", location: { lat: 50.47, lng: 15.18, country_code: "CZ", municipality: "Sobotka" } };
    const turnov26 = { ...identity("tur-26", "2026-05-03", "Dětský MTB Cup — Turnov"), series_id: "dmc", location: { lat: 50.58, lng: 15.15, country_code: "CZ", municipality: "Turnov" } };
    const sobotka27 = { ...identity("sob-27", "2027-04-18", "Dětský MTB Cup — Sobotka (časovka + závod)"), series_id: "dmc", location: { lat: 50.47, lng: 15.18, country_code: "CZ", municipality: "Sobotka" } };
    expect(findNextEdition(sobotka26, [sobotka26, turnov26, sobotka27])?.id).toBe("sob-27");
  });
});

describe("editionKey", () => {
  it("drops the year and the edition number", () => {
    expect(editionKey("32. ročník Českopetrovická koolna 2026")).toBe(editionKey("31. ročník Českopetrovická koolna 2025"));
    expect(editionKey("XXXIX Ślężański Mnich")).toBe(editionKey("XL Ślężański Mnich"));
    expect(editionKey("Mikulášský cyklokros - Břeccross 2025")).toBe(editionKey("Mikulášský cyklokros - Břeccross 2026"));
    expect(editionKey("CycloCross im STEVENS-Cup 2026/2027 RG Wedel")).toBe(editionKey("CycloCross im STEVENS-Cup 2025/2026 RG Wedel"));
    expect(editionKey("79° COPPA AGOSTONI - GIRO DELLE BRIANZE")).toBe(editionKey("Coppa Agostoni - Giro delle Brianze"));
    expect(editionKey("Tour de Kosová2027")).toBe(editionKey("Tour de Kosová 2026"));
  });

  it("keeps what tells two races apart", () => {
    expect(editionKey("Oderský pohár — Zlaté Hory I.")).not.toBe(editionKey("Oderský pohár — Krnov"));
  });
});
