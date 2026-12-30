import { isNonRegulationDocument } from "@/lib/catalog/non-regulations";
import { createHash } from "node:crypto";
import { createServerSupabase } from "@/lib/supabase/server";
import { readAllRows } from "@/lib/supabase/read-all";
import { askJson, LlmResponseError, LlmUnavailable } from "@/lib/llm/anthropic";
import { cachedExtraction } from "@/lib/llm/extraction-cache";
import { alreadyRead, markRead } from "@/lib/catalog/facts";
import { readDocument } from "@/lib/catalog/regulation-ages";
import { pageAsText } from "@/lib/watcher/extractors/llm-calendar";
import { isAggregatorUrl, isCalendarPage, isDumpListingUrl, publicRaceUrl } from "@/lib/watcher/public-url";
import { entryPrices, extractUrlsFromText, PRACTICAL_EXTRACTION_PROMPT, PRACTICAL_READER_VERSION, PRACTICAL_RESPONSE_SCHEMA, practicalIdentityLines, resolvePracticalEvidence, verifyPracticalExtraction, type PracticalDocument } from "./practical-extraction";
import { mergePracticalDetails, practicalDetailsSchema, readPracticalDetails, type PracticalDetails } from "@/lib/practical-details";
import { combinePracticalFindings, practicalProgramme } from "./practical-programme";
import { extractJsonLdPractical } from "./jsonld-extractor";
import { publicLink } from "@/lib/practical-details";
import type { Json } from "@/lib/supabase/database.types";
import { localSourceReader } from "./local-source-cache";
import { resolve } from "node:path";
import { isAccountOrNewsletterUrl, isRegistrationPlatformUrl } from "@/lib/watcher/registration-url";
import { documentDetails, documentKind, onlyInBrowser, posterImages, rankPracticalLinks, type DocumentKind } from "./practical-sources";
import { renderPagesHtml } from "@/lib/watcher/extractors/csc-render";
import { parseRegistrationWindowWithQuote, registrationWindowPayload } from "@/lib/watcher/registration-deadline";
import { runWebSearch, webSearchAvailable } from "@/lib/catalog/web-search";
import { completionOrder, daysBeforeNextLook, documentIsAboutRace, documentLinks, ownSourcePages, placeAndDayQuery, PRACTICAL_ENRICHMENT_HORIZON_DAYS, regulationsAmong, regulationsQuery, resultsLinkIn, takeSearch, usableHits, websiteMayBeReplaced } from "@/lib/catalog/race-completeness";
import { isGenericSeriesRegulationsUrl, needsRoundRegulationsOrDetails } from "@/lib/pipeline2/agent-detail-sources";
import { isServerless } from "@/lib/runtime";

export function practicalWindows(text: string, max = 6000) {
  const spans: [number, number][] = [[0, Math.min(1200, text.length)]];
  for (const match of text.matchAll(/areál|venue|address|adresa|kontakt|pořadat|poradat|organis|organiz|veranstalt|start|program|schedule|entry|fee|startovn|cena|price|preis|trasa|route|distance|délka|povrch|surface|gpx|mapa|elev|převýš/gi)) {
    const from = Math.max(0, match.index - 250), to = Math.min(text.length, match.index + 650);
    const last = spans.at(-1)!;
    if (from <= last[1]) last[1] = Math.max(last[1], to); else spans.push([from, to]);
  }
  return spans.map(([from, to]) => text.slice(from, to)).join("\n[…]\n").slice(0, max);
}

/** Website suitability and document evidence are different: an attached PDF
 * remains usable even when its calendar host is not a race website. The usual
 * identity, edition and per-field evidence checks still apply after reading. */
export function isPracticalDocumentUrl(url: string | null | undefined): url is string {
  return Boolean(url && publicLink.safeParse(url).success && !isNonRegulationDocument(url) && !isAccountOrNewsletterUrl(url) && !/\/konto\/(?:register|login)(?:[/?]|$)/i.test(url) && (!isAggregatorUrl(url) || /\.pdf$/i.test(new URL(url).pathname)));
}

/** Valid official website from `practical_details.organizer.value.url`, stripped of tracking params. */
export function organizerWebsiteCandidate(practicalDetails: unknown): string | null {
  const raw = readPracticalDetails(practicalDetails).organizer?.value?.url;
  if (!raw || !publicLink.safeParse(raw).success) return null;
  let clean: string;
  try {
    const u = new URL(raw);
    for (const key of [...u.searchParams.keys()]) {
      if (/^(?:utm_|fbclid$|gclid$)/i.test(key)) u.searchParams.delete(key);
    }
    clean = u.toString();
  } catch {
    return null;
  }
  if (!publicRaceUrl(clean) || isCalendarPage(clean) || isRegistrationPlatformUrl(clean)) return null;
  return clean;
}

const websiteIsNonOfficial = (url: string | null | undefined): boolean =>
  !url || isAggregatorUrl(url) || isCalendarPage(url) || isDumpListingUrl(url) || isRegistrationPlatformUrl(url);

export function practicalSeedUrls(row: { regulations_url?: string | null; website_url?: string | null; registration_url?: string | null; practical_details?: unknown }): string[] {
  const orgUrl = organizerWebsiteCandidate(row.practical_details);
  const candidates = websiteIsNonOfficial(row.website_url)
    ? [row.regulations_url, orgUrl, row.website_url, row.registration_url]
    : [row.regulations_url, row.website_url, orgUrl, row.registration_url];
  return [...new Set(candidates.filter(isPracticalDocumentUrl))];
}

/** Never fan out through a federation directory or an entry platform listing.
 * Their attached seed documents are still read; unrelated races' files are not. */
export function practicalChildLinks(url: string, links: Iterable<string>, row: { name?: string; start_date?: string; registration_url?: string | null; website_url?: string | null }, pageText = ""): string[] {
  if (isDumpListingUrl(url) || url === row.registration_url && url !== row.website_url) return [];
  const usable = [...links].filter(isPracticalDocumentUrl);
  return row.name && row.start_date
    ? rankPracticalLinks(usable, pageText, url, { name: row.name, startDate: row.start_date })
    : usable.filter(link => { // Without a known race only the plainest signs count.
      const path = decodeURIComponent(new URL(link).pathname);
      if (/\.(?:gpx|kml|kmz)$/i.test(path) || /(?:^|\/)(?:results|ergebnisse|vysledky|archiv|archive)(?:[\/._-]|$)/i.test(path)) return false;
      return /\.pdf$/i.test(path) || /kontakt|contact|propoz|regulation|ausschreibung|program|schedule|trasy?|routes?/i.test(path) && new URL(link).hostname === new URL(url).hostname;
    });
}

/** Enough to stop looking: this edition's document with what a rider needs. */
const completeDocument = (doc: PracticalDocument, row: { name: string; start_date: string; location?: { municipality?: string | null } | null }) => {
  if (documentKind(doc, { name: row.name, startDate: row.start_date }) !== "regulations") return false;
  const details = documentDetails(doc);
  return details.fees && details.times >= 2 && documentIsAboutRace(doc.text, { ...row, municipality: row.location?.municipality });
};
const MAX_READS_PER_RACE = 8, MAX_DOCUMENTS_FOR_MODEL = 5, MAX_BROWSER_READS_PER_RUN = 8;
const RACE_CONCURRENCY = 3, STRUCTURED_RACE_CONCURRENCY = 6, DOCUMENT_WAVE_CONCURRENCY = 4;

const hostOf = (url: string | null | undefined): string => {
  if (!url) return "";
  try { return new URL(url).hostname.toLowerCase(); } catch { return ""; }
};

const FEE_SIGNAL_WORDS = /startgeld|nenngeld|anmeldegebuhr|startovn|startow|wpisow|oplat[ay] start|inscription|iscrizion|quota|entry fee/i;
const SUBPAGE_SIGNAL_PATH = /propoz|ausschreibung|regulamin|reglement|regolamento|program|schedule|harmonogram|zeitplan|startovn|startgeld|nenngeld|fees?|trasy?|routes?|strecke|parcours|percorso|kontakt|contact/i;

function foldPracticalText(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

const normHost = (url: string | null | undefined): string => hostOf(url).replace(/^www\./, "");

export function isRouteSubpageUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (!/^https?:$/i.test(parsed.protocol)) return false;
    const path = foldPracticalText(decodeURIComponent(parsed.pathname));
    if (/\.(?:gpx|kml|kmz|jpe?g|png|webp|mp4|zip)$/i.test(path)) return false;
    if (/(?:^|\/)(?:results|ergebnisse|vysledky|wyniki|archiv|archive)(?:[\/._-]|$)/i.test(path)) return false;
    return /(?:^|[\/_-])(?:trasy?|trat|mapa|gpx|routes?|strecke|parcours|percors)/i.test(path);
  } catch {
    return false;
  }
}

export function isRouteMediaUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (!/^https?:$/i.test(parsed.protocol)) return false;
    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname;
    if (/\.(?:gpx|kml|kmz)$/i.test(path)) return true;
    if (/(?:^|\.)mapy\.(?:cz|com)$/i.test(host) && (path.length > 1 || parsed.search.length > 1)) return true;
    if (/(?:^|\.)komoot\.[a-z.]+$/i.test(host) && path.length > 1) return true;
    if (/(?:^|\.)ridewithgps\.com$/i.test(host) && path.length > 1) return true;
    if (/(?:^|\.)strava\.com$/i.test(host) && /^\/routes\b/i.test(path)) return true;
    if (/(?:^|\.)connect\.garmin\.com$/i.test(host) && path.length > 1) return true;
    if (/(?:^|\.)(?:bikemap\.net|alltrails\.com|outdooractive\.com|plotaroute\.com|cykloserver\.cz)$/i.test(host) && path.length > 1) return true;
    return /(?:^|\.)google\.[a-z.]+$/i.test(host) && /^\/maps\/d\//i.test(path);
  } catch {
    return false;
  }
}

export function hasRouteMediaLink(docs: PracticalDocument[]): boolean {
  return docs.some(doc => doc.links.some(isRouteMediaUrl));
}

const nonHtmlSource = (doc: { text: string; links?: string[] }) => ({
  text: doc.text,
  links: new Set([...(doc.links ?? []), ...extractUrlsFromText(doc.text)]),
});

function subpageSignalScore(doc: PracticalDocument): number {
  const details = documentDetails(doc);
  let score = 0;
  if (details.times > 0) score += 2;
  if (details.fees) score += 3;
  if (details.distance) score += 2;
  if (entryPrices(doc.text).length > 0) score += 1;
  if (FEE_SIGNAL_WORDS.test(foldPracticalText(doc.text))) score += 1;
  try {
    if (SUBPAGE_SIGNAL_PATH.test(decodeURIComponent(new URL(doc.url).pathname))) score += 1;
  } catch { /* ignore malformed URL */ }
  return score;
}

/** Combine schedule/fee/distance signals across multiple fetched pages of the same organiser site. */
function combinedHostSignals(docs: PracticalDocument[], kinds: Map<string, DocumentKind>) {
  const groups = new Map<string, PracticalDocument[]>();
  for (const doc of docs) {
    const kind = kinds.get(doc.url);
    if (kind === "not_about_races" || kind === "other_edition" || kind === "general_terms") continue;
    const host = hostOf(doc.url).replace(/^www\./, "");
    if (!host) continue;
    groups.set(host, [...(groups.get(host) ?? []), doc]);
  }
  return [...groups.values()].map(group => {
    const times = new Set<string>();
    let hasFeeWord = false;
    let hasPrice = false;
    let hasDistance = false;
    for (const doc of group) {
      const folded = foldPracticalText(doc.text);
      for (const match of folded.match(/(?<![\d:.])(?:[01]?\d|2[0-3])[:.h][0-5]\d(?!\d)/g) ?? []) times.add(match);
      let path = "";
      try { path = foldPracticalText(decodeURIComponent(new URL(doc.url).pathname)); } catch { /* ignore */ }
      if (FEE_SIGNAL_WORDS.test(folded) || FEE_SIGNAL_WORDS.test(path)) hasFeeWord = true;
      if (entryPrices(doc.text).length > 0) hasPrice = true;
      if (/\d\s*km\b/.test(folded)) hasDistance = true;
    }
    return { count: group.length, times: times.size, hasFees: hasFeeWord && hasPrice, hasDistance };
  });
}

/** Rotate bounded child reads so a long navigation cannot starve later rules. */
export function rotatePracticalLinks(links: string[], attempts: number): string[] {
  const unique = [...new Set(links)];
  if (!unique.length) return unique;
  const offset = Math.max(0, Math.trunc(attempts)) % unique.length;
  return [...unique.slice(offset), ...unique.slice(0, offset)];
}

const SEEN_REFRESH_MS = 3 * 24 * 60 * 60 * 1000;

/** True when merging changed no field's value or status (the only things the database stores as change). */
export function practicalUnchanged(before: PracticalDetails, after: PracticalDetails): boolean {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]) as Set<keyof PracticalDetails>;
  for (const key of keys) {
    const a = before[key] as { value?: unknown; status?: unknown } | undefined;
    const b = after[key] as { value?: unknown; status?: unknown } | undefined;
    if (JSON.stringify(a?.value) !== JSON.stringify(b?.value) || a?.status !== b?.status) return false;
  }
  return true;
}

function seenRecently(lastSeen: string | null | undefined, now = Date.now()): boolean {
  const at = lastSeen ? Date.parse(lastSeen) : NaN;
  return Number.isFinite(at) && now - at < SEEN_REFRESH_MS;
}

export async function savePracticalDetails(eventId: string, revision: string, details: PracticalDetails) {
  const db = createServerSupabase();
  const { data: stored, error: readError } = await db.from("events").select("practical_details,public_revision,last_seen_at").eq("id", eventId).single();
  if (readError) throw Error(readError.message);
  if (stored.public_revision !== revision) return { status: "changed" };
  const current = readPracticalDetails(stored.practical_details);
  const parsed = mergePracticalDetails(current, practicalDetailsSchema.parse(details));
  // Daily readers re-read whole calendars. Writing an unchanged race locks and rewrites its row
  // just to move "last seen", which on a small database adds up to hundreds of writes a day.
  if (practicalUnchanged(current, parsed) && seenRecently(stored.last_seen_at)) return { status: "saved", changed: [] };
  const { data, error } = await createServerSupabase().rpc("pipeline_save_practical_details", { p_event: eventId, p_expected: revision, p_details: parsed as unknown as Json });
  if (error) throw Error(`Saving practical race facts: ${error.message}`);
  return data as { status: string; changed?: string[]; skipped?: string[] };
}

const sameLink = (a: string | null | undefined, b: string | null | undefined): boolean => {
  if (!a || !b) return false;
  try {
    const norm = (u: string) => { const url = new URL(u); return url.hostname.replace(/^www\./, "") + url.pathname.replace(/\/$/, "") + url.search; };
    return norm(a) === norm(b);
  } catch {
    return a === b;
  }
};

/**
 * Generic series rules (e.g. /pravidla, /regulations-en, /generalausschreibung, /reglement)
 * may be upgraded when a round-specific regulations document is found and core practical details are still empty.
 */
export function regulationsMayBeReplaced(
  stored: string | null | undefined,
  replacement: string | null | undefined,
  practicalDetails?: unknown,
): boolean {
  if (!replacement || isNonRegulationDocument(replacement)) return false;
  if (!stored) return true;
  if (sameLink(stored, replacement) || !isGenericSeriesRegulationsUrl(stored) || isGenericSeriesRegulationsUrl(replacement)) return false;
  if (practicalDetails !== undefined) {
    const parsed = practicalDetails ? readPracticalDetails(practicalDetails) : {};
    return needsRoundRegulationsOrDetails({
      regulations_url: stored,
      practical_details: parsed as Record<string, unknown>,
    }).needsRegulations;
  }
  return true;
}

/** Links found for a race go where nothing better is stored, unless someone locked them. */
export async function saveFoundLinks(row: { id: string; website_url?: string | null; regulations_url?: string | null; results_url?: string | null; registration_url?: string | null; practical_details?: unknown }, found: { registration?: string; website?: string; regulations?: string; results?: string }): Promise<number> {
  if (!found.website && !found.regulations && !found.results && !found.registration) return 0;
  const wanted = (found.registration && !row.registration_url)
    || (found.website && !sameLink(row.website_url, found.website) && websiteMayBeReplaced(row.website_url))
    || (found.regulations && regulationsMayBeReplaced(row.regulations_url, found.regulations, row.practical_details))
    || (found.results && !row.results_url);
  if (!wanted) return 0;
  const db = createServerSupabase();
  const { data: overrides } = await db.from("event_overrides").select("locked_fields").eq("event_id", row.id).maybeSingle();
  const locked = new Set(overrides?.locked_fields ?? []);
  const changes: { website_url?: string; regulations_url?: string; results_url?: string; registration_url?: string } = {};
  if (found.registration && !locked.has("registration_url") && !row.registration_url) changes.registration_url = found.registration;
  if (found.website && !locked.has("website_url") && !sameLink(row.website_url, found.website) && websiteMayBeReplaced(row.website_url)) changes.website_url = found.website;
  if (found.regulations && !locked.has("regulations_url") && regulationsMayBeReplaced(row.regulations_url, found.regulations, row.practical_details)) changes.regulations_url = found.regulations;
  if (found.results && !locked.has("results_url") && !row.results_url) changes.results_url = found.results;
  if (!Object.keys(changes).length) return 0;
  const { error } = await db.from("events").update(changes).eq("id", row.id);
  if (error) throw Error(`Saving found links: ${error.message}`);
  const previous: Record<string, string | null | undefined> = { website_url: row.website_url, regulations_url: row.regulations_url, results_url: row.results_url, registration_url: row.registration_url };
  const { error: factError } = await db.from("event_facts").insert(Object.entries(changes).map(([field, value]) => ({ event_id: row.id, field, value, previous: previous[field] ?? null, source_url: value, quote: "Found by search; the page names this race and its date", method: "search_verified", version: "1" })));
  if (factError) throw Error(`Recording found links: ${factError.message}`);
  return Object.keys(changes).length;
}

/** Record that this race's sources were cleanly checked now without triggering a public revision. */
export async function touchLastSeen(db: ReturnType<typeof createServerSupabase>, eventId: string): Promise<void> {
  const { error } = await db.from("events").update({ last_seen_at: new Date().toISOString() }).eq("id", eventId);
  if (error) throw Error(`Updating last_seen_at: ${error.message}`);
}

/** Follow actual official links; no search charges, constructed URLs or new race writes. */
export async function enrichPracticalDetails(options: { max?: number; ids?: string[]; countries?: string[]; apply?: boolean; structuredOnly?: boolean; search?: { ledger: string; day: number; month: number }; deadline?: number; log?: (line: string) => void; audit?: (value: unknown) => void | Promise<void> } = {}) {
  const db = createServerSupabase(), deadline = options.deadline ?? Date.now() + 8 * 60_000;
  const probe = `${PRACTICAL_READER_VERSION}${options.structuredOnly ? ":structured-v2" : ""}`;
  const probes = await readAllRows((from, to) => db.from("catalog_probes").select("event_id,outcome,last_attempt_at,attempts").eq("probe", probe).order("event_id").range(from, to));
  const history = new Map(probes.map(p => [p.event_id, p]));
  const now = Date.now();
  const today = new Date(now).toISOString().slice(0, 10);
  const horizon = new Date(now + PRACTICAL_ENRICHMENT_HORIZON_DAYS * 86_400_000).toISOString().slice(0, 10);
  const rows = await readAllRows((from, to) => {
    let query = db.from("events").select("id,name,start_date,end_date,disciplines,public_revision,practical_details,website_url,registration_url,regulations_url,results_url,registration_opens_at,registration_closes_at,location:locations(venue,country_code,municipality)").eq("visibility", "public").is("merged_into_id", null).gte("start_date", today);
    if (options.ids?.length) query = query.in("id", options.ids);
    else query = query.lte("start_date", horizon).or("event_type.is.null,event_type.neq.ride");
    return query.or("website_url.not.is.null,regulations_url.not.is.null,registration_url.not.is.null").order("start_date").order("id").range(from, to);
  });
  const wantedCountries = options.countries?.length ? options.countries.map(c => c.trim().toUpperCase()) : process.env.CATALOG_COUNTRIES?.split(",").map(c => c.trim().toUpperCase());
  const targets = rows.filter(row => {
    if (!options.ids?.length && row.start_date > horizon) return false;
    if (!practicalSeedUrls(row).length) return false;
    if (wantedCountries?.length && !options.ids?.length && !wantedCountries.includes((row.location?.country_code ?? "").toUpperCase())) return false;
    const previous = history.get(row.id), days = daysBeforeNextLook({ ...row, practical_details: readPracticalDetails(row.practical_details) }, previous?.outcome === "failed");
    return Boolean(options.ids?.length || !previous || Date.now() - Date.parse(previous.last_attempt_at) > days * 86400000);
  }).sort((a, b) => completionOrder({ ...a, practical_details: readPracticalDetails(a.practical_details), country: a.location?.country_code }, { ...b, practical_details: readPracticalDetails(b.practical_details), country: b.location?.country_code }));
  const batch = targets.slice(0, options.max ?? 12);
  const sourcePages = new Map<string, string[]>();
  if (batch.length) {
    const { data: links } = await db.from("event_sources").select("event_id,source_url").in("event_id", batch.map(row => row.id));
    for (const link of links ?? []) sourcePages.set(link.event_id, [...(sourcePages.get(link.event_id) ?? []), link.source_url as string]);
  }
  const result = { eligible: targets.length, considered: batch.length, searched: 0, foundBySearch: 0, linksSaved: 0, deadlinesSaved: 0, read: 0, changedFacts: 0, changedRaces: 0, skippedLocked: 0, unchanged: 0, partialReads: 0, deferred: 0, failed: 0, costUsd: 0, downloadedDocuments: 0, reusedDocuments: 0 };
  let stopReason: "deadline" | "model" | null = null;
  const hostChains = new Map<string, Promise<void>>();
  const withHostSlot = async <T>(url: string, work: () => Promise<T>): Promise<T> => {
    const host = hostOf(url);
    if (!host) return work();
    const previous = hostChains.get(host) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>(resolve => { release = resolve; });
    const chain = previous.then(() => next);
    hostChains.set(host, chain);
    await previous;
    try { return await work(); }
    finally {
      if (hostChains.get(host) === chain) hostChains.delete(host);
      release();
    }
  };
  const shared = process.env.SOURCE_DOCUMENT_CACHE_DIR ? localSourceReader({
    directory: resolve(process.env.SOURCE_DOCUMENT_CACHE_DIR, "practical-v1"), maxAgeMs: 15 * 60_000,
    deadline, stopped: () => Boolean(stopReason), read: url => withHostSlot(url, () => readDocument(url, { maxBytes: 4 * 1024 * 1024 })),
  }) : null;
  const documentsByUrl = new Map<string, ReturnType<typeof readDocument>>();
  const readOnce = (raw: string): ReturnType<typeof readDocument> => {
    const url = raw.replace(/#.*$/, "");
    if (documentsByUrl.has(url)) { result.reusedDocuments++; return documentsByUrl.get(url)!; }
    const remaining = deadline - Date.now() - 20_000;
    if (remaining <= 5_000) return Promise.resolve(null);
    const docTimeout = Math.min(45_000, remaining);
    const inner = shared
      ? shared.read(url)
      : withHostSlot(url, () => readDocument(url, { maxBytes: 4 * 1024 * 1024 })).then(doc => { if (doc) result.downloadedDocuments++; return doc; });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const request = Promise.race([
      inner,
      new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), docTimeout); }),
    ]).finally(() => clearTimeout(timer));
    documentsByUrl.set(url, request);
    return request;
  };
  let renders = 0;
  const tryTakeBrowserRender = () => {
    if (renders >= MAX_BROWSER_READS_PER_RUN) return false;
    renders++;
    return true;
  };
  let auditChain: Promise<void> = Promise.resolve();
  const emitAudit = (value: unknown) => {
    if (!options.audit) return Promise.resolve();
    const run = auditChain.then(() => options.audit!(value));
    auditChain = run.catch(() => {});
    return run;
  };
  const primaryHostOf = (row: (typeof batch)[number]) => hostOf(isPracticalDocumentUrl(row.website_url) ? row.website_url : practicalSeedUrls(row)[0]);

  const processRace = async (row: (typeof batch)[number]) => {
    let deferred = false;
    const defer = () => { if (!deferred) { result.deferred++; deferred = true; } };
    const queue = practicalSeedUrls(row);
    const stored = new Set(queue);
    // Pages of this race that a calendar told us about, read after what is stored.
    queue.push(...ownSourcePages(sourcePages.get(row.id) ?? []).filter(url => isPracticalDocumentUrl(url) && !stored.has(url)).slice(0, 3));
    const checkpointUrl = isPracticalDocumentUrl(row.website_url) ? row.website_url : queue[0];
    const documents: PracticalDocument[] = [], htmlByUrl = new Map<string, string>(), seen = new Set<string>();
    let unreadable = 0;
    let checkpoint: "failed" | "silent" | null = null;
    try {
      while (queue.length && seen.size < MAX_READS_PER_RACE && Date.now() + 30_000 < deadline && !documents.some(document => completeDocument(document, row))) {
        const waveUrls: string[] = [];
        // When the race already points directly at round-specific regulations, read that first before fanning out.
        const maxWave = seen.size === 0 && row.regulations_url && !isGenericSeriesRegulationsUrl(row.regulations_url) && queue[0] === row.regulations_url ? 1 : DOCUMENT_WAVE_CONCURRENCY;
        while (queue.length && waveUrls.length < maxWave && seen.size < MAX_READS_PER_RACE) {
          const url = queue.shift()!;
          if (seen.has(url) || !isPracticalDocumentUrl(url)) continue;
          seen.add(url);
          waveUrls.push(url);
        }
        if (!waveUrls.length) break;
        const fetched = await Promise.all(waveUrls.map(async url => {
          const doc = await readOnce(url).catch(() => null);
          if (!doc || (!doc.text.trim() && !doc.html)) return { url, doc: null, source: null, html: null };
          let effectiveHtml = doc.html;
          let source = doc.html ? pageAsText(doc.html, url) : nonHtmlSource(doc);
          // Only on the Mac, and a few per run: starting a browser is the slow way to read a page.
          if (doc.html && process.platform === "darwin" && !isServerless() && !options.structuredOnly && onlyInBrowser(doc.html, source.text) && tryTakeBrowserRender()) {
            const rendered = await withHostSlot(url, () => renderPagesHtml([url], { settleMs: 2500, budgetMs: 30_000 })).then(pages => pages.get(url)).catch(() => undefined);
            if (rendered) {
              effectiveHtml = rendered;
              source = pageAsText(rendered, url);
            }
          }
          if (!source.text.trim()) return { url, doc: null, source: null, html: null };
          return { url, doc, source, html: effectiveHtml };
        }));
        const discoveredChildren: string[] = [];
        const discoveredRouteSubpages: string[] = [];
        const discoveredPosters: string[] = [];
        let foundComplete = documents.some(document => completeDocument(document, row));
        for (const { url, doc, source, html } of fetched) {
          if (!doc || !source) { if (!foundComplete) unreadable++; continue; }
          // A calendar's old link can point at another race of the series: only the page stored for this race is taken on trust.
          if (!stored.has(url) && !documentIsAboutRace(source.text, { ...row, municipality: row.location?.municipality })) {
            if (!(foundComplete && isRouteSubpageUrl(url))) continue;
          }
          documents.push({ url, text: source.text, links: [...source.links] });
          if (html) htmlByUrl.set(url, html);
          const orgHost = normHost(
            !websiteIsNonOfficial(row.website_url)
              ? row.website_url
              : organizerWebsiteCandidate(row.practical_details) ?? documents.find(d => !websiteIsNonOfficial(d.url))?.url,
          );
          if (orgHost) {
            for (const link of source.links) {
              if (!seen.has(link) && isPracticalDocumentUrl(link) && isRouteSubpageUrl(link) && normHost(link) === orgHost) {
                discoveredRouteSubpages.push(link);
              }
            }
          }
          if (completeDocument(documents.at(-1)!, row)) {
            foundComplete = true;
            continue;
          }
          if (foundComplete) continue;
          discoveredChildren.push(...practicalChildLinks(url, source.links, row, source.text).filter(link => !seen.has(link)));
          if (doc.html) discoveredPosters.push(...posterImages(doc.html, url).filter(link => !seen.has(link)));
        }
        if (foundComplete) {
          if (discoveredRouteSubpages.length) {
            queue.splice(0, queue.length, ...new Set([...queue, ...discoveredRouteSubpages]));
          }
        } else if (discoveredPosters.length || discoveredChildren.length || discoveredRouteSubpages.length) {
          // A capped retry must eventually reach the tail of a long organiser menu.
          // Keep the first pass ranked, and only rotate links if they cannot all fit.
          const previous = history.get(row.id);
          const children = [...new Set([...discoveredChildren, ...discoveredRouteSubpages])];
          const attempts = previous?.outcome === "failed" && children.length > MAX_READS_PER_RACE - seen.size
            ? previous.attempts : 0;
          const pending = [...new Set([...rotatePracticalLinks(children, attempts ?? 0), ...queue, ...discoveredPosters])];
          queue.splice(0, queue.length, ...pending);
        }
      }
      // Even after full regulations are found, follow up to 2 queued route subpages on the organiser's site if no GPX/map link was found yet.
      if (documents.some(document => completeDocument(document, row))
        && !hasRouteMediaLink(documents)
        && seen.size < MAX_READS_PER_RACE
        && Date.now() + 30_000 < deadline) {
        const orgHost = normHost(
          !websiteIsNonOfficial(row.website_url)
            ? row.website_url
            : organizerWebsiteCandidate(row.practical_details) ?? documents.find(d => !websiteIsNonOfficial(d.url))?.url,
        );
        const routeSubpages: string[] = [];
        if (orgHost) {
          for (const url of queue) {
            if (seen.has(url) || !isPracticalDocumentUrl(url) || !isRouteSubpageUrl(url) || normHost(url) !== orgHost) continue;
            if (!routeSubpages.includes(url)) routeSubpages.push(url);
            if (routeSubpages.length >= 2 || seen.size + routeSubpages.length >= MAX_READS_PER_RACE) break;
          }
        }
        if (routeSubpages.length) {
          for (const url of routeSubpages) seen.add(url);
          const fetched = await Promise.all(routeSubpages.map(async url => {
            const doc = await readOnce(url).catch(() => null);
            if (!doc || (!doc.text.trim() && !doc.html)) return null;
            let effectiveHtml = doc.html;
            let source = doc.html ? pageAsText(doc.html, url) : nonHtmlSource(doc);
            if (doc.html && process.platform === "darwin" && !isServerless() && !options.structuredOnly && onlyInBrowser(doc.html, source.text) && tryTakeBrowserRender()) {
              const rendered = await withHostSlot(url, () => renderPagesHtml([url], { settleMs: 2500, budgetMs: 30_000 })).then(pages => pages.get(url)).catch(() => undefined);
              if (rendered) {
                effectiveHtml = rendered;
                source = pageAsText(rendered, url);
              }
            }
            if (!source.text.trim()) return null;
            return { url, source, html: effectiveHtml };
          }));
          for (const item of fetched) {
            if (!item) continue;
            const { url, source, html } = item;
            const candidateDoc: PracticalDocument = { url, text: source.text, links: [...source.links] };
            const kind = documentKind(candidateDoc, { name: row.name, startDate: row.start_date });
            const acceptSameHostRoutePage = kind !== "other_edition"
              && kind !== "not_about_races"
              && (hasRouteMediaLink([candidateDoc]) || /\d\s*km\b/i.test(source.text));
            if (!stored.has(url) && !documentIsAboutRace(source.text, { ...row, municipality: row.location?.municipality }) && !acceptSameHostRoutePage) continue;
            documents.push(candidateDoc);
            if (html) htmlByUrl.set(url, html);
          }
        }
      }
      // What we knew about gave nothing a rider can use: look for it.
      const found: { registration?: string; website?: string; regulations?: string; results?: string } = {};
      const preSearchKinds = new Map(documents.map(document => [document.url, documentKind(document, { name: row.name, startDate: row.start_date })]));
      const hasDetails =
        documents.some(document => { const details = documentDetails(document); return preSearchKinds.get(document.url) === "regulations" && (details.fees || details.times >= 2); }) ||
        combinedHostSignals(documents, preSearchKinds).some(signal => signal.hasFees || signal.times >= 2);
      if (options.search && !hasDetails && Date.now() + 60_000 < deadline && webSearchAvailable() && takeSearch(options.search.ledger, options.search)) {
        result.searched++;
        const race = { name: row.name, start_date: row.start_date, municipality: row.location?.municipality, country: row.location?.country_code };
        const search = (query: string) => runWebSearch(query, { count: 10, country: race.country }).then(res => res.hits).catch(error => { options.log?.(`Search failed: ${error instanceof Error ? error.message : "unknown"}`); return []; });
        const hits = await search(regulationsQuery(race));
        let urls = usableHits(hits.map(hit => hit.url), row, seen);
        const second = placeAndDayQuery({ ...race, discipline: row.disciplines?.[0] });
        if (second && takeSearch(options.search.ledger, options.search)) { result.searched++; urls = [...new Set([...urls, ...usableHits((await search(second)).map(hit => hit.url), row, seen)])].slice(0, 6); }
        for (let offset = 0; offset < urls.length; offset += DOCUMENT_WAVE_CONCURRENCY) {
          if (Date.now() + 30_000 >= deadline || documents.some(document => completeDocument(document, row))) break;
          const wave = urls.slice(offset, offset + DOCUMENT_WAVE_CONCURRENCY).filter(url => {
            if (seen.has(url) || isNonRegulationDocument(url)) return false;
            seen.add(url);
            return true;
          });
          const pages = await Promise.all(wave.map(async url => {
            const doc = await readOnce(url).catch(() => null);
            if (!doc?.text.trim()) return null;
            const source = doc.html ? pageAsText(doc.html, url) : nonHtmlSource(doc);
            return documentIsAboutRace(source.text, race) ? { url, source, html: doc.html } : null;
          }));
          for (const page of pages) {
            if (!page) continue;
            const { url, source, html } = page;
            documents.push({ url, text: source.text, links: [...source.links] });
            if (html) htmlByUrl.set(url, html);
            const isFile = /\.pdf(?:$|\?)/i.test(url);
            if ((isFile || /propoz|ausschreibung|regulamin|regolamento|reglement|règlement/i.test(decodeURIComponent(url))) && (!row.regulations_url || !isGenericSeriesRegulationsUrl(url))) found.regulations ??= url;
            if (!isFile) found.website ??= url;
            // The site's own regulations are usually one link away from its page about the race.
            if (Date.now() + 20_000 >= deadline) break;
            const childLinks = practicalChildLinks(url, source.links, row, source.text)
              .filter(link => /\.pdf(?:$|\?)|propoz|ausschreibung|regulamin|regolamento/i.test(link) && !seen.has(link))
              .slice(0, 2);
            for (const link of childLinks) seen.add(link);
            const children = await Promise.all(childLinks.map(async link => {
              const child = await readOnce(link).catch(() => null);
              if (!child?.text.trim()) return null;
              const childText = child.html ? pageAsText(child.html, link) : nonHtmlSource(child);
              return documentIsAboutRace(childText.text, race) ? { link, childText, html: child.html } : null;
            }));
            for (const child of children) {
              if (!child) continue;
              documents.push({ url: child.link, text: child.childText.text, links: [...child.childText.links] });
              if (child.html) htmlByUrl.set(child.link, child.html);
              found.regulations = child.link;
            }
            if (documents.some(document => completeDocument(document, row))) break;
          }
        }
        if (found.website || found.regulations) result.foundBySearch++;
      }
      if (!documents.length) { result.failed++; checkpoint = "failed"; return; }
      // Statutes and the like only cost money and invite mistakes.
      const kinds = new Map(documents.map(document => [document.url, documentKind(document, { name: row.name, startDate: row.start_date })]));
      const rank = { regulations: 0, no_details: 1, other_edition: 2, general_terms: 3, not_about_races: 4 } as const;
      documents.splice(0, documents.length, ...documents.filter(document => kinds.get(document.url) !== "not_about_races").sort((a, b) => rank[kinds.get(a.url)!] - rank[kinds.get(b.url)!] || subpageSignalScore(b) - subpageSignalScore(a)).slice(0, MAX_DOCUMENTS_FOR_MODEL));
      if (!documents.length) { result.failed++; checkpoint = "failed"; return; }
      // Stopping deliberately at this race's verified guide is not a capped walk.
      const partial = unreadable > 0 || (!documents.some(document => completeDocument(document, row))
        && queue.some(url => !seen.has(url) && isPracticalDocumentUrl(url)));
      if (partial) { result.partialReads++; defer(); }
      const hash = createHash("sha256").update(JSON.stringify({ documents, name: row.name, startDate: row.start_date, endDate: row.end_date, knownVenue: row.location?.venue })).digest("hex"), reader = `${probe}:${row.id}`;
      if (await alreadyRead(db, checkpointUrl, reader, hash)) {
        if (options.apply && !partial) await touchLastSeen(db, row.id);
        result.unchanged++;
        checkpoint = partial ? "failed" : "silent";
        return;
      }
      if (Date.now() + 10_000 >= deadline) { defer(); stopReason ??= "deadline"; return; }
      const context = { name: row.name, startDate: row.start_date, endDate: row.end_date, knownVenue: row.location?.venue ?? undefined, municipality: row.location?.municipality ?? null, ownUrls: [row.website_url, row.regulations_url], documents };
      let deterministic: PracticalDetails = {};
      let jsonldRegistrationUrl: string | undefined;
      for (const document of documents) {
        const html = htmlByUrl.get(document.url);
        if (html) {
          const jsonld = extractJsonLdPractical(html, document.url, {
            name: row.name,
            startDate: row.start_date,
            municipality: row.location?.municipality ?? null,
            country: row.location?.country_code ?? null,
          });
          if (Object.keys(jsonld.details).length) deterministic = combinePracticalFindings(deterministic, jsonld.details);
          jsonldRegistrationUrl ??= jsonld.registrationUrl;
        }
        deterministic = combinePracticalFindings(deterministic, practicalProgramme(document, context));
      }
      const fieldsNeeded = ["venue", "organizer", "schedule", "fees", "routes", "parking", "categories"].filter(field => !(field in deterministic));
      const user = JSON.stringify({ fieldsNeeded, race: { name: row.name, startDate: row.start_date, endDate: row.end_date, knownVenue: row.location?.venue }, documents: documents.map(doc => ({ ...doc, candidateIdentityLines: practicalIdentityLines(row.name, doc.text), text: doc.text.split("\n").map((line, index) => `${index + 1}: ${line}`).join("\n").slice(0, 40000), links: doc.links.slice(0, 100) })) });
      let raw: unknown = { facts: {} }, modelDeferred = false;
      let usage = { tokensIn: 0, tokensOut: 0, costUsd: 0 };
      const hasUsableRegulations =
        documents.some(document => kinds.get(document.url) === "regulations") ||
        combinedHostSignals(documents, kinds).some(signal => signal.times >= 2 || signal.hasFees || signal.hasDistance);
      // Nothing this edition's rider could use was found, so the model would only be paid to say so.
      if (!options.structuredOnly && fieldsNeeded.length && hasUsableRegulations) {
        if (stopReason === "model") {
          defer(); modelDeferred = true;
        } else if (Date.now() + 15_000 >= deadline) {
          defer(); modelDeferred = true; stopReason ??= "deadline";
        } else {
          try {
            const reply = await cachedExtraction({ version: probe, system: PRACTICAL_EXTRACTION_PROMPT, schema: PRACTICAL_RESPONSE_SCHEMA, eventId: row.id, sourceHash: hash, user }, async () => {
              const answer = await askJson<unknown>({ system: PRACTICAL_EXTRACTION_PROMPT, user, outputSchema: PRACTICAL_RESPONSE_SCHEMA, maxTokens: 5000, timeoutMs: Math.max(1000, Math.min(60000, deadline - Date.now() - 10000)) });
              return { value: answer.json, usage: answer.usage };
            });
            raw = reply.value; usage = reply.usage;
          } catch (error) {
            const invalidRequest = error instanceof Error && /^Anthropic API 400:/.test(error.message);
            if (!(error instanceof LlmUnavailable) && !(error instanceof LlmResponseError) && !invalidRequest) throw error;
            if (error instanceof LlmResponseError) usage = error.usage;
            defer(); modelDeferred = true; stopReason ??= "model"; options.log?.(error instanceof Error ? error.message : "Model request deferred");
          }
        }
      }
      result.costUsd += usage.costUsd; result.read++;
      const checked = verifyPracticalExtraction(resolvePracticalEvidence(raw, documents), context);
      checked.details = combinePracticalFindings(checked.details, deterministic);
      const links = documentLinks(documents, { name: row.name, start_date: row.start_date, municipality: row.location?.municipality, website_url: row.website_url });
      if (links.length) {
        const first = documents.find(document => document.url === links[0]!.url)!;
        checked.details = { ...checked.details, documents: { value: links, sourceUrl: first.url, quote: first.text.replace(/\s+/g, " ").trim().slice(0, 200).padEnd(8, "."), checkedAt: new Date().toISOString(), editionYear: Number(row.start_date.slice(0, 4)), status: "current" } };
      }
      await emitAudit({ id: row.id, raw, documents, checked, usage });
      options.log?.(JSON.stringify({ id: row.id, name: row.name, documents: documents.length, details: checked.details, rejected: checked.rejected, dry: !options.apply }));
      if (options.apply) {
        const saved = await savePracticalDetails(row.id, row.public_revision, checked.details);
        if (saved.status !== "saved") { defer(); return; }
        for (const document of documents) { found.results ??= resultsLinkIn(document.text) ?? undefined; }
        const inferredRegulations = regulationsAmong(documents, { name: row.name, start_date: row.start_date, municipality: row.location?.municipality });
        if (inferredRegulations && (!row.regulations_url || !isGenericSeriesRegulationsUrl(inferredRegulations))) found.regulations ??= inferredRegulations;
        if (!found.website && websiteIsNonOfficial(row.website_url)) {
          const orgUrl = organizerWebsiteCandidate(checked.details) ?? organizerWebsiteCandidate(row.practical_details);
          if (orgUrl) found.website = orgUrl;
        }
        if (jsonldRegistrationUrl) found.registration ??= jsonldRegistrationUrl;
        const pendingWebsiteCrawl = Boolean(
          found.website &&
          !sameLink(row.website_url, found.website) &&
          websiteMayBeReplaced(row.website_url) &&
          ![...seen].some(url => sameLink(url, found.website)),
        );
        const savedLinks = await saveFoundLinks(row, found);
        result.linksSaved += savedLinks;
        // Extract explicit registration open/close window from this edition's verified documents.
        if (!row.registration_closes_at || !row.registration_opens_at) {
          for (const document of documents) {
            const docKind = kinds.get(document.url);
            if (docKind === "other_edition" || docKind === "not_about_races" || docKind === "general_terms") continue;
            if (!documentIsAboutRace(document.text, { ...row, municipality: row.location?.municipality })) continue;
            const win = parseRegistrationWindowWithQuote(document.text, row.start_date);
            if (!win.closesAt && !win.opensAt) continue;
            const { data: overrides } = await db.from("event_overrides").select("locked_fields").eq("event_id", row.id).maybeSingle();
            const locked = new Set(overrides?.locked_fields ?? []);
            const patch = registrationWindowPayload(
              {
                registrationOpensAt: !locked.has("registration_opens_at") && !row.registration_opens_at ? win.opensAt : null,
                registrationClosesAt: !locked.has("registration_closes_at") && !row.registration_closes_at ? win.closesAt : null,
              },
              { registration_opens_at: row.registration_opens_at, registration_closes_at: row.registration_closes_at },
            );
            const nonNullPatch: { registration_opens_at?: string; registration_closes_at?: string } = {};
            if (typeof patch.registration_opens_at === "string") nonNullPatch.registration_opens_at = patch.registration_opens_at;
            if (typeof patch.registration_closes_at === "string") nonNullPatch.registration_closes_at = patch.registration_closes_at;
            if (Object.keys(nonNullPatch).length) {
              const { error: winErr } = await db.from("events").update(nonNullPatch).eq("id", row.id);
              if (!winErr) {
                await db.from("event_facts").insert(Object.entries(nonNullPatch).map(([field, value]) => ({
                  event_id: row.id,
                  field,
                  value,
                  previous: field === "registration_closes_at" ? row.registration_closes_at : row.registration_opens_at,
                  source_url: document.url,
                  quote: (win.quote ?? "Explicit entry deadline on verified edition document").padEnd(8, "."),
                  method: "practical_deadline",
                  version: "1",
                })));
                result.deadlinesSaved += Object.keys(nonNullPatch).length;
              }
            }
            break;
          }
        }
        result.changedFacts += saved.changed?.length ?? 0; result.changedRaces += Number(Boolean(saved.changed?.length)); result.skippedLocked += saved.skipped?.length ?? 0;
        // Failed/partial source reads remain retryable, even after useful other facts were saved.
        if (!partial && !modelDeferred) await markRead(db, checkpointUrl, reader, hash);
        if (!partial) await touchLastSeen(db, row.id);
        // When a newly discovered organiser site was just promoted to website_url without being crawled yet,
        // avoid stamping catalog_probes as "silent" so the next cycle crawls the real site promptly.
        checkpoint = modelDeferred || (pendingWebsiteCrawl && savedLinks > 0) ? null : partial ? "failed" : "silent";
      }
      if (modelDeferred) stopReason ??= "model";
    } catch (error) {
      if (error instanceof LlmUnavailable) { defer(); stopReason ??= "model"; options.log?.(error.message); return; }
      if (error instanceof LlmResponseError) { result.costUsd += error.usage.costUsd; defer(); stopReason ??= "model"; options.log?.(error.message); return; }
      result.failed++; options.log?.(`${row.id}: ${error instanceof Error ? error.message : "Practical enrichment failed"}`);
      unreadable++; checkpoint = "failed";
    } finally {
      if (options.apply && checkpoint && seen.size && Date.now() < deadline) {
        // Never stamp a budget/provider interruption as a completed silent read.
        const previous = history.get(row.id);
        const { error } = await db.from("catalog_probes").upsert({ event_id: row.id, probe, outcome: checkpoint, attempts: Number(previous?.attempts ?? 0) + 1, last_attempt_at: new Date().toISOString() }, { onConflict: "event_id,probe" });
        if (error) throw Error(`Saving practical reader checkpoint: ${error.message}`);
      }
    }
  };

  const maxWorkers = options.structuredOnly ? STRUCTURED_RACE_CONCURRENCY : RACE_CONCURRENCY;
  const concurrency = !options.ids?.length && (options.max ?? 12) > 1 && batch.length > 1 ? Math.min(maxWorkers, batch.length) : 1;
  const pendingIndices = batch.map((_, index) => index);
  const activePrimaryHosts = new Set<string>();
  let waiters: (() => void)[] = [];
  const notifyWaiters = () => {
    const current = waiters;
    waiters = [];
    for (const wake of current) wake();
  };
  const claimNextRace = async (): Promise<{ row: (typeof batch)[number]; primaryHost: string } | null> => {
    while (pendingIndices.length && !stopReason) {
      if (Date.now() + 75_000 >= deadline) {
        stopReason = "deadline";
        result.deferred++;
        notifyWaiters();
        return null;
      }
      const readyAt = pendingIndices.findIndex(index => {
        const host = primaryHostOf(batch[index]!);
        return !host || !activePrimaryHosts.has(host);
      });
      if (readyAt >= 0) {
        const [index] = pendingIndices.splice(readyAt, 1);
        const row = batch[index!]!;
        const primaryHost = primaryHostOf(row);
        if (primaryHost) activePrimaryHosts.add(primaryHost);
        return { row, primaryHost };
      }
      await new Promise<void>(resolve => { waiters.push(resolve); });
    }
    return null;
  };

  await Promise.all(Array.from({ length: concurrency }, async () => {
    for (;;) {
      const claimed = await claimNextRace();
      if (!claimed) return;
      try {
        await processRace(claimed.row);
      } finally {
        if (claimed.primaryHost) activePrimaryHosts.delete(claimed.primaryHost);
        notifyWaiters();
      }
    }
  }));
  if (shared) { result.downloadedDocuments = shared.stats().downloaded; result.reusedDocuments += shared.stats().cached; }
  return result;
}
