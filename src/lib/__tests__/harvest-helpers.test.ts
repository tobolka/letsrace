import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CatalogueRow } from "../../../scripts/lib/harvest-helpers";

const state = vi.hoisted(() => ({
  readAllRows: vi.fn(),
  createServerSupabase: vi.fn(() => ({ from: vi.fn() })),
}));

vi.mock("@/lib/supabase/server", () => ({
  createServerSupabase: state.createServerSupabase,
}));
vi.mock("@/lib/supabase/read-all", () => ({
  readAllRows: state.readAllRows,
}));

import { loadCatalogue } from "../../../scripts/lib/harvest-helpers";

const sampleRow = (id: string, start_date = "2027-06-01"): CatalogueRow => ({
  id,
  name: `Race ${id}`,
  start_date,
  end_date: null,
  visibility: "public",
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
  state.createServerSupabase.mockClear();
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
