import { describe, expect, it, vi } from "vitest";
import {
  enrichRadmarathonFromDetailPages,
  parseRadmarathon,
  parseRadmarathonDetail,
} from "@/lib/watcher/extractors/radmarathon";
import type { ParsedEvent } from "@/lib/domain";

describe("radmarathon.at extractor", () => {
  it("parses Central European cycling races and skips triathlons and non-European countries", () => {
    const html = `<ul>
      <li class="menu"><a href="detail_event.php?rmlang=de&amp;id=502" title="Stupava Winter MTB Trophy | Bratislava"><span class="blacktitle"><span class="newslistdate">16.01.2027<br /></span>Stupava Winter MTB Trophy<br /><img src="../pictures/sk.gif" alt="Slowakei" class="terminlist"> Bratislava (SK) <span class="newslistdate">- Offroad - MA</span></span></a></li>
      <li class="menu"><a href="detail_event.php?rmlang=de&amp;id=170" title="Cyclocross Cup-Finale | Salzburg"><span class="blacktitle"><span class="newslistdate">09.01.2027 - 10.01.2027<br /></span>Cyclocross Cup-Finale<br /><img src="../pictures/at.gif" alt="Österreich" class="terminlist"> Salzburg (Sbg) <span class="newslistdate">- Offroad - CC</span></span></a></li>
      <li class="menu"><a href="detail_event.php?rmlang=de&amp;id=915" title="Jogllandloipen Nacht-Wintertriathlon | St. Jakob/Walde"><span class="blacktitle"><span class="newslistdate">09.01.2027<br /></span>Jogllandloipen Nacht-Wintertriathlon<br /><img src="../pictures/at.gif" alt="Österreich" class="terminlist"> St. Jakob/Walde <span class="newslistdate">- Offroad - TA</span></span></a></li>
      <li class="menu"><a href="detail_event.php?rmlang=de&amp;id=97" title="Tankwa Trek | Kaleo Manor"><span class="blacktitle"><span class="newslistdate">11.02.2027 - 14.02.2027<br /></span>Tankwa Trek<br /><img src="../pictures/za.gif" alt="Südafrika" class="terminlist"> Kaleo Manor (ZA) <span class="newslistdate">- Offroad - SR</span></span></a></li>
    </ul>`;

    const events = parseRadmarathon("https://www.radmarathon.at/termine/", html);
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({
      externalId: "radmarathon-502-2027-01-16",
      name: "Stupava Winter MTB Trophy",
      startDate: "2027-01-16",
      placeText: "Bratislava",
      countryHint: "SK",
      discipline: ["xcm"],
    });
    expect(events[1]).toMatchObject({
      externalId: "radmarathon-170-2027-01-09",
      startDate: "2027-01-09",
      endDate: "2027-01-10",
      countryHint: "AT",
      discipline: ["cx"],
    });
  });
});

describe("parseRadmarathonDetail", () => {
  it("extracts the official homepage from the real detail table markup", () => {
    const html = `<table>
      <tr>
        <td class="label">E-Mail</td>
        <td class="content"><a href="mailto:organisation@spiralmtb.eu" title="Email an organisation@spiralmtb.eu">organisation@spiralmtb.eu</a></td>
      </tr>
      <tr>
        <td class="label">Homepage</td>
        <td class="content"><a href="https://spiralmtb.eu/en" title="Link zu spiralmtb.eu/en (Neues Browserfenster)" target="_blank" class="longword">spiralmtb.eu/en</a></td>
      </tr>
    </table>`;

    expect(parseRadmarathonDetail(html)).toEqual({
      websiteUrl: "https://spiralmtb.eu/en",
    });
  });

  it("ignores radmarathon.at self-links, facebook.com, mailto, and javascript links", () => {
    const html = `<table>
      <tr><td class="label">Website</td><td class="content"><a href="mailto:info@example.com">mail</a></td></tr>
      <tr><td class="label">Web</td><td class="content"><a href="javascript:void(0)">js</a></td></tr>
      <tr><td class="label">Homepage</td><td class="content"><a href="https://www.radmarathon.at/termine/detail_event.php?id=1022">self</a></td></tr>
      <tr><td class="label">Website</td><td class="content"><a href="https://www.facebook.com/spiralmtb">fb</a></td></tr>
    </table>`;

    expect(parseRadmarathonDetail(html)).toEqual({});
  });

  it("strips utm_*, fbclid, and gclid tracking parameters", () => {
    const html = `<table>
      <tr>
        <td class="label">Homepage</td>
        <td class="content"><a href="https://spiralmtb.eu/en?utm_source=radmarathon&utm_medium=calendar&fbclid=abc&gclid=xyz&lang=en">spiralmtb</a></td>
      </tr>
    </table>`;

    expect(parseRadmarathonDetail(html)).toEqual({
      websiteUrl: "https://spiralmtb.eu/en?lang=en",
    });
    expect(
      parseRadmarathonDetail(
        `<table><tr><td class="label">Homepage</td><td class="content"><a href="https://spiralmtb.eu/?utm_source=radmarathon">site</a></td></tr></table>`,
      ),
    ).toEqual({
      websiteUrl: "https://spiralmtb.eu/",
    });
  });
});

describe("enrichRadmarathonFromDetailPages", () => {
  const baseEvent = (over: Partial<ParsedEvent>): ParsedEvent => ({
    externalId: "radmarathon-1022-2099-06-15",
    name: "Spiral MTB",
    startDate: "2099-06-15",
    placeText: "Leogang",
    countryHint: "AT",
    discipline: ["xcm"],
    audience: "mixed",
    sourceUrl: "https://www.radmarathon.at/termine/detail_event.php?rmlang=de&id=1022",
    confidence: 0.85,
    ...over,
  });

  it("sets websiteUrl on upcoming events while keeping sourceUrl on detail_event.php", async () => {
    const events = [
      baseEvent({
        externalId: "radmarathon-past-2020-01-01",
        startDate: "2020-01-01",
        sourceUrl: "https://www.radmarathon.at/termine/detail_event.php?rmlang=de&id=1",
      }),
      baseEvent({
        externalId: "radmarathon-1022-2099-06-15",
        startDate: "2099-06-15",
        sourceUrl: "https://www.radmarathon.at/termine/detail_event.php?rmlang=de&id=1022",
      }),
      baseEvent({
        externalId: "radmarathon-1023-2099-07-01",
        startDate: "2099-07-01",
        sourceUrl: "https://www.radmarathon.at/termine/detail_event.php?rmlang=de&id=1023",
      }),
      baseEvent({
        externalId: "radmarathon-1024-2099-08-01",
        startDate: "2099-08-01",
        sourceUrl: "https://www.radmarathon.at/termine/detail_event.php?rmlang=de&id=1024",
      }),
    ];

    const fetchHtml = vi.fn(async (url: string) => {
      if (url.includes("id=1022")) {
        return `<table><tr><td class="label">Homepage</td><td class="content"><a href="https://spiralmtb.eu/en">spiralmtb.eu/en</a></td></tr></table>`;
      }
      if (url.includes("id=1023")) {
        throw new Error("network timeout");
      }
      return null;
    });

    const enriched = await enrichRadmarathonFromDetailPages(events, fetchHtml, {
      max: 2,
      concurrency: 2,
    });

    // Past event and events beyond max=2 are not fetched.
    expect(fetchHtml).toHaveBeenCalledTimes(2);
    expect(fetchHtml).toHaveBeenCalledWith(
      "https://www.radmarathon.at/termine/detail_event.php?rmlang=de&id=1022",
    );
    expect(fetchHtml).toHaveBeenCalledWith(
      "https://www.radmarathon.at/termine/detail_event.php?rmlang=de&id=1023",
    );

    expect(enriched[0]!.websiteUrl).toBeUndefined();
    expect(enriched[1]!.websiteUrl).toBe("https://spiralmtb.eu/en");
    expect(enriched[1]!.sourceUrl).toBe(
      "https://www.radmarathon.at/termine/detail_event.php?rmlang=de&id=1022",
    );
    expect(enriched[2]!.websiteUrl).toBeUndefined();
    expect(enriched[3]!.websiteUrl).toBeUndefined();
  });
});
