import { it, expect } from "vitest";
import { selectItems, fingerprint, makeCaption } from "../admin/social";
const first = { name: "Závod", place: "Praha", date: "2027-01-02", slug: "praha" };
it("skips repeats, short notice, missing locations and duplicate towns", () => {
  const rows = [
    { ...first, date: "2026-12-30" },
    { ...first, place: "" },
    { ...first, slug: "old" },
    first,
    { ...first, slug: "second" },
  ];
  expect(selectItems(rows, new Set(["old"]), "road", "2026-12-29")).toEqual([first]);
});
it("detects changed facts across a JSON round trip", () => {
  expect(fingerprint([first])).toBe(fingerprint([{ ...first, price: undefined }]));
  expect(fingerprint([first])).not.toBe(fingerprint([{ ...first, date: "2027-01-03" }]));
});
it("distinguishes the price deadline from the race year", () => {
  const text = makeCaption("fees", [{ ...first, price: "300 Kč", next: "400 Kč", deadline: "2026-12-31" }]);
  expect(text).toContain("300 Kč do 31. 12. 2026, pak 400 Kč");
  expect(text).toContain("2. 1. 2027");
});

import { socialDiscipline } from "../social-discipline";
it("names the sport in mixed selections without repeating the road label", () => {
  expect(socialDiscipline(["road", "road_race"])).toBe("Silnice");
  const discipline = socialDiscipline(["mtb", "xcm", "gravel"]);
  expect(makeCaption("fees", [{ ...first, discipline }])).toContain("MTB / Gravel · Praha");
});
