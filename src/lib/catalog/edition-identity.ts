import { raceIdentityName } from "@/lib/race-identity-name";
import { differentInstalment } from "./merge-duplicates";

/**
 * A race's name without the parts that change every year: the year, the
 * edition ("32. ročník", "XXXIX", "#3", "N°1"), the words for "edition".
 * "32. ročník Českopetrovická koolna 2026" and "31. ročník Českopetrovická
 * koolna 2025" are the same race.
 */
export function editionKey(name: string): string {
  return raceIdentityName(name)
    .replace(/ß/g, "ss")
    .replace(/[łŁ]/g, "l")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/\bsoucast\s+uci\s+gran\s*fondo\s+world\s+series\b/g, " ")
    .replace(/\buci\s+(?:mountain\s*bike\s+)?(?:continental|junior|world)\s+series\b/g, " ")
    .replace(/\buci\s+(?:class\s+)?(?:\d\.(?:\d|ncup|pro|uwt|wwt)|xco|xcm|xcc|xce|dhi|dh|c[123]|hc)(?:\s+(?:me|we|mj|wj|mu|wu|c[123]))*\b/g, " ")
    .replace(/\b\d\.ncup\b/g, " ")
    .replace(/\buci\s+class\b/g, " ")
    .replace(/\bnations['’]?\s*cup\b/g, " ")
    .replace(/(?:\b|(?<=[a-z]))(19|20)\d{2}\b(\s*[/-]\s*(19|20)?\d{2}\b)?/g, " ")
    .replace(/[-_]\d{2}\b/g, " ")
    .replace(/\b\d+\.0\b/g, " ")
    .replace(/#\s*\d+|n[°º]\s*\d+|\b\d+\s*\.\s*(rocnik|edycja|ausgabe|edizione|edition|kolo|zavod|round)?/g, " ")
    .replace(/\b(rocnik|rocniku|edycja|edycji|ausgabe|edizione|edition|jahrgang)\b/g, " ")
    .replace(/^\s*[ivx]+\.\s+/g, " ")
    .replace(/\b[ivxlc]{2,}\b/g, " ")
    .replace(/\b\d+(?:st|nd|rd|th|e|er|eme)\b/g, " ")
    .replace(/\b\d+\s*[°ºª^](?=\s|$)/g, " ")
    .replace(/\b\d+\s*km\b/g, " ")
    .replace(/\bgr\.\s*preis\b/g, "grosser preis")
    .replace(/\bweltmeisterschaft\b/g, "wm")
    .replace(/\b(\d+)\s*stunden\b/g, "$1h")
    .replace(/\bl['’]?\s*et\s*ape\b/g, "letape")
    .replace(/\bixs\s+edc\b/g, "ixs european downhill cup")
    .replace(/\bixs\s+dhc\b/g, "ixs downhill cup")
    .replace(/\bcyclo[\s-]+cross\b/g, "cyclocross")
    .replace(/\bkids[\s-]+cup\b/g, "kidscup")
    .replace(/\benduro[\s-]+festival\b/g, "endurofestival")
    .replace(/\bmountain[\s-]+bike\b/g, "mountainbike")
    .replace(/\bgran[\s-]+fondo\b/g, "granfondo")
    .replace(/\bbike[\s-]+marathon\b/g, "bikemarathon")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const DISCIPLINE_FAMILY: Record<string, string> = {
  road: "road",
  road_race: "road",
  gran_fondo: "road",
  criterium: "road",
  tt: "road",
  hill_climb: "road",
  stage_race: "road",
  mtb: "mtb",
  xco: "mtb",
  xcm: "mtb",
  xce: "mtb",
  xcc: "mtb",
  enduro: "mtb",
  dh: "mtb",
  mtbo: "mtb",
};

function compatibleDisciplines(a: readonly string[] | null, b: readonly string[] | null, nameKey = "", otherKey = ""): boolean {
  const fa = (a ?? []).filter(d => d !== "other");
  const fb = (b ?? []).filter(d => d !== "other");
  if (!fa.length || !fb.length) return true;
  const families = new Set(fa.map(d => DISCIPLINE_FAMILY[d] ?? d));
  if (fb.some(d => fa.includes(d) || families.has(DISCIPLINE_FAMILY[d] ?? d))) return true;
  const keys = `${nameKey} ${otherKey}`;
  // Gravel races are frequently tagged as mtb/xcm or road/gran_fondo in one of the two seasons.
  const hasGravel = fa.includes("gravel") || fb.includes("gravel");
  if (hasGravel) {
    const other = fa.includes("gravel") ? fb : fa;
    return other.some(d => ["mtb", "xcm", "xco", "road", "gran_fondo", "gravel"].includes(d));
  }
  // Hill climbs (e.g. Schöckl Gipfelsturm, Glocknerkönig) are tagged hill_climb in one season
  // and mtb/xcm or road in another.
  const hasHillClimb = fa.includes("hill_climb") || fb.includes("hill_climb");
  if (hasHillClimb) {
    const other = fa.includes("hill_climb") ? fb : fa;
    return other.some(d => ["mtb", "xcm", "xco", "road", "gran_fondo", "hill_climb"].includes(d));
  }
  // Pumptrack races are tagged as bmx in one season and mtb/xco in another.
  if (keys.includes("pumptrack")) {
    const hasBmx = fa.includes("bmx") || fb.includes("bmx");
    if (hasBmx) {
      const other = fa.includes("bmx") ? fb : fa;
      return other.some(d => ["mtb", "xco", "xcm", "bmx"].includes(d));
    }
  }
  // Radmarathons and bike marathons are occasionally tagged xcm in one season and road/gran_fondo in another.
  if (/\b(?:radmarathon|bikemarathon|maraton|marathon|alpentour)\b/.test(keys)) {
    const roadOrMtb = new Set(["road", "road_race", "gran_fondo", "mtb", "xcm"]);
    if (fa.some(d => roadOrMtb.has(d)) && fb.some(d => roadOrMtb.has(d))) return true;
  }
  return false;
}

const GENERIC_RACE_WORDS = new Set([
  "mtb", "road", "gravel", "xco", "xcm", "xcc", "xce", "cx", "enduro", "dh", "tt", "bmx", "mtbo",
  "uci", "c1", "c2", "c3", "hc", "cup", "race", "tour", "maraton", "marathon", "bike", "cycling",
  "mountainbike", "bikemarathon", "cyklomaraton", "cyclocross", "granfondo", "kidscup",
  "zavod", "cyklozavod", "pohar", "cena", "velka", "gp", "grand", "prix", "trophy", "challenge",
  "classic", "classics", "open", "cross", "radmarathon", "radrennen", "rennen", "puchar", "wyscig",
  "gran", "fondo", "trofeo", "coppa", "giro", "int", "internationale", "internationaler",
  "internationales", "international", "internazionale", "nazionale", "regionale",
  "mistrovstvi", "championship", "championships", "series", "serie", "continental", "world", "national",
  "liga", "memorial", "kriterium", "criterium", "casovka", "hobby", "elite", "junior", "kids",
  "mladez", "nachwuchs", "nachwuchscup", "youngsters", "young", "jedermann", "sportklasse", "sport",
  "bikepark", "gravelbike", "ebike", "xc",
  "grosser", "grosse", "gr", "preis", "rundfahrt", "radsporttage", "gedenkrennen", "festival", "weekend", "day", "days",
  "cycliste", "rund", "um", "den", "la", "le", "il",
  "km", "cp", "sp", "msr", "dm", "ezf", "rm", "rr",
  "rundstreckenrennen", "bergpreis", "radbergwertung", "bergrennen", "bergzeitfahren",
  "einzelzeitfahren", "strassenrennen", "strassenpreis", "pumptrack", "pumptrackrennen",
  "detskych", "detsky", "detska", "detske", "cyklo", "zavody", "cyklokros", "silnicni", "horske",
  "cz", "sk", "de", "at", "pl", "ch", "it",
  "czech", "czechia", "cesko", "slovakia", "slovensko", "germany", "deutschland",
  "austria", "osterreich", "poland", "polska", "switzerland", "schweiz", "italy", "italia",
  "a", "i", "v", "na", "u", "o", "od", "do", "pro", "za", "po", "ve", "ke", "ku",
  "the", "of", "and", "by", "to", "de", "di", "del", "dei", "della", "dello", "degli", "delle",
  "dalla", "dalle", "nel", "nella", "sul", "sulla", "per", "con",
  "der", "die", "das", "und", "im", "am", "an", "in", "zu", "zum", "zur", "bei", "von", "mit", "fur",
  "nad", "pod", "pri",
]);

function distinctiveTokens(key: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of key.split(" ")) {
    if (!raw) continue;
    const token = raw.replace(/^(\d+)ka$/, "$1");
    if (token.length < 2 || GENERIC_RACE_WORDS.has(token) || seen.has(token)) continue;
    seen.add(token);
    out.push(token);
  }
  return out;
}

const FORMAT_WORDS = new Set([
  "mtb", "road", "gravel", "xco", "xcm", "xcc", "xce", "cx", "cyclocross", "cyklokros",
  "enduro", "dh", "downhill", "tt", "bmx", "mtbo", "pumptrack", "pumptrackrennen",
  "maraton", "marathon", "cyklomaraton", "bikemarathon", "radmarathon", "granfondo", "gran", "fondo",
  "radrennen", "rundstreckenrennen", "strassenrennen", "kriterium", "criterium", "casovka",
  "bergpreis", "radbergwertung", "bergrennen", "bergzeitfahren", "einzelzeitfahren",
  "coppa", "trofeo", "giro", "gp", "prix", "rundfahrt", "radsporttage", "trophy", "kidscup",
]);

function tokenMatches(a: string, b: string): boolean {
  if (a === b) return true;
  const minLen = Math.min(a.length, b.length);
  const maxLen = Math.max(a.length, b.length);
  // German/Czech/Slovak adjectival & inflected stems: "walding" <-> "waldinger", "karnten" <-> "karntner", "vrsicek" <-> "vrsicku".
  if (minLen >= 6 && maxLen - minLen <= 3 && (a.startsWith(b) || b.startsWith(a))) return true;
  if (minLen >= 7 && maxLen - minLen <= 2 && a.slice(0, 5) === b.slice(0, 5)) {
    // Allow small suffix inflection (e.g. "karnten"/"karntner", "vrsicek"/"vrsicku").
    let i = 5, j = 5, diffs = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) { i++; j++; }
      else if (a[i + 1] === b[j]) { diffs++; i++; }
      else if (a[i] === b[j + 1]) { diffs++; j++; }
      else { diffs++; i++; j++; }
    }
    diffs += (a.length - i) + (b.length - j);
    if (diffs <= 2) return true;
  }
  return false;
}

/**
 * Whether two race names refer to the same recurring race despite sponsor
 * prefixes/suffixes, discipline tags ("MTB", "UCI XCO C1"), or minor wording shifts.
 * Always used only after place, country, discipline family and annual date window match.
 */
function similarEditionName(keyA: string, keyB: string, municipalityKey = ""): boolean {
  if (!keyA || !keyB) return false;
  if (keyA === keyB) return keyA.length >= 5;
  const compactA = keyA.replace(/\s+/g, "");
  const compactB = keyB.replace(/\s+/g, "");
  if (compactA === compactB && compactA.length >= 5) return true;
  const shorter = keyA.length <= keyB.length ? keyA : keyB;
  const longer = keyA.length <= keyB.length ? keyB : keyA;
  const tokensA = distinctiveTokens(keyA);
  const tokensB = distinctiveTokens(keyB);
  if (!tokensA.length || !tokensB.length) return false;
  const small = tokensA.length <= tokensB.length ? tokensA : tokensB;
  const largeArr = tokensA.length <= tokensB.length ? tokensB : tokensA;
  const shared = small.filter(t => largeArr.some(u => tokenMatches(t, u)));
  // Also handle joined compound words like "SenseBike" vs "Sense Bike - WBC".
  if (!shared.length) {
    const shortCompact = shorter.replace(/\s+/g, "");
    const longCompact = longer.replace(/\s+/g, "");
    if (shortCompact.length >= 7 && longCompact.includes(shortCompact) && !GENERIC_RACE_WORDS.has(shortCompact)) {
      const placeCompact = municipalityKey.replace(/\s+/g, "");
      if (shortCompact !== placeCompact) return true;
    }
    return false;
  }
  // Whole-word containment when the shorter name has >= 2 words and >= 8 chars
  // (e.g. "Road Stage" in "Road Stage Orlické hory", "Dětský MTB Cup Bedřichov" in "... Mistrovství Libereckého kraje").
  if (shorter.length >= 8 && shorter.includes(" ") && ` ${longer} `.includes(` ${shorter} `)) return true;
  // A single shared token that is just the town/municipality name (e.g. "Praha" or "Achensee")
  // is not enough on its own, UNLESS both names also share a specific cycling format word
  // (e.g. "Wörthersee Gravel Race" vs "UCI Worthersee Gravel", "Rundstreckenrennen Walding" vs "5. Waldinger Rundstreckenrennen").
  const placeTokens = new Set(distinctiveTokens(municipalityKey));
  const nonPlaceShared = shared.filter(t => ![...placeTokens].some(p => tokenMatches(t, p)));
  if (shared.length === 1 && nonPlaceShared.length === 0) {
    const wordsA = new Set(keyA.split(" ").filter(w => FORMAT_WORDS.has(w)));
    const wordsB = keyB.split(" ").filter(w => FORMAT_WORDS.has(w));
    const sharedFormat = wordsB.some(w => wordsA.has(w))
      || (wordsB.some(w => DISCIPLINE_FAMILY[w] === "mtb") && [...wordsA].some(w => DISCIPLINE_FAMILY[w] === "mtb"));
    if (!sharedFormat || shared[0]!.length < 5 || small.length > 1) return false;
    return true;
  }
  // All distinctive tokens of the shorter name appear in the longer name
  // (e.g. "Krakonošův cyklomaraton" vs "CASIA Krakonošův cyklomaraton").
  if (shared.length === small.length && (shared.length >= 2 || (shared[0]!.length >= 5 && nonPlaceShared.length >= 1))) return true;
  // Strong overlap of at least two distinctive tokens (e.g. "34. Internationale KTM Kamptal Trophy"
  // vs "35. KTM Kamptal Trophy - UCI XCO C1").
  return shared.length >= 2 && shared.length / small.length >= 0.67;
}

function km(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r;
  const dLng = (b.lng - a.lng) * r;
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  return 12_742 * Math.asin(Math.sqrt(h));
}

const GENERIC_PLACE_WORDS = new Set([
  "germany", "deutschland", "austria", "osterreich", "switzerland", "schweiz", "suisse", "svizzera",
  "italy", "italia", "poland", "polska", "czechia", "cesko", "slovakia", "slovensko",
  "nemecko", "rakousko", "polsko", "sportplatz", "stadt", "gemeinde", "region", "kreis",
  "landkreis", "varie", "localita", "oberosterreich", "niederosterreich", "steiermark",
  "tirol", "karnten", "burgenland", "vorarlberg", "salzburg", "bayern", "sachsen",
  "hessen", "baden", "wurttemberg", "brandenburg", "thuringen", "nordrhein", "westfalen",
  "bikepark", "trailcenter", "pumptrack", "stadion", "areal", "centrum", "park",
]);

function municipalityTokens(m: string | null | undefined): string[] {
  if (!m) return [];
  return editionKey(m)
    .split(" ")
    .filter(w => w.length >= 4 && !GENERIC_PLACE_WORDS.has(w));
}

function sameMunicipality(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const ka = editionKey(a);
  const kb = editionKey(b);
  if (!ka || !kb) return false;
  if (ka === kb) return true;
  const ta = municipalityTokens(a);
  const tb = new Set(municipalityTokens(b));
  return ta.some(t => tb.has(t));
}

function samePlace(
  here: EditionIdentity["location"],
  there: EditionIdentity["location"],
): boolean {
  if (!here || !there) return false;
  if (here.lat != null && here.lng != null && there.lat != null && there.lng != null) {
    return km({ lat: here.lat, lng: here.lng }, { lat: there.lat, lng: there.lng }) <= 20;
  }
  return sameMunicipality(here.municipality, there.municipality);
}

const AGGREGATOR_HOSTS = new Set([
  "rad-net.de", "federciclismo.it", "radsportverband.at", "cyclingaustria.at", "cyklistikakrnov.cz",
  "sportsoft.cz", "maraton.cz", "datasport.pl", "wynikizawodow.pl", "mtbiker.sk", "mtbiker.cz",
  "uci.org", "swiss-cycling.ch", "cycling.ch", "racement.com", "datasport.com", "endu.net",
  "kronoservice.com", "eventivsport.com", "time4baby.de", "time2win.at", "racetime.pro",
  "racesplitter.com", "facebook.com", "instagram.com", "sportident.com", "my.raceresult.com",
  "raceresult.com", "time4cycling.com", "cycling.it", "mtbcalendar.com", "biker.sk",
  "strava.com", "komoot.com", "pzkol.pl", "ceskysvazcyklistiky.cz", "cyklistikaszc.sk",
  "german-cycling.de", "bdr-radsport.de", "bikeboard.at", "radmarathon.at", "rideandrest.net", "odjazd.pl",
  "radgate.de", "iscrizioni.winningtime.it", "winningtime.it",
]);

function websiteHost(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const host = new URL(url).hostname.replace(/^www\./, "").toLowerCase();
    return host && !AGGREGATOR_HOSTS.has(host) ? host : null;
  } catch {
    return null;
  }
}

function hasPiccoloConflict(a: string, b: string): boolean {
  const re = /\bpiccol[ao]\b/i;
  return re.test(a) !== re.test(b);
}

function hasSharedSpecificToken(keyA: string, keyB: string): boolean {
  const a = distinctiveTokens(keyA);
  const b = new Set(distinctiveTokens(keyB));
  return a.some(t => t.length >= 4 && b.has(t));
}

export type EditionIdentity = {
  id: string; name: string; start_date: string; series_id: string | null;
  disciplines: string[] | null;
  website_url?: string | null;
  location: { lat: number | null; lng: number | null; country_code: string | null; municipality: string | null } | null;
};

export function editionDayWindow(years: number) {
  const offset = 365 * (years - 1);
  return {
    earliest: 200 + offset, latest: 500 + offset,
    standardEarliest: 300 + offset, standardLatest: 430 + offset,
    similarEarliest: 220 + offset, similarLatest: 480 + offset,
  };
}

export function canMatchDistantEdition(name: string): boolean {
  const key = editionKey(name);
  return key.length >= 10 && distinctiveTokens(key).length > 0;
}

/** When multiple candidates are just adjacent days of the same multi-day weekend (1..4 days apart, never same-day duplicates),
 * or one candidate is uniquely on the exact annual cadence (within ±7 days of 365*years and >=10 days closer than the runner-up),
 * pick the closest to the annual cadence. Same-day duplicates always return null. */
function pickSingleOrWeekend<T extends EditionIdentity>(
  items: T[],
  referenceDate: string,
  targetDays: number,
  direction: 1 | -1,
): T | null {
  if (items.length === 0) return null;
  if (items.length === 1) return items[0];
  const ref = Date.parse(referenceDate);
  const scored = items
    .map(item => ({ item, delta: Math.abs(((Date.parse(item.start_date) - ref) * direction) / 86400_000 - targetDays) }))
    .sort((a, b) => a.delta - b.delta);
  // Unique annual-cadence match (e.g. spring vs autumn editions like Sella Ronda Bike Day Jun vs Sep).
  if (scored[0]!.delta <= 7 && scored[1]!.delta - scored[0]!.delta >= 10) {
    return scored[0]!.item;
  }
  const dates = items.map(i => Date.parse(i.start_date));
  const spanDays = (Math.max(...dates) - Math.min(...dates)) / 86400_000;
  // Require at least 1 day separation so two identical same-day rows remain ambiguous (returns null).
  if (spanDays < 1 || spanDays > 4) return null;
  const distinctDays = new Set(items.map(i => i.start_date));
  if (distinctDays.size !== items.length) return null;
  return scored[0]!.item;
}

/** Shared annual identity for inheritance and public edition links. Never merges editions. */
export function findPreviousEdition<T extends EditionIdentity>(event: EditionIdentity, candidates: T[], yearsBack = 1): T | null {
  const here = event.location;
  const key = editionKey(event.name);
  const placeKey = editionKey(here?.municipality ?? "");
  const window = editionDayWindow(yearsBack);
  const targetDays = 365 * yearsBack;
  const withoutEdition = (name: string) => name
    .replace(/\b\d+\.?\s*(?:ročník|rocnik|edition|edycja|edizione|ausgabe)\b/gi, "")
    .replace(/^\s*[IVX]+\.\s+/i, "");

  const eligible = candidates.filter(previous => {
    const days = (Date.parse(event.start_date) - Date.parse(previous.start_date)) / 86400_000;
    if (days < window.earliest || days > window.latest) return false;
    const there = previous.location;
    if (previous.id === event.id) return false;
    if (!here?.country_code || here.country_code !== there?.country_code) return false;
    if (hasPiccoloConflict(previous.name, event.name)) return false;
    const inStandardWindow = days >= window.standardEarliest && days <= window.standardLatest;
    const near = samePlace(here, there);
    const prevKey = editionKey(previous.name);
    const exactKey = key.length >= 6 && prevKey === key;
    const inExtendedWindow =
      (exactKey && days >= window.earliest && days <= window.latest)
      || (near && days >= window.similarEarliest && days <= window.similarLatest && similarEditionName(key, prevKey, placeKey));
    if (!inStandardWindow && !inExtendedWindow) return false;
    if (!compatibleDisciplines(previous.disciplines, event.disciplines, key, prevKey)) return false;

    // For recurring series rounds at the exact same venue (e.g. "VPACE Kids Cup #1 - Winterberg"
    // -> "VPACE Kids Cup #6 - Winterberg"), a changed round number is still the same annual stop
    // ONLY when both names explicitly carry the same venue/municipality token (never generic
    // "Cup kolo 1" vs "Cup kolo 2" or "Beskydský pohár — 1. kolo" vs "2. kolo").
    if (differentInstalment(withoutEdition(previous.name), withoutEdition(event.name))) {
      const venueTokens = [...new Set([...municipalityTokens(here.municipality), ...municipalityTokens(there?.municipality)])];
      const bothNameVenue = venueTokens.some(t => key.includes(t) && prevKey.includes(t));
      const sameVenueRound = near && inStandardWindow && bothNameVenue && hasSharedSpecificToken(key, prevKey);
      if (!sameVenueRound) return false;
    }

    if (near) return true;
    // Allow country-wide venue shifts (e.g. Czech Tour, Giro del Veneto, Engadin Radmarathon, Tour de Mur)
    // for exact multi-word distinctive race names, or for high-similarity names when one side has a placeholder/missing place.
    if (inStandardWindow && key.length >= 10) {
      const tokens = distinctiveTokens(key);
      const placeholderPlace = municipalityTokens(here.municipality).length === 0 || municipalityTokens(there?.municipality).length === 0;
      if (exactKey && (tokens.length >= 2 || (tokens.length === 1 && (tokens[0]!.length >= 6 || placeholderPlace)))) return true;
      if (!exactKey && placeholderPlace && prevKey.length >= 10 && similarEditionName(key, prevKey, placeKey)) {
        const prevTokens = distinctiveTokens(prevKey);
        const shared = tokens.filter(t => prevTokens.some(u => tokenMatches(t, u)));
        if (shared.length >= 2) return true;
      }
    }
    return false;
  });

  const byName = key.length >= 5 ? eligible.filter(p => editionKey(p.name) === key) : [];
  if (byName.length) {
    const nearByName = byName.filter(p => samePlace(here, p.location));
    return pickSingleOrWeekend(nearByName.length ? nearByName : byName, event.start_date, targetDays, -1);
  }
  const bySeries = event.series_id ? eligible.filter(p => p.series_id === event.series_id && samePlace(here, p.location)) : [];
  if (bySeries.length) {
    const similarInSeries = bySeries.filter(p => similarEditionName(key, editionKey(p.name), placeKey));
    const narrowSeries = similarInSeries.length ? similarInSeries : bySeries;
    const seriesPick = pickSingleOrWeekend(narrowSeries, event.start_date, targetDays, -1);
    if (seriesPick) return seriesPick;
    if (narrowSeries.length > 1) {
      const sameMun = narrowSeries.filter(p => sameMunicipality(here?.municipality, p.location?.municipality));
      if (sameMun.length === 1) return sameMun[0];
    }
  }
  const bySimilar = eligible.filter(p => similarEditionName(key, editionKey(p.name), placeKey));
  if (bySimilar.length) return pickSingleOrWeekend(bySimilar, event.start_date, targetDays, -1);

  // Dedicated race website fallback: same non-aggregator host + same venue + unique in both seasons.
  const host = websiteHost(event.website_url);
  if (host) {
    const eventYear = event.start_date.slice(0, 4);
    const sameYearOnHost = candidates.filter(c => websiteHost(c.website_url) === host && c.start_date.slice(0, 4) === eventYear);
    if (sameYearOnHost.length <= 1) {
      const byHost = eligible.filter(p => websiteHost(p.website_url) === host && samePlace(here, p.location));
      if (byHost.length === 1) return byHost[0];
    }
  }
  return null;
}

/** Reverse the same identity check; ambiguous future editions never become links. */
export function findNextEdition<T extends EditionIdentity>(event: EditionIdentity, candidates: T[], yearsAhead = 1): T | null {
  const pool: EditionIdentity[] = candidates.some(row => row.id === event.id) ? candidates : [...candidates, event];
  const window = editionDayWindow(yearsAhead);
  const targetDays = 365 * yearsAhead;
  const key = editionKey(event.name);
  const placeKey = editionKey(event.location?.municipality ?? "");
  const host = websiteHost(event.website_url);
  const matches = candidates.filter(candidate => {
    if (!event.location?.country_code || candidate.location?.country_code !== event.location.country_code) return false;
    const days = (Date.parse(candidate.start_date) - Date.parse(event.start_date)) / 86400_000;
    if (days < window.earliest || days > window.latest) return false;
    const candidateKey = editionKey(candidate.name);
    const sameHost = Boolean(host && websiteHost(candidate.website_url) === host);
    if (days < window.standardEarliest || days > window.standardLatest) {
      const exactExtended = key.length >= 6 && candidateKey === key;
      const nearSimilarExtended = !exactExtended && days >= window.similarEarliest && days <= window.similarLatest && samePlace(event.location, candidate.location) && similarEditionName(key, candidateKey, placeKey);
      if (!exactExtended && !nearSimilarExtended) return false;
    } else if (!similarEditionName(key, candidateKey, placeKey) && !(candidate.series_id && candidate.series_id === event.series_id) && !sameHost) {
      return false;
    }
    return findPreviousEdition(candidate, pool, yearsAhead)?.id === event.id;
  });
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) {
    // Prefer primary date over an explicit backup date ("Ersatztermin" / "náhradní termín").
    const primary = matches.filter(m => !/\b(?:ersatztermin|n[aá]hradn[ií]\s+term[ií]n)\b/i.test(m.name));
    if (primary.length === 1) return primary[0];
    if (key.length >= 5) {
      const exact = matches.filter(m => editionKey(m.name) === key);
      const exactPick = pickSingleOrWeekend(exact, event.start_date, targetDays, 1);
      if (exactPick) return exactPick;
    }
    // If multiple same-day matches exist (e.g. Gran Fondo Road vs Gran Fondo Gravel), prefer direct discipline overlap.
    const directDisc = (event.disciplines ?? []).filter(d => d !== "other");
    if (directDisc.length) {
      const directMatches = matches.filter(m => (m.disciplines ?? []).some(d => directDisc.includes(d)));
      if (directMatches.length > 0 && directMatches.length < matches.length) {
        const directPick = pickSingleOrWeekend(directMatches, event.start_date, targetDays, 1);
        if (directPick) return directPick;
      }
    }
    return pickSingleOrWeekend(matches, event.start_date, targetDays, 1);
  }
  return null;
}
