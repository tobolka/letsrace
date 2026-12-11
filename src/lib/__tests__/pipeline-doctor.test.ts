import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  evaluateCancelledLeaks,
  evaluateMetricParity,
  evaluateNewRaceSla,
  evaluateReaderHealth,
  evaluateRuntimeFreshness,
  evaluateSearchProviders,
  evaluateSplitBrain,
  evaluateStuckSteps,
  formatDoctorReport,
  summarizeDoctorChecks,
} from "../../../scripts/pipeline-doctor";
import {
  classifyUnreadableSource,
  hasPastYearInUrl,
  summarizeTriage,
} from "../../../scripts/triage-unreadable-sources";

const require = createRequire(import.meta.url);
const { isPaidDetailsEnabled } = require("../../../scripts/local-runner.cjs") as {
  isPaidDetailsEnabled: (opts: {
    root?: string;
    env?: Record<string, string | undefined>;
    ledger?: { days?: Record<string, number>; months?: Record<string, number>; holds?: Record<string, { amount: number; day: string; month: string }> };
    now?: Date;
    dayCapUsd?: number;
    monthCapUsd?: number;
  }) => boolean;
};

describe("pipeline-doctor evaluation helpers", () => {
  it("evaluates runtime sync freshness", () => {
    const sha = "a".repeat(64);
    expect(
      evaluateRuntimeFreshness({
        installedSourceVersion: sha,
        repoRunnerSha256: sha,
        runtimeSrcMtimeMs: 2_000_000,
        repoHeadCommitMs: 1_000_000,
      }).status,
    ).toBe("ok");

    expect(
      evaluateRuntimeFreshness({
        installedSourceVersion: "old",
        repoRunnerSha256: sha,
        runtimeSrcMtimeMs: 2_000_000,
        repoHeadCommitMs: 1_000_000,
      }).status,
    ).toBe("critical");

    expect(
      evaluateRuntimeFreshness({
        installedSourceVersion: sha,
        repoRunnerSha256: sha,
        runtimeSrcMtimeMs: 1_000_000,
        repoHeadCommitMs: 2_000_000,
      }).status,
    ).toBe("critical");

    expect(
      evaluateRuntimeFreshness({
        installedSourceVersion: sha,
        repoRunnerSha256: sha,
        runtimeSrcMtimeMs: 1_000_000,
        installedAtMs: 2_500_000,
        repoHeadCommitMs: 2_000_000,
      }).status,
    ).toBe("ok");

    expect(
      evaluateRuntimeFreshness({
        installedSourceVersion: null,
        repoRunnerSha256: sha,
        runtimeSrcMtimeMs: null,
        repoHeadCommitMs: 2_000_000,
      }).status,
    ).toBe("critical");
  });

  it("evaluates split-brain drift thresholds", () => {
    expect(evaluateSplitBrain({ missingCount: 0, supabaseCount: 1500, localCount: 1500 }).status).toBe("ok");
    expect(evaluateSplitBrain({ missingCount: 20, supabaseCount: 1500, localCount: 1480 }).status).toBe("ok");
    expect(evaluateSplitBrain({ missingCount: 21, supabaseCount: 1500, localCount: 1479 }).status).toBe("warn");
    expect(evaluateSplitBrain({ missingCount: 100, supabaseCount: 1500, localCount: 1400 }).status).toBe("warn");
    expect(evaluateSplitBrain({ missingCount: 101, supabaseCount: 1500, localCount: 1399 }).status).toBe("critical");
  });

  it("evaluates new-race regulations SLA (72h)", () => {
    expect(evaluateNewRaceSla([]).status).toBe("ok");

    const healthy = evaluateNewRaceSla([
      { id: "1", regulations_url: "https://race.cz/propozice.pdf", practical_details: {} },
      { id: "2", regulations_url: null, practical_details: { fees: [{ label: "Elite", amount: 500, currency: "CZK" }] } },
      { id: "3", regulations_url: null, practical_details: {} },
      { id: "4", regulations_url: null, practical_details: null },
      { id: "5", regulations_url: null, practical_details: {} },
    ]);
    expect(healthy.status).toBe("ok");
    expect(healthy.details).toMatchObject({
      total: 5,
      withRegulations: 1,
      withPracticalDetails: 1,
      withEither: 2,
      pctEither: 40,
    });

    const warned = evaluateNewRaceSla([
      { id: "1", regulations_url: "https://race.cz/reg.pdf", practical_details: null },
      { id: "2", regulations_url: null, practical_details: null },
      { id: "3", regulations_url: null, practical_details: null },
      { id: "4", regulations_url: null, practical_details: null },
    ]);
    expect(warned.status).toBe("warn");
    expect(warned.details).toMatchObject({ pctEither: 25 });

    const smallEmpty = evaluateNewRaceSla([
      { id: "1", regulations_url: null, practical_details: null },
      { id: "2", regulations_url: null, practical_details: null },
    ]);
    expect(smallEmpty.status).toBe("warn");

    const critical = evaluateNewRaceSla([
      { id: "1", regulations_url: null, practical_details: null },
      { id: "2", regulations_url: "   ", practical_details: {} },
      { id: "3", regulations_url: null, practical_details: null },
      { id: "4", regulations_url: null, practical_details: null },
      { id: "5", regulations_url: null, practical_details: null },
    ]);
    expect(critical.status).toBe("critical");
    expect(critical.details).toMatchObject({ total: 5, withEither: 0, pctEither: 0 });
  });

  it("evaluates metric parity", () => {
    expect(evaluateMetricParity({ coveragePublicRaces: 1673, livePublicRaces: 1673, season: 2027 }).status).toBe("ok");
    expect(evaluateMetricParity({ coveragePublicRaces: 1673, livePublicRaces: 1698, season: 2027 }).status).toBe("ok");
    expect(evaluateMetricParity({ coveragePublicRaces: 1673, livePublicRaces: 1699, season: 2027 }).status).toBe("warn");
    expect(evaluateMetricParity({ coveragePublicRaces: 1673, livePublicRaces: 1800, season: 2027 }).status).toBe("critical");
    expect(evaluateMetricParity({ coveragePublicRaces: null, livePublicRaces: 1673, season: 2027 }).status).toBe("warn");
  });

  it("evaluates stuck steps while ignoring expected robot_check holds", () => {
    const okResult = evaluateStuckSteps({
      stepHolds: {
        "rad-net.de": {
          steps: ["radNetNew"],
          outcome: "blocked",
          reason: "robot_check",
          failures: 0,
        },
      },
      statusStuck: [
        { step: "radNetNew", outcome: "blocked", reason: "robot_check" },
        { step: "regulations", outcome: "waiting", reason: "ai_budget_day" },
      ],
    });
    expect(okResult.status).toBe("ok");

    const warnResult = evaluateStuckSteps({
      stepHolds: {
        regulations: {
          steps: ["regulations"],
          outcome: "timeout",
          reason: "timeout",
          failures: 1,
        },
      },
      statusStuck: [],
    });
    expect(warnResult.status).toBe("warn");

    const criticalResult = evaluateStuckSteps({
      stepHolds: {},
      statusStuck: [
        { step: "checkDetails", outcome: "failed", reason: "exit_1", failures: 5, stopped: true },
      ],
    });
    expect(criticalResult.status).toBe("critical");
  });

  it("evaluates search provider health", () => {
    expect(
      evaluateSearchProviders({
        searxng: { configured: true, ok: true },
        serperConfigured: true,
      }).status,
    ).toBe("ok");

    expect(
      evaluateSearchProviders({
        searxng: { configured: true, ok: false, error: "ECONNREFUSED" },
        serperConfigured: true,
      }).status,
    ).toBe("warn");

    expect(
      evaluateSearchProviders({
        searxng: { configured: true, ok: false, error: "ECONNREFUSED" },
        serperConfigured: false,
      }).status,
    ).toBe("critical");

    expect(
      evaluateSearchProviders({
        searxng: { configured: false, ok: false },
        serperConfigured: false,
      }).status,
    ).toBe("critical");

    expect(
      evaluateSearchProviders({
        searxng: { configured: false, ok: false },
        serperConfigured: true,
      }).status,
    ).toBe("ok");
  });

  it("evaluates reader health and cancelled-name leaks", () => {
    expect(evaluateReaderHealth({ broken: 0, unreadable: 10, active: 500 }).status).toBe("ok");
    expect(evaluateReaderHealth({ broken: 3, unreadable: 10, active: 500 }).status).toBe("warn");
    expect(evaluateReaderHealth({ broken: 3, unreadable: 223, active: 697 }).status).toBe("critical");
    expect(evaluateReaderHealth({ broken: null, unreadable: null }).status).toBe("warn");

    expect(evaluateCancelledLeaks({ leaks: [], checkedCount: 1200 }).status).toBe("ok");
    expect(
      evaluateCancelledLeaks({
        leaks: [{ id: "abc", name: "Praha MTB – zrušeno", start_date: "2027-05-01" }],
        checkedCount: 1200,
      }).status,
    ).toBe("critical");
  });

  it("summarizes and formats a doctor report", () => {
    const report = summarizeDoctorChecks([
      evaluateSplitBrain({ missingCount: 0, supabaseCount: 100, localCount: 100 }),
      evaluateMetricParity({ coveragePublicRaces: 100, livePublicRaces: 140, season: 2027 }),
    ]);
    expect(report.status).toBe("warn");
    expect(report.counts).toEqual({ ok: 1, warn: 1, critical: 0 });
    expect(formatDoctorReport(report)).toContain("Pipeline Doctor [WARN]");
  });
});

describe("triage-unreadable-sources classification", () => {
  it("detects past-year URLs without matching hex hashes or 2027 URLs", () => {
    expect(hasPastYearInUrl("https://example.com/thermenregion-cup-2026")).toBe(true);
    expect(hasPastYearInUrl("https://example.com/2025/propozice.pdf")).toBe(true);
    expect(hasPastYearInUrl("https://example.com/events/2024")).toBe(true);
    expect(hasPastYearInUrl("https://example.com/events/2027")).toBe(false);
    expect(hasPastYearInUrl("https://example.com/media/83448ff742ef20264026d8a0b3f17db8/race-2027.pdf")).toBe(false);
  });

  it("classifies past_year_url, permanent_http_error, fruitless_empty, and active_broken_needs_repair", () => {
    const pastYear = classifyUnreadableSource({
      id: "1",
      url: "https://race.cz/rocnik-2026",
      kind: "race",
      operationalState: "unreadable",
      lastError: "unsupported_or_empty_source",
      lastFetchedAt: "2026-12-01T10:00:00Z",
      upcoming2027Count: 0,
    });
    expect(pastYear.bucket).toBe("past_year_url");
    expect(pastYear.safeToPause).toBe(true);

    const permanent404 = classifyUnreadableSource({
      id: "2",
      url: "https://race.cz/old-page",
      kind: "race",
      operationalState: "broken",
      lastError: "HTTP 404",
      lastFetchedAt: "2026-12-08T10:00:00Z",
      upcoming2027Count: 0,
      consecutiveFailures: 3,
    });
    expect(permanent404.bucket).toBe("permanent_http_error");
    expect(permanent404.safeToPause).toBe(true);

    const transient404 = classifyUnreadableSource({
      id: "2b",
      url: "https://race.cz/maybe-transient",
      kind: "race",
      operationalState: "broken",
      lastError: "HTTP 404",
      lastFetchedAt: "2026-12-08T10:00:00Z",
      upcoming2027Count: 0,
      consecutiveFailures: 1,
    });
    expect(transient404.bucket).toBe("active_broken_needs_repair");
    expect(transient404.safeToPause).toBe(false);

    const dnsDead = classifyUnreadableSource({
      id: "3",
      url: "https://dead-domain.example/race",
      kind: "outbound",
      operationalState: "broken",
      lastError: "fetch failed (ENOTFOUND dead-domain.example)",
      lastFetchedAt: "2026-12-08T10:00:00Z",
      upcoming2027Count: 0,
      consecutiveFailures: 4,
    });
    expect(dnsDead.bucket).toBe("permanent_http_error");
    expect(dnsDead.safeToPause).toBe(true);

    const fruitless = classifyUnreadableSource({
      id: "4",
      url: "https://club.cz/novinky",
      kind: "race",
      operationalState: "unreadable",
      lastError: "low confidence or empty extract",
      upcoming2027Count: 0,
    });
    expect(fruitless.bucket).toBe("fruitless_empty");
    expect(fruitless.safeToPause).toBe(true);

    const autoLeaf = classifyUnreadableSource({
      id: "4b",
      url: "https://series.cz/pravidla",
      kind: "series",
      parentId: "parent-uuid",
      addedBy: "auto-same-domain",
      operationalState: "unreadable",
      lastError: "unsupported_or_empty_source",
      upcoming2027Count: 0,
    });
    expect(autoLeaf.bucket).toBe("fruitless_empty");
    expect(autoLeaf.safeToPause).toBe(true);

    const hasUpcoming = classifyUnreadableSource({
      id: "5",
      url: "https://race.cz/2026-edition",
      kind: "race",
      operationalState: "unreadable",
      lastError: "unsupported_or_empty_source",
      upcoming2027Count: 2,
    });
    expect(hasUpcoming.bucket).toBe("active_broken_needs_repair");
    expect(hasUpcoming.safeToPause).toBe(false);

    const rootSeries = classifyUnreadableSource({
      id: "6",
      url: "https://www.salzkammergut-trophy.at/",
      kind: "series",
      operationalState: "broken",
      lastError: "no race read from a page that states 7 coming dates",
      upcoming2027Count: 0,
    });
    expect(rootSeries.bucket).toBe("active_broken_needs_repair");
    expect(rootSeries.safeToPause).toBe(false);

    const rootAggregator = classifyUnreadableSource({
      id: "7",
      url: "https://turbo-sport.eu/events",
      kind: "aggregator",
      operationalState: "broken",
      lastError: "HTTP 404",
      consecutiveFailures: 5,
      upcoming2027Count: 0,
    });
    expect(rootAggregator.bucket).toBe("active_broken_needs_repair");
    expect(rootAggregator.safeToPause).toBe(false);

    const summary = summarizeTriage([pastYear, permanent404, fruitless, rootSeries], false);
    expect(summary.counts).toEqual({
      past_year_url: 1,
      permanent_http_error: 1,
      fruitless_empty: 1,
      active_broken_needs_repair: 1,
    });
    expect(summary.safeToPauseCount).toBe(3);
    expect(summary.repairNeeded).toHaveLength(1);
  });
});

describe("local-runner paidDetailsEnabled", () => {
  it("derives paidDetailsEnabled from LETSRACE_PAID_DETAILS or .env.local key + remaining budget", () => {
    const dir = mkdtempSync(join(tmpdir(), "letsrace-runner-env-"));
    try {
      const now = new Date("2026-12-09T12:00:00Z");
      expect(isPaidDetailsEnabled({ root: dir, env: {}, ledger: {}, now })).toBe(false);
      expect(isPaidDetailsEnabled({ root: dir, env: { LETSRACE_PAID_DETAILS: "1" }, ledger: {}, now })).toBe(true);

      writeFileSync(join(dir, ".env.local"), "ANTHROPIC_API_KEY=sk-ant-test\n");
      expect(isPaidDetailsEnabled({ root: dir, env: { LETSRACE_PAID_DETAILS: "0" }, ledger: {}, now })).toBe(false);
      expect(
        isPaidDetailsEnabled({
          root: dir,
          env: {},
          ledger: { days: { "2026-12-09": 0.3 }, months: { "2026-12": 2.1 }, holds: {} },
          now,
        }),
      ).toBe(true);

      expect(
        isPaidDetailsEnabled({
          root: dir,
          env: {},
          ledger: { days: { "2026-12-09": 0.5 }, months: { "2026-12": 2.1 }, holds: {} },
          now,
        }),
      ).toBe(false);

      expect(
        isPaidDetailsEnabled({
          root: dir,
          env: {},
          ledger: { days: { "2026-12-09": 0.1 }, months: { "2026-12": 5.0 }, holds: {} },
          now,
        }),
      ).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
