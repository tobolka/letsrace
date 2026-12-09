import type { SupabaseClient } from "@supabase/supabase-js";
import { federciclismoFacts, isFederciclismoRace, isRideAndRestRace, rideAndRestFacts } from "@/lib/catalog/federciclismo";
import { lockedFieldsOf, type OverridesEmbed } from "@/lib/catalog/overrides";
import { isPracticalDocumentUrl, savePracticalDetails } from "@/lib/catalog/practical-enrichment";
import { verifyPracticalExtraction, type PracticalDocument } from "@/lib/catalog/practical-extraction";
import { combinePracticalFindings, practicalProgramme } from "@/lib/catalog/practical-programme";
import { asksToVerifyVisitor } from "@/lib/catalog/practical-sources";
import {
  distinctiveWords,
  documentIsAboutRace,
  registrationLinkIn,
  regulationsAmong,
  resultsLinkIn,
  usableHits,
} from "@/lib/catalog/race-completeness";
import { isRadNetDetail, radNetFacts } from "@/lib/catalog/radnet";
import { parseRadgateDetail, radgatePracticalDetails } from "@/lib/catalog/radgate";
import {
  radsportEventsApiUrl,
  radsportEventsId,
  radsportEventsParsedEvent,
  radsportEventsPracticalDetails,
  type RadsportEventApiItem,
} from "@/lib/catalog/radsport-events";
import { readDocument, relatedDocumentLinks } from "@/lib/catalog/regulation-ages";
import { regulationsCandidates, siteDocuments, siteOf } from "@/lib/catalog/site-documents";
import { looksLikeArticleOrListing, namesAnotherEdition, searchQuery } from "@/lib/catalog/web-finder";
import { runWebSearch, webSearchAvailable } from "@/lib/catalog/web-search";
import { fetchBot } from "@/lib/http/fetch";
import { readPracticalDetails, type PracticalDetails, type PracticalField } from "@/lib/practical-details";
import { readAllRows } from "@/lib/supabase/read-all";
import { createServerSupabase } from "@/lib/supabase/server";
import { pageAsText } from "@/lib/watcher/extractors/llm-calendar";
import { isCalendarPage, publicRaceUrl, publicRegulationsUrl } from "@/lib/watcher/public-url";
import { isAccountOrNewsletterUrl, isRegistrationPlatformUrl } from "@/lib/watcher/registration-url";
import { isRegulationsUrl } from "@/lib/watcher/regulations-url";

export const FAST_TRACK_PROBE = "fast-track-v1" as const;
export const DEFAULT_FAST_TRACK_HOURS = 72;
export const DEFAULT_FAST_TRACK_MAX = 25;
export const DEFAULT_FAST_TRACK_SECONDS = 180;
export const DEFAULT_FAST_TRACK_CONCURRENCY = 4;
export const DEFAULT_PER_RACE_TIMEOUT_MS = 35_000;
export const DEFAULT_SILENT_RETRY_DAYS = 30;
export const DEFAULT_FAILED_RETRY_DAYS = 3;

const PAGE_SIZE = 1000;

export type FastTrackLocation = {
  venue: string | null;
  country_code: string | null;
  municipality: string | null;
};

export type FastTrackRace = {
  id: string;
  name: string;
  start_date: string;
  end_date: string | null;
  created_at: string;
  disciplines: string[] | null;
  public_revision: string;
  practical_details: unknown;
  website_url: string | null;
  registration_url: string | null;
  regulations_url: string | null;
  results_url: string | null;
  location: FastTrackLocation | null;
  lockedFields: string[];
};

export type FastTrackSelectOptions = {
  db?: SupabaseClient;
  hours?: number;
  allMissing?: boolean;
  max?: number;
  ids?: string[];
  force?: boolean;
  now?: number;
  silentDays?: number;
  failedDays?: number;
};

export type FastTrackRaceOptions = {
  db?: SupabaseClient;
  apply?: boolean;
  timeoutMs?: number;
  deadlineMs?: number;
  savePractical?: typeof savePracticalDetails;
  log?: (line: string) => void;
};

export type FastTrackRaceOutcome = {
  eventId: string;
  websiteFound: string | null;
  regulationsFound: string | null;
  practicalSavedFields: string[];
  fciHarvested: boolean;
  skipped: boolean;
  timedOut: boolean;
  error: string | null;
};

export type FastTrackRunOptions = {
  db?: SupabaseClient;
  apply?: boolean;
  hours?: number;
  allMissing?: boolean;
  max?: number;
  seconds?: number;
  concurrency?: number;
  perRaceTimeoutMs?: number;
  ids?: string[];
  force?: boolean;
  now?: number;
  deadlineMs?: number;
  savePractical?: typeof savePracticalDetails;
  log?: (line: string) => void;
};

export type FastTrackSummary = {
  considered: number;
  processed: number;
  websitesFound: number;
  regulationsFound: number;
  practicalSaved: number;
  fciHarvested: number;
  skipped: number;
  timedOut: number;
  errors: number;
  durationMs: number;
};

type RawFastTrackRow = {
  id: string;
  name: string;
  start_date: string;
  end_date: string | null;
  created_at?: string | null;
  visibility?: string | null;
  merged_into_id?: string | null;
  event_type?: string | null;
  status?: string | null;
  disciplines?: string[] | null;
  public_revision: string;
  practical_details: unknown;
  website_url: string | null;
  registration_url: string | null;
  regulations_url: string | null;
  results_url: string | null;
  overrides?: OverridesEmbed;
  location?: FastTrackLocation | FastTrackLocation[] | null;
};

type ProbeRow = {
  event_id: string;
  outcome: string;
  last_attempt_at: string;
};

type LinkUpdateFields = {
  website_url?: string;
  regulations_url?: string;
  registration_url?: string;
  results_url?: string;
};

type LinkCandidates = {
  website?: { url: string; quote: string };
  regulations?: { url: string; quote: string };
  registration?: { url: string; quote: string };
  results?: { url: string; quote: string };
};

type RaceExecutionContext = {
  race: FastTrackRace;
  raceCtx: { name: string; start_date: string; municipality: string | null };
  db: SupabaseClient;
  apply: boolean;
  signal: AbortSignal;
  deadlineMs: number;
  locked: Set<string>;
  websiteUrl: string | null;
  regulationsUrl: string | null;
  registrationUrl: string | null;
  resultsUrl: string | null;
  publicRevision: string;
  dirtyRevision: boolean;
  currentPractical: PracticalDetails;
  hadFailure: boolean;
  sourceUrls: string[];
  loadedDocs: Map<string, PracticalDocument>;
  verifiedDocs: Map<string, PracticalDocument>;
  outcome: FastTrackRaceOutcome;
  log?: (line: string) => void;
  loadDoc: (rawUrl: string, maxBytes?: number) => Promise<PracticalDocument | null>;
  applyPractical: (details: PracticalDetails) => Promise<boolean>;
  applyLinks: (candidates: LinkCandidates, method: string, version?: string) => Promise<void>;
};

class FastTrackAbortError extends Error {
  constructor() {
    super("Fast-track race aborted");
    this.name = "FastTrackAbortError";
  }
}

export function isEmptyPracticalDetails(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return true;
  return Object.keys(value as Record<string, unknown>).length === 0;
}

function makeQuote(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, 300).padEnd(8, ".");
}

function normalizeLocation(loc: RawFastTrackRow["location"]): FastTrackLocation | null {
  if (!loc) return null;
  return Array.isArray(loc) ? (loc[0] ?? null) : loc;
}

function normalizeRadsportUrl(url: string): string {
  return url.trim().replace(/^http:\/\//i, "https://").replace(/^https:\/\/www\./i, "https://");
}

function isRadgateDetailUrl(url: string): boolean {
  return /^https?:\/\/(?:www\.)?radgate\.de\/ausschreibung\//i.test(url);
}

function isPdfUrl(url: string): boolean {
  return /\.pdf(?:$|[?#])/i.test(url);
}

function isKnownRegOrPdfSource(url: string): boolean {
  return Boolean(publicRegulationsUrl(url) && (isPdfUrl(url) || isRegulationsUrl(url)));
}

function remainingMs(deadlineMs: number): number {
  if (!Number.isFinite(deadlineMs)) return DEFAULT_PER_RACE_TIMEOUT_MS;
  return Math.max(1, deadlineMs - Date.now());
}

/** Ensures hanging upstream calls resolve/abort promptly when a race's timeout fires. */
async function raceWithAbort<T>(
  promise: Promise<T>,
  signal: AbortSignal,
  timeoutMs?: number,
): Promise<T> {
  if (signal.aborted) throw new FastTrackAbortError();
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cleanup = () => {
      signal.removeEventListener("abort", onAbort);
      if (timer) clearTimeout(timer);
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new FastTrackAbortError());
    };
    signal.addEventListener("abort", onAbort, { once: true });
    if (timeoutMs != null && Number.isFinite(timeoutMs)) {
      timer = setTimeout(onAbort, Math.max(1, timeoutMs));
    }
    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(value);
      },
      (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      },
    );
  });
}

function filterUnlockedPracticalDetails(details: PracticalDetails, locked: Set<string>): PracticalDetails {
  if (locked.has("practical_details")) return {};
  const filtered: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(details)) {
    if (!value || locked.has(`practical.${field}`)) continue;
    filtered[field] = value;
  }
  return filtered as PracticalDetails;
}

function changedPracticalFieldNames(existing: PracticalDetails, incoming: PracticalDetails): string[] {
  const changed: string[] = [];
  for (const field of Object.keys(incoming) as PracticalField[]) {
    const next = incoming[field];
    if (!next) continue;
    const prev = existing[field];
    if (!prev || JSON.stringify(prev.value) !== JSON.stringify(next.value) || prev.status !== next.status) {
      changed.push(field);
    }
  }
  return changed;
}

function withRaceScheduleDate(raw: { facts: Record<string, { value: unknown }> }, startDate: string) {
  if (raw.facts.schedule && Array.isArray(raw.facts.schedule.value)) {
    raw.facts.schedule.value = (raw.facts.schedule.value as { date: string }[]).map((item) => ({
      ...item,
      date: item.date || startDate,
    }));
  }
  return raw;
}

async function loadRecentlyProbedFastTrack(
  db: SupabaseClient,
  now: number,
  silentDays: number,
  failedDays: number,
): Promise<Set<string>> {
  const skip = new Set<string>();
  const rows = await readAllRows<ProbeRow>((from, to) =>
    db
      .from("catalog_probes")
      .select("event_id, outcome, last_attempt_at")
      .eq("probe", FAST_TRACK_PROBE)
      .order("event_id", { ascending: true })
      .range(from, to),
  );
  for (const row of rows) {
    const days = row.outcome === "failed" ? failedDays : silentDays;
    const ageMs = now - Date.parse(row.last_attempt_at);
    if (Number.isFinite(ageMs) && ageMs < days * 86_400_000) {
      skip.add(row.event_id);
    }
  }
  return skip;
}

async function safeRecordProbe(db: SupabaseClient, eventId: string, outcome: "silent" | "failed"): Promise<void> {
  try {
    const { data } = await db
      .from("catalog_probes")
      .select("attempts")
      .eq("event_id", eventId)
      .eq("probe", FAST_TRACK_PROBE)
      .maybeSingle();
    await db.from("catalog_probes").upsert(
      {
        event_id: eventId,
        probe: FAST_TRACK_PROBE,
        outcome,
        attempts: Number((data as { attempts?: number } | null)?.attempts ?? 0) + 1,
        last_attempt_at: new Date().toISOString(),
      },
      { onConflict: "event_id,probe" },
    );
  } catch {
    // Probe tracking is best-effort.
  }
}

async function safeClearProbe(db: SupabaseClient, eventId: string): Promise<void> {
  try {
    await db.from("catalog_probes").delete().eq("event_id", eventId).eq("probe", FAST_TRACK_PROBE);
  } catch {
    // Best-effort cleanup.
  }
}

/**
 * Selects eligible upcoming races missing regulations or practical details,
 * prioritized newest-created first with soonest start_date as tiebreaker.
 */
export async function selectFastTrackRaces(options: FastTrackSelectOptions = {}): Promise<FastTrackRace[]> {
  const db = options.db ?? createServerSupabase();
  const now = options.now ?? Date.now();
  const today = new Date(now).toISOString().slice(0, 10);
  const hours = Math.max(1, options.hours ?? DEFAULT_FAST_TRACK_HOURS);
  const max = Math.max(0, Math.floor(options.max ?? DEFAULT_FAST_TRACK_MAX));
  if (max === 0) return [];

  const sinceIso = new Date(now - hours * 3_600_000).toISOString();
  const silentDays = options.silentDays ?? DEFAULT_SILENT_RETRY_DAYS;
  const failedDays = options.failedDays ?? DEFAULT_FAILED_RETRY_DAYS;

  const probedSkip = options.force
    ? new Set<string>()
    : await loadRecentlyProbedFastTrack(db, now, silentDays, failedDays);

  const rows = await readAllRows<RawFastTrackRow>((from, to) => {
    let query = db
      .from("events")
      .select(
        "id,name,start_date,end_date,created_at,visibility,merged_into_id,event_type,status,disciplines,public_revision,practical_details,website_url,registration_url,regulations_url,results_url,overrides:event_overrides(locked_fields),location:locations(venue,country_code,municipality)",
      )
      .eq("visibility", "public")
      .is("merged_into_id", null)
      .or("event_type.is.null,event_type.neq.ride")
      .neq("status", "cancelled")
      .gte("start_date", today)
      .or("regulations_url.is.null,practical_details.is.null,practical_details.eq.{}");

    if (options.ids?.length) {
      query = query.in("id", options.ids);
    } else if (!options.allMissing) {
      query = query.gte("created_at", sinceIso);
    }

    return query
      .order("created_at", { ascending: false })
      .order("start_date", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to);
  }, { pageSize: PAGE_SIZE, throwOnError: true });

  const idFilter = options.ids?.length ? new Set(options.ids) : null;
  const eligible: FastTrackRace[] = [];

  for (const row of rows) {
    if (row.visibility != null && row.visibility !== "public") continue;
    if (row.merged_into_id != null) continue;
    if (row.event_type === "ride") continue;
    if (row.status === "cancelled") continue;
    if (row.start_date < today) continue;
    if (idFilter && !idFilter.has(row.id)) continue;
    if (!idFilter && !options.allMissing && row.created_at && row.created_at < sinceIso) continue;

    const missingRegulations = !row.regulations_url;
    const missingPractical = isEmptyPracticalDetails(row.practical_details);
    if (!missingRegulations && !missingPractical) continue;

    if (!options.force && probedSkip.has(row.id)) continue;

    const lockedFields = lockedFieldsOf(row.overrides);
    const locked = new Set(lockedFields);
    const canEditRegulations = missingRegulations && !locked.has("regulations_url");
    const canEditPractical = missingPractical && !locked.has("practical_details");
    if (!canEditRegulations && !canEditPractical) continue;

    eligible.push({
      id: row.id,
      name: row.name,
      start_date: row.start_date,
      end_date: row.end_date,
      created_at: row.created_at ?? "",
      disciplines: row.disciplines ?? null,
      public_revision: row.public_revision,
      practical_details: row.practical_details,
      website_url: row.website_url,
      registration_url: row.registration_url,
      regulations_url: row.regulations_url,
      results_url: row.results_url,
      location: normalizeLocation(row.location),
      lockedFields,
    });
  }

  eligible.sort(
    (a, b) =>
      b.created_at.localeCompare(a.created_at) ||
      a.start_date.localeCompare(b.start_date) ||
      a.id.localeCompare(b.id),
  );

  return eligible.slice(0, max);
}

async function persistLinkUpdates(
  db: SupabaseClient,
  eventId: string,
  changes: LinkUpdateFields,
  previous: Record<keyof LinkUpdateFields, string | null>,
  quotes: Partial<Record<keyof LinkUpdateFields, string>>,
  method: string,
  version: string,
  signal: AbortSignal,
): Promise<boolean> {
  if (signal.aborted) return false;
  const entries = Object.entries(changes).filter(([, value]) => Boolean(value)) as [keyof LinkUpdateFields, string][];
  if (!entries.length) return false;

  const { error } = await db.from("events").update(changes).eq("id", eventId);
  if (error) throw new Error(`Saving fast-track links: ${error.message}`);

  const factRows = entries.map(([field, value]) => ({
    event_id: eventId,
    field,
    value,
    previous: previous[field] ?? null,
    source_url: value,
    quote: quotes[field] ?? "Verified by fast-track completion",
    method,
    version,
  }));
  const { error: factError } = await db.from("event_facts").insert(factRows);
  if (factError) throw new Error(`Recording fast-track link facts: ${factError.message}`);
  return true;
}

/** Step A: Federation (FCI, rad-net) and known portal / PDF fast path from event_sources. */
async function stepFederationAndPortals(ctx: RaceExecutionContext): Promise<void> {
  const { race, raceCtx, db, signal, deadlineMs, loadDoc, applyPractical, applyLinks, outcome, verifiedDocs } = ctx;
  const { data: sourceRows } = await db
    .from("event_sources")
    .select("source_url")
    .eq("event_id", race.id);

  ctx.sourceUrls = [
    ...new Set(
      (sourceRows ?? [])
        .map((r) => (r as { source_url?: string | null }).source_url)
        .filter((u): u is string => Boolean(u)),
    ),
  ];

  const fciUrl =
    ctx.sourceUrls.find((u) => isFederciclismoRace(u)) ??
    (ctx.websiteUrl && isFederciclismoRace(ctx.websiteUrl) ? ctx.websiteUrl : null) ??
    (ctx.regulationsUrl && isFederciclismoRace(ctx.regulationsUrl) ? ctx.regulationsUrl : null);

  if (fciUrl && !signal.aborted && Date.now() < deadlineMs) {
    const fciDoc = await loadDoc(fciUrl, 2 * 1024 * 1024);
    if (!fciDoc) {
      ctx.hadFailure = true;
    } else {
      const raw = withRaceScheduleDate(
        federciclismoFacts(fciDoc) as { facts: Record<string, { value: unknown }> },
        race.start_date,
      );
      const checked = verifyPracticalExtraction(raw, {
        name: race.name,
        startDate: race.start_date,
        endDate: race.end_date,
        knownVenue: race.location?.venue ?? undefined,
        municipality: race.location?.municipality ?? null,
        ownUrls: [fciUrl],
        documents: [fciDoc],
        documentSettled: true,
      });

      const savedAny = await applyPractical(checked.details);
      const regCandidate = registrationLinkIn(fciDoc.text);
      const hasFciEvidence =
        savedAny ||
        Object.keys(checked.details).length > 0 ||
        Object.keys(raw.facts).length > 0 ||
        /^Data:/m.test(fciDoc.text);

      if (hasFciEvidence) {
        outcome.fciHarvested = true;
        await applyLinks(
          {
            ...(!ctx.regulationsUrl && publicRegulationsUrl(fciUrl)
              ? { regulations: { url: fciUrl, quote: makeQuote(fciDoc.text) } }
              : {}),
            ...(regCandidate ? { registration: { url: regCandidate, quote: makeQuote(fciDoc.text) } } : {}),
          },
          "federciclismo",
          "1",
        );
      }
      verifiedDocs.set(fciDoc.url, fciDoc);
    }
  }

  for (const srcUrl of ctx.sourceUrls) {
    if (signal.aborted || Date.now() >= deadlineMs) break;
    if (srcUrl === fciUrl) continue;

    if (isRadNetDetail(srcUrl)) {
      const doc = await loadDoc(srcUrl, 2 * 1024 * 1024);
      if (!doc) continue;
      const raw = withRaceScheduleDate(
        radNetFacts(doc) as { facts: Record<string, { value: unknown }> },
        race.start_date,
      );
      const checked = verifyPracticalExtraction(raw, {
        name: race.name,
        startDate: race.start_date,
        endDate: race.end_date,
        knownVenue: race.location?.venue ?? undefined,
        municipality: race.location?.municipality ?? null,
        ownUrls: [srcUrl],
        documents: [doc],
        documentSettled: true,
      });
      await applyPractical(checked.details);
      if (!ctx.regulationsUrl && publicRegulationsUrl(srcUrl)) {
        await applyLinks(
          { regulations: { url: srcUrl, quote: makeQuote(doc.text) } },
          "fast_track_radnet",
          "1",
        );
      }
      verifiedDocs.set(doc.url, doc);
      continue;
    }

    if (isRadgateDetailUrl(srcUrl)) {
      const rawDoc = await raceWithAbort(
        readDocument(srcUrl, { maxBytes: 2 * 1024 * 1024 }).catch(() => null),
        signal,
        remainingMs(deadlineMs),
      );
      if (rawDoc?.html) {
        const detail = parseRadgateDetail(rawDoc.html, srcUrl);
        if (detail && detail.startDate === race.start_date) {
          await applyPractical(radgatePracticalDetails(detail));
          const pageText = pageAsText(rawDoc.html, srcUrl).text;
          const isRadNet = detail.officialUrl ? /rad-net\.de/i.test(detail.officialUrl) : false;
          const isDoc = detail.officialUrl ? isPdfUrl(detail.officialUrl) || isRegulationsUrl(detail.officialUrl) : false;
          await applyLinks(
            {
              ...(detail.officialUrl && !isRadNet && !isPdfUrl(detail.officialUrl) && publicRaceUrl(detail.officialUrl)
                ? { website: { url: detail.officialUrl, quote: makeQuote(pageText) } }
                : {}),
              ...(detail.officialUrl && (isRadNet || isDoc) && publicRegulationsUrl(detail.officialUrl)
                ? { regulations: { url: detail.officialUrl, quote: makeQuote(pageText) } }
                : {}),
            },
            "fast_track_radgate",
            "1",
          );
        }
      }
      continue;
    }

    const rseId = radsportEventsId(normalizeRadsportUrl(srcUrl));
    if (rseId != null) {
      const res = await fetchBot(radsportEventsApiUrl(rseId), {
        headers: { accept: "application/json" },
        signal,
        timeoutMs: Math.min(10_000, remainingMs(deadlineMs)),
      }).catch(() => null);
      if (res?.ok) {
        const item = (await res.json().catch(() => null)) as RadsportEventApiItem | null;
        if (item && item.eventDate?.slice(0, 10) === race.start_date) {
          const parsed = radsportEventsParsedEvent(item);
          await applyPractical(radsportEventsPracticalDetails(item));
          if (parsed) {
            const quote = parsed.evidence?.quote ?? makeQuote(parsed.name);
            await applyLinks(
              {
                ...(parsed.websiteUrl ? { website: { url: parsed.websiteUrl, quote } } : {}),
                ...(parsed.regulationsUrl && publicRegulationsUrl(parsed.regulationsUrl)
                  ? { regulations: { url: parsed.regulationsUrl, quote } }
                  : {}),
                ...(parsed.registrationUrl ? { registration: { url: parsed.registrationUrl, quote } } : {}),
              },
              "fast_track_radsport_events",
              "1",
            );
          }
        }
      }
      continue;
    }

    if (isRideAndRestRace(srcUrl)) {
      const doc = await loadDoc(srcUrl, 2 * 1024 * 1024);
      if (doc) {
        const raw = withRaceScheduleDate(
          rideAndRestFacts(doc) as { facts: Record<string, { value: unknown }> },
          race.start_date,
        );
        const checked = verifyPracticalExtraction(raw, {
          name: race.name,
          startDate: race.start_date,
          endDate: race.end_date,
          knownVenue: race.location?.venue ?? undefined,
          municipality: race.location?.municipality ?? null,
          ownUrls: [srcUrl],
          documents: [doc],
          documentSettled: true,
        });
        await applyPractical(checked.details);
      }
      continue;
    }

    if (isKnownRegOrPdfSource(srcUrl)) {
      const doc = await loadDoc(srcUrl, 8 * 1024 * 1024);
      if (doc && documentIsAboutRace(doc.text, raceCtx)) {
        verifiedDocs.set(doc.url, doc);
        await applyLinks(
          { regulations: { url: doc.url, quote: makeQuote(doc.text) } },
          "fast_track_source_document",
          "1",
        );
      }
    }
  }
}

/** Step B: Official website discovery via search when website_url is null and unlocked. */
async function stepDiscoverWebsite(ctx: RaceExecutionContext): Promise<void> {
  const { race, raceCtx, locked, signal, deadlineMs, loadDoc, applyLinks, verifiedDocs } = ctx;
  if (ctx.websiteUrl || locked.has("website_url") || signal.aborted || Date.now() >= deadlineMs) return;
  if (!webSearchAvailable() || distinctiveWords(race.name).length === 0) return;

  const query = searchQuery(race.name, race.location?.municipality ?? null, race.start_date.slice(0, 4));
  try {
    const searchRes = await raceWithAbort(
      runWebSearch(query, { count: 10, country: race.location?.country_code ?? null }),
      signal,
      remainingMs(deadlineMs),
    );
    const seenHits = new Set<string>();
    const candidates = usableHits(
      searchRes.hits.map((h) => h.url),
      { name: race.name, start_date: race.start_date },
      seenHits,
      6,
    );
    for (const candidateUrl of candidates) {
      if (signal.aborted || Date.now() >= deadlineMs) break;
      if (isRegistrationPlatformUrl(candidateUrl)) continue;
      if (!publicRaceUrl(candidateUrl)) continue;
      if (isCalendarPage(candidateUrl) || looksLikeArticleOrListing(candidateUrl)) continue;
      if (isAccountOrNewsletterUrl(candidateUrl) || namesAnotherEdition(candidateUrl, race.name, race.start_date)) {
        continue;
      }

      const doc = await loadDoc(candidateUrl, 4 * 1024 * 1024);
      if (!doc || !documentIsAboutRace(doc.text, raceCtx)) continue;

      verifiedDocs.set(doc.url, doc);
      if (isPdfUrl(doc.url)) {
        if (!ctx.regulationsUrl && publicRegulationsUrl(doc.url)) {
          await applyLinks(
            { regulations: { url: doc.url, quote: makeQuote(doc.text) } },
            "fast_track_web_search",
            "1",
          );
        }
      } else {
        const isRegPage = isRegulationsUrl(doc.url);
        await applyLinks(
          {
            website: { url: doc.url, quote: makeQuote(doc.text) },
            ...(isRegPage && !ctx.regulationsUrl && publicRegulationsUrl(doc.url)
              ? { regulations: { url: doc.url, quote: makeQuote(doc.text) } }
              : {}),
          },
          "fast_track_web_search",
          "1",
        );
        break;
      }
    }
  } catch (err) {
    if (err instanceof FastTrackAbortError) throw err;
    ctx.hadFailure = true;
    ctx.log?.(`Web search failed for ${race.id}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** Step C: Official site document and regulations discovery when website_url exists and regulations_url is null. */
async function stepDiscoverSiteRegulations(ctx: RaceExecutionContext): Promise<void> {
  const { race, raceCtx, signal, deadlineMs, loadDoc, applyLinks, loadedDocs, verifiedDocs } = ctx;
  const websiteUrl = ctx.websiteUrl;
  if (!websiteUrl || ctx.regulationsUrl || signal.aborted || Date.now() >= deadlineMs) return;

  const site = siteOf(websiteUrl);
  if (site) {
    const docs = await raceWithAbort(
      siteDocuments(site, [websiteUrl]).catch(() => []),
      signal,
      remainingMs(deadlineMs),
    );
    const candidates = regulationsCandidates(docs, { name: race.name, start_date: race.start_date });
    for (const candidateUrl of candidates) {
      if (signal.aborted || Date.now() >= deadlineMs) break;
      if (!publicRegulationsUrl(candidateUrl)) continue;
      const doc = await loadDoc(candidateUrl, 8 * 1024 * 1024);
      if (!doc || !documentIsAboutRace(doc.text, raceCtx)) continue;
      verifiedDocs.set(doc.url, doc);
      await applyLinks(
        { regulations: { url: doc.url, quote: makeQuote(doc.text) } },
        "fast_track_site_documents",
        "1",
      );
      break;
    }
  }

  if (ctx.regulationsUrl || signal.aborted || Date.now() >= deadlineMs || !isPracticalDocumentUrl(websiteUrl)) return;

  const cleanWebsite = websiteUrl.replace(/#.*$/, "");
  const cachedSiteDoc = loadedDocs.get(cleanWebsite);
  const directFromCache = cachedSiteDoc ? regulationsAmong([cachedSiteDoc], raceCtx) : null;
  if (directFromCache && publicRegulationsUrl(directFromCache)) {
    verifiedDocs.set(cachedSiteDoc!.url, cachedSiteDoc!);
    await applyLinks(
      { regulations: { url: directFromCache, quote: makeQuote(cachedSiteDoc!.text) } },
      "fast_track_site_documents",
      "1",
    );
    return;
  }

  const rawSite = await raceWithAbort(
    readDocument(websiteUrl, { maxBytes: 4 * 1024 * 1024 }).catch(() => null),
    signal,
    remainingMs(deadlineMs),
  );
  if (!rawSite) return;

  const page = rawSite.html ? pageAsText(rawSite.html, websiteUrl) : { text: rawSite.text, links: new Set<string>() };
  if (!page.text.trim() || asksToVerifyVisitor(page.text)) return;

  const siteDoc: PracticalDocument = { url: cleanWebsite, text: page.text, links: [...page.links] };
  loadedDocs.set(cleanWebsite, siteDoc);
  const directReg = regulationsAmong([siteDoc], raceCtx);
  if (directReg && publicRegulationsUrl(directReg)) {
    verifiedDocs.set(siteDoc.url, siteDoc);
    await applyLinks(
      { regulations: { url: directReg, quote: makeQuote(siteDoc.text) } },
      "fast_track_site_documents",
      "1",
    );
    return;
  }

  if (!rawSite.html) return;
  const linked = relatedDocumentLinks(rawSite.html, websiteUrl, [race.name, race.location?.municipality ?? ""]);
  for (const item of linked) {
    if (signal.aborted || Date.now() >= deadlineMs) break;
    if (!publicRegulationsUrl(item.url)) continue;
    const doc = await loadDoc(item.url, 8 * 1024 * 1024);
    if (!doc || !documentIsAboutRace(doc.text, raceCtx)) continue;
    verifiedDocs.set(doc.url, doc);
    await applyLinks(
      { regulations: { url: doc.url, quote: makeQuote(doc.text) } },
      "fast_track_site_documents",
      "1",
    );
    break;
  }
}

/** Step D: Deterministic zero-LLM practical extraction and verification. */
async function stepDeterministicPractical(ctx: RaceExecutionContext): Promise<void> {
  const { race, signal, deadlineMs, loadDoc, applyPractical, applyLinks, verifiedDocs } = ctx;
  if (signal.aborted || Date.now() >= deadlineMs) return;

  const docUrlsToRead = [
    ...new Set(
      [ctx.regulationsUrl, ctx.websiteUrl]
        .filter((u): u is string => Boolean(u))
        .filter((u) => isPracticalDocumentUrl(u) || Boolean(publicRegulationsUrl(u))),
    ),
  ];

  const docsForExtraction: PracticalDocument[] = [];
  const seenDocUrls = new Set<string>();
  const addExtractionDoc = (doc: PracticalDocument) => {
    if (seenDocUrls.has(doc.url)) return;
    seenDocUrls.add(doc.url);
    docsForExtraction.push(doc);
  };

  for (const doc of verifiedDocs.values()) {
    addExtractionDoc(doc);
  }
  for (const url of docUrlsToRead) {
    if (signal.aborted || Date.now() >= deadlineMs) break;
    const clean = url.replace(/#.*$/, "");
    if (seenDocUrls.has(clean)) continue;
    const doc = await loadDoc(clean, 4 * 1024 * 1024);
    if (doc) addExtractionDoc(doc);
  }

  if (!docsForExtraction.length || signal.aborted) return;

  const programmeContext = {
    name: race.name,
    startDate: race.start_date,
    endDate: race.end_date,
    knownVenue: race.location?.venue ?? undefined,
    municipality: race.location?.municipality ?? null,
    ownUrls: [ctx.websiteUrl, ctx.regulationsUrl, ...ctx.sourceUrls],
  };

  let deterministic: PracticalDetails = {};
  for (const doc of docsForExtraction) {
    if (isRadNetDetail(doc.url)) {
      const raw = withRaceScheduleDate(
        radNetFacts(doc) as { facts: Record<string, { value: unknown }> },
        race.start_date,
      );
      const checked = verifyPracticalExtraction(raw, {
        ...programmeContext,
        documents: [doc],
        documentSettled: true,
      });
      deterministic = combinePracticalFindings(deterministic, checked.details);
    }
    deterministic = combinePracticalFindings(deterministic, practicalProgramme(doc, programmeContext));

    const regLink = !ctx.registrationUrl ? registrationLinkIn(doc.text) : null;
    const resLink = !ctx.resultsUrl ? resultsLinkIn(doc.text) : null;
    if (regLink || resLink) {
      await applyLinks(
        {
          ...(regLink ? { registration: { url: regLink, quote: makeQuote(doc.text) } } : {}),
          ...(resLink ? { results: { url: resLink, quote: makeQuote(doc.text) } } : {}),
        },
        "fast_track_deterministic",
        "1",
      );
    }
  }

  if (Object.keys(deterministic).length > 0) {
    await applyPractical(deterministic);
  }
}

async function runRacePipeline(
  race: FastTrackRace,
  opts: {
    db: SupabaseClient;
    apply: boolean;
    signal: AbortSignal;
    deadlineMs: number;
    savePractical: typeof savePracticalDetails;
    log?: (line: string) => void;
    outcome: FastTrackRaceOutcome;
  },
): Promise<{ stillIncomplete: boolean; hadFailure: boolean }> {
  const { db, apply, signal, deadlineMs, savePractical, outcome } = opts;

  let lockedFields = race.lockedFields;
  if (!lockedFields) {
    const { data: ov } = await db
      .from("event_overrides")
      .select("locked_fields")
      .eq("event_id", race.id)
      .maybeSingle();
    lockedFields = lockedFieldsOf(ov as OverridesEmbed);
  }
  const locked = new Set(lockedFields);

  const ctx: RaceExecutionContext = {
    race,
    raceCtx: {
      name: race.name,
      start_date: race.start_date,
      municipality: race.location?.municipality ?? null,
    },
    db,
    apply,
    signal,
    deadlineMs,
    locked,
    websiteUrl: race.website_url,
    regulationsUrl: race.regulations_url,
    registrationUrl: race.registration_url,
    resultsUrl: race.results_url,
    publicRevision: race.public_revision,
    dirtyRevision: false,
    currentPractical: readPracticalDetails(race.practical_details),
    hadFailure: false,
    sourceUrls: [],
    loadedDocs: new Map(),
    verifiedDocs: new Map(),
    outcome,
    log: opts.log,
    loadDoc: async (rawUrl: string, maxBytes = 4 * 1024 * 1024) => {
      const cleanUrl = rawUrl.replace(/#.*$/, "");
      if (ctx.loadedDocs.has(cleanUrl)) return ctx.loadedDocs.get(cleanUrl)!;
      if (signal.aborted || Date.now() >= deadlineMs) throw new FastTrackAbortError();
      const doc = await raceWithAbort(
        readDocument(cleanUrl, { maxBytes }).catch(() => null),
        signal,
        remainingMs(deadlineMs),
      );
      if (!doc) return null;
      const page = doc.html ? pageAsText(doc.html, cleanUrl) : { text: doc.text, links: new Set<string>() };
      if (!page.text.trim() || asksToVerifyVisitor(page.text)) return null;
      const parsed: PracticalDocument = { url: cleanUrl, text: page.text, links: [...page.links] };
      ctx.loadedDocs.set(cleanUrl, parsed);
      return parsed;
    },
    applyPractical: async (details: PracticalDetails) => {
      const unlocked = filterUnlockedPracticalDetails(details, locked);
      const candidates = changedPracticalFieldNames(ctx.currentPractical, unlocked);
      if (!candidates.length) return false;
      if (!apply) {
        for (const field of candidates) {
          if (!outcome.practicalSavedFields.includes(field)) outcome.practicalSavedFields.push(field);
        }
        ctx.currentPractical = { ...ctx.currentPractical, ...unlocked };
        return true;
      }
      if (signal.aborted) return false;
      if (ctx.dirtyRevision) {
        const { data } = await db
          .from("events")
          .select("public_revision")
          .eq("id", race.id)
          .maybeSingle();
        const rev = (data as { public_revision?: string } | null)?.public_revision;
        if (typeof rev === "string" && rev.length > 0) ctx.publicRevision = rev;
        ctx.dirtyRevision = false;
      }
      const saved = await savePractical(race.id, ctx.publicRevision, unlocked);
      if (saved.status === "changed") {
        outcome.skipped = true;
        return false;
      }
      const changed = saved.changed ?? [];
      if (changed.length) {
        ctx.dirtyRevision = true;
        ctx.currentPractical = { ...ctx.currentPractical, ...unlocked };
        for (const field of changed) {
          if (!outcome.practicalSavedFields.includes(field)) outcome.practicalSavedFields.push(field);
        }
        return true;
      }
      return false;
    },
    applyLinks: async (candidates: LinkCandidates, method: string, version = "1") => {
      const changes: LinkUpdateFields = {};
      const previous: Record<keyof LinkUpdateFields, string | null> = {
        website_url: ctx.websiteUrl,
        regulations_url: ctx.regulationsUrl,
        registration_url: ctx.registrationUrl,
        results_url: ctx.resultsUrl,
      };
      const quotes: Partial<Record<keyof LinkUpdateFields, string>> = {};

      if (candidates.website && !ctx.websiteUrl && !locked.has("website_url")) {
        const valid = publicRaceUrl(candidates.website.url);
        if (valid && !isCalendarPage(valid) && !isRegistrationPlatformUrl(valid)) {
          changes.website_url = valid;
          quotes.website_url = candidates.website.quote;
          ctx.websiteUrl = valid;
          outcome.websiteFound ??= valid;
        }
      }
      if (candidates.regulations && !ctx.regulationsUrl && !locked.has("regulations_url")) {
        const valid = publicRegulationsUrl(candidates.regulations.url);
        if (valid) {
          changes.regulations_url = valid;
          quotes.regulations_url = candidates.regulations.quote;
          ctx.regulationsUrl = valid;
          outcome.regulationsFound ??= valid;
        }
      }
      if (candidates.registration && !ctx.registrationUrl && !locked.has("registration_url")) {
        changes.registration_url = candidates.registration.url;
        quotes.registration_url = candidates.registration.quote;
        ctx.registrationUrl = candidates.registration.url;
      }
      if (candidates.results && !ctx.resultsUrl && !locked.has("results_url")) {
        changes.results_url = candidates.results.url;
        quotes.results_url = candidates.results.quote;
        ctx.resultsUrl = candidates.results.url;
      }

      if (!Object.keys(changes).length) return;
      if (apply && !signal.aborted) {
        await persistLinkUpdates(db, race.id, changes, previous, quotes, method, version, signal);
        ctx.dirtyRevision = true;
      }
    },
  };

  const canEditReg = !ctx.regulationsUrl && !locked.has("regulations_url");
  const canEditPractical = isEmptyPracticalDetails(ctx.currentPractical) && !locked.has("practical_details");
  const canEditWebsite = !ctx.websiteUrl && !locked.has("website_url");
  if (!canEditReg && !canEditPractical && !canEditWebsite) {
    outcome.skipped = true;
    return { stillIncomplete: false, hadFailure: false };
  }

  await stepFederationAndPortals(ctx);
  await stepDiscoverWebsite(ctx);
  await stepDiscoverSiteRegulations(ctx);
  await stepDeterministicPractical(ctx);

  const stillIncomplete =
    (!ctx.regulationsUrl && !locked.has("regulations_url")) ||
    (isEmptyPracticalDetails(ctx.currentPractical) && !locked.has("practical_details"));

  return { stillIncomplete, hadFailure: ctx.hadFailure };
}

/**
 * Runs the 4-step cohesive completion pipeline (FCI/portal fast path, official website
 * discovery, site regulations discovery, deterministic practical extraction) for a single race,
 * strictly bounded by per-race timeout and global deadline.
 */
export async function completeRaceFastTrack(
  race: FastTrackRace,
  options: FastTrackRaceOptions = {},
): Promise<FastTrackRaceOutcome> {
  const db = options.db ?? createServerSupabase();
  const apply = options.apply ?? false;
  const savePractical = options.savePractical ?? savePracticalDetails;
  const globalDeadline = options.deadlineMs ?? Infinity;
  const outcome: FastTrackRaceOutcome = {
    eventId: race.id,
    websiteFound: null,
    regulationsFound: null,
    practicalSavedFields: [],
    fciHarvested: false,
    skipped: false,
    timedOut: false,
    error: null,
  };

  if (Date.now() >= globalDeadline) {
    outcome.skipped = true;
    return outcome;
  }

  const perRaceBudgetMs = Math.max(
    1,
    Math.min(options.timeoutMs ?? DEFAULT_PER_RACE_TIMEOUT_MS, globalDeadline - Date.now()),
  );
  const raceDeadlineMs = Date.now() + perRaceBudgetMs;
  const abortController = new AbortController();

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => {
      abortController.abort();
      resolve("timeout");
    }, perRaceBudgetMs);
  });

  const workPromise = runRacePipeline(race, {
    db,
    apply,
    signal: abortController.signal,
    deadlineMs: raceDeadlineMs,
    savePractical,
    log: options.log,
    outcome,
  });

  // Ensure late rejection after timeout never surfaces as unhandled.
  workPromise.catch(() => {});

  try {
    const settled = await Promise.race([
      workPromise.then((res) => ({ kind: "done" as const, res })),
      timeoutPromise,
    ]);

    if (settled === "timeout") {
      outcome.timedOut = true;
      if (apply && Date.now() < globalDeadline) {
        await safeRecordProbe(db, race.id, "failed");
      }
      return outcome;
    }

    if (apply && Date.now() < globalDeadline) {
      if (!settled.res.stillIncomplete) {
        await safeClearProbe(db, race.id);
      } else {
        await safeRecordProbe(db, race.id, settled.res.hadFailure ? "failed" : "silent");
      }
    }
    return outcome;
  } catch (err) {
    if (err instanceof FastTrackAbortError) {
      outcome.timedOut = true;
      if (apply && Date.now() < globalDeadline) {
        await safeRecordProbe(db, race.id, "failed");
      }
      return outcome;
    }
    outcome.error = err instanceof Error ? err.message : String(err);
    if (apply && Date.now() < globalDeadline) {
      await safeRecordProbe(db, race.id, "failed");
    }
    return outcome;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Selects eligible newly discovered (or all missing) races and runs `completeRaceFastTrack`
 * with bounded concurrency, per-race timeout isolation, and a global execution deadline.
 */
export async function runFastTrack(options: FastTrackRunOptions = {}): Promise<FastTrackSummary> {
  const startedAt = Date.now();
  const envDeadlineSeconds = Number(process.env.SOURCE_RUN_DEADLINE ?? 0);
  const envDeadlineMs =
    Number.isFinite(envDeadlineSeconds) && envDeadlineSeconds > 0 ? envDeadlineSeconds * 1000 : Infinity;
  const seconds = Math.max(0.01, options.seconds ?? DEFAULT_FAST_TRACK_SECONDS);
  const deadlineMs = Math.min(options.deadlineMs ?? Infinity, envDeadlineMs, startedAt + seconds * 1000);

  const summary: FastTrackSummary = {
    considered: 0,
    processed: 0,
    websitesFound: 0,
    regulationsFound: 0,
    practicalSaved: 0,
    fciHarvested: 0,
    skipped: 0,
    timedOut: 0,
    errors: 0,
    durationMs: 0,
  };

  if (Date.now() >= deadlineMs) {
    summary.durationMs = Date.now() - startedAt;
    return summary;
  }

  const db = options.db ?? createServerSupabase();
  const races = await selectFastTrackRaces({
    db,
    hours: options.hours,
    allMissing: options.allMissing,
    max: options.max,
    ids: options.ids,
    force: options.force,
    now: options.now,
  });

  summary.considered = races.length;
  if (!races.length) {
    summary.durationMs = Date.now() - startedAt;
    return summary;
  }

  const concurrency = Math.max(
    1,
    Math.min(races.length, Math.floor(options.concurrency ?? DEFAULT_FAST_TRACK_CONCURRENCY)),
  );
  const perRaceTimeoutMs = options.perRaceTimeoutMs ?? DEFAULT_PER_RACE_TIMEOUT_MS;
  let cursor = 0;

  const worker = async () => {
    while (cursor < races.length) {
      if (Date.now() >= deadlineMs) break;
      const race = races[cursor++]!;
      summary.processed += 1;
      const outcome = await completeRaceFastTrack(race, {
        db,
        apply: options.apply ?? false,
        timeoutMs: perRaceTimeoutMs,
        deadlineMs,
        savePractical: options.savePractical,
        log: options.log,
      });
      if (outcome.websiteFound) summary.websitesFound += 1;
      if (outcome.regulationsFound) summary.regulationsFound += 1;
      if (outcome.practicalSavedFields.length > 0) summary.practicalSaved += 1;
      if (outcome.fciHarvested) summary.fciHarvested += 1;
      if (outcome.timedOut) summary.timedOut += 1;
      if (outcome.error) summary.errors += 1;
      if (outcome.skipped) summary.skipped += 1;
      options.log?.(JSON.stringify(outcome));
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  if (cursor < races.length) {
    summary.skipped += races.length - cursor;
  }
  summary.durationMs = Date.now() - startedAt;
  return summary;
}
