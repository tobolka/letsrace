import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ParsedEvent } from "@/lib/domain";
import type { CatalogueRow } from "../../../scripts/lib/harvest-helpers";

const state = vi.hoisted(() => ({
  readAllRows: vi.fn(),
  createServerSupabase: vi.fn(() => ({ from: vi.fn() })),
  saveCandidate: vi.fn(),
  validateReviewSource: vi.fn(),
  ingestReviewedCandidate: vi.fn(),
  settleCandidatePublishError: vi.fn(),
  savePracticalDetails: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createServerSupabase: state.createServerSupabase,
}));
vi.mock("@/lib/supabase/read-all", () => ({
  readAllRows: state.readAllRows,
}));
vi.mock("@/lib/discovery/review", () => ({
  saveCandidate: state.saveCandidate,
}));
vi.mock("@/lib/discovery/review-source", () => ({
  validateReviewSource: state.validateReviewSource,
}));
vi.mock("@/lib/watcher/run", () => ({
  ingestReviewedCandidate: state.ingestReviewedCandidate,
}));
vi.mock("@/lib/catalog/practical-enrichment", () => ({
  savePracticalDetails: state.savePracticalDetails,
}));
vi.mock("../../../scripts/review-discovery-candidates", () => ({
  settleCandidatePublishError: state.settleCandidatePublishError,
}));

import { findCatalogueMatch, loadCatalogue, publishAndEnrich } from "../../../scripts/lib/harvest-helpers";

const sampleRow = (id: string, start_date = "2027-06-01"): CatalogueRow => ({
  id,
  name: `Race ${id}`,
  start_date,
  end_date: null,
  visibility: "public",
  disciplines: ["road"],
  merged_into_id: null,
  public_revision: "rev-1",
  website_url: null,
  regulations_url: null,
  registration_url: null,
  registration_closes_at: null,
  location: { municipality: "Brno", country_code: "CZ" },
});

const tempDirs: string[] = [];
function makeCacheDir() {
  const dir = mkdtempSync(join(tmpdir(), "letsrace-harvest-cache-"));
  tempDirs.push(dir);
  return dir;
}

beforeEach(() => {
  state.readAllRows.mockReset();
  state.createServerSupabase.mockReset().mockReturnValue({ from: vi.fn() });
  state.saveCandidate.mockReset();
  state.validateReviewSource.mockReset();
  state.ingestReviewedCandidate.mockReset();
  state.settleCandidatePublishError.mockReset();
  state.savePracticalDetails.mockReset();
});

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("shares one Supabase download on disk across calls within the 4-hour TTL", async () => {
  const cacheDir = makeCacheDir();
  const rows = [sampleRow("r1")];
  state.readAllRows.mockResolvedValue(rows);

  const t0 = 1_700_000_000_000;
  const first = await loadCatalogue("2027-01-01", { cacheDir, now: t0 });
  const second = await loadCatalogue("2027-01-01", { cacheDir, now: t0 + 3 * 60 * 60 * 1000 });

  expect(first).toEqual(rows);
  expect(second).toEqual(rows);
  expect(state.readAllRows).toHaveBeenCalledTimes(1);
});

it("refreshes from Supabase once the TTL expires and isolates cache keys by sinceDate", async () => {
  const cacheDir = makeCacheDir();
  state.readAllRows
    .mockResolvedValueOnce([sampleRow("old")])
    .mockResolvedValueOnce([sampleRow("fresh")])
    .mockResolvedValueOnce([sampleRow("other-date", "2027-07-01")]);

  const t0 = 1_700_000_000_000;
  expect(await loadCatalogue("2027-01-01", { cacheDir, now: t0 })).toEqual([sampleRow("old")]);
  expect(await loadCatalogue("2027-01-01", { cacheDir, now: t0 + 4 * 60 * 60 * 1000 })).toEqual([sampleRow("fresh")]);
  expect(await loadCatalogue("2027-07-01", { cacheDir, now: t0 })).toEqual([sampleRow("other-date", "2027-07-01")]);
  expect(state.readAllRows).toHaveBeenCalledTimes(3);
});

it("falls back cleanly to Supabase if the cache file is corrupt or has a mismatched sinceDate", async () => {
  const cacheDir = makeCacheDir();
  const cacheFile = join(cacheDir, "letsrace-harvest-catalogue-2027-01-01.json");
  writeFileSync(cacheFile, "{not valid json", "utf8");
  state.readAllRows.mockResolvedValueOnce([sampleRow("recovered")]);

  const t0 = 1_700_000_000_000;
  expect(await loadCatalogue("2027-01-01", { cacheDir, now: t0 })).toEqual([sampleRow("recovered")]);
  expect(state.readAllRows).toHaveBeenCalledTimes(1);

  writeFileSync(cacheFile, JSON.stringify({ cachedAt: t0, sinceDate: "2026-01-01", rows: [sampleRow("wrong")] }), "utf8");
  state.readAllRows.mockResolvedValueOnce([sampleRow("right")]);
  expect(await loadCatalogue("2027-01-01", { cacheDir, now: t0 + 1000 })).toEqual([sampleRow("right")]);
  expect(state.readAllRows).toHaveBeenCalledTimes(2);
});

const sampleEvent: ParsedEvent = {
  externalId: "radgate:buggiano",
  name: "Trofeo Città di Buggiano",
  startDate: "2027-05-15",
  placeText: "51011 BUGGIANO (PT)",
  countryHint: "IT",
  discipline: ["road"],
  sourceUrl: "https://radgate.de/ausschreibung/buggiano",
  confidence: 0.85,
  evidence: {
    quote: "Trofeo Città di Buggiano",
    sourceUrl: "https://radgate.de/ausschreibung/buggiano",
    method: "radgate_ausschreibung",
    version: "radgate-v1",
  },
};

function setupClaimedDb() {
  const candidate = {
    id: "cand-1",
    candidate_key: "key-1",
    evidence_hash: "hash-1",
    updated_at: "2026-12-07T00:00:00Z",
    status: "pending",
    source_url: sampleEvent.sourceUrl,
  };
  const maybeSingle = vi.fn().mockResolvedValue({ data: candidate, error: null });
  const eq2 = vi.fn(() => ({ maybeSingle }));
  const eq1 = vi.fn(() => ({ eq: eq2 }));
  const select = vi.fn(() => ({ eq: eq1 }));
  const from = vi.fn((table: string) => {
    expect(table).toBe("pipeline_candidates");
    return { select };
  });
  const rpc = vi.fn().mockResolvedValue({ data: { status: "publishing", token: "tok-1" }, error: null });
  const db = { from, rpc };
  state.createServerSupabase.mockReturnValue(db);
  state.saveCandidate.mockResolvedValue({ candidate_key: "key-1", evidence_hash: "hash-1", rejected: false });
  state.validateReviewSource.mockResolvedValue(undefined);
  return { db, candidate };
}

it("settles permanent publish failures out of publishing instead of leaving an orphaned claim", async () => {
  const { db } = setupClaimedDb();
  const publishErr = new Error("Candidate publication plan differs from reviewed assertion");
  state.ingestReviewedCandidate.mockRejectedValueOnce(publishErr);
  state.settleCandidatePublishError.mockResolvedValueOnce({
    id: "cand-1",
    status: "review_required",
    error: publishErr.message,
  });

  const res = await publishAndEnrich(
    sampleEvent,
    { sourceUrl: sampleEvent.sourceUrl, documentHash: "doc", textHash: "txt", reason: "radgate", country: "IT" },
    {},
    "official",
  );

  expect(res).toEqual({ published: false, eventId: null, error: publishErr.message });
  expect(state.settleCandidatePublishError).toHaveBeenCalledWith({
    db,
    row: { id: "cand-1", evidence_hash: "hash-1" },
    decision: expect.objectContaining({ id: "cand-1", evidenceHash: "hash-1", action: "publish" }),
    token: "tok-1",
    error: publishErr,
  });
});

it("calls settleCandidatePublishError for transient ingest errors too", async () => {
  const { db } = setupClaimedDb();
  const transient = new Error("Source unavailable: cand-1 (HTTP 503)");
  state.ingestReviewedCandidate.mockRejectedValueOnce(transient);
  state.settleCandidatePublishError.mockRejectedValueOnce(transient);

  const res = await publishAndEnrich(
    sampleEvent,
    { sourceUrl: sampleEvent.sourceUrl, documentHash: "doc", textHash: "txt", reason: "radgate", country: "IT" },
    {},
    "official",
  );

  expect(res).toEqual({ published: false, eventId: null, error: transient.message });
  expect(state.settleCandidatePublishError).toHaveBeenCalledWith(
    expect.objectContaining({ db, token: "tok-1", error: transient }),
  );
});

it("does not enrich a different race just because it shares a venue, title fragment or sponsor", () => {
  const race = { name: "Memoriál Jana Nováka", startDate: "2027-06-01", place: "Brno", countryCode: "CZ", disciplines: ["road"] };
  const existing = { ...sampleRow("existing"), name: race.name };
  expect(findCatalogueMatch([{ ...existing, name: "Memoriál Pavla Krále" }], race)).toBeNull();
  expect(findCatalogueMatch([existing], { ...race, place: "Plzeň" })).toBeNull();
  expect(findCatalogueMatch([existing], { ...race, disciplines: ["xco"] })).toBeNull();
  expect(findCatalogueMatch([existing], { ...race, name: race.name + " e-bike" })).toBeNull();
  expect(findCatalogueMatch([existing, { ...existing, id: "another" }], race)).toBeNull();
  expect(findCatalogueMatch([existing], { ...race, name: "Memorial Jana Novaka", place: "Brno, Česko" })).toBe(existing);
});

it("matches a portal's postcode-prefixed town to the stored venue and town", () => {
  const race = { name: "Darmstädter Crossrennen", startDate: "2026-12-13", place: "64285 Darmstadt", countryCode: "DE", disciplines: ["cx"] };
  const existing = { ...sampleRow("existing"), name: race.name, start_date: race.startDate, disciplines: ["cx"], location: { municipality: "Diatest Velodrom, Darmstadt", country_code: "DE" } };
  expect(findCatalogueMatch([existing], race)).toBe(existing);
  expect(findCatalogueMatch([existing], { ...race, place: "691 10 Darmstadt" })).toBe(existing);
  expect(findCatalogueMatch([existing], { ...race, place: "64285 Bonn" })).toBeNull();
});

it("requires the full federation id even when the linked id has a common prefix", () => {
  const stored = { ...sampleRow("a"), website_url: "https://rad-net.de/path?ID_Veranstaltung%3D1234" };
  const incoming = { name: "Anderer Name", startDate: stored.start_date, place: "Halle", radNetId: "123" };
  expect(findCatalogueMatch([stored], incoming)).toBeNull();
  expect(findCatalogueMatch([stored], { ...incoming, radNetId: "1234" })).toBe(stored);
});
