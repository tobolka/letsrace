import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { extractWithAdapter } from "@/lib/watcher/extractors/adapters";
import { fetchText } from "@/lib/watcher/http";
import { parseSkMpCalendar } from "@/lib/watcher/extractors/sk-mp";

vi.mock("@/lib/watcher/http", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/watcher/http")>(),
  fetchText: vi.fn(),
}));

const calendarUrl = "http://sk-mp.cz/viewpage.php?page_id=6";
const calendar = readFileSync(new URL("./fixtures/sk-mp/calendar.html", import.meta.url), "utf8");
const news = readFileSync(new URL("./fixtures/sk-mp/news.html", import.meta.url), "utf8");

describe("Moravský pohár calendar", () => {
  it("reads the dates and venues listed in the official calendar, excluding the awards ceremony", () => {
    const events = parseSkMpCalendar(calendarUrl, calendar)!;
    expect(events.map(({ name, startDate, placeText }) => [name, startDate, placeText])).toEqual([
      ["Skřítek", "2026-05-08", "Sobotín"],
      ["Bikepower cup", "2026-05-16", "Moravská Třebová"],
      ["Mamut Tour", "2026-05-23", "Přerov"],
      ["Králická časovka", "2026-05-30", "Králíky"],
      ["Masná hora", "2026-06-07", "Klášterec"],
      ["Buldočí časovka", "2026-06-14", "Rapotín"],
      ["Králické okruhy", "2026-06-20", "Králíky"],
      ["Divoká Orlice", "2026-07-12", "České Petrovice"],
      ["MČR SAC", "2026-07-18", "Trnov"],
      ["MČR SAC", "2026-07-19", "Trnov"],
      ["Suchý vrch", "2026-08-15", "Červená voda"],
      ["Energotis", "2026-08-22", "Kouty nad Desnou"],
      ["Okolo Malína", "2026-08-30", "Nový Malín"],
      ["Rájec - Hynčina", "2026-09-05", "Rájec"],
      ["Lázek", "2026-09-19", "Moravská Třebová"],
      ["Kritérium", "2026-12-31", "Žamberk"],
    ]);
    expect(events[0]).toMatchObject({
      discipline: ["road", "tt"],
      regulationsUrl: "http://sk-mp.cz/propozice/Propozice%20Sk%C5%99%C3%ADtek%202026.pdf",
      evidence: { sourceUrl: calendarUrl, quote: "08.05.2026 pá Skřítek / Sobotín" },
    });
    expect(events[2]).toMatchObject({ websiteUrl: "https://miko-cycles.cz/mamut/mamut-tour/" });
    expect(events[8]).toMatchObject({ discipline: ["road", "tt"] });
    expect(events[9]).toMatchObject({ discipline: ["road", "road_race"] });
    expect(events[15]).toMatchObject({ status: "cancelled" });
    expect(new Set(events.map(({ externalId }) => externalId)).size).toBe(events.length);
  });

  it("follows the calendar link from the watched homepage and does not parse the news", async () => {
    expect(parseSkMpCalendar("http://sk-mp.cz/news.php", news)).toBeNull();
    vi.mocked(fetchText).mockResolvedValueOnce({ ok: true, status: 200, text: calendar });
    const result = await extractWithAdapter("sk-mp.cz", "http://sk-mp.cz/", news);
    expect(fetchText).toHaveBeenCalledWith(calendarUrl);
    expect(result).toMatchObject({ strategy: "adapter:sk-mp" });
    expect(result?.events).toEqual(parseSkMpCalendar(calendarUrl, calendar));
  });

  it("rejects incomplete dates and distinguishes an empty calendar from an unrelated page", async () => {
    const withoutFullDates = calendar.replace(/(\d{2}\.\d{2}\.)2026(?=<\/td>)/g, "$1");
    expect(await extractWithAdapter("sk-mp.cz", calendarUrl, withoutFullDates))
      .toEqual({ events: [], strategy: "adapter:sk-mp-empty-calendar" });
    expect(await extractWithAdapter("sk-mp.cz", calendarUrl, "<h1>2027</h1>"))
      .toEqual({ events: [], strategy: "adapter:sk-mp-unrecognised-calendar" });
  });
});
