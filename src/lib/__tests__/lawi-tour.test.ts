import { describe, expect, it } from "vitest";
import { extractWithAdapter } from "@/lib/watcher/extractors/adapters";
import { parseLawiTourCalendar } from "@/lib/watcher/extractors/cz-calendars";

const URL = "https://lawi-tour.cz/kalendar/";

const SAMPLE_HTML = `
<main>
  <h1>Kalendář Gravel Bohemia Cup 2027</h1>
  <div class="kal-seznam">
    <div class="wp-block-group kal-zavod kal-datum-2027-04-25">
      <p>25.</p><p>dubna 2027</p>
      <h3>1. Lawi Tour GT</h3>
      <p>Jabkenice · neděle</p>
      <a href="https://lawi-tour.cz/lawi-tour-gt/">Detail závodu</a>
    </div>
    <div class="wp-block-group kal-zavod kal-datum-2027-06-19">
      <p>19.</p><p>června 2027</p>
      <h3>2. Sensor Cyklo Maštale</h3>
      <p>Proseč · sobota</p>
      <a href="https://www.cyklomastale.cz/cs">Detail závodu</a>
    </div>
    <div class="wp-block-group kal-zavod kal-datum-2027-07-10">
      <p>10.</p><p>července 2027</p>
      <h3>3. závod – bude upřesněn</h3>
      <p>místo bude upřesněno · sobota</p>
      <p>Detaily brzy</p>
    </div>
    <div class="wp-block-group kal-zavod kal-datum-2027-09-18">
      <p>18.</p><p>září 2027</p>
      <h3>4. Gravel Telč – finále</h3>
      <p>Telč · sobota</p>
      <p>Detaily brzy</p>
    </div>
  </div>
</main>
`;

describe("parseLawiTourCalendar", () => {
  it("extracts named rounds and skips placeholder rows", () => {
    const events = parseLawiTourCalendar(URL, SAMPLE_HTML);
    expect(events).toHaveLength(3);
    expect(events.map((e) => [e.startDate, e.name, e.placeText, e.websiteUrl])).toEqual([
      ["2027-04-25", "Lawi Tour GT", "Jabkenice", "https://lawi-tour.cz/lawi-tour-gt/"],
      ["2027-06-19", "Sensor Cyklo Maštale", "Proseč", "https://www.cyklomastale.cz/cs"],
      ["2027-09-18", "Gravel Telč – finále", "Telč", "https://lawi-tour.cz/kalendar/"],
    ]);
    for (const ev of events) {
      expect(ev.seriesName).toBe("Gravel Bohemia Cup 2027");
      expect(ev.seriesSlug).toBe("gravel-bohemia-cup-2027");
      expect(ev.discipline).toEqual(["gravel"]);
      expect(ev.countryHint).toBe("CZ");
    }
  });

  it("routes lawi-tour.cz/kalendar/ through extractWithAdapter", async () => {
    const out = await extractWithAdapter("lawi-tour.cz", URL, SAMPLE_HTML);
    expect(out?.strategy).toBe("adapter:lawi-tour-kalendar");
    expect(out?.events).toHaveLength(3);
  });
});
