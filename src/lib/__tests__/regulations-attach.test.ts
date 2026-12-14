import { afterEach, describe, expect, it, vi } from "vitest";
import { extractEvents } from "@/lib/watcher/core";
import { attachRegulationsUrl } from "@/lib/watcher/regulations-url";

const PDF = "https://bavsesportem.cz/wp-content/uploads/2026/07/propozice_xco_chocen_6_2026.pdf";
const banner = `<a href="${PDF}">Propozice</a>`;

describe("a page-level regulations link", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("goes to the only race on a page", () => {
    expect(attachRegulationsUrl("https://bavsesportem.cz/xco-chocen-6/", banner, [{}])).toEqual([{ regulationsUrl: PDF }]);
  });

  it("is shared by the races of one series", () => {
    const events = [{ seriesName: "Cup" }, { seriesName: "Cup" }];
    expect(attachRegulationsUrl("https://cup.cz/", banner, events).map((e) => (e as { regulationsUrl?: string }).regulationsUrl))
      .toEqual([PDF, PDF]);
  });

  it("is never copied to the races of a calendar", () => {
    const events = [{}, {}, { regulationsUrl: "https://own.cz/propozice.pdf" }];
    expect(attachRegulationsUrl("https://calendar.cz/", banner, events)).toEqual(events);
    const mixed = [{ seriesName: "Cup" }, {}];
    expect(attachRegulationsUrl("https://calendar.cz/", banner, mixed)).toEqual(mixed);
  });

  it("stays off a whole calendar even when it yields a single race", async () => {
    const html = `${banner}<div class="card-calendar"><h3>11. 07. 2026</h3><div class="card-calendar__info__top"><ul>
      <li><a>XCM</a></li><li><a>Kamenice</a></li><li><a href="/clanek/ratajska-40">Ratajská 40</a></li></ul></div></div>`;
    // The mtbs adapter pages through the season over the network; the test has none.
    vi.stubGlobal("fetch", async () => new Response(""));
    const result = await extractEvents("https://mtbs.cz/sekce/kalendar", html, { ai: false });
    expect(result.strategy).toBe("adapter:mtbs");
    expect(result.events.map((e) => e.regulationsUrl)).toEqual([undefined]);
  });
});
