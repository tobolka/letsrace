import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "dotenv";
import { differentInstalment, isSeparateRace } from "../../src/lib/catalog/merge-duplicates";
import { assessDuplicate, isGarbagePlace, isWeakRaceName, nameSimilarity, sharesDisciplineFamily } from "../../src/lib/dedup";
import type { ParsedEvent } from "../../src/lib/domain";
import type { PracticalDetails } from "../../src/lib/practical-details";

export type CatalogueRow = {
  id: string;
  name: string;
  start_date: string;
  end_date: string | null;
  visibility: string;
  disciplines?: string[] | null;
  merged_into_id: string | null;
  public_revision: string;
  website_url: string | null;
  regulations_url: string | null;
  registration_url: string | null;
  registration_closes_at: string | null;
  location: { municipality: string | null; country_code: string | null } | null;
};

const STOP = new Set([
  "cross", "cyclo", "cyclocross", "rennen", "race", "lauf", "2026", "2027", "2028",
  "radsport", "gravel", "pokal", "preis", "grosser", "grosser", "marathon", "bike",
  "cycling", "tour", "trophy", "challenge", "gran", "fondo", "classic", "open",
  "ultra", "brevet", "round", "stage", "etape", "vuelta", "giro", "prix", "grand",
  "international", "national", "meisterschaft", "radmarathon", "jedermann", "winter",
  "sommer", "herbst", "fruhjahr", "fruehjahr", "rennen", "radrennen", "event", "ride",
  "velodrom", "bahn", "track", "street", "road", "mountain", "mountainbike", "trail",
  "enduro", "downhill", "sprint", "krit", "kriterium", "zeitfahren", "club", "team",
  "sport", "veloclub", "radsportclub", "vereins", "stadt", "gemeinde", "kreis",
]);

export const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

export const foldText = (text: string) =>
  text.toLowerCase().replaceAll("ß", "ss").normalize("NFD").replace(/\p{M}/gu, "");

export function distinctiveWords(text: string): Set<string> {
  const out = new Set<string>();
  for (const w of foldText(text).match(/[a-z0-9]{4,}/g) ?? []) {
    if (!STOP.has(w) && !/^\d{4,5}$/.test(w)) out.add(w);
  }
  return out;
}

export function loadLocalEnv() {
  try {
    for (const [k, v] of Object.entries(parse(readFileSync(".env.local", "utf8")))) {
      process.env[k] ??= v;
    }
  } catch { /* runner provides env */ }
}

const HARVEST_CATALOGUE_TTL_MS = 4 * 60 * 60 * 1000;

export type LoadCatalogueOptions = {
  ttlMs?: number;
  cacheDir?: string;
  bypassCache?: boolean;
  now?: number;
};

type CachedCatalogue = {
  cachedAt: number;
  sinceDate: string;
  rows: CatalogueRow[];
};

/**
 * Loads catalogue rows from Supabase starting at `sinceDate`, sharing a short-lived
 * on-disk cache in `os.tmpdir()` so sequential daily harvest scripts reuse one pull.
 */
export async function loadCatalogue(sinceDate: string, options: LoadCatalogueOptions = {}): Promise<CatalogueRow[]> {
  const ttlMs = options.ttlMs ?? HARVEST_CATALOGUE_TTL_MS;
  const now = options.now ?? Date.now();
  const cacheDir = options.cacheDir ?? tmpdir();
  const safeDate = sinceDate.replace(/[^a-zA-Z0-9_-]/g, "_");
  const cachePath = join(cacheDir, `letsrace-harvest-catalogue-${safeDate}.json`);

  if (!options.bypassCache && ttlMs > 0) {
    try {
      const cached = JSON.parse(readFileSync(cachePath, "utf8")) as Partial<CachedCatalogue>;
      if (
        typeof cached?.cachedAt === "number" &&
        Number.isFinite(cached.cachedAt) &&
        now - cached.cachedAt >= 0 &&
        now - cached.cachedAt < ttlMs &&
        cached.sinceDate === sinceDate &&
        Array.isArray(cached.rows) && cached.rows.every(row => "disciplines" in row)
      ) {
        return cached.rows;
      }
    } catch {
      // Cache miss, expired, or unreadable: fall back to live Supabase read.
    }
  }

  const { createServerSupabase } = await import("../../src/lib/supabase/server");
  const { readAllRows } = await import("../../src/lib/supabase/read-all");
  const db = createServerSupabase();
  const rows = (await readAllRows((from, to) =>
    db
      .from("events")
      .select("id,name,start_date,end_date,disciplines,visibility,merged_into_id,public_revision,website_url,regulations_url,registration_url,registration_closes_at,location:locations(municipality,country_code)")
      .gte("start_date", sinceDate)
      .order("start_date").order("id")
      .range(from, to),
  )) as unknown as CatalogueRow[];

  if (!options.bypassCache && ttlMs > 0) {
    try {
      mkdirSync(cacheDir, { recursive: true });
      const tempPath = `${cachePath}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
      writeFileSync(tempPath, JSON.stringify({ cachedAt: now, sinceDate, rows } satisfies CachedCatalogue), "utf8");
      renameSync(tempPath, cachePath);
    } catch {
      // Cache persistence is best-effort.
    }
  }

  return rows;
}

/** Finds an existing catalogue record matching this race (public, hidden, or merged). */
export function findCatalogueMatch(
  catalogue: CatalogueRow[],
  incoming: { name: string; startDate: string; endDate?: string | null; place: string; disciplines?: string[] | null; countryCode?: string | null; radNetId?: string | null },
): CatalogueRow | null {
  const inEnd = incoming.endDate ?? incoming.startDate;
  // A match lets portal readers write fees, regulations and links directly to
  // this id. A shared town or a sponsor alone must never authorise that write.
  // Leave weak/tied pairs to the regular publication and identity gates.
  const key = (s: string) => foldText(s).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const title = key(incoming.name);
  const a = { ...incoming, placeText: incoming.place };
  let best: { row: CatalogueRow; score: number } | null = null;
  let tied = false;
  for (const row of catalogue) {
    if (row.start_date > inEnd || (row.end_date ?? row.start_date) < incoming.startDate) continue;
    const country = row.location?.country_code;
    if (country && incoming.countryCode && country.toUpperCase() !== incoming.countryCode.toUpperCase()) continue;
    if (incoming.disciplines?.length && row.disciplines?.length && !sharesDisciplineFamily(incoming.disciplines, row.disciplines)) continue;
    const ids = [row.website_url, row.regulations_url]
      .map(url => url?.match(/ID_Veranstaltung(?:%3D|=)(\d+)/i)?.[1]).filter(Boolean);
    if (differentInstalment(incoming.name, row.name) || isSeparateRace(incoming.name, row.name)) continue;
    let score: number;
    if (incoming.radNetId && ids.length) {
      if (!ids.every(id => id === incoming.radNetId)) continue;
      score = 200;
    } else {
      const town = row.location?.municipality;
      if (!town || isGarbagePlace(town) || !incoming.place || isGarbagePlace(incoming.place)) continue;
      if (!title || isWeakRaceName(incoming.name) || isWeakRaceName(row.name)) continue;
      const match = assessDuplicate(a, { name: row.name, startDate: row.start_date, endDate: row.end_date,
        countryCode: country, placeText: town, disciplines: row.disciplines });
      const exact = title === key(row.name);
      // Portals prefix the town with its postcode ("64285 Darmstadt", "691 10 Kobylí"); numbers are not the town.
      const place = (s: string) => key(s).replace(/(?:^| )\d+(?= |$)/g, " ").replace(/ +/g, " ").trim();
      const first = place(town), second = place(incoming.place);
      if (!first || !second || !(` ${first} `.includes(` ${second} `) || ` ${second} `.includes(` ${first} `))) continue;
      if (exact) score = 100;
      else {
        if (match.decision !== "match" || nameSimilarity(incoming.name, row.name) < 0.8) continue;
        score = Math.min(99, match.score);
      }
    }
    if (!best || score > best.score) {
      best = { row, score };
      tied = false;
    } else if (score === best.score && row.id !== best.row.id) tied = true;
  }
  return tied ? null : best?.row ?? null;
}

export async function publishAndEnrich(
  event: ParsedEvent,
  evidence: { sourceUrl: string; documentHash: string; textHash: string; reason: string; country?: string | null },
  practical: PracticalDetails,
  authority: "official" | "series" | "national_federation" = "official",
): Promise<{ published: boolean; eventId: string | null; error?: string }> {
  const { createServerSupabase } = await import("../../src/lib/supabase/server");
  const { saveCandidate } = await import("../../src/lib/discovery/review");
  const { validateReviewSource } = await import("../../src/lib/discovery/review-source");
  const { ingestReviewedCandidate } = await import("../../src/lib/watcher/run");
  const { catalogueWindow } = await import("../../src/lib/catalog/overview-quality");
  const { savePracticalDetails } = await import("../../src/lib/catalog/practical-enrichment");
  const { settleCandidatePublishError } = await import("../review-discovery-candidates");
  const db = createServerSupabase();

  try {
    const saved = await saveCandidate(db, event, {
      sourceUrl: evidence.sourceUrl,
      documentHash: evidence.documentHash,
      textHash: evidence.textHash,
      reason: evidence.reason,
      country: evidence.country ?? undefined,
    });
    if (saved.rejected) return { published: false, eventId: null, error: "already rejected" };
    const { data: candidate, error: cErr } = await db
      .from("pipeline_candidates")
      .select("*")
      .eq("candidate_key", saved.candidate_key)
      .eq("evidence_hash", saved.evidence_hash)
      .maybeSingle();
    if (cErr || !candidate) return { published: false, eventId: null, error: cErr?.message ?? "candidate missing" };

    const review = {
      id: candidate.id,
      evidenceHash: candidate.evidence_hash,
      action: "publish" as const,
      reason: evidence.reason,
      expectedEventId: null,
      authority,
      checked: { identity: true, date: true, place: true, discipline: true, authority: true },
    };
    await validateReviewSource(candidate, review, catalogueWindow().from);
    const { data: claim, error: claimErr } = await db.rpc("pipeline_claim_candidate", {
      p_id: candidate.id,
      p_hash: candidate.evidence_hash,
      p_updated: candidate.updated_at,
      p_decision: review as never,
      p_retry_resolved: false,
    });
    if (claimErr) return { published: false, eventId: null, error: claimErr.message };
    const receipt = claim as { status?: string; token?: string } | null;
    if (!receipt?.token || receipt.status !== "publishing") return { published: false, eventId: null, error: "not claimed" };

    try {
      await ingestReviewedCandidate(candidate, review, { id: candidate.id, evidenceHash: candidate.evidence_hash, token: receipt.token });
    } catch (publishErr) {
      const settled = await settleCandidatePublishError({
        db,
        row: { id: candidate.id, evidence_hash: candidate.evidence_hash },
        decision: review,
        token: receipt.token,
        error: publishErr,
      });
      return { published: false, eventId: null, error: settled.error.slice(0, 180) };
    }

    // Look up the created event to attach practical_details immediately.
    const { data: created } = await db
      .from("events")
      .select("id,public_revision")
      .eq("name", event.name)
      .eq("start_date", event.startDate)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (created && Object.keys(practical).length) {
      await savePracticalDetails(created.id, created.public_revision, practical).catch(() => null);
    }
    return { published: true, eventId: created?.id ?? null };
  } catch (err) {
    return { published: false, eventId: null, error: (err instanceof Error ? err.message : String(err)).slice(0, 180) };
  }
}
