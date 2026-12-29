import { isGenericMediaUrl } from "@/lib/catalog/generic-media";
import { describe, expect, it } from "vitest";
import {
  isAggregatorUrl,
  isCalendarPage,
  publicRaceUrl,
  publicRegulationsUrl,
  resolveEventOutboundUrls,
} from "@/lib/watcher/public-url";

describe("organiser site over a calendar page", () => {
  it("keeps the organiser's site when a calendar is read again", async () => {
    const { preferDeeperOfficialUrl } = await import("@/lib/watcher/public-url");
    expect(preferDeeperOfficialUrl("https://odjazd.pl/wydarzenie/abc", "https://wanogagravel.pl/")).toBe("https://wanogagravel.pl/");
    expect(preferDeeperOfficialUrl("https://wanogagravel.pl/", "https://kalendarzrowerowy.pl/wydarzenie/x/")).toBe("https://wanogagravel.pl/");
  });
});

describe("which page stays as a race's website", () => {
  const racePage = "https://tbcserie.cz/kalendar-2026/zavod-203/";
  it("a homepage of another site never replaces a race's own page", async () => {
    const { preferDeeperOfficialUrl } = await import("@/lib/watcher/public-url");
    expect(preferDeeperOfficialUrl("http://www.sumator.cz/", racePage)).toBe(racePage);
    expect(preferDeeperOfficialUrl("http://www.tbcserie.cz/", "https://spsvd.cz/hurecky-krpal-2026")).toBe("https://spsvd.cz/hurecky-krpal-2026");
  });
  it("a race's own page replaces a homepage", async () => {
    const { preferDeeperOfficialUrl } = await import("@/lib/watcher/public-url");
    expect(preferDeeperOfficialUrl(racePage, "http://www.tbcserie.cz/")).toBe(racePage);
    expect(preferDeeperOfficialUrl(racePage, "https://www.ckjihoceskenadeje.cz/")).toBe(racePage);
  });
  it("two pages of different sites do not take turns", async () => {
    const { preferDeeperOfficialUrl } = await import("@/lib/watcher/public-url");
    const other = "https://spsvd.cz/hurecky-krpal-2026";
    expect(preferDeeperOfficialUrl(other, racePage)).toBe(racePage);
    expect(preferDeeperOfficialUrl(racePage, other)).toBe(other);
  });
  it("a calendar's page gives way to any page of the race's own", async () => {
    const { preferDeeperOfficialUrl } = await import("@/lib/watcher/public-url");
    const calendar = "https://kalendar.winspace.cz/kalendar/2026-tbc-serie-2026-1a27d1e2";
    expect(preferDeeperOfficialUrl(calendar, racePage)).toBe(racePage);
    expect(preferDeeperOfficialUrl(racePage, calendar)).toBe(racePage);
  });
});

describe("the website button of a race page", () => {
  const sources = ["https://kalendar.winspace.cz/kalendar/2026-tbc-serie-2026-a6164f39", "https://tbcserie.cz/kalendar-2026/zavod-217/", "https://maraton.cz/terminovka"];
  it("keeps the race's own stored page, whatever its sources are", async () => {
    const { resolveEventOutboundUrls } = await import("@/lib/watcher/public-url");
    expect(resolveEventOutboundUrls({ websiteUrl: "https://tbcserie.cz/kalendar-2026/zavod-216/", sourceUrls: sources }).websiteUrl).toBe("https://tbcserie.cz/kalendar-2026/zavod-216/");
  });
  it("never lands on a calendar when a source is the race's own page", async () => {
    const { resolveEventOutboundUrls } = await import("@/lib/watcher/public-url");
    expect(resolveEventOutboundUrls({ websiteUrl: "http://www.tbcserie.cz/", sourceUrls: ["https://kalendar.winspace.cz/kalendar/x", "https://tbcserie.cz/kalendar-2026/zavod-203/"] }).websiteUrl).toBe("https://tbcserie.cz/kalendar-2026/zavod-203/");
  });
  it("replaces a calendar's page with a known race page", async () => {
    const { resolveEventOutboundUrls } = await import("@/lib/watcher/public-url");
    expect(resolveEventOutboundUrls({ websiteUrl: "https://kalendar.winspace.cz/kalendar/x", sourceUrls: ["https://tbcserie.cz/kalendar-2026/zavod-203/"] }).websiteUrl).toBe("https://tbcserie.cz/kalendar-2026/zavod-203/");
  });
  it("leaves an organiser's homepage rather than sending riders to a price list, an FAQ or another site", async () => {
    const { resolveEventOutboundUrls } = await import("@/lib/watcher/public-url");
    expect(resolveEventOutboundUrls({ websiteUrl: "https://szutrypremium.pl/", sourceUrls: ["https://szutrypremium.pl/ceny/"] }).websiteUrl).toBe("https://szutrypremium.pl/");
    expect(resolveEventOutboundUrls({ websiteUrl: "https://www.ostalbgravel.de/", sourceUrls: ["https://www.ostalbgravel.de/alle-infos/faq-s/"] }).websiteUrl).toBe("https://www.ostalbgravel.de/");
    expect(resolveEventOutboundUrls({ websiteUrl: "https://zavod.cz/", sourceUrls: ["https://jiny-kalendar.cz/zavod/123"] }).websiteUrl).toBe("https://zavod.cz/");
  });
});

describe("the results link", () => {
  it("points at the timing server once the race has started, and not before", async () => {
    const { resolveEventOutboundUrls } = await import("@/lib/watcher/public-url");
    const race = { registrationUrl: "https://maraton.cz/terminovka/entry/571" };
    expect(resolveEventOutboundUrls({ ...race, startDate: "2026-11-07", today: "2026-11-07" }).resultsUrl).toBe("https://maraton.cz/");
    expect(resolveEventOutboundUrls({ ...race, startDate: "2026-11-07", today: "2026-11-06" }).resultsUrl).toBeNull();
    expect(resolveEventOutboundUrls({ registrationUrl: "https://my.raceresult.com/386744/", startDate: "2026-01-01", today: "2026-11-06" }).resultsUrl).toBe("https://my.raceresult.com/386744/");
  });
  it("prefers the race's own results and guesses nothing for an unknown entry page", async () => {
    const { resolveEventOutboundUrls } = await import("@/lib/watcher/public-url");
    expect(resolveEventOutboundUrls({ registrationUrl: "https://maraton.cz/x", resultsUrl: "https://a.cz/vysledky", startDate: "2026-01-01", today: "2026-11-06" }).resultsUrl).toBe("https://a.cz/vysledky");
    expect(resolveEventOutboundUrls({ registrationUrl: "https://klub.cz/prihlaska", startDate: "2026-01-01", today: "2026-11-06" }).resultsUrl).toBeNull();
  });
});

describe("a race with no organiser page", () => {
  it("links the federation's race page or the calendar it was stored with", () => {
    const out = resolveEventOutboundUrls({
      websiteUrl: "https://rideandrest.net/manifestazione/campionato-mondiale-master-ciclocross-2026/",
      regulationsUrl: "https://members.federciclismo.it/race/detail/182526",
    });
    expect(out.websiteUrl).toBeNull();
    expect(out.listingUrl).toBe("https://members.federciclismo.it/race/detail/182526");
  });
  it("links the UCI's page for the competition", () => {
    const out = resolveEventOutboundUrls({ websiteUrl: "https://www.uci.org/competition-details/2027/PIS/80865" });
    expect(out.websiteUrl).toBeNull();
    expect(out.listingUrl).toBe("https://www.uci.org/competition-details/2027/PIS/80865");
  });
  it("links a stored calendar page when it is the only address", () => {
    const out = resolveEventOutboundUrls({ websiteUrl: "https://rideandrest.net/manifestazione/some-race-2026/" });
    expect(out.listingUrl).toBe("https://rideandrest.net/manifestazione/some-race-2026/");
  });
});

describe("aggregator and dump hosts", () => {
  it("treats radmarathon.at event pages as aggregator calendar pages, never official websites", () => {
    const url = "https://www.radmarathon.at/termine/detail_event.php?rmlang=de&id=1022";
    expect(publicRaceUrl(url)).toBeNull();
    expect(isAggregatorUrl(url)).toBe(true);
    expect(isCalendarPage(url)).toBe(true);
  });

  it("treats uci-competition.tech.uci.ch as a dump listing, never an official website", () => {
    expect(
      publicRaceUrl("https://uci-competition.tech.uci.ch/competitions/4fa9f103-5886-47e0-9ccd-a43ecebb4f5e"),
    ).toBeNull();
  });
});

describe("publicRegulationsUrl", () => {
  it("discards leaked navigation links at the public and fast-track boundary", () => {
    const directory = "https://www.dsergebnis.de/ausschreibungen-rad-net/";
    const correct = "https://club.de/ausschreibung-neuss.pdf";
    expect(publicRegulationsUrl(directory, correct)).toBe(correct);
    expect(resolveEventOutboundUrls({ websiteUrl: "https://club.de/", regulationsUrl: directory }).regulationsUrl).toBeNull();
  });
  it("allows FCI race detail URLs as regulationsUrl while keeping them out of websiteUrl", () => {
    const fciUrl = "https://members.federciclismo.it/race/detail/183524";
    expect(publicRaceUrl(fciUrl)).toBeNull();
    expect(publicRegulationsUrl(fciUrl)).toBe(fciUrl);

    const out = resolveEventOutboundUrls({
      websiteUrl: "https://granfondogimondi.it",
      regulationsUrl: fciUrl,
    });
    expect(out.websiteUrl).toBe("https://granfondogimondi.it");
    expect(out.regulationsUrl).toBe(fciUrl);
  });

  it("allows rad-net.de Ausschreibung, detail, and PDF URLs as regulationsUrl while rejecting them as websiteUrl", () => {
    const radNetUrls = [
      "https://www.rad-net.de/rad-net-portal/rad-net-ausschreibungen.htm?ID_Veranstaltung=43824",
      "https://www.rad-net.de/rad-net-portal/a.htm?url=mode%3Dascr_detail",
      "https://static.rad-net.de/html/bdr/generalausschreibungen/2026/ga-bl-cyclo-cross_26-27.pdf",
    ];
    for (const url of radNetUrls) {
      expect(publicRaceUrl(url), url).toBeNull();
      expect(publicRegulationsUrl(url), url).toBe(url);
      const out = resolveEventOutboundUrls({
        websiteUrl: "https://club-race.de/",
        regulationsUrl: url,
      });
      expect(out.websiteUrl, url).toBe("https://club-race.de/");
      expect(out.regulationsUrl, url).toBe(url);
    }
  });

  it("still rejects non-HTTP, social, login, generic dump/aggregator, and non-detail federation URLs", () => {
    for (const url of [
      "javascript:alert(1)",
      "https://www.facebook.com/race",
      "https://example.cz/konto/login",
      "https://maraton.cz/terminovka",
      "https://www.rad-net.de/",
      "https://members.federciclismo.it/race",
      "https://members.federciclismo.it/race/detail/183280/logo.png",
    ]) {
      expect(publicRegulationsUrl(url), url).toBeNull();
    }
  });
});

it("keeps the Sobotka website once while preserving a separate regulations section", () => {
  const websiteUrl = "https://detskymtbcup.cz/sobotka-p2/";
  const regulationsUrl = "https://www.detskymtbcup.cz/sobotka-p2/";
  expect(resolveEventOutboundUrls({ websiteUrl, regulationsUrl })).toMatchObject({ websiteUrl, regulationsUrl: null });
  const section = regulationsUrl + "#propozice";
  expect(resolveEventOutboundUrls({ websiteUrl, regulationsUrl: section }).regulationsUrl).toBe(section);
});

describe("federation destinations from Cyklokalendář", () => {
  const calendar = "https://cyklokalendar.cz/cs/race/velka-bites-brno-velke-bites-yk8jz5then";
  const cup = "https://www.czechcyclingfederation.com/events/skoda-cup/";
  it("uses the original race page and never falls back to the aggregator", () => {
    expect(publicRaceUrl(cup, calendar)).toBe(cup);
    expect(resolveEventOutboundUrls({ websiteUrl: calendar, sourceUrls: [cup] }).websiteUrl).toBe(cup);
    expect(resolveEventOutboundUrls({ websiteUrl: calendar, sourceUrls: [calendar] })).toMatchObject({ websiteUrl: null, listingUrl: null });
    expect(isGenericMediaUrl("https://cyklokalendar.cz/icons/apple-touch-icon.png")).toBe(true);
    expect(isGenericMediaUrl("https://cyklokalendar.cz/preview/cs/yk8jz5then.png?v=123")).toBe(true);
  });

  it("accepts details, while keeping directories and login pages out", () => {
    const it = "https://www.federciclismo.it/ricerca-gare/dettaglio-gara/";
    const at = "https://cyclingaustria.at/index.php?option=com_events&view=event";
    for (const url of [it + "?raceid=183191", at + "&id=4E559FC4E8DA49A698F1BEF6DAACCBB2"]) {
      expect(publicRaceUrl(url)).toBe(url);
    }
    for (const url of [it, at, "https://www.czechcyclingfederation.com/events/", "https://portal.czechcyclingfederation.com/events/skoda-cup/"]) {
      expect(publicRaceUrl(url)).toBeNull();
    }
  });
});
