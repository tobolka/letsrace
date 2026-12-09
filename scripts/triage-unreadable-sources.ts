/**
 * Automated Dead/Unreadable Source Triage:
 * Classifies active watched_urls with operational_state IN ('unreadable', 'broken')
 * into safe-to-pause buckets vs active_broken_needs_repair.
 *
 * Safe --dry-run by default; pass --apply to pause safe buckets in BOTH
 * production Supabase and local letsrace (127.0.0.1:54329).
 *
 *   npx tsx scripts/triage-unreadable-sources.ts [--dry-run] [--apply]
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parse } from "dotenv";
import { createServerSupabase } from "../src/lib/supabase/server";

export type TriageBucket =
  | "past_year_url"
  | "permanent_http_error"
  | "fruitless_empty"
  | "active_broken_needs_repair";

export type TriageSourceInput = {
  id: string;
  url: string;
  kind: string;
  operationalState: string;
  httpStatus?: number | null;
  lastExtractStatus?: string | null;
  lastError?: string | null;
  lastFetchedAt?: string | null;
  parentId?: string | null;
  addedBy?: string | null;
  upcoming2027Count: number;
  consecutiveFailures?: number | null;
};

export type TriageClassification = {
  id: string;
  url: string;
  kind: string;
  operationalState: string;
  lastError: string | null;
  upcoming2027Count: number;
  consecutiveFailures: number | null;
  bucket: TriageBucket;
  safeToPause: boolean;
  reason: string;
};

export type TriageSummary = {
  at: string;
  mode: "dry-run" | "apply";
  totalEvaluated: number;
  counts: Record<TriageBucket, number>;
  safeToPauseCount: number;
  pausedInSupabase: number;
  pausedInLocal: number;
  safeToPauseSample: TriageClassification[];
  repairNeeded: TriageClassification[];
};

const PAST_YEAR_PATTERN = /(?:^|[^0-9])(2024|2025|2026)(?:[^0-9]|$)/;
const CURRENT_OR_FUTURE_YEAR_PATTERN = /(?:^|[^0-9])202[7-9](?:[^0-9]|$)/;
const PERMANENT_HTTP_PATTERN = /\bHTTP\s*(401|403|404|410)\b/i;
const PERMANENT_DNS_PATTERN = /\b(ENOTFOUND|EAI_AGAIN|ERR_NAME_NOT_RESOLVED|DNS)\b/i;
const FRUITLESS_ERRORS = new Set(["unsupported_or_empty_source", "low confidence or empty extract"]);

export function hasPastYearInUrl(url: string): boolean {
  const withoutHashes = url.replace(/\b[0-9a-f]{16,}\b/gi, "");
  return PAST_YEAR_PATTERN.test(withoutHashes) && !CURRENT_OR_FUTURE_YEAR_PATTERN.test(withoutHashes);
}

export function isPermanentHttpOrDnsError(
  lastError: string | null | undefined,
  httpStatus?: number | null,
): boolean {
  if (httpStatus != null && [401, 403, 404, 410].includes(httpStatus)) return true;
  const err = lastError ?? "";
  return PERMANENT_HTTP_PATTERN.test(err) || PERMANENT_DNS_PATTERN.test(err);
}

export function isFruitlessEmptyError(lastError: string | null | undefined): boolean {
  return FRUITLESS_ERRORS.has((lastError ?? "").trim());
}

function isMultiRaceRootSource(source: TriageSourceInput): boolean {
  if (source.kind !== "series" && source.kind !== "aggregator") return false;
  if (source.parentId) return false;
  if (source.addedBy === "auto-same-domain") return false;
  return true;
}

export function classifyUnreadableSource(source: TriageSourceInput): TriageClassification {
  const lastError = source.lastError ?? null;
  const consecutiveFailures =
    source.consecutiveFailures === undefined ? null : source.consecutiveFailures;
  const base = {
    id: source.id,
    url: source.url,
    kind: source.kind,
    operationalState: source.operationalState,
    lastError,
    upcoming2027Count: source.upcoming2027Count,
    consecutiveFailures,
  };

  if (source.upcoming2027Count > 0) {
    return {
      ...base,
      bucket: "active_broken_needs_repair",
      safeToPause: false,
      reason: `Has ${source.upcoming2027Count} linked upcoming 2027 event(s)`,
    };
  }

  if (isMultiRaceRootSource(source)) {
    return {
      ...base,
      bucket: "active_broken_needs_repair",
      safeToPause: false,
      reason: `Multi-race ${source.kind} source requires reader repair`,
    };
  }

  if (hasPastYearInUrl(source.url) && (source.operationalState === "unreadable" || Boolean(source.lastFetchedAt))) {
    return {
      ...base,
      bucket: "past_year_url",
      safeToPause: true,
      reason: "Past-year URL (2024/2025/2026) with 0 upcoming 2027 events",
    };
  }

  const hasEnoughFailures =
    consecutiveFailures != null
      ? consecutiveFailures >= 3 || (consecutiveFailures === 0 && Boolean(source.lastFetchedAt))
      : Boolean(source.lastFetchedAt);

  if (isPermanentHttpOrDnsError(lastError, source.httpStatus) && hasEnoughFailures) {
    return {
      ...base,
      bucket: "permanent_http_error",
      safeToPause: true,
      reason: `Permanent HTTP/DNS failure (${lastError ?? source.httpStatus}) with 0 upcoming 2027 events`,
    };
  }

  if (isFruitlessEmptyError(lastError)) {
    return {
      ...base,
      bucket: "fruitless_empty",
      safeToPause: true,
      reason: `Fruitless empty extract (${lastError}) with 0 upcoming 2027 events`,
    };
  }

  return {
    ...base,
    bucket: "active_broken_needs_repair",
    safeToPause: false,
    reason: lastError
      ? `Needs manual/reader inspection (${lastError.slice(0, 100)})`
      : "Unclassified broken/unreadable source",
  };
}

export function summarizeTriage(
  items: readonly TriageClassification[],
  apply: boolean,
  pausedInSupabase = 0,
  pausedInLocal = 0,
  now = new Date(),
): TriageSummary {
  const counts: Record<TriageBucket, number> = {
    past_year_url: 0,
    permanent_http_error: 0,
    fruitless_empty: 0,
    active_broken_needs_repair: 0,
  };
  const safe: TriageClassification[] = [];
  const repairNeeded: TriageClassification[] = [];

  for (const item of items) {
    counts[item.bucket] += 1;
    if (item.safeToPause) safe.push(item);
    else repairNeeded.push(item);
  }

  return {
    at: now.toISOString(),
    mode: apply ? "apply" : "dry-run",
    totalEvaluated: items.length,
    counts,
    safeToPauseCount: safe.length,
    pausedInSupabase,
    pausedInLocal,
    safeToPauseSample: safe.slice(0, 25),
    repairNeeded,
  };
}

function loadLocalEnv(repoRoot = process.cwd()): void {
  const envPath = resolve(repoRoot, ".env.local");
  if (!existsSync(envPath)) return;
  for (const [key, value] of Object.entries(parse(readFileSync(envPath, "utf8")))) {
    process.env[key] ??= value;
  }
}

function queryLocalPostgres(sql: string): string {
  const binDir = process.env.LOCAL_PG_BIN || "/opt/homebrew/opt/postgresql@17/bin";
  return execFileSync(
    `${binDir}/psql`,
    ["-h", "127.0.0.1", "-p", "54329", "-U", "postgres", "-d", "letsrace", "-qAt", "-v", "ON_ERROR_STOP=1", "-c", sql],
    { encoding: "utf8", maxBuffer: 2 ** 28 },
  ).trim();
}

type LocalTriageRow = {
  id: string;
  url: string;
  kind: string;
  operational_state: string;
  http_status: number | null;
  last_extract_status: string | null;
  last_error: string | null;
  last_fetched_at: string | null;
  parent_id: string | null;
  added_by: string | null;
  upcoming_2027_count: number;
  consecutive_failures: number;
};

export async function runTriage(options: { apply?: boolean; repoRoot?: string } = {}): Promise<TriageSummary> {
  const apply = Boolean(options.apply);
  loadLocalEnv(options.repoRoot);

  const raw = queryLocalPostgres(`
    SELECT coalesce(json_agg(row_to_json(t)), '[]'::json) FROM (
      SELECT
        w.id,
        w.url,
        w.kind,
        w.operational_state,
        w.http_status,
        w.last_extract_status,
        w.last_error,
        w.last_fetched_at,
        w.parent_id,
        w.added_by,
        coalesce((
          SELECT count(DISTINCT e.id)
          FROM public.event_sources s
          JOIN public.events e ON e.id = s.event_id
          WHERE s.watched_url_id = w.id
            AND e.merged_into_id IS NULL
            AND e.start_date >= '2027-01-01'
            AND e.status NOT IN ('cancelled', 'hidden')
        ), 0)::int AS upcoming_2027_count,
        coalesce((
          SELECT count(*)
          FROM public.ingest_runs r
          WHERE r.watched_url_id = w.id
            AND r.ok IS FALSE
            AND r.started_at > coalesce(
              (SELECT max(r2.started_at) FROM public.ingest_runs r2 WHERE r2.watched_url_id = w.id AND r2.ok IS TRUE),
              '-infinity'::timestamptz
            )
        ), 0)::int AS consecutive_failures
      FROM public.watched_urls w
      WHERE w.status = 'active'
        AND w.operational_state IN ('unreadable', 'broken')
        AND w.url NOT ILIKE '%portal.czechcyclingfederation.com/Races%'
      ORDER BY w.operational_state, w.kind, w.url
    ) t
  `);

  const rows = JSON.parse(raw) as LocalTriageRow[];
  const classifications = rows.map((row) =>
    classifyUnreadableSource({
      id: row.id,
      url: row.url,
      kind: row.kind,
      operationalState: row.operational_state,
      httpStatus: row.http_status,
      lastExtractStatus: row.last_extract_status,
      lastError: row.last_error,
      lastFetchedAt: row.last_fetched_at,
      parentId: row.parent_id,
      addedBy: row.added_by,
      upcoming2027Count: row.upcoming_2027_count,
      consecutiveFailures: row.consecutive_failures,
    }),
  );

  let pausedInSupabase = 0;
  let pausedInLocal = 0;

  if (apply) {
    const idsToPause = classifications
      .filter((item) => item.safeToPause && /^[-a-f0-9]{36}$/.test(item.id))
      .map((item) => item.id);

    if (idsToPause.length > 0) {
      const db = createServerSupabase();
      const nowIso = new Date().toISOString();
      for (let i = 0; i < idsToPause.length; i += 100) {
        const chunk = idsToPause.slice(i, i + 100);
        const { data, error } = await db
          .from("watched_urls")
          .update({ status: "paused", updated_at: nowIso })
          .in("id", chunk)
          .eq("status", "active")
          .select("id");
        if (error) throw new Error(`Supabase pause update failed: ${error.message}`);
        pausedInSupabase += data?.length ?? 0;
      }

      const idList = idsToPause.map((id) => `'${id}'::uuid`).join(",");
      pausedInLocal = Number(
        queryLocalPostgres(
          `with updated as (
            update public.watched_urls
            set status = 'paused', updated_at = now()
            where status = 'active' and id in (${idList})
            returning 1
          ) select count(*) from updated`,
        ),
      );
    }
  }

  return summarizeTriage(classifications, apply, pausedInSupabase, pausedInLocal);
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  const apply = process.argv.includes("--apply");
  runTriage({ apply })
    .then((summary) => {
      console.log(JSON.stringify(summary, null, 2));
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exit(1);
    });
}
