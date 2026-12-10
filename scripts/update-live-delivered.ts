/**
 * Recompute live-delivered.json directly from the live production Supabase catalogue,
 * so the Mac menu bar reflects 24h added/updated upcoming public non-ride races
 * across all harvesters and Fast-Track.
 *
 *   npx tsx scripts/update-live-delivered.ts [--out=FILE]
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parse } from "dotenv";
import { createServerSupabase } from "../src/lib/supabase/server";

const DAY_MS = 24 * 60 * 60 * 1000;

export type LiveDeliveredRow = {
  id?: string;
  visibility?: string | null;
  merged_into_id?: string | null;
  event_type?: string | null;
  status?: string | null;
  start_date: string;
  created_at: string;
  updated_at: string;
  regulations_url?: string | null;
  practical_details?: unknown;
};

export type LiveDeliveredSummary = {
  at: string;
  added24h: number;
  updated24h: number;
  withRegulations24h: number;
  totalUpcoming: number;
};

export function defaultLiveDeliveredPath(): string {
  const dataDir =
    process.env.LETSRACE_DATA_DIR ||
    join(homedir(), "Library", "Application Support", "LetsRace", "data");
  return join(dataDir, "live-delivered.json");
}

function loadLocalEnv(): void {
  const envPath = resolve(process.cwd(), ".env.local");
  if (!existsSync(envPath)) return;
  for (const [key, value] of Object.entries(parse(readFileSync(envPath, "utf8")))) {
    process.env[key] ??= value;
  }
}

export function hasPopulatedPracticalDetails(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  return Object.values(value as Record<string, unknown>).some((entry) => entry != null);
}

function isEligibleUpcomingRace(row: LiveDeliveredRow, todayIso: string): boolean {
  if (row.visibility != null && row.visibility !== "public") return false;
  if (row.merged_into_id != null) return false;
  if ((row.event_type ?? "") === "ride") return false;
  if (row.status === "cancelled" || row.status === "hidden") return false;
  if (!row.start_date || row.start_date.slice(0, 10) < todayIso) return false;
  return true;
}

/**
 * Pure aggregation over event rows for the last 24h relative to `nowMs`.
 * Excludes non-public/hidden, merged, ride, cancelled, and past events.
 */
export function summarizeLiveDelivered(
  rows: readonly LiveDeliveredRow[],
  nowMs: number = Date.now(),
): LiveDeliveredSummary {
  const todayIso = new Date(nowMs).toISOString().slice(0, 10);
  const cutoffMs = nowMs - DAY_MS;

  let added24h = 0;
  let updated24h = 0;
  let withRegulations24h = 0;
  let totalUpcoming = 0;

  for (const row of rows) {
    if (!isEligibleUpcomingRace(row, todayIso)) continue;
    totalUpcoming += 1;

    const createdMs = Date.parse(row.created_at);
    const updatedMs = Date.parse(row.updated_at);
    const isAdded = Number.isFinite(createdMs) && createdMs >= cutoffMs;
    if (isAdded) {
      added24h += 1;
      const hasRegs =
        Boolean(row.regulations_url?.trim()) ||
        hasPopulatedPracticalDetails(row.practical_details);
      if (hasRegs) withRegulations24h += 1;
      continue;
    }

    const isUpdated =
      Number.isFinite(updatedMs) &&
      updatedMs >= cutoffMs &&
      Number.isFinite(createdMs) &&
      createdMs < cutoffMs;
    if (isUpdated) {
      updated24h += 1;
    }
  }

  return {
    at: new Date(nowMs).toISOString(),
    added24h,
    updated24h,
    withRegulations24h,
    totalUpcoming,
  };
}

async function fetchPaginatedEvents(
  columns: string,
  todayIso: string,
  applyFilter: <T extends { gte: (col: string, val: string) => T; lt: (col: string, val: string) => T }>(query: T) => T,
): Promise<LiveDeliveredRow[]> {
  const db = createServerSupabase();
  const rows: LiveDeliveredRow[] = [];
  for (let offset = 0; ; offset += 1000) {
    let query = db
      .from("events")
      .select(columns)
      .eq("visibility", "public")
      .is("merged_into_id", null)
      .or("event_type.is.null,event_type.neq.ride")
      .not("status", "in", '("cancelled","hidden")')
      .gte("start_date", todayIso);
    query = applyFilter(query).order("id").range(offset, offset + 999);
    const { data, error } = await query;
    if (error) throw new Error(error.message);
    rows.push(...((data ?? []) as unknown as LiveDeliveredRow[]));
    if (!data || data.length < 1000) break;
  }
  return rows;
}

export async function refreshLiveDelivered(options: {
  outPath?: string;
  nowMs?: number;
} = {}): Promise<LiveDeliveredSummary> {
  loadLocalEnv();
  const nowMs = options.nowMs ?? Date.now();
  const todayIso = new Date(nowMs).toISOString().slice(0, 10);
  const cutoffIso = new Date(nowMs - DAY_MS).toISOString();
  const outPath = options.outPath ?? defaultLiveDeliveredPath();

  const db = createServerSupabase();
  const countPromise = db
    .from("events")
    .select("id", { count: "exact", head: true })
    .eq("visibility", "public")
    .is("merged_into_id", null)
    .or("event_type.is.null,event_type.neq.ride")
    .not("status", "in", '("cancelled","hidden")')
    .gte("start_date", todayIso);

  const [countRes, addedRows, updatedRows] = await Promise.all([
    countPromise,
    fetchPaginatedEvents(
      "id,visibility,merged_into_id,event_type,status,start_date,created_at,updated_at,regulations_url,practical_details",
      todayIso,
      (q) => q.gte("created_at", cutoffIso),
    ),
    fetchPaginatedEvents(
      "id,visibility,merged_into_id,event_type,status,start_date,created_at,updated_at",
      todayIso,
      (q) => q.gte("updated_at", cutoffIso).lt("created_at", cutoffIso),
    ),
  ]);

  if (countRes.error) throw new Error(countRes.error.message);

  const byId = new Map<string, LiveDeliveredRow>();
  for (const row of updatedRows) {
    if (row.id) byId.set(row.id, row);
  }
  for (const row of addedRows) {
    if (row.id) byId.set(row.id, row);
  }

  const summary = summarizeLiveDelivered([...byId.values()], nowMs);
  const result: LiveDeliveredSummary = {
    ...summary,
    totalUpcoming: countRes.count ?? summary.totalUpcoming,
  };

  mkdirSync(dirname(outPath), { recursive: true, mode: 0o700 });
  const temp = `${outPath}.${process.pid}.tmp`;
  writeFileSync(temp, JSON.stringify(result, null, 2), { mode: 0o600 });
  renameSync(temp, outPath);
  return result;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  const outPath = process.argv
    .find((value) => value.startsWith("--out="))
    ?.slice("--out=".length);
  refreshLiveDelivered({ outPath })
    .then((result) => {
      console.log(`live_delivered ${JSON.stringify(result)}`);
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exit(1);
    });
}
