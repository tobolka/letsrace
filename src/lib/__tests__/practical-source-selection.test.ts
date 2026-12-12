import { expect, it } from "vitest";
import { organizerWebsiteCandidate, practicalSeedUrls, practicalChildLinks } from "@/lib/catalog/practical-enrichment";

const organizerDetails = (url?: string) => ({
  organizer: {
    value: { name: "Spiral MTB", ...(url !== undefined ? { url } : {}) },
    sourceUrl: "https://bikeboard.at/event/1",
    quote: `Veranstalter: Spiral MTB ${url ?? ""}`.trim(),
    checkedAt: "2026-12-01T10:00:00Z",
    editionYear: 2027,
    status: "year_neutral" as const,
  },
});

it("extracts clean official organizer website candidates and rejects tracking, aggregators, calendars, registration platforms and social links", () => {
  expect(organizerWebsiteCandidate(null)).toBeNull();
  expect(organizerWebsiteCandidate({})).toBeNull();
  expect(organizerWebsiteCandidate(organizerDetails())).toBeNull();
  expect(organizerWebsiteCandidate({ organizer: { value: { name: "Broken", url: "https://spiralmtb.eu/en" } } })).toBeNull();

  expect(organizerWebsiteCandidate(organizerDetails("https://spiralmtb.eu/en"))).toBe("https://spiralmtb.eu/en");
  expect(organizerWebsiteCandidate(organizerDetails("https://spiralmtb.eu/en?utm_source=radmarathon&utm_medium=referral&fbclid=abc&gclid=xyz"))).toBe("https://spiralmtb.eu/en");
  expect(organizerWebsiteCandidate(organizerDetails("https://spiralmtb.eu/en?race=42&utm_campaign=2027"))).toBe("https://spiralmtb.eu/en?race=42");

  // Reject aggregators, federation dumps, calendars, registration platforms and social links
  expect(organizerWebsiteCandidate(organizerDetails("https://mtbs.cz/kalendar"))).toBeNull();
  expect(organizerWebsiteCandidate(organizerDetails("https://www.swiss-cycling.ch/de/kalender/"))).toBeNull();
  expect(organizerWebsiteCandidate(organizerDetails("https://uci.org/competition-details/2027/mtb/123"))).toBeNull();
  expect(organizerWebsiteCandidate(organizerDetails("https://bikeboard.at/Board/biking-event-123"))).toBeNull();
  expect(organizerWebsiteCandidate(organizerDetails("https://kalendar.winspace.cz/kalendar/x"))).toBeNull();
  expect(organizerWebsiteCandidate(organizerDetails("https://my.raceresult.com/123456/"))).toBeNull();
  expect(organizerWebsiteCandidate(organizerDetails("https://club.test/registration"))).toBeNull();
  expect(organizerWebsiteCandidate(organizerDetails("https://www.facebook.com/spiralmtb"))).toBeNull();
});

it("includes organizerWebsiteCandidate in practicalSeedUrls ahead of a replaceable calendar website_url", () => {
  expect(practicalSeedUrls({
    website_url: "https://kalendar.winspace.cz/kalendar/x",
    practical_details: organizerDetails("https://spiralmtb.eu/en?utm_source=calendar"),
  })).toEqual([
    "https://spiralmtb.eu/en",
    "https://kalendar.winspace.cz/kalendar/x",
  ]);

  expect(practicalSeedUrls({
    regulations_url: "https://maraton.cz/terms/race.pdf",
    website_url: "https://kalendar.winspace.cz/kalendar/x",
    registration_url: "https://my.raceresult.com/123456/",
    practical_details: organizerDetails("https://spiralmtb.eu/en"),
  })).toEqual([
    "https://maraton.cz/terms/race.pdf",
    "https://spiralmtb.eu/en",
    "https://kalendar.winspace.cz/kalendar/x",
    "https://my.raceresult.com/123456/",
  ]);

  expect(practicalSeedUrls({
    website_url: "https://spsvd.cz/hurecky-krpal/",
    practical_details: organizerDetails("https://spsvd.cz/"),
  })).toEqual([
    "https://spsvd.cz/hurecky-krpal/",
    "https://spsvd.cz/",
  ]);
});

it("keeps an attached document without promoting its aggregator to the race website", () => {
  expect(practicalSeedUrls({ website_url: "https://mtbs.cz/kalendar", regulations_url: "https://maraton.cz/terms/race.pdf" })).toEqual(["https://maraton.cz/terms/race.pdf"]);
  expect(practicalSeedUrls({ registration_url: "https://club.test/konto/register" })).toEqual([]);
  expect(practicalSeedUrls({ regulations_url: "javascript:alert(1)" })).toEqual([]);
});

it("follows organiser regulations and contact links, not results or old archives", () => {
  const links = ["https://club.test/contact", "https://club.test/programme", "https://files.test/rules.pdf", "https://club.test/results/2026.pdf", "https://club.test/archive/rules.pdf", "https://club.test/course.gpx", "https://other.test/contact"];
  expect(practicalChildLinks("https://club.test/", links, {})).toEqual(links.slice(0, 3));
});

it("does not expand the supplied entry platform or federation calendar into other races' documents", () => {
  const links = ["https://files.test/some-other-race.pdf"];
  expect(practicalChildLinks("https://zpn-timing.de/events/", links, { registration_url: "https://zpn-timing.de/events/" })).toEqual([]);
  expect(practicalChildLinks("https://www.cyklistikaszc.sk/sk/cyklokros/kalendar", links, {})).toEqual([]);
});

it("skips a regulation directory and allows a round document to replace it", async () => {
  const { regulationsMayBeReplaced } = await import("@/lib/catalog/practical-enrichment");
  const directory = "https://www.dsergebnis.de/ausschreibungen-rad-net/";
  const guide = "https://club.de/ausschreibung-neuss.pdf";
  expect(practicalSeedUrls({ regulations_url: directory, website_url: "https://club.de/" })).toEqual(["https://club.de/"]);
  expect(regulationsMayBeReplaced(directory, guide)).toBe(true);
  expect(regulationsMayBeReplaced(null, directory)).toBe(false);
});
