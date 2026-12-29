import { load } from "cheerio";
import type { Discipline, ParsedEvent } from "@/lib/domain";
import type { PracticalDetails } from "@/lib/practical-details";
import type { UciClass } from "@/lib/taxonomy";
import { foldCzech, inferCzechDiscipline, parseCzechDate } from "@/lib/catalog/cz-timing-portals";

function clean(raw: string): string {
  return raw.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
}

function resolveUrl(href: string | undefined, base: string): string | undefined {
  if (!href) return undefined;
  const trimmed = href.trim();
  if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("javascript:") || trimmed.startsWith("mailto:")) return undefined;
  try {
    const u = new URL(trimmed, base);
    if (!["http:", "https:"].includes(u.protocol)) return undefined;
    return u.toString();
  } catch {
    return undefined;
  }
}

function validIso(y: number, m: number, d: number): string | null {
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const iso = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const dt = new Date(`${iso}T00:00:00Z`);
  return Number.isFinite(dt.getTime()) && dt.toISOString().slice(0, 10) === iso ? iso : null;
}

/** Parses `24.–25. 4. 2027` or `21. – 23. 5.` (with fallback year) into `{ startDate, endDate }`. */
export function parseCzechDateRange(raw: string, fallbackYear?: number): { startDate: string; endDate?: string } | null {
  const s = clean(raw);
  const fullCrossMonth = s.match(/\b(\d{1,2})\.\s*(\d{1,2})\.\s*[-–—]\s*(\d{1,2})\.\s*(\d{1,2})\.\s*(20\d{2})\b/);
  if (fullCrossMonth) {
    const y = Number(fullCrossMonth[5]);
    const start = validIso(y, Number(fullCrossMonth[2]), Number(fullCrossMonth[1]));
    const end = validIso(y, Number(fullCrossMonth[4]), Number(fullCrossMonth[3]));
    if (start) return { startDate: start, ...(end && end > start ? { endDate: end } : {}) };
  }
  const fullSameMonth = s.match(/\b(\d{1,2})\.\s*[-–—]\s*(\d{1,2})\.\s*(\d{1,2})\.\s*(20\d{2})\b/);
  if (fullSameMonth) {
    const y = Number(fullSameMonth[4]), m = Number(fullSameMonth[3]);
    const start = validIso(y, m, Number(fullSameMonth[1]));
    const end = validIso(y, m, Number(fullSameMonth[2]));
    if (start) return { startDate: start, ...(end && end > start ? { endDate: end } : {}) };
  }
  if (fallbackYear) {
    const shortCrossMonth = s.match(/\b(\d{1,2})\.\s*(\d{1,2})\.\s*[-–—]\s*(\d{1,2})\.\s*(\d{1,2})\.(?!\d)/);
    if (shortCrossMonth) {
      const start = validIso(fallbackYear, Number(shortCrossMonth[2]), Number(shortCrossMonth[1]));
      const end = validIso(fallbackYear, Number(shortCrossMonth[4]), Number(shortCrossMonth[3]));
      if (start) return { startDate: start, ...(end && end > start ? { endDate: end } : {}) };
    }
    const shortSameMonth = s.match(/\b(\d{1,2})\.\s*[-–—]\s*(\d{1,2})\.\s*(\d{1,2})\.(?!\d)/);
    if (shortSameMonth) {
      const m = Number(shortSameMonth[3]);
      const start = validIso(fallbackYear, m, Number(shortSameMonth[1]));
      const end = validIso(fallbackYear, m, Number(shortSameMonth[2]));
      if (start) return { startDate: start, ...(end && end > start ? { endDate: end } : {}) };
    }
  }
  const single = parseCzechDate(s, fallbackYear);
  return single ? { startDate: single } : null;
}

// ── 1. Severočeská amatérská liga (amaterskaliga.cz) ─────────────────────────

export type SalListRow = {
  slug: string;
  name: string;
  startDate: string;
  url: string;
  rawQuote: string;
};

export type SalDetail = {
  name?: string;
  startDate?: string;
  place?: string;
  organizer?: string;
  phone?: string;
  email?: string;
  websiteUrl?: string;
  presentationPlace?: string;
  presentationTime?: string;
  startPlace?: string;
  startTime?: string;
  distanceKm?: number;
  elevationM?: number;
  regulationsUrl?: string;
  mapUrl?: string;
  rawRowText: string;
};

export function isSalHostUrl(url: string): boolean {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    return u.protocol === "https:" && (host === "amaterskaliga.cz" || host === "www.amaterskaliga.cz");
  } catch {
    return false;
  }
}

export function parseSalList(html: string, listUrl: string): SalListRow[] {
  const $ = load(html);
  const out: SalListRow[] = [];
  const seen = new Set<string>();

  $("table tr").each((_, tr) => {
    const text = $(tr).find("th, td").map((__, c) => clean($(c).text())).get().join(" ");
    const date = parseCzechDate(text);
    if (!date) return;
    const link = $(tr).find('a[href*="/zavody/"]').first();
    const href = resolveUrl(link.attr("href"), listUrl);
    if (!href || !isSalHostUrl(href)) return;
    const slugMatch = href.match(/\/zavody\/(20\d{2}\/[^/?#]+)/i);
    if (!slugMatch) return;
    const slug = slugMatch[1]!.toLowerCase();
    if (seen.has(slug)) return;
    const name = clean(link.text());
    if (!name || /^(?:propozice|v[yý]sledky)$/i.test(name)) return;
    seen.add(slug);
    out.push({ slug, name, startDate: date, url: href, rawQuote: text.slice(0, 220) });
  });

  return out;
}

export function parseSalDetail(html: string, detailUrl: string): SalDetail {
  const $ = load(html);
  const detail: SalDetail = { rawRowText: "" };
  const lines: string[] = [];
  const h1 = clean($("h1").first().text());
  if (h1) {
    detail.name = h1.replace(/\s+\d{1,2}\.\d{1,2}\.20\d{2}$/, "").trim();
    lines.push(h1);
  }
  $("table tr").each((_, tr) => {
    const cells = $(tr).find("th, td");
    if (cells.length < 2) return;
    const label = foldCzech(clean(cells.eq(0).text()));
    const valCell = cells.eq(1);
    const val = clean(valCell.text());
    if (!val) return;
    lines.push(`${clean(cells.eq(0).text())}: ${val}`);

    if (label.includes("datum konani")) {
      detail.startDate = parseCzechDate(val) ?? detail.startDate;
    } else if (label.includes("misto konani")) {
      detail.place = val;
    } else if (label.includes("organizator") || label.includes("poradatel")) {
      detail.organizer = val;
    } else if (label.includes("telefon")) {
      detail.phone = val;
    } else if (label.includes("e-mail") || label.includes("email")) {
      const m = val.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
      if (m) detail.email = m[0];
    } else if (label === "web") {
      const a = resolveUrl(valCell.find("a").first().attr("href"), detailUrl) ?? resolveUrl(val, detailUrl);
      if (a && !/facebook\.com|instagram\.com/i.test(a)) detail.websiteUrl = a;
    } else if (label.includes("misto preze")) {
      detail.presentationPlace = val;
    } else if (label.includes("cas preze")) {
      detail.presentationTime = val;
    } else if (label.includes("misto startu")) {
      detail.startPlace = val;
    } else if (label.includes("cas startu")) {
      detail.startTime = val;
    } else if (label.includes("delka trati")) {
      const km = val.replace(",", ".").match(/(\d+(?:\.\d+)?)\s*km/i);
      if (km) detail.distanceKm = Number(km[1]);
    } else if (label.includes("popis trati")) {
      const elev = val.match(/p[rř]ev[yý][sš]en[ií]\w*\s*(?:je\s*)?(\d{2,5})\s*m/i);
      if (elev) detail.elevationM = Number(elev[1]);
      if (!detail.distanceKm) {
        const km = val.replace(",", ".").match(/(\d+(?:\.\d+)?)\s*km/i);
        if (km) detail.distanceKm = Number(km[1]);
      }
    } else if (label.includes("ke stazeni")) {
      valCell.find("a").each((__, a) => {
        const href = resolveUrl($(a).attr("href"), detailUrl);
        if (href && !detail.regulationsUrl && /\.(?:pdf|docx?|rtf)$/i.test(new URL(href).pathname)) {
          detail.regulationsUrl = href;
        }
      });
    } else if (label.includes("dalsi informace")) {
      valCell.find("a").each((__, a) => {
        const text = foldCzech(clean($(a).text()));
        const href = resolveUrl($(a).attr("href"), detailUrl);
        if (href && text.includes("mapa") && !detail.mapUrl) detail.mapUrl = href;
      });
    }
  });

  detail.rawRowText = lines[0] ?? "";
  return detail;
}

export function salParsedEvent(row: SalListRow, detail: SalDetail | null): ParsedEvent | null {
  const startDate = detail?.startDate ?? row.startDate;
  const name = (detail?.name || row.name).trim();
  const place = detail?.place?.trim();
  if (!place) return null;
  const disc: Discipline = inferCzechDiscipline(`${name} silnicni`);
  const quote = (detail?.rawRowText || row.rawQuote).slice(0, 280);

  return {
    externalId: `sal:${row.slug}`,
    name,
    startDate,
    placeText: place,
    countryHint: "CZ",
    discipline: [disc === "mtb" ? "road_race" : disc],
    sourceUrl: row.url,
    websiteUrl: detail?.websiteUrl ?? row.url,
    regulationsUrl: detail?.regulationsUrl ?? row.url,
    seriesName: "Severočeská amatérská liga",
    seriesSlug: "severoceska-amaterska-liga",
    seriesWebsite: "https://www.amaterskaliga.cz/",
    confidence: 0.9,
    evidence: {
      quote,
      sourceUrl: row.url,
      method: "cz_series_sal",
      version: "cz-series-v1",
    },
  };
}

export function salPracticalDetails(row: SalListRow, detail: SalDetail, now = new Date().toISOString()): PracticalDetails {
  const startDate = detail.startDate ?? row.startDate;
  const year = Number(startDate.slice(0, 4));
  const out: PracticalDetails = {};

  if (detail.organizer) {
    out.organizer = {
      value: {
        name: detail.organizer.slice(0, 200),
        ...(detail.websiteUrl ? { url: detail.websiteUrl } : {}),
        ...(detail.phone && detail.phone.length >= 5 ? { phone: detail.phone.slice(0, 40) } : {}),
        ...(detail.email ? { email: detail.email.slice(0, 200) } : {}),
      },
      sourceUrl: row.url,
      quote: `Organizátor: ${detail.organizer}`.slice(0, 300),
      checkedAt: now,
      editionYear: year,
      status: "current",
    };
  }

  if (detail.startPlace || detail.presentationPlace) {
    const venueName = (detail.startPlace || detail.presentationPlace)!.slice(0, 200);
    out.venue = {
      value: {
        name: venueName,
        ...(detail.place ? { locality: detail.place.slice(0, 200) } : {}),
        countryCode: "CZ",
        precision: detail.startPlace ? "start" : "venue",
      },
      sourceUrl: row.url,
      quote: `Místo startu: ${venueName}`.slice(0, 300),
      checkedAt: now,
      editionYear: year,
      status: "current",
    };
  }

  const schedule: NonNullable<PracticalDetails["schedule"]>["value"] = [];
  if (detail.presentationTime) {
    const m = detail.presentationTime.match(/(\d{1,2}):(\d{2})\s*[-–]\s*(\d{1,2}):(\d{2})/);
    if (m) {
      const t1 = `${m[1]!.padStart(2, "0")}:${m[2]}`;
      const t2 = `${m[3]!.padStart(2, "0")}:${m[4]}`;
      schedule.push({
        label: "Prezentace",
        date: startDate,
        time: t1,
        endTime: t2,
        sourceUrl: row.url,
        sourceQuote: `Čas prezentace: ${detail.presentationTime}`.slice(0, 200),
        checkedAt: now,
      });
    }
  }
  if (detail.startTime) {
    const m = detail.startTime.match(/(\d{1,2}):(\d{2})/);
    if (m) {
      const t1 = `${m[1]!.padStart(2, "0")}:${m[2]}`;
      schedule.push({
        label: "Start",
        date: startDate,
        time: t1,
        sourceUrl: row.url,
        sourceQuote: `Čas startu: ${detail.startTime}`.slice(0, 200),
        checkedAt: now,
      });
    }
  }
  if (schedule.length) {
    out.schedule = {
      value: schedule,
      sourceUrl: row.url,
      quote: schedule.map(s => s.sourceQuote).join("\n").slice(0, 500),
      checkedAt: now,
      editionYear: year,
      status: "current",
    };
  }

  if (detail.distanceKm && detail.distanceKm > 0) {
    out.routes = {
      value: [
        {
          name: `${detail.distanceKm} km`,
          distanceKm: detail.distanceKm,
          ...(detail.elevationM ? { elevationM: detail.elevationM } : {}),
          ...(detail.mapUrl ? { mapUrl: detail.mapUrl } : {}),
          sourceUrl: row.url,
          sourceQuote: `Délka trati: ${detail.distanceKm} km${detail.elevationM ? `, převýšení ${detail.elevationM} m` : ""}`,
          checkedAt: now,
        },
      ],
      sourceUrl: row.url,
      quote: `Délka trati: ${detail.distanceKm} km${detail.elevationM ? `, převýšení ${detail.elevationM} m` : ""}`,
      checkedAt: now,
      editionYear: year,
      status: "current",
    };
  }

  return out;
}

// ── 2. Český pohár MTB (poharmtb.cz) ─────────────────────────────────────────

export type PoharMtbRow = {
  startDate: string;
  endDate?: string;
  place: string;
  venue?: string;
  categoryLabel: string;
  uciClass?: UciClass;
  regulationsUrl?: string;
  sourceUrl: string;
  rawQuote: string;
};

const POHAR_MTB_PLACES: Record<string, string> = {
  nmnm: "Nové Město na Moravě",
};

export function parsePoharMtbTable(html: string, pageUrl: string): PoharMtbRow[] {
  const $ = load(html);
  const out: PoharMtbRow[] = [];

  $("table tr").each((_, tr) => {
    const cells = $(tr).find("td");
    if (cells.length < 3) return;
    const dateRange = parseCzechDateRange(clean(cells.eq(0).text()));
    if (!dateRange) return;

    const placeCell = cells.eq(1);
    const strong = clean(placeCell.find("strong, b").first().text());
    const fullPlace = clean(placeCell.text());
    let place = strong || fullPlace;
    let venue: string | undefined;
    if (strong && fullPlace.length > strong.length) {
      venue = clean(fullPlace.slice(strong.length));
    } else if (!strong) {
      // Fallback: first 1-2 words before known venue words
      const split = fullPlace.match(/^([A-ZÁČĎÉĚÍŇÓŘŠŤÚŮÝŽ][^\s]+(?:\s+(?:Touškov|Motol|nad\s+\S+))?)(?:\s+(.+))?$/);
      if (split) {
        place = split[1]!;
        venue = split[2];
      }
    }
    const mappedPlace = POHAR_MTB_PLACES[place.toLowerCase()] ?? place;
    const categoryLabel = clean(cells.eq(2).text());
    const uciClass: UciClass | undefined = /\bC1\b/i.test(categoryLabel)
      ? "c1"
      : /\bC2\b/i.test(categoryLabel)
        ? "c2"
        : /\bC3\b/i.test(categoryLabel)
          ? "c3"
          : undefined;

    let regulationsUrl: string | undefined;
    cells.eq(3).find("a").each((__, a) => {
      const href = resolveUrl($(a).attr("href"), pageUrl);
      const label = foldCzech(clean($(a).text()));
      if (href && href !== pageUrl && (label.includes("propozice") || label.includes("technical guide")) && !regulationsUrl) {
        regulationsUrl = href;
      }
    });

    const rawDate = clean(cells.eq(0).text());
    out.push({
      startDate: dateRange.startDate,
      ...(dateRange.endDate ? { endDate: dateRange.endDate } : {}),
      place: mappedPlace,
      ...(venue ? { venue } : {}),
      categoryLabel,
      ...(uciClass ? { uciClass } : {}),
      ...(regulationsUrl ? { regulationsUrl } : {}),
      sourceUrl: pageUrl,
      rawQuote: `${rawDate}\n${fullPlace}`.slice(0, 280),
    });
  });

  return out;
}

export function poharMtbParsedEvent(row: PoharMtbRow): ParsedEvent {
  const isMcr = /M[ČC]R/i.test(row.categoryLabel);
  const name = isMcr
    ? `MČR XCO & XCC ${row.place}`
    : `Český pohár XCO ${row.place}`;
  const slug = foldCzech(row.place).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const quote = row.rawQuote;

  return {
    externalId: `poharmtb:${row.startDate}:${slug}`,
    name,
    startDate: row.startDate,
    ...(row.endDate ? { endDate: row.endDate } : {}),
    placeText: row.place,
    countryHint: "CZ",
    discipline: ["xco"],
    ...(row.uciClass ? { uciClass: row.uciClass } : {}),
    sourceUrl: row.sourceUrl,
    websiteUrl: row.sourceUrl,
    ...(row.regulationsUrl ? { regulationsUrl: row.regulationsUrl } : {}),
    seriesName: "Český pohár MTB",
    seriesSlug: "cesky-pohar-mtb",
    seriesWebsite: "https://www.poharmtb.cz/",
    confidence: 0.92,
    evidence: {
      quote,
      sourceUrl: row.sourceUrl,
      method: "cz_series_poharmtb",
      version: "cz-series-v1",
    },
  };
}

// ── 3. Česká Enduro Série (enduroserie.cz) ───────────────────────────────────

export type EnduroSerieRow = {
  name: string;
  startDate: string;
  endDate?: string;
  place: string;
  countryCode: "CZ" | "PL";
  sourceUrl: string;
  rawQuote: string;
};

const ENDURO_PLACES: Record<string, { place: string; country: "CZ" | "PL" }> = {
  kouty: { place: "Kouty nad Desnou", country: "CZ" },
  kralicak: { place: "Hynčice pod Sušinou", country: "CZ" },
  moravka: { place: "Malá Morávka", country: "CZ" },
  spicak: { place: "Špičák", country: "CZ" },
  kliny: { place: "Klíny", country: "CZ" },
  "czarna gora": { place: "Sienna", country: "PL" },
  zadov: { place: "Zadov", country: "CZ" },
  ještěd: { place: "Liberec", country: "CZ" },
  jested: { place: "Liberec", country: "CZ" },
};

export function parseEnduroSerieCalendar(html: string, pageUrl: string, year: number): EnduroSerieRow[] {
  const $ = load(html);
  const out: EnduroSerieRow[] = [];
  const seen = new Set<string>();

  $("article li, main li, .content li, ul li").each((_, li) => {
    // Skip navigation menu items ("Enduro Race Kouty 24.5.") — real calendar rows start with a date.
    if ($(li).closest("nav, header, footer").length) return;
    const text = clean($(li).text());
    if (!/^\d{1,2}\./.test(text) || !/enduro/i.test(text) || text.length > 140) return;
    const range = parseCzechDateRange(text, year);
    if (!range) return;
    const nameMatch = text.match(/(Enduro\s+(?:Race|Challenge)\s+[^–—(]+?)(?:\s*[-–—(]|$)/i);
    if (!nameMatch) return;
    const name = clean(nameMatch[1]!);
    const key = `${range.startDate}:${foldCzech(name)}`;
    if (seen.has(key)) return;
    seen.add(key);

    const folded = foldCzech(name);
    let place = name.replace(/^Enduro\s+(?:Race|Challenge)\s+/i, "").trim();
    let countryCode: "CZ" | "PL" = "CZ";
    for (const [k, v] of Object.entries(ENDURO_PLACES)) {
      if (folded.includes(foldCzech(k))) {
        place = v.place;
        countryCode = v.country;
        break;
      }
    }

    const dateFragment = text.match(/\b\d{1,2}\.\s*(?:\d{1,2}\.\s*)?[-–—]\s*\d{1,2}\.\s*\d{1,2}\.(?:\s*20\d{2})?/)?.[0] ?? text;
    const quoteLines = text.includes(String(year))
      ? text
      : `${dateFragment}\n${year}\n${name}`;
    out.push({
      name,
      startDate: range.startDate,
      ...(range.endDate ? { endDate: range.endDate } : {}),
      place,
      countryCode,
      sourceUrl: pageUrl,
      rawQuote: quoteLines.slice(0, 280),
    });
  });

  return out;
}

export function enduroSerieParsedEvent(row: EnduroSerieRow): ParsedEvent {
  const slug = foldCzech(row.name).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const quote = row.rawQuote;

  return {
    externalId: `enduroserie:${row.startDate}:${slug}`,
    name: row.name,
    startDate: row.startDate,
    ...(row.endDate ? { endDate: row.endDate } : {}),
    placeText: row.place,
    countryHint: row.countryCode,
    discipline: ["enduro"],
    sourceUrl: row.sourceUrl,
    websiteUrl: "https://www.enduroserie.cz/zavody/",
    seriesName: "Česká Enduro Série",
    seriesSlug: "ceska-enduro-serie",
    seriesWebsite: "https://www.enduroserie.cz/",
    confidence: 0.9,
    evidence: {
      quote,
      sourceUrl: row.sourceUrl,
      method: "cz_series_enduroserie",
      version: "cz-series-v1",
    },
  };
}

// ── 4. SPAC — Slezský pohár amatérských cyklistů (spac-os.cz) ────────────────

export type SpacRow = {
  name: string;
  startDate: string;
  kind: string;
  discipline: Discipline;
  place: string;
  regulationsUrl?: string;
  registrationUrl?: string;
  resultsUrl?: string;
  hasJunior: boolean;
  sourceUrl: string;
  rawQuote: string;
};

const SPAC_PLACES: Array<[RegExp, string]> = [
  [/krnov|bykov/i, "Býkov-Láryšov"],
  [/orlov/i, "Orlová"],
  [/mamut/i, "Přerov"],
  [/olesn/i, "Morávka"],
  [/zabn/i, "Žabeň"],
  [/such\.?\/?odrou|suchdol/i, "Suchdol nad Odrou"],
  [/bohumin/i, "Bohumín"],
  [/cupek/i, "Palkovice"],
  [/beskyd/i, "Bílá"],
  [/lys[auá]\s+hor/i, "Krásná"],
  [/froman/i, "Frýdek-Místek"],
  [/mokrolazec/i, "Mokré Lazce"],
  [/petrvald/i, "Petřvald"],
  [/pustev(?:n|en)/i, "Prostřední Bečva"],
];

export function parseSpacTable(html: string, pageUrl: string, year: number): SpacRow[] {
  const $ = load(html);
  const out: SpacRow[] = [];

  $("table tr").each((_, tr) => {
    const cells = $(tr).find("td");
    if (cells.length < 3) return;
    const date = parseCzechDate(clean(cells.eq(0).text()), year);
    if (!date) return;

    const kind = clean(cells.eq(1).text());
    const rawName = clean(cells.eq(2).text());
    if (!rawName || /vyhl[aá][sš]en[ií]/i.test(rawName)) return;

    const hasJunior = /junior\s+spac/i.test(rawName);
    const name = rawName
      .replace(/\s*\+\s*Junior\s+SPAC(?:\s*\+\s*MSSC)?/gi, "")
      .replace(/\s*\+\s*MSSC/gi, "")
      .replace(/\s*\(mistrovstv[ií]\s+SPAC\)/gi, "")
      .trim();

    const fKind = foldCzech(kind);
    let discipline: Discipline = "road_race";
    if (fKind.includes("do vrchu")) discipline = "hill_climb";
    else if (fKind.includes("casovka")) discipline = "tt";
    else if (fKind.includes("maraton")) discipline = "gran_fondo";
    else if (fKind.includes("kriterium")) discipline = "criterium";

    const foldedName = foldCzech(name);
    let place = "Moravskoslezský kraj";
    for (const [rx, town] of SPAC_PLACES) {
      if (rx.test(foldedName)) {
        place = town;
        break;
      }
    }

    const regulationsUrl = resolveUrl(cells.eq(3).find("a").first().attr("href"), pageUrl);
    const registrationUrl = resolveUrl(cells.eq(4).find("a").first().attr("href"), pageUrl);
    const resultsUrl = resolveUrl(cells.eq(6).find("a").first().attr("href"), pageUrl);

    const rawDate = clean(cells.eq(0).text());
    const quoteLines = rawDate.includes(String(year))
      ? `${rawDate}\n${rawName}`
      : `${rawDate}\n${year}\n${rawName}`;

    out.push({
      name,
      startDate: date,
      kind,
      discipline,
      place,
      ...(regulationsUrl ? { regulationsUrl } : {}),
      ...(registrationUrl ? { registrationUrl } : {}),
      ...(resultsUrl ? { resultsUrl } : {}),
      hasJunior,
      sourceUrl: pageUrl,
      rawQuote: quoteLines.slice(0, 280),
    });
  });

  return out;
}

export function spacParsedEvent(row: SpacRow): ParsedEvent {
  const slug = foldCzech(row.name).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const quote = row.rawQuote;

  return {
    externalId: `spac:${row.startDate}:${slug}`,
    name: row.name,
    startDate: row.startDate,
    placeText: row.place,
    countryHint: "CZ",
    discipline: [row.discipline],
    sourceUrl: row.sourceUrl,
    websiteUrl: row.sourceUrl,
    ...(row.regulationsUrl ? { regulationsUrl: row.regulationsUrl } : {}),
    ...(row.registrationUrl ? { registrationUrl: row.registrationUrl } : {}),
    ...(row.resultsUrl ? { resultsUrl: row.resultsUrl } : {}),
    seriesName: "SPAC — Slezský pohár amatérských cyklistů",
    seriesSlug: "spac",
    seriesWebsite: "https://spac-os.cz/",
    confidence: 0.9,
    evidence: {
      quote,
      sourceUrl: row.sourceUrl,
      method: "cz_series_spac",
      version: "cz-series-v1",
    },
  };
}
