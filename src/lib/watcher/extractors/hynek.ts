import * as cheerio from "cheerio";
import type { Discipline, ParsedEvent } from "@/lib/domain";
import { normalizeName } from "@/lib/domain";
import { inferRaceLevel } from "@/lib/race-level";
import { isNonRaceEventName } from "@/lib/event-visibility";

const WEEKDAYS = /^(pondělí|úterý|středa|čtvrtek|pátek|sobota|neděle)$/i;

const SKIP =
  /\b(běh|beh |půlmaraton|pulmaraton|marat[oó]n\b(?!.*mtb)|trail run|běžec|bezec|tempo makers|osvračín|osvracin|přeštice|prestice|kralovick|forestov|forest gump)/i;

const BIKE_HINT =
  /\b(mtb|xco|xcc|xcm|xc\b|dh\b|enduro|gravel|silnice|cyklo|bike|kpž|kpz|čp|cp\b|uci|kolo|talent|bundesliga|pražský pohár|prazsky|cyclo|cx\b|biatlon|kolopro|manitou|galaxy|tour)\b/i;

/**
 * Hynek's calendar is a timing service, not a cycling calendar — he measures
 * "MTB i běžecké" races and gives the running series their own filter tabs.
 * Those series pages parse exactly like the bike ones, so nothing downstream
 * can tell them apart; the code is the only reliable signal. Forestovo závody
 * is the Forrest Gump Team trail series (Forestova čtrnáctka, Nočník), bbp is
 * Běžecký pohár Plzeňska and bch is Běžec Chodska.
 */
export const HYNEK_RUNNING_SERIES = new Set(["forest", "bbp", "bch"]);

/** Belgian cyclocross series outside our public map coverage (BE is not in PUBLIC_MAP_CODES). */
export const HYNEK_OUT_OF_COVERAGE_SERIES = new Set(["sp", "x2o"]);

/** Known Hynek `?serialosss=` codes → canonical series */
export const HYNEK_SERIES: Record<string, { name: string; slug: string; audience?: "kids" | "mixed" | "adults" }> =
  {
    tc: { name: "Talent Cup", slug: "talent-cup", audience: "kids" },
    kpz: { name: "Kolo pro život", slug: "kolo-pro-zivot", audience: "mixed" },
    // Regional cups for every age, from five-year-olds to the over-sixties
    // (pkk-hk.cz/pravidla) — not kids' series.
    ppkhk: { name: "Pohár Plzeňského kraje HK", slug: "pohar-plz-kraje-hk", audience: "mixed" },
    pkkhk: { name: "Pohár KV kraje HK", slug: "pohar-kv-kraje-hk", audience: "mixed" },
    mtbb: { name: "MTB Biatlon", slug: "mtb-biatlon", audience: "mixed" },
    uci: { name: "UCI Championships", slug: "uci-championships", audience: "adults" },
    uciXC: { name: "UCI MTB World Cup", slug: "uci-mtb-world-cup", audience: "adults" },
    uciX: { name: "UCI Cyclocross World Cup", slug: "uci-cx-world-cup", audience: "adults" },
    "čp": { name: "Czech Cups & Championships", slug: "czech-cups-champs", audience: "mixed" },
    "čpXC": { name: "Český pohár MTB", slug: "cesky-pohar-mtb", audience: "mixed" },
    "čpX": { name: "ČP Cyklokros", slug: "cp-cyclocross", audience: "mixed" },
    prima: { name: "Prima Cup", slug: "primacup", audience: "mixed" },
    mtbbl: { name: "MTB Bundesliga", slug: "mtb-bundesliga", audience: "adults" },
    pmtbp: { name: "Pražský MTB pohár", slug: "prazsky-mtb-pohar", audience: "mixed" },
    tbc: { name: "TBC série cyklokros", slug: "tbc-cyclocross", audience: "mixed" },
  };

function yearHint(html: string): number {
  const m = html.match(/Dnes je[^,]*,\s*\d{1,2}\.\d{1,2}\.(\d{4})/i);
  if (m) return Number(m[1]);
  return new Date().getFullYear();
}

function parseDayMonth(text: string, year: number): string | null {
  const m = text.replace(/\s+/g, "").match(/^(\d{1,2})\.(\d{1,2})\.?$/);
  if (!m) return null;
  return `${year}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
}

function mapSeriesDisc(series: string, name: string): Discipline[] | undefined {
  const t = `${series} ${name}`.toLowerCase();
  if (/xcm|maraton|kpž|kpz|kolopro|prima/.test(t)) return ["xcm"];
  if (/gravel/.test(t)) return ["gravel"];
  if (/silnice|road/.test(t)) return ["road"];
  if (/cyclo|cx|cyklo.?kros/.test(t)) return ["cx"];
  if (/\bdh\b|downhill/.test(t)) return ["dh"];
  if (/enduro/.test(t)) return ["enduro"];
  if (/biatlon/.test(t)) return ["other"];
  if (/xcc/.test(t)) return ["xcc"];
  if (/mtb|xco|xc\b|talent|čp mtb|cp mtb/.test(t)) return ["xco"];
  return undefined;
}

function slugifySeries(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60) || "series";
}

/** "5. TalentCUP" / "Talent CUP" → { name, slug } */
export function canonicalizeSeries(raw: string): { name: string; slug: string } | null {
  const stripped = raw.replace(/^\d+\.\s*/, "").replace(/\|/g, "").trim();
  if (!stripped || stripped.length < 2) return null;

  // The homepage calls the official World Cup "UCI cycloX World Cup". Without
  // this alias it creates a second series and links the same rounds twice.
  if (/^uci\s*cyclo[\s-]?x\s*world\s*cup$/i.test(stripped)) {
    return { name: "UCI Cyclo-cross World Cup", slug: HYNEK_SERIES.uciX!.slug };
  }

  const key = normalizeName(stripped);
  const aliases: Record<string, string> = {
    "talent cup": "Talent Cup",
    talentcup: "Talent Cup",
    "kolo pro zivot": "Kolo pro život",
    kpz: "Kolo pro život",
    "cp mtb": HYNEK_SERIES["čpXC"]!.name,
    "c p mtb": HYNEK_SERIES["čpXC"]!.name,
    "cesky pohar mtb": HYNEK_SERIES["čpXC"]!.name,
    "uci mtb world cup": "UCI MTB World Cup",
    "uci c1": "UCI / C1",
    "prazsky pohar mtb": HYNEK_SERIES.pmtbp!.name,
    "mtb biatlon": "MTB Biatlon",
    "mtb bundesliga": "MTB Bundesliga",
    "prima cup xcm czech cup": HYNEK_SERIES.prima!.name,
    primacup: HYNEK_SERIES.prima!.name,
    // normalizeName strips the word "cup", so "Prima Cup" becomes "prima".
    prima: HYNEK_SERIES.prima!.name,
    "prima cup": HYNEK_SERIES.prima!.name,
    // The list page labels it "TBC SÉRIE"; the code table already knows the
    // canonical slug, and a second slug meant a second series row.
    "tbc serie": HYNEK_SERIES.tbc!.name,
    tbc: HYNEK_SERIES.tbc!.name,
    "cesky pohar horskych kol": HYNEK_SERIES["čpXC"]!.name,
    // "Český pohár MTB" → "cesky pohar" after MTB is stripped.
    "cesky pohar": HYNEK_SERIES["čpXC"]!.name,
    "ppk hk": "Pohár KV kraje HK",
    "pkk hk": "Pohár KV kraje HK",
    "pohar kv kraje hk": "Pohár KV kraje HK",
  };
  for (const [k, name] of Object.entries(aliases)) {
    if (key === k || key.includes(k)) {
      const known = Object.values(HYNEK_SERIES).find((v) => v.name === name);
      return { name, slug: known?.slug ?? slugifySeries(name) };
    }
  }
  // Reject discipline / stage labels that aren't real series
  if (
    /^(xcm|xc|xco|xcc|dh|edr|track|silnice|road|gravel|akce|event|4x|mtbo)(\/.*)?$/i.test(stripped) ||
    /^xco\/xcc/i.test(stripped) ||
    /^\d+\s*[./]?\s*(xcm|xco|xcc|dh|edr)/i.test(stripped)
  ) {
    return null;
  }
  // Generic cleanup
  const name = stripped
    .replace(/CUP/gi, "Cup")
    .replace(/TALENT/gi, "Talent")
    .replace(/\s+/g, " ")
    .trim();
  if (
    /^track$/i.test(name) ||
    /^edr$/i.test(name) ||
    /^(zavod|uci zavod|pmtbp|sport base|cyclox|czech cups)/i.test(normalizeName(name))
  ) {
    return null;
  }
  return { name, slug: slugifySeries(name) };
}

/** The `?serialosss=` code of a series page, decoded. */
function seriesCodeOf(url: string): string | null {
  try {
    const code = new URL(url, "https://hynekmusil.cz").searchParams.get("serialosss");
    if (!code) return null;
    return decodeURIComponent(code);
  } catch {
    return null;
  }
}

/** True when the URL is one of the running series' filter pages. */
export function isHynekRunningSeriesUrl(url: string): boolean {
  const code = seriesCodeOf(url);
  return code != null && HYNEK_RUNNING_SERIES.has(code);
}

function seriesFromUrl(url: string): { name: string; slug: string; audience?: string } | null {
  try {
    const code = new URL(url).searchParams.get("serialosss");
    if (!code) return null;
    const known = HYNEK_SERIES[code] || HYNEK_SERIES[decodeURIComponent(code)];
    if (known) return known;
    return { name: code, slug: slugifySeries(code) };
  } catch {
    return null;
  }
}

/** Collect `?serialosss=` series pages to watch as child sources */
export function discoverHynekSeriesUrls(html: string): string[] {
  const $ = cheerio.load(html);
  const urls = new Set<string>();
  $("a[href*='serialosss=']").each((_, el) => {
    const href = $(el).attr("href") || "";
    try {
      const u = new URL(href, "https://hynekmusil.cz");
      const code = u.searchParams.get("serialosss");
      if (!code) return;
      // skip empty "back to full calendar"
      if (!code.trim()) return;
      if (HYNEK_RUNNING_SERIES.has(code) || HYNEK_OUT_OF_COVERAGE_SERIES.has(code)) return;
      urls.add(`https://hynekmusil.cz/?serialosss=${encodeURIComponent(code)}`);
    } catch {
      /* ignore */
    }
  });
  return [...urls];
}

const HYNEK_RAW_RUNNING_SERIES_IDS = new Set([10, 12, 13]); // Forestovo, Běžecký pohár Plzeňska, Běžec Chodska
const HYNEK_RAW_OUT_OF_COVERAGE_SERIES_IDS = new Set([25, 26]); // Telenet Superprestige, X2O Badkamers Trofee (BE)

const HYNEK_RAW_SERIES_BY_ID: Record<number, { name: string; slug: string; code: string; audience?: "kids" | "mixed" }> = {
  1: { name: "Pohár Plzeňského kraje horských kol (PPKBIKE)", slug: "ppkbike", code: "ppkbike" },
  2: { name: "Talent Cup", slug: "talent-cup", code: "tc", audience: "kids" },
  3: { name: "MTB Biatlon", slug: "mtb-biatlon", code: "mtbb" },
  5: { name: "Český pohár MTB", slug: "cp-mtb", code: "čpXC" },
  6: { name: "Pražský MTB pohár", slug: "prazsky-mtb-pohar", code: "pmtbp" },
  8: { name: "Kolo pro život", slug: "kolo-pro-zivot", code: "kpz" },
  9: { name: "Český pohár silnice", slug: "cp-silnice", code: "čp" },
  11: { name: "Prima Cup", slug: "prima-cup", code: "prima" },
  14: { name: "Mistrovství světa UCI", slug: "uci-wch", code: "uci" },
  15: { name: "PKK HK / Pohár Karlovarského kraje horských kol", slug: "pkk-hk", code: "pkkhk" },
  17: { name: "Český pohár v cyklokrosu", slug: "cp-cyklokros", code: "čpX" },
  18: { name: "TBC série", slug: "tbc-serie", code: "tbc" },
  22: { name: "UCI Cyclo-cross World Cup", slug: "uci-cx-wc", code: "uciX" },
  24: { name: "UCI MTB World Series", slug: "uci-mtb-ws", code: "uciXC" },
  25: { name: "Telenet Superprestige", slug: "superprestige", code: "sp" },
  26: { name: "X2O Badkamers Trofee", slug: "x2o-trofee", code: "x2o" },
};

function padHynekDate(raw: string): string | null {
  const m = String(raw ?? "").trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!m) return null;
  const year = Number(m[1]), month = Number(m[2]), day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function parseHynekRaw(url: string, html: string): ParsedEvent[] | null {
  const match = html.match(/const\s+RAW\s*=\s*(\[[\s\S]*?\]);/);
  if (!match) return null;
  let rows: unknown[];
  try {
    // Hynek's inline JS array has a trailing comma before the closing bracket.
    rows = JSON.parse(match[1].replace(/,\s*\]$/, "]")) as unknown[];
  } catch {
    return null;
  }
  if (!Array.isArray(rows) || !rows.length) return null;

  const pageSeries = seriesFromUrl(url);
  const urlCode = new URL(url, "https://hynekmusil.cz").searchParams.get("serialosss")?.trim() || null;
  const events: ParsedEvent[] = [];

  for (const entry of rows) {
    if (!Array.isArray(entry) || entry.length < 5) continue;
    const startDate = padHynekDate(String(entry[0] ?? ""));
    if (!startDate) continue;
    const seriesId = Number(entry[1]);
    if (HYNEK_RAW_RUNNING_SERIES_IDS.has(seriesId) || HYNEK_RAW_OUT_OF_COVERAGE_SERIES_IDS.has(seriesId)) continue;
    const label = String(entry[2] ?? "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
    const line1 = String(entry[3] ?? "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
    const line2 = String(entry[4] ?? "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
    const extUrl = typeof entry[6] === "string" && /^https?:\/\//i.test(entry[6].trim()) ? entry[6].trim() : undefined;

    const rawSeries = HYNEK_RAW_SERIES_BY_ID[seriesId] ?? null;
    if (urlCode && rawSeries && rawSeries.code.toLowerCase() !== urlCode.toLowerCase()) continue;
    if (urlCode && !rawSeries && pageSeries && !label.toLowerCase().includes(urlCode.toLowerCase())) continue;

    const blob = `${label} ${line1} ${line2} ${rawSeries?.name ?? ""}`;
    if (SKIP.test(blob) && !BIKE_HINT.test(blob) && !rawSeries) continue;
    if (!rawSeries && !BIKE_HINT.test(blob)) continue;

    let place = "Czechia";
    let name = line2 || line1 || label;
    if (line1 && line2) {
      if (
        /uci|world cup|čp|cp\b|cup|kpž|kpz|pohár|pohar|maraton|tour|c1|c2|c3|superprestige|trofee/i.test(line1) &&
        (/,/.test(line2) || /france|belgium|italy|germany|great britain|spain|netherlands|united states|canada|austria|czechia|czech republic|švýcar|slovakia|slovensko/i.test(line2))
      ) {
        name = line1;
        place = line2;
      } else {
        place = line1;
        name = line2;
      }
    } else if (line1) {
      place = line1;
      name = label || line1;
    }

    const series = pageSeries || (rawSeries ? { name: rawSeries.name, slug: rawSeries.slug, audience: rawSeries.audience } : canonicalizeSeries(label));
    name = name.replace(/^\d+\.\s*Talent\s*Cup[:\s-]*/i, "").trim() || name;
    if (isNonRaceEventName(name)) continue;
    if (/^janev\s*cup(\s+uci)?(\s+c[123])?(\s+nz)?(\s*\(.*\))?$/i.test(name.trim()) && /^(czechia|česko|cesko)?$/i.test(place.trim())) continue;

    const level = inferRaceLevel(`${series?.name ?? ""} ${label} ${name}`);
    const disc = mapSeriesDisc(series?.name ?? label, `${label} ${name}`);
    const audience: ParsedEvent["audience"] =
      rawSeries?.audience === "kids" || pageSeries?.audience === "kids" || /talent|junior|žák|ml\+ž|mladez/i.test(`${series?.name ?? ""} ${label} ${name}`)
        ? "kids"
        : "mixed";
    const foreign = /france|belgium|italy|germany|great britain|spain|netherlands|united states|canada|austria|switzerland|švýcar|slovakia|slovensko|slovenia|slovinsko|denmark|dánsko/i.test(place);
    const provenanceUrl = rawSeries?.code
      ? `https://hynekmusil.cz/?serialosss=${encodeURIComponent(rawSeries.code)}`
      : url.split("#")[0];
    const externalId = `hynek-${normalizeName(`${series?.slug ?? "x"}-${name}-${place}`)}-${startDate}`;
    events.push({
      externalId,
      name: name.slice(0, 120),
      startDate,
      placeText: place.slice(0, 80),
      countryHint: foreign ? undefined : "CZ",
      discipline: disc,
      audience,
      seriesName: series?.name,
      seriesSlug: series?.slug,
      sourceUrl: provenanceUrl,
      websiteUrl: extUrl,
      confidence: level.uciClass || level.level === "international" || level.level === "world_cup" ? 0.84 : 0.8,
    });
  }
  return dedupe(events).slice(0, 250);
}

export function parseHynekMusil(url: string, html: string): ParsedEvent[] {
  const urlSeriesCode = seriesCodeOf(url);
  if (isHynekRunningSeriesUrl(url) || (urlSeriesCode != null && HYNEK_OUT_OF_COVERAGE_SERIES.has(urlSeriesCode))) return [];
  const fromRaw = parseHynekRaw(url, html);
  if (fromRaw !== null) return fromRaw;
  const $ = cheerio.load(html);
  const year = yearHint(html);
  const events: ParsedEvent[] = [];
  const pageSeries = seriesFromUrl(url);
  const seriesChildUrls = discoverHynekSeriesUrls(html);

  $("tr").each((_, el) => {
    const tds = $(el).children("td");
    if (tds.length < 4) return;

    let seriesRaw = "";
    let weekday = "";
    let dateRaw = "";
    let placeName = "";

    tds.each((i, td) => {
      const text = $(td).text().replace(/\s+/g, " ").trim();
      const htmlCell = $(td).html() || "";
      if (/<br\s*\/?>/i.test(htmlCell) && !placeName) {
        const parts = htmlCell
          .split(/<br\s*\/?>/i)
          .map((p) => cheerio.load(`<span>${p}</span>`)("span").text().replace(/\s+/g, " ").trim())
          .filter(Boolean);
        if (parts.length >= 2) {
          placeName = parts.join(" | ");
          return;
        }
      }
      if (WEEKDAYS.test(text)) weekday = text;
      else if (/^\d{1,2}\.\d{1,2}\.?$/.test(text.replace(/\s+/g, ""))) dateRaw = text;
      else if (!seriesRaw && text && !WEEKDAYS.test(text) && i > 0 && text.length < 40) seriesRaw = text;
      else if (!placeName && text.length > 3 && i >= 3) placeName = text;
    });

    if (!dateRaw || !placeName) return;
    const startDate = parseDayMonth(dateRaw, year);
    if (!startDate) return;

    const blob = `${seriesRaw} ${placeName} ${weekday}`;
    if (SKIP.test(blob) && !BIKE_HINT.test(blob)) return;
    if (!BIKE_HINT.test(blob) && !/čp|cp |kpž|kpz|talent|uci|mtb|xc/i.test(seriesRaw)) {
      if (!/čp|cp|pohár|pohar|cup|série|serie/i.test(seriesRaw) && !pageSeries) return;
    }

    let place = "Czechia";
    let name = placeName;
    if (placeName.includes("|")) {
      const [a, ...rest] = placeName.split("|").map((s) => s.trim());
      const b = rest.join(" ").trim();
      if (
        /uci|world cup|čp|cp\b|cup|kpž|kpz|pohár|pohar|maraton|tour|c1|c2|c3/i.test(a) &&
        (/,/.test(b) || /france|belgium|italy|germany|švýcar|slovakia|slovensko|slovenia|slovinsko|nizozemsko|netherlands|denmark|dánsko|ostrava|praha|brno/i.test(b))
      ) {
        name = a;
        place = b;
      } else if (/^[A-ZÁČĎÉĚÍŇÓŘŠŤÚŮÝŽ0-9][A-ZÁČĎÉĚÍŇÓŘŠŤÚŮÝŽ0-9\s\-–]+$/.test(b) && b.length > 4) {
        place = a;
        name = b;
      } else {
        place = a || place;
        name = b || placeName;
      }
    } else if (/^(uci|čp|cp\b|mtb|xco)/i.test(placeName)) {
      name = placeName;
      const city = placeName.match(/\b(OSTRAVA|PRAHA|BRNO|PLZEŇ|PLZEN|VESEC|CHOMUTOV|JABLONEC)\b/i);
      if (city) place = city[1];
    } else {
      const m = placeName.match(
        /^([A-ZÁČĎÉĚÍŇÓŘŠŤÚŮÝŽ][\wÁČĎÉĚÍŇÓŘŠŤÚŮÝŽáčďéěíňóřšťúůýž.-]*(?:\s+(?:nad|u)\s+[A-ZÁČĎÉĚÍŇÓŘŠŤÚŮÝŽ][\wÁČĎÉĚÍŇÓŘŠŤÚŮÝŽáčďéěíňóřšťúůýž.-]*)?)\s+(.+)$/,
      );
      if (m && m[2].length > 3) {
        place = m[1];
        name = m[2];
      }
    }

    const series =
      pageSeries ||
      canonicalizeSeries(seriesRaw) ||
      (seriesRaw ? { name: seriesRaw.replace(/^\d+\.\s*/, ""), slug: slugifySeries(seriesRaw) } : null);

    // Race name should be the event, not "5. TalentCUP: …"
    name = name.replace(/^\d+\.\s*Talent\s*Cup[:\s-]*/i, "").trim() || name;
    if (isNonRaceEventName(name)) return;
    if (
      /^janev\s*cup(\s+uci)?(\s+c[123])?(\s+nz)?(\s*\(.*\))?$/i.test(name.trim()) &&
      /^(czechia|česko|cesko)?$/i.test(place.trim())
    ) {
      return;
    }

    const level = inferRaceLevel(`${series?.name ?? ""} ${name}`);
    const disc = mapSeriesDisc(series?.name ?? seriesRaw, name);
    const audience: ParsedEvent["audience"] =
      pageSeries?.audience === "kids" ||
      /talent|junior|žák|ml\+ž|mladez/i.test(`${series?.name ?? ""} ${name}`)
        ? "kids"
        : "mixed";

    const seriesCode =
      Object.entries(HYNEK_SERIES).find(([, v]) => v.slug === series?.slug)?.[0] ??
      new URL(url, "https://hynekmusil.cz").searchParams.get("serialosss");
    // Provenance only — never use hynekmusil as the public race website
    const provenanceUrl = seriesCode
      ? `https://hynekmusil.cz/?serialosss=${encodeURIComponent(seriesCode)}`
      : url.split("#")[0];

    const externalId = `hynek-${normalizeName(`${series?.slug ?? "x"}-${name}`)}-${startDate}`;
    events.push({
      externalId,
      name: name.slice(0, 120),
      startDate,
      placeText: place.slice(0, 80),
      countryHint: /france|belgium|italy|germany|švýcar|switzerland|slovensko|slovenia|slovinsko|nizozemsko|netherlands|denmark|dánsko/i.test(placeName)
        ? undefined
        : "CZ",
      discipline: disc,
      audience,
      seriesName: series?.name,
      seriesSlug: series?.slug,
      // no seriesWebsite → avoid linking series to hynekmusil calendar
      sourceUrl: provenanceUrl,
      confidence: pageSeries ? 0.86 : 0.74,
    });
    if (level.uciClass || level.level === "international" || level.level === "world_cup") {
      events[events.length - 1].confidence = 0.82;
    }
  });

  const deduped = dedupe(events).slice(0, 250);
  // Stash series URLs on first event so adapter can collect childUrls
  if (seriesChildUrls.length && deduped[0]) {
    deduped[0].childUrls = [...new Set([...(deduped[0].childUrls ?? []), ...seriesChildUrls])];
  }
  return deduped;
}

function dedupe(events: ParsedEvent[]): ParsedEvent[] {
  const seen = new Set<string>();
  return events.filter((e) => {
    const k = `${e.startDate}:${normalizeName(e.name)}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
