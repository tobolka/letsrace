import * as cheerio from "cheerio";
import type { ParsedEvent } from "@/lib/domain";
import { normalizeName } from "@/lib/domain";

export interface KolarnaReadResult {
  events: ParsedEvent[];
  reason?: string;
}

export function isKolarnaOderskyPoharUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (host !== "kolarna.eu" && host !== "www.kolarna.eu") return false;
    return /odersky-pohar/i.test(parsed.pathname);
  } catch {
    return false;
  }
}

function validIsoDate(dayStr: string, monthStr: string, yearStr: string): string | null {
  const day = Number(dayStr);
  const month = Number(monthStr);
  const year = Number(yearStr);
  if (!Number.isInteger(day) || !Number.isInteger(month) || !Number.isInteger(year)) return null;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const iso = `${yearStr}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const check = new Date(`${iso}T12:00:00Z`);
  if (!Number.isFinite(check.getTime()) || check.toISOString().slice(0, 10) !== iso) return null;
  return iso;
}

function cleanStopLabel(raw: string): { label: string; placeText: string; countryHint: string } {
  const withoutContact = raw.replace(/\(\s*kont:[^)]*\)/gi, "").trim();
  const isPoland = /\(\s*PL\s*\)/i.test(withoutContact);
  const label = withoutContact
    .replace(/\(\s*PL\s*\)/gi, "")
    .replace(/\(\s*(?:KOLÁRNA|ACS\s+DRAK\s+VRBNO)\s*\)/gi, "")
    .replace(/\s+/g, " ")
    .trim();

  let placeText = label
    .replace(/\s*[–—-]\s*VELKÉ\s+FINÁLE\s*$/i, "")
    .replace(/\s+(?:I|II|III|IV)\.\s*$/i, "")
    .replace(/^(?:DK|TJ\s+Slezan|ACK)\s+/i, "")
    .replace(/\s+/g, " ")
    .trim();

  if (/^Stará Ves n\.\s*O\.?$/i.test(placeText)) {
    placeText = "Stará Ves nad Ondřejnicí";
  }

  return {
    label,
    placeText: placeText || label,
    countryHint: isPoland ? "PL" : "CZ",
  };
}

/**
 * Parse KOLÁRNA – CBA Oderský pohár season calendar posts on kolarna.eu
 * (e.g. https://www.kolarna.eu/kolarna-cba-odersky-pohar-2026/).
 *
 * Returns empty with a reason on archive listings, results pages, or any page
 * that does not contain an explicit Oderský pohár calendar list with full dates.
 */
export function readKolarnaOderskyPohar(url: string, html: string): KolarnaReadResult {
  const $ = cheerio.load(html);
  const content = $(".entry-content").first();
  if (!content.length) {
    return { events: [], reason: "no_entry_content" };
  }

  const headingText = `${$("title").text()} ${content.find("h1, h2").text()}`;
  if (!/odersk[ýy]\s+poh[áa]r/i.test(headingText)) {
    return { events: [], reason: "not_odersky_pohar_page" };
  }

  const calendarHeading = content
    .find("h2, h3, p")
    .filter((_, el) => /kalend[áa][řr]\s+z[áa]vod[ůu]|seznam\s+z[áa]vod[ůu]/i.test($(el).text()))
    .first();

  if (!calendarHeading.length) {
    return { events: [], reason: "no_calendar_section" };
  }

  const list = calendarHeading.nextAll("ul, ol").first();
  if (!list.length) {
    return { events: [], reason: "no_calendar_list" };
  }

  const events: ParsedEvent[] = [];
  const seen = new Set<string>();

  list.find("li").each((_, el) => {
    const rawLine = $(el).text().replace(/\s+/g, " ").trim();
    if (!rawLine) return;

    const match = rawLine.match(/^(\d{1,2})\.\s*(\d{1,2})\.\s*(20\d{2})\s*[–—-]\s*(.+)$/);
    if (!match) return;

    const startDate = validIsoDate(match[1], match[2], match[3]);
    if (!startDate) return;

    const { label, placeText, countryHint } = cleanStopLabel(match[4]);
    if (!label || label.length < 2) return;

    const name = `Oderský pohár — ${label}`;
    const externalId = `kolarna-odersky-${startDate}-${normalizeName(label)}`;
    if (seen.has(externalId)) return;
    seen.add(externalId);

    events.push({
      externalId,
      name,
      startDate,
      placeText,
      countryHint,
      discipline: ["cx"],
      audience: "mixed",
      seriesName: "Oderský pohár",
      seriesSlug: "odersky-pohar",
      sourceUrl: url,
      websiteUrl: url,
      confidence: 0.92,
      evidence: {
        quote: rawLine,
        sourceUrl: url,
        method: "kolarna-odersky-pohar-calendar",
        version: "1",
      },
    });
  });

  if (!events.length) {
    return { events: [], reason: "no_dated_races_in_calendar" };
  }
  return { events };
}

export function parseKolarnaOderskyPohar(url: string, html: string): ParsedEvent[] {
  return readKolarnaOderskyPohar(url, html).events;
}
