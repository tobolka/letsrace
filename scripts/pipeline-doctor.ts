/**
 * Pipeline Invariant Doctor: checks 8 live invariants across local Mac state,
 * local Postgres (127.0.0.1:54329), and production Supabase, and writes
 * ${LETSRACE_DATA_DIR}/doctor-latest.json atomically.
 *
 *   npx tsx scripts/pipeline-doctor.ts [--json] [--strict] [--no-write]
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parse } from "dotenv";
import { DEFAULT_COVERAGE_COUNTRIES } from "../src/lib/catalog/edition-coverage";
import { defaultEditionSeason } from "../src/lib/catalog/edition-season";
import { checkSearxngHealth } from "../src/lib/catalog/searxng";
import { isCancelledRaceName } from "../src/lib/plan-changes";
import { createServerSupabase } from "../src/lib/supabase/server";

export type CheckSeverity = "ok" | "warn" | "critical";

export type DoctorCheckResult = {
  id: string;
  name: string;
  status: CheckSeverity;
  summary: string;
  details: Record<string, unknown>;
};

export type DoctorReport = {
  at: string;
  status: CheckSeverity;
  counts: { ok: number; warn: number; critical: number };
  checks: DoctorCheckResult[];
};

// A fresh runner alone is not proof that its child processes read the same code.
export function runtimeDifferences(source: string, runtime: string): string[] {
  const files = [
    "scripts/local-runner.cjs", "scripts/local-cycle.cjs", "scripts/local-fills.cjs",
    "scripts/discover-races.ts", "scripts/local-catalog-fills.ts", "scripts/pipeline-doctor.ts",
    "scripts/lib/harvest-helpers.ts", "scripts/pipeline2-local-regulations.ts",
    "src/lib/discovery/run.ts", "src/lib/discovery/sync.ts", "src/lib/discovery/store.ts",
    "src/lib/catalog/site-documents.ts", "src/lib/catalog/practical-enrichment.ts",
    "src/lib/catalog/non-regulations.ts", "src/lib/catalog/serper.ts", "src/lib/dedup.ts",
    "src/lib/watcher/extractors/radsport.ts", "src/lib/local-pass/new-race-check.ts",
  ];
  return files.filter(file => {
    const a = join(source, file), b = join(runtime, file);
    return !existsSync(a) || !existsSync(b) || !readFileSync(a).equals(readFileSync(b));
  });
}

export type RuntimeFreshnessInput = {
  installedSourceVersion: string | null;
  repoRunnerSha256: string | null;
  runtimeSrcMtimeMs: number | null;
  repoHeadCommitMs: number | null;
  installedAtMs?: number | null;
};

export function evaluateRuntimeFreshness(input: RuntimeFreshnessInput): DoctorCheckResult {
  const {
    installedSourceVersion,
    repoRunnerSha256,
    runtimeSrcMtimeMs,
    repoHeadCommitMs,
    installedAtMs = null,
  } = input;

  const details = {
    installedSourceVersion,
    repoRunnerSha256,
    runtimeSrcMtime: runtimeSrcMtimeMs != null ? new Date(runtimeSrcMtimeMs).toISOString() : null,
    installedAt: installedAtMs != null && Number.isFinite(installedAtMs) ? new Date(installedAtMs).toISOString() : null,
    repoHeadCommitAt: repoHeadCommitMs != null ? new Date(repoHeadCommitMs).toISOString() : null,
  };

  if (!installedSourceVersion || !repoRunnerSha256 || runtimeSrcMtimeMs == null) {
    return {
      id: "runtime_freshness",
      name: "Runtime sync freshness",
      status: "critical",
      summary: "Runtime installation manifest or runtime/src directory is missing.",
      details,
    };
  }

  if (installedSourceVersion !== repoRunnerSha256) {
    return {
      id: "runtime_freshness",
      name: "Runtime sync freshness",
      status: "critical",
      summary: "Installed runtime sourceVersion differs from repo scripts/local-runner.cjs SHA256.",
      details,
    };
  }

  const effectiveRuntimeMs =
    installedAtMs != null && Number.isFinite(installedAtMs)
      ? Math.max(runtimeSrcMtimeMs, installedAtMs)
      : runtimeSrcMtimeMs;

  if (repoHeadCommitMs != null && effectiveRuntimeMs < repoHeadCommitMs) {
    return {
      id: "runtime_freshness",
      name: "Runtime sync freshness",
      status: "critical",
      summary: "Installed runtime is older than repo HEAD commit; run install-local-runner.cjs.",
      details,
    };
  }

  return {
    id: "runtime_freshness",
    name: "Runtime sync freshness",
    status: "ok",
    summary: "Installed runtime matches repo runner SHA256 and HEAD timestamp.",
    details,
  };
}

export type SplitBrainInput = {
  missingCount: number;
  supabaseCount: number;
  localCount: number;
  sampleMissingIds?: string[];
};

export function evaluateSplitBrain(input: SplitBrainInput): DoctorCheckResult {
  const { missingCount, supabaseCount, localCount, sampleMissingIds = [] } = input;
  const status: CheckSeverity = missingCount > 100 ? "critical" : missingCount > 20 ? "warn" : "ok";
  return {
    id: "split_brain_drift",
    name: "Split-brain drift",
    status,
    summary:
      missingCount === 0
        ? `Local catalogue has all ${supabaseCount} upcoming public non-ride Supabase events.`
        : `${missingCount} upcoming public non-ride Supabase event(s) are missing from local letsrace.`,
    details: { missingCount, supabaseCount, localCount, sampleMissingIds: sampleMissingIds.slice(0, 10) },
  };
}

export type SlaRaceRow = {
  id: string;
  regulations_url?: string | null;
  practical_details?: unknown;
};

export function hasPopulatedPracticalDetails(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  return Object.values(value as Record<string, unknown>).some((entry) => entry != null);
}

export function evaluateNewRaceSla(races: readonly SlaRaceRow[]): DoctorCheckResult {
  const total = races.length;
  let withRegulations = 0;
  let withPracticalDetails = 0;
  let withEither = 0;

  for (const race of races) {
    const hasReg = Boolean(race.regulations_url?.trim());
    const hasDetails = hasPopulatedPracticalDetails(race.practical_details);
    if (hasReg) withRegulations += 1;
    if (hasDetails) withPracticalDetails += 1;
    if (hasReg || hasDetails) withEither += 1;
  }

  const pct = (count: number) => (total === 0 ? 0 : Math.round((count / total) * 1000) / 10);
  const pctRegulations = pct(withRegulations);
  const pctPracticalDetails = pct(withPracticalDetails);
  const pctEither = pct(withEither);

  let status: CheckSeverity = "ok";
  if (total >= 5 && withEither === 0) {
    status = "critical";
  } else if (total > 0 && pctEither < 40) {
    status = "warn";
  }

  return {
    id: "new_race_regulations_sla",
    name: "New-race regulations SLA (72h)",
    status,
    summary:
      total === 0
        ? "No new upcoming visible non-ride races created in the last 72h."
        : `${total} new races in 72h: ${pctEither}% have regulations or practical details (reg ${pctRegulations}%, details ${pctPracticalDetails}%).`,
    details: {
      total,
      withRegulations,
      withPracticalDetails,
      withEither,
      pctRegulations,
      pctPracticalDetails,
      pctEither,
    },
  };
}

export type MetricParityInput = {
  coveragePublicRaces: number | null;
  livePublicRaces: number;
  season: number;
  coverageAt?: string | null;
};

export function evaluateMetricParity(input: MetricParityInput): DoctorCheckResult {
  const { coveragePublicRaces, livePublicRaces, season, coverageAt = null } = input;
  if (coveragePublicRaces == null || !Number.isFinite(coveragePublicRaces)) {
    return {
      id: "metric_parity",
      name: "Metric parity",
      status: "warn",
      summary: `edition-coverage.json is missing or lacks publicRaces (live ${season}: ${livePublicRaces}).`,
      details: { season, coveragePublicRaces: null, livePublicRaces, diff: null, coverageAt },
    };
  }

  const diff = Math.abs(coveragePublicRaces - livePublicRaces);
  const status: CheckSeverity = diff > 100 ? "critical" : diff > 25 ? "warn" : "ok";
  return {
    id: "metric_parity",
    name: "Metric parity",
    status,
    summary: `edition-coverage.json publicRaces=${coveragePublicRaces} vs live ${season}=${livePublicRaces} (diff ${diff}).`,
    details: { season, coveragePublicRaces, livePublicRaces, diff, coverageAt },
  };
}

export type StepHoldEntry = {
  steps?: string[];
  outcome?: string;
  reason?: string | null;
  failures?: number;
  since?: string;
  nextTryAt?: string;
  stopped?: boolean;
};

export type StatusStuckEntry = {
  step: string;
  outcome: string;
  reason?: string | null;
  since?: string;
  attempts24h?: number;
  failures?: number;
  nextTryAt?: string;
  stopped?: boolean;
};

export type StuckStepsInput = {
  stepHolds?: Record<string, StepHoldEntry> | null;
  statusStuck?: StatusStuckEntry[] | null;
};

function isRobotCheckHold(reason: string | null | undefined, outcome?: string | null): boolean {
  const text = (reason ?? "").toLowerCase();
  if (text.includes("robot_check")) return true;
  return outcome === "blocked" && text.includes("captcha");
}

export function evaluateStuckSteps(input: StuckStepsInput): DoctorCheckResult {
  const flagged = new Map<
    string,
    { step: string; source: string; outcome: string; reason: string | null; failures: number; stopped: boolean; nextTryAt: string | null }
  >();
  const ignoredRobotChecks: string[] = [];

  for (const [key, hold] of Object.entries(input.stepHolds ?? {})) {
    if (!hold || typeof hold !== "object") continue;
    if (isRobotCheckHold(hold.reason, hold.outcome)) {
      ignoredRobotChecks.push(key);
      continue;
    }
    const outcome = hold.outcome ?? "unknown";
    const failures = Number(hold.failures ?? 0);
    const stopped = Boolean(hold.stopped);
    if (outcome === "timeout" || outcome === "failed" || outcome === "blocked" || failures > 0 || stopped) {
      const stepLabel = hold.steps?.length ? hold.steps.join(",") : key;
      flagged.set(key, {
        step: stepLabel,
        source: "stepHolds",
        outcome,
        reason: hold.reason ?? null,
        failures,
        stopped,
        nextTryAt: hold.nextTryAt ?? null,
      });
    }
  }

  for (const entry of input.statusStuck ?? []) {
    if (!entry || !entry.step) continue;
    if (isRobotCheckHold(entry.reason, entry.outcome)) {
      if (!ignoredRobotChecks.includes(entry.step)) ignoredRobotChecks.push(entry.step);
      continue;
    }
    // Normal AI daily/monthly budget waiting is expected backoff, not a step error/timeout.
    if (entry.outcome === "waiting" && (entry.reason ?? "").startsWith("ai_budget")) continue;
    const failures = Number(entry.failures ?? 0);
    const stopped = Boolean(entry.stopped);
    if (entry.outcome === "timeout" || entry.outcome === "failed" || entry.outcome === "blocked" || stopped || failures > 0) {
      const existing = [...flagged.values()].find((item) => item.step.split(",").includes(entry.step) || item.step === entry.step);
      if (!existing) {
        flagged.set(entry.step, {
          step: entry.step,
          source: "status.stuck",
          outcome: entry.outcome,
          reason: entry.reason ?? null,
          failures,
          stopped,
          nextTryAt: entry.nextTryAt ?? null,
        });
      }
    }
  }

  const stuck = [...flagged.values()];
  const hasCritical = stuck.some((s) => s.stopped || s.failures >= 3);
  const status: CheckSeverity = stuck.length === 0 ? "ok" : hasCritical ? "critical" : "warn";

  return {
    id: "stuck_steps",
    name: "Stuck / timed-out steps",
    status,
    summary:
      stuck.length === 0
        ? `No non-robot-check steps stuck (${ignoredRobotChecks.length} robot-check hold(s) ignored).`
        : `${stuck.length} step(s) stuck in backoff/failure: ${stuck.map((s) => `${s.step}(${s.outcome})`).join(", ")}.`,
    details: { stuck, ignoredRobotChecks },
  };
}

export type SearchProviderInput = {
  searxng: { configured: boolean; ok: boolean; error?: string };
  serperConfigured: boolean;
  localBudget?: { today: number; month: number; dayLimit: number; monthLimit: number };
};

export function evaluateSearchProviders(input: SearchProviderInput): DoctorCheckResult {
  const { searxng, serperConfigured } = input;
  let status: CheckSeverity = "ok";
  let summary: string;

  if (!searxng.configured && !serperConfigured) {
    status = "critical";
    summary = "Neither SEARXNG_URL nor SERPER_API_KEY is configured.";
  } else if (searxng.configured && searxng.ok) {
    summary = serperConfigured
      ? "SearXNG is reachable and Serper fallback is configured."
      : "SearXNG is reachable.";
  } else if (searxng.configured && !searxng.ok && serperConfigured) {
    status = "warn";
    summary = `SearXNG unreachable (${searxng.error ?? "unknown error"}); Serper API key is configured as fallback.`;
  } else if (searxng.configured && !searxng.ok) {
    status = "critical";
    summary = `SearXNG unreachable (${searxng.error ?? "unknown error"}) and no Serper fallback is configured.`;
  } else {
    summary = "Serper API key is configured (SearXNG not configured).";
  }

  const budget = input.localBudget;
  if (budget && searxng.configured) {
    const exhausted = budget.month >= budget.monthLimit || budget.today >= budget.dayLimit;
    if (exhausted && status === "ok") status = "warn";
    summary += ` Website and guide searches: ${budget.today}/${budget.dayLimit} today, ${budget.month}/${budget.monthLimit} this month.`;
    if (exhausted) summary += " Local search allowance exhausted.";
  }
  return {
    id: "search_provider_health",
    name: "Search provider health",
    status,
    summary,
    details: { searxng, serperConfigured, localBudget: budget },
  };
}

export type ReaderHealthInput = {
  broken: number | null;
  unreadable: number | null;
  active?: number | null;
  at?: string | null;
};

export function evaluateReaderHealth(input: ReaderHealthInput): DoctorCheckResult {
  const { broken, unreadable, active = null, at = null } = input;
  if (broken == null || unreadable == null) {
    return {
      id: "reader_health",
      name: "Reader health",
      status: "warn",
      summary: "collection-health.json is missing or lacks broken/unreadable source counts.",
      details: { broken, unreadable, active, at },
    };
  }

  let status: CheckSeverity = "ok";
  if (broken >= 10 || unreadable >= 100) {
    status = "critical";
  } else if (broken > 0 || unreadable >= 25) {
    status = "warn";
  }

  return {
    id: "reader_health",
    name: "Reader health",
    status,
    summary: `${broken} broken, ${unreadable} unreadable out of ${active ?? "?"} active sources.`,
    details: { broken, unreadable, active, at },
  };
}

export type CancelledLeakItem = { id: string; name: string; start_date?: string };

export function evaluateCancelledLeaks(input: {
  leaks: readonly CancelledLeakItem[];
  checkedCount?: number;
}): DoctorCheckResult {
  const { leaks, checkedCount = null } = input;
  const status: CheckSeverity = leaks.length > 0 ? "critical" : "ok";
  return {
    id: "cancelled_name_leak",
    name: "Cancelled-name leak",
    status,
    summary:
      leaks.length === 0
        ? `0 upcoming public scheduled non-ride races match isCancelledRaceName${checkedCount != null ? ` (${checkedCount} checked)` : ""}.`
        : `${leaks.length} upcoming public scheduled non-ride race(s) match isCancelledRaceName!`,
    details: { count: leaks.length, checkedCount, leaks: leaks.slice(0, 20) },
  };
}

export function summarizeDoctorChecks(checks: readonly DoctorCheckResult[], now = new Date()): DoctorReport {
  const counts = { ok: 0, warn: 0, critical: 0 };
  for (const check of checks) counts[check.status] += 1;
  const status: CheckSeverity = counts.critical > 0 ? "critical" : counts.warn > 0 ? "warn" : "ok";
  return { at: now.toISOString(), status, counts, checks: [...checks] };
}

export function formatDoctorReport(report: DoctorReport): string {
  const badge = (s: CheckSeverity) => (s === "ok" ? "OK  " : s === "warn" ? "WARN" : "CRIT");
  const lines = [
    `Pipeline Doctor [${report.status.toUpperCase()}] at ${report.at} (ok=${report.counts.ok}, warn=${report.counts.warn}, critical=${report.counts.critical})`,
  ];
  for (const check of report.checks) {
    lines.push(`  [${badge(check.status)}] ${check.name}: ${check.summary}`);
  }
  return lines.join("\n");
}

function defaultDataDir(): string {
  return (
    process.env.LETSRACE_DATA_DIR ||
    join(homedir(), "Library", "Application Support", "LetsRace", "data")
  );
}

function loadLocalEnv(repoRoot: string): void {
  const envPath = resolve(repoRoot, ".env.local");
  if (!existsSync(envPath)) return;
  for (const [key, value] of Object.entries(parse(readFileSync(envPath, "utf8")))) {
    process.env[key] ??= value;
  }
}

function readJson<T>(filePath: string): T | null {
  try {
    return JSON.parse(readFileSync(filePath, "utf8")) as T;
  } catch {
    return null;
  }
}

function atomicWriteJson(filePath: string, value: unknown): void {
  mkdirSync(dirname(filePath), { recursive: true, mode: 0o700 });
  const temp = `${filePath}.${process.pid}.tmp`;
  writeFileSync(temp, JSON.stringify(value, null, 2), { mode: 0o600 });
  renameSync(temp, filePath);
}

function maxMtimeRecursive(targetPath: string): number | null {
  if (!existsSync(targetPath)) return null;
  let max = statSync(targetPath).mtimeMs;
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else {
        const m = statSync(full).mtimeMs;
        if (m > max) max = m;
      }
    }
  };
  walk(targetPath);
  return max;
}

function queryLocalPostgres(sql: string): string {
  const binDir = process.env.LOCAL_PG_BIN || "/opt/homebrew/opt/postgresql@17/bin";
  return execFileSync(
    join(binDir, "psql"),
    ["-h", "127.0.0.1", "-p", "54329", "-U", "postgres", "-d", "letsrace", "-qAt", "-v", "ON_ERROR_STOP=1", "-c", sql],
    { encoding: "utf8", maxBuffer: 2 ** 28 },
  ).trim();
}

function makeErrorCheck(id: string, name: string, error: unknown): DoctorCheckResult {
  const message = error instanceof Error ? error.message : String(error);
  return {
    id,
    name,
    status: "critical",
    summary: `Check failed: ${message}`,
    details: { error: message },
  };
}

export async function runPipelineDoctor(options: {
  dataDir?: string;
  repoRoot?: string;
  writeReport?: boolean;
} = {}): Promise<DoctorReport> {
  const repoRoot = options.repoRoot ?? process.cwd();
  const dataDir = options.dataDir ?? defaultDataDir();
  loadLocalEnv(repoRoot);

  const baseDir =
    basename(dataDir) === "data"
      ? dirname(dataDir)
      : join(homedir(), "Library", "Application Support", "LetsRace");
  const todayIso = new Date().toISOString().slice(0, 10);

  // 1. Runtime sync freshness
  let check1: DoctorCheckResult;
  try {
    const installation = readJson<{
      source?: string;
      sourceVersion?: string;
      runtime?: string;
      installedAt?: string;
    }>(join(baseDir, "installation.json"));
    const gitRepoDir = existsSync(join(repoRoot, ".git"))
      ? repoRoot
      : installation?.source && existsSync(join(installation.source, ".git"))
        ? installation.source
        : null;
    const effectiveSourceDir = gitRepoDir ?? repoRoot;
    const runnerPath = join(effectiveSourceDir, "scripts", "local-runner.cjs");
    const repoRunnerSha256 = existsSync(runnerPath)
      ? createHash("sha256").update(readFileSync(runnerPath)).digest("hex")
      : null;
    const runtimeSrcPath = installation?.runtime ? join(installation.runtime, "src") : null;
    const runtimeSrcMtimeMs = runtimeSrcPath ? maxMtimeRecursive(runtimeSrcPath) : null;
    const installedAtMs = installation?.installedAt ? Date.parse(installation.installedAt) : null;
    let repoHeadCommitMs: number | null = null;
    if (gitRepoDir) {
      try {
        const headSec = Number(
          execFileSync("git", ["log", "-1", "--format=%ct"], { cwd: gitRepoDir, encoding: "utf8" }).trim(),
        );
        if (Number.isFinite(headSec)) repoHeadCommitMs = headSec * 1000;
      } catch {
        // Git metadata unavailable (e.g. non-git runtime copy); rely on SHA256 check.
      }
    }
    check1 = evaluateRuntimeFreshness({
      installedSourceVersion: installation?.sourceVersion ?? null,
      repoRunnerSha256,
      runtimeSrcMtimeMs,
      repoHeadCommitMs,
      installedAtMs,
    });
    if (gitRepoDir && installation?.runtime) {
      const differences = runtimeDifferences(gitRepoDir, installation.runtime);
      if (differences.length) {
        check1.status = "critical";
        check1.summary = `Installed pipeline differs in ${differences.length} file(s): ${differences.slice(0, 3).join(", ")}.`;
        check1.details.differences = differences;
      }
    }
  } catch (error) {
    check1 = makeErrorCheck("runtime_freshness", "Runtime sync freshness", error);
  }

  // 2. Split-brain drift
  let check2: DoctorCheckResult;
  try {
    const db = createServerSupabase();
    const upcomingIds: string[] = [];
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await db
        .from("events")
        .select("id")
        .eq("visibility", "public")
        .is("merged_into_id", null)
        .not("status", "in", '("cancelled","hidden")')
        .or("event_type.is.null,event_type.neq.ride")
        .gte("start_date", todayIso)
        .order("id")
        .range(offset, offset + 999);
      if (error) throw new Error(error.message);
      for (const row of data ?? []) upcomingIds.push(row.id);
      if (!data || data.length < 1000) break;
    }
    const localIdsRaw = JSON.parse(
      queryLocalPostgres("select coalesce(json_agg(id), '[]') from public.events"),
    ) as string[];
    const localSet = new Set(localIdsRaw);
    const missing = upcomingIds.filter((id) => !localSet.has(id));
    check2 = evaluateSplitBrain({
      missingCount: missing.length,
      supabaseCount: upcomingIds.length,
      localCount: localSet.size,
      sampleMissingIds: missing.slice(0, 10),
    });
  } catch (error) {
    check2 = makeErrorCheck("split_brain_drift", "Split-brain drift", error);
  }

  // 3. New-race regulations SLA (72h)
  let check3: DoctorCheckResult;
  try {
    const cutoffIso = new Date(Date.now() - 72 * 3_600_000).toISOString();
    const db = createServerSupabase();
    const recentRaces: SlaRaceRow[] = [];
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await db
        .from("events")
        .select("id,regulations_url,practical_details")
        .eq("visibility", "public")
        .is("merged_into_id", null)
        .not("status", "in", '("cancelled","hidden")')
        .or("event_type.is.null,event_type.neq.ride")
        .gte("start_date", todayIso)
        .gte("created_at", cutoffIso)
        .order("id")
        .range(offset, offset + 999);
      if (error) throw new Error(error.message);
      if (data) recentRaces.push(...(data as SlaRaceRow[]));
      if (!data || data.length < 1000) break;
    }
    check3 = evaluateNewRaceSla(recentRaces);
  } catch (error) {
    check3 = makeErrorCheck("new_race_regulations_sla", "New-race regulations SLA (72h)", error);
  }

  // 4. Metric parity
  let check4: DoctorCheckResult;
  try {
    const coverage = readJson<{ season?: number; publicRaces?: number; at?: string }>(
      join(dataDir, "edition-coverage.json"),
    );
    const season = coverage?.season ?? defaultEditionSeason() + 1;
    const db = createServerSupabase();
    const { count, error } = await db
      .from("events")
      .select("id,location:locations!inner(country_code)", { count: "exact", head: true })
      .eq("visibility", "public")
      .is("merged_into_id", null)
      .or("event_type.is.null,event_type.neq.ride")
      .gte("start_date", `${season}-01-01`)
      .lt("start_date", `${season + 1}-01-01`)
      .in("location.country_code", [...DEFAULT_COVERAGE_COUNTRIES]);
    if (error) throw new Error(error.message);
    check4 = evaluateMetricParity({
      coveragePublicRaces: coverage?.publicRaces ?? null,
      livePublicRaces: count ?? 0,
      season,
      coverageAt: coverage?.at ?? null,
    });
  } catch (error) {
    check4 = makeErrorCheck("metric_parity", "Metric parity", error);
  }

  // 5. Stuck / timed-out steps
  let check5: DoctorCheckResult;
  try {
    const cycleState = readJson<{ stepHolds?: Record<string, StepHoldEntry> }>(
      join(dataDir, "local-cycle-state.json"),
    );
    const statusJson = readJson<{ stuck?: StatusStuckEntry[] }>(join(dataDir, "status.json"));
    check5 = evaluateStuckSteps({
      stepHolds: cycleState?.stepHolds ?? null,
      statusStuck: statusJson?.stuck ?? null,
    });
  } catch (error) {
    check5 = makeErrorCheck("stuck_steps", "Stuck / timed-out steps", error);
  }

  // 6. Search provider health
  let check6: DoctorCheckResult;
  try {
    const searxng = await checkSearxngHealth(3000);
    const serperConfigured = Boolean(process.env.SERPER_API_KEY?.trim());
    const day = new Date().toISOString().slice(0, 10);
    const ledger = readJson<{ days?: Record<string, number>; months?: Record<string, number> }>(join(dataDir, "searxng-search-budget.json"));
    check6 = evaluateSearchProviders({ searxng, serperConfigured, localBudget: {
      today: ledger?.days?.[day] ?? 0, month: ledger?.months?.[day.slice(0, 7)] ?? 0,
      dayLimit: 300, monthLimit: 9300,
    } });
  } catch (error) {
    check6 = makeErrorCheck("search_provider_health", "Search provider health", error);
  }

  // 7. Reader health
  let check7: DoctorCheckResult;
  try {
    const ch = readJson<{
      at?: string;
      sources?: { active?: number; broken?: number; unreadable?: number };
    }>(join(dataDir, "collection-health.json"));
    check7 = evaluateReaderHealth({
      broken: ch?.sources?.broken ?? null,
      unreadable: ch?.sources?.unreadable ?? null,
      active: ch?.sources?.active ?? null,
      at: ch?.at ?? null,
    });
  } catch (error) {
    check7 = makeErrorCheck("reader_health", "Reader health", error);
  }

  // 8. Cancelled-name leak
  let check8: DoctorCheckResult;
  try {
    const db = createServerSupabase();
    const leaks: CancelledLeakItem[] = [];
    let checkedCount = 0;
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await db
        .from("events")
        .select("id,name,start_date")
        .eq("visibility", "public")
        .eq("status", "scheduled")
        .is("merged_into_id", null)
        .or("event_type.is.null,event_type.neq.ride")
        .gte("start_date", todayIso)
        .order("id")
        .range(offset, offset + 999);
      if (error) throw new Error(error.message);
      for (const row of data ?? []) {
        checkedCount += 1;
        if (isCancelledRaceName(row.name)) {
          leaks.push({ id: row.id, name: row.name, start_date: row.start_date });
        }
      }
      if (!data || data.length < 1000) break;
    }
    check8 = evaluateCancelledLeaks({ leaks, checkedCount });
  } catch (error) {
    check8 = makeErrorCheck("cancelled_name_leak", "Cancelled-name leak", error);
  }

  const report = summarizeDoctorChecks([
    check1,
    check2,
    check3,
    check4,
    check5,
    check6,
    check7,
    check8,
  ]);

  if (options.writeReport !== false) {
    atomicWriteJson(join(dataDir, "doctor-latest.json"), report);
  }

  return report;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  const jsonOutput = process.argv.includes("--json");
  const strict = process.argv.includes("--strict");
  const writeReport = !process.argv.includes("--no-write");
  runPipelineDoctor({ writeReport })
    .then((report) => {
      if (jsonOutput) {
        console.log(JSON.stringify(report, null, 2));
      } else {
        console.log(formatDoctorReport(report));
      }
      if (strict && report.counts.critical > 0) {
        process.exit(1);
      }
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exit(1);
    });
}
