import { describe, expect, it, vi } from "vitest";
import {
  enduroSerieParsedEvent,
  isSalHostUrl,
  parseCzechDateRange,
  parseEnduroSerieCalendar,
  parsePoharMtbTable,
  parseSalDetail,
  parseSalList,
  parseSpacTable,
  poharMtbParsedEvent,
  salParsedEvent,
  salPracticalDetails,
  spacParsedEvent,
} from "@/lib/catalog/cz-series";
import { fetchPublic } from "@/lib/http/safe-url";
import { quoteStatesDate } from "@/lib/catalog/quoted-date";
import { practicalDetailsSchema } from "@/lib/practical-details";

describe("Czech series readers (SAL, Pohár MTB, Enduro Série, SPAC)", () => {
  it("parses Czech date ranges with and without fallback year", () => {
    expect(parseCzechDateRange("24.–25. 4. 2027")).toEqual({ startDate: "2027-04-24", endDate: "2027-04-25" });
    expect(parseCzechDateRange("21. – 23. 5.", 2027)).toEqual({ startDate: "2027-05-21", endDate: "2027-05-23" });
    expect(parseCzechDateRange("30. 4. – 2. 5. 2027")).toEqual({ startDate: "2027-04-30", endDate: "2027-05-02" });
  });

  it("parses amaterskaliga.cz (SAL) list and detail with practical details", () => {
    const listHtml = `<table>
      <tr><td>17.04.2027</td><td><a href="/zavody/2027/bilinska-casovka-skfb">Bílinská časovka SKFB</a></td><td><a href="/zavody/2027/bilinska-casovka-skfb">propozice</a></td></tr>
    </table>`;
    const rows = parseSalList(listHtml, "https://www.amaterskaliga.cz/zavody/2027");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      slug: "2027/bilinska-casovka-skfb",
      name: "Bílinská časovka SKFB",
      startDate: "2027-04-17",
    });

    const detHtml = `<h1>Bílinská časovka SKFB 17.04.2027</h1><table>
      <tr><th>Datum konání</th><td>17.04.2027</td></tr>
      <tr><th>Místo konání</th><td>Bílina</td></tr>
      <tr><th>Organizátor</th><td>SK Favorit Bílina</td></tr>
      <tr><th>Telefon</th><td>602 364 146</td></tr>
      <tr><th>E-mail</th><td>skfavorit@seznam.cz</td></tr>
      <tr><th>Web</th><td><a href="https://www.skfavoritbilina.cz/">https://www.skfavoritbilina.cz/</a></td></tr>
      <tr><th>Místo prezetnace</th><td>SDH Bílina</td></tr>
      <tr><th>Čas prezentace</th><td>8:00 - 10:00 hod.</td></tr>
      <tr><th>Místo startu</th><td>na silnici v Bílině, Radovesická ul.</td></tr>
      <tr><th>Čas startu</th><td>11:00 hod.</td></tr>
      <tr><th>Popis trati</th><td>Trasa měří 10 km s převýšením 199 m.</td></tr>
      <tr><th>Délka trati</th><td>10 km</td></tr>
      <tr><th>Ke stažení</th><td><a href="/files/propozice-2027.pdf">PROPOZICE</a></td></tr>
    </table>`;
    const det = parseSalDetail(detHtml, rows[0]!.url);
    const ev = salParsedEvent(rows[0]!, det)!;
    expect(ev).not.toBeNull();
    expect(ev.discipline).toEqual(["tt"]);
    expect(ev.placeText).toBe("Bílina");
    expect(ev.websiteUrl).toBe("https://www.skfavoritbilina.cz/");
    expect(ev.regulationsUrl).toBe("https://www.amaterskaliga.cz/files/propozice-2027.pdf");
    expect(quoteStatesDate(ev.evidence!.quote, "2027-04-17")).toBe(true);

    const pd = salPracticalDetails(rows[0]!, det, "2026-12-29T08:00:00.000Z");
    expect(practicalDetailsSchema.safeParse(pd).success).toBe(true);
    expect(pd.organizer?.value.email).toBe("skfavorit@seznam.cz");
    expect(pd.schedule?.value).toHaveLength(2);
    expect(pd.routes?.value[0]).toMatchObject({ distanceKm: 10, elevationM: 199 });
  });

  it("parses poharmtb.cz cross-country table", () => {
    const html = `<table>
      <tr><th>DATUM</th><th>ZÁVOD</th><th>KATEGORIE</th><th>INFORMACE</th></tr>
      <tr><td>24.–25. 4. 2027</td><td><strong>Město Touškov</strong> Touškovská rokle</td><td>C1</td><td><a href="/docs/touskov-2027.pdf">Propozice</a></td></tr>
      <tr><td>18.–19. 9. 2027</td><td><strong>NMNM</strong> Vysočina aréna</td><td>C1</td><td><a href="https://www.poharmtb.cz/cross-country">Propozice</a></td></tr>
    </table>`;
    const rows = parsePoharMtbTable(html, "https://www.poharmtb.cz/cross-country");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ startDate: "2027-04-24", endDate: "2027-04-25", place: "Město Touškov", uciClass: "c1" });
    expect(rows[0]!.regulationsUrl).toBe("https://www.poharmtb.cz/docs/touskov-2027.pdf");
    expect(rows[1]!.place).toBe("Nové Město na Moravě");
    expect(rows[1]!.regulationsUrl).toBeUndefined();

    const ev = poharMtbParsedEvent(rows[0]!);
    expect(ev.discipline).toEqual(["xco"]);
    expect(quoteStatesDate(ev.evidence!.quote, "2027-04-24")).toBe(true);
    expect(quoteStatesDate(ev.evidence!.quote, "2027-04-25", { role: "end" })).toBe(true);
  });

  it("parses enduroserie.cz calendar list", () => {
    const html = `<article><ul>
      <li>21. – 23. 5. – Enduro Race Kouty</li>
      <li>8. – 10. 10. – Enduro Race Klíny</li>
    </ul></article>`;
    const rows = parseEnduroSerieCalendar(html, "https://www.enduroserie.cz/novinky/2027/", 2027);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ name: "Enduro Race Kouty", startDate: "2027-05-21", endDate: "2027-05-23", place: "Kouty nad Desnou" });
    const ev = enduroSerieParsedEvent(rows[1]!);
    expect(ev.discipline).toEqual(["enduro"]);
    expect(quoteStatesDate(ev.evidence!.quote, "2027-10-08")).toBe(true);
    expect(quoteStatesDate(ev.evidence!.quote, "2027-10-10", { role: "end" })).toBe(true);
  });

  it("parses spac-os.cz calendar table", () => {
    const html = `<table>
      <tr><td>Datum</td><td>Druh</td><td>Název</td><td>Propozice</td><td>Přihlášení</td><td>Seznam</td><td>Výsledky</td></tr>
      <tr><td>18.9. sobota</td><td>časovka do vrchu</td><td>Do vrchu Pusteven + Junior SPAC + MSSC</td><td></td><td><a href="https://mujspac.spac-os.cz/prihlaseni/15">Přihlášení</a></td><td></td><td></td></tr>
    </table>`;
    const rows = parseSpacTable(html, "https://spac-os.cz/sezona-2027/", 2027);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      name: "Do vrchu Pusteven",
      startDate: "2027-09-18",
      discipline: "hill_climb",
      place: "Prostřední Bečva",
      registrationUrl: "https://mujspac.spac-os.cz/prihlaseni/15",
    });
    const ev = spacParsedEvent(rows[0]!);
    expect(ev.discipline).toEqual(["hill_climb"]);
    expect(quoteStatesDate(ev.evidence!.quote, "2027-09-18")).toBe(true);
  });

  it("restricts SAL detail links to https://amaterskaliga.cz and blocks private/redirect SSRF targets", async () => {
    expect(isSalHostUrl("https://www.amaterskaliga.cz/zavody/2027/bilinska-casovka-skfb")).toBe(true);
    expect(isSalHostUrl("https://amaterskaliga.cz/zavody/2027/bilinska-casovka-skfb")).toBe(true);
    expect(isSalHostUrl("http://127.0.0.1/zavody/2027/ssrf")).toBe(false);
    expect(isSalHostUrl("https://evil.example/zavody/2027/ssrf")).toBe(false);

    const maliciousList = `<table>
      <tr><td>17.04.2027</td><td><a href="http://127.0.0.1:8080/zavody/2027/loopback">Loopback</a></td></tr>
      <tr><td>18.04.2027</td><td><a href="http://169.254.169.254/zavody/2027/meta">Metadata</a></td></tr>
      <tr><td>19.04.2027</td><td><a href="https://evil.example/zavody/2027/offhost">Offhost</a></td></tr>
      <tr><td>20.04.2027</td><td><a href="/zavody/2027/valid-race">Valid Race</a></td></tr>
    </table>`;
    const rows = parseSalList(maliciousList, "https://www.amaterskaliga.cz/zavody/2027");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.url).toBe("https://www.amaterskaliga.cz/zavody/2027/valid-race");

    await expect(fetchPublic("http://127.0.0.1/zavody/2027/ssrf")).rejects.toThrow();
    await expect(fetchPublic("http://169.254.169.254/latest/meta-data/")).rejects.toThrow();

    const origFetch = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, {
      status: 302,
      headers: { location: "http://127.0.0.1/internal" },
    })));
    try {
      await expect(fetchPublic("https://93.184.216.34/zavody/2027/redirect")).rejects.toThrow();
    } finally {
      vi.stubGlobal("fetch", origFetch);
    }
  });
});
