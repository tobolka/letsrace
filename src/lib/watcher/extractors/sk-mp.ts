import * as cheerio from "cheerio";
import { normalizeName, type ParsedEvent } from "@/lib/domain";
import { fetchText } from "@/lib/watcher/http";

const SERIES_URL = "http://sk-mp.cz/";
const DISCIPLINES: Record<string, NonNullable<ParsedEvent["discipline"]>> = {
  časovka: ["road", "tt"],
  silnice: ["road", "road_race"],
  maraton: ["road", "gran_fondo"],
  "horský závod": ["road", "road_race"],
  kritérium: ["road", "road_race"],
};

function isoDate(raw: string): string | undefined {
  const match = /^(\d{2})\.(\d{2})\.(20\d{2})$/.exec(raw);
  if (!match) return;
  const iso = `${match[3]}-${match[2]}-${match[1]}`;
  const date = new Date(iso);
  if (Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === iso) return iso;
}

function webUrl(href: string | undefined, base: string): string | undefined {
  if (!href) return;
  const url = URL.parse(href, base);
  if (url && ["http:", "https:"].includes(url.protocol)) return url.href;
}

export function parseSkMpCalendar(url: string, html: string): ParsedEvent[] | null {
  const $ = cheerio.load(html);
  const table = $("table > caption")
    .filter((_, caption) => /^MORAVSKÝ POHÁR\s*-\s*\d+\.\s*ročník$/i.test($(caption).text().trim()))
    .first().parent();
  if (!table.length) return null;

  const events = new Map<string, ParsedEvent>();
  const rows = table.children("tbody").children("tr");
  const headings = rows.first().children("td").map((_, cell) => $(cell).text().trim().toLowerCase()).get();
  if (headings.slice(0, 5).join("|") !== "č.|datum|den|název/místo|typ závodu") return null;

  rows.slice(1).each((_, row) => {
    const cells = $(row).children("td");
    const round = cells.eq(0).text().trim();
    const dateText = cells.eq(1).text().trim();
    const startDate = isoDate(dateText);
    const title = cells.eq(3).text().trim();
    const [name, placeText] = title.split(/\s+\/\s+/, 2);
    const discipline = DISCIPLINES[cells.eq(4).text().trim().toLowerCase()];
    if (!/^\d+$/.test(round) || !startDate || !name || !placeText || !discipline) return;

    const externalId = `sk-mp-${normalizeName(title)}-${startDate}`;
    const organiser = cells.eq(5).text().trim();
    const regulations = /window\.open\(["']([^"']+)["']\)/.exec(cells.eq(8).attr("onclick") ?? "")?.[1];
    const results = cells.eq(9).find('a[href*="page_id=16"][href*="cislo="]').attr("href");
    events.set(externalId, {
      externalId,
      name,
      startDate,
      placeText,
      countryHint: "CZ",
      discipline,
      eventType: "race",
      ...(round !== "0" ? { seriesName: "Moravský pohár", seriesSlug: "moravsky-pohar", seriesWebsite: SERIES_URL } : {}),
      sourceUrl: url,
      websiteUrl: /^https?:\/\//i.test(organiser) ? webUrl(organiser, url) : undefined,
      regulationsUrl: webUrl(regulations, url),
      resultsUrl: webUrl(results, url),
      status: cells.eq(7).text().trim() === "ZRUŠENO" ? "cancelled" : undefined,
      confidence: 0.9,
      evidence: {
        quote: [dateText, cells.eq(2).text().trim(), title].join(" "),
        sourceUrl: url,
        method: "structured_calendar",
        version: "sk-mp-v1",
      },
    });
  });
  return [...events.values()];
}

export async function readSkMp(url: string, html: string): Promise<{ events: ParsedEvent[]; strategy: string }> {
  let events = parseSkMpCalendar(url, html);
  if (events === null && ["/", "/news.php"].includes(new URL(url).pathname)) {
    const $ = cheerio.load(html);
    const href = $('a[href="viewpage.php?page_id=6"]')
      .filter((_, link) => $(link).text().trim() === "Kalendář závodů").first().attr("href");
    const calendarUrl = webUrl(href, url);
    if (calendarUrl) {
      const result = await fetchText(calendarUrl);
      if (!result.ok) return { events: [], strategy: "adapter:sk-mp-calendar-fetch-failed" };
      events = parseSkMpCalendar(calendarUrl, result.text);
    }
  }
  if (events === null) return { events: [], strategy: "adapter:sk-mp-unrecognised-calendar" };
  return { events, strategy: events.length ? "adapter:sk-mp" : "adapter:sk-mp-empty-calendar" };
}
