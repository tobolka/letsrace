import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import {
  summarizeLiveDelivered,
  type LiveDeliveredRow,
} from "../../../scripts/update-live-delivered";

const require = createRequire(import.meta.url);
const {
  freshLiveDelivered,
  mergeLiveDelivered,
  compactDoctor,
} = require("../../../scripts/local-runner.cjs") as {
  freshLiveDelivered: (raw: unknown, now?: number) => Record<string, unknown> | null;
  mergeLiveDelivered: (
    recent: Record<string, unknown>,
    raw: unknown,
    now?: number,
  ) => { recent: Record<string, unknown>; liveDelivered: Record<string, unknown> | null };
  compactDoctor: (raw: unknown) => {
    at: string;
    status: string;
    ok: number;
    warn: number;
    critical: number;
    headline: string;
  } | null;
};

describe("summarizeLiveDelivered", () => {
  const nowMs = Date.parse("2026-12-10T12:00:00.000Z");

  const makeRow = (overrides: Partial<LiveDeliveredRow> = {}): LiveDeliveredRow => ({
    id: "r1",
    visibility: "public",
    merged_into_id: null,
    event_type: "race",
    status: "scheduled",
    start_date: "2026-12-20",
    created_at: "2026-12-01T10:00:00.000Z",
    updated_at: "2026-12-01T10:00:00.000Z",
    regulations_url: null,
    practical_details: {},
    ...overrides,
  });

  it("excludes rides, cancelled, hidden, merged, and past races", () => {
    const rows: LiveDeliveredRow[] = [
      makeRow({ id: "ride", event_type: "ride", created_at: "2026-12-10T10:00:00.000Z" }),
      makeRow({ id: "cancelled", status: "cancelled", created_at: "2026-12-10T10:00:00.000Z" }),
      makeRow({ id: "hidden-status", status: "hidden", created_at: "2026-12-10T10:00:00.000Z" }),
      makeRow({ id: "hidden-vis", visibility: "hidden", created_at: "2026-12-10T10:00:00.000Z" }),
      makeRow({ id: "merged", merged_into_id: "other-id", created_at: "2026-12-10T10:00:00.000Z" }),
      makeRow({ id: "past", start_date: "2026-12-09", created_at: "2026-12-10T10:00:00.000Z" }),
      makeRow({
        id: "today-ok",
        event_type: null,
        start_date: "2026-12-10",
        created_at: "2026-12-10T06:00:00.000Z",
      }),
    ];

    const summary = summarizeLiveDelivered(rows, nowMs);
    expect(summary).toEqual({
      at: "2026-12-10T12:00:00.000Z",
      added24h: 1,
      updated24h: 0,
      withRegulations24h: 0,
      totalUpcoming: 1,
    });
  });

  it("separates added24h vs updated24h and counts withRegulations24h accurately", () => {
    const rows: LiveDeliveredRow[] = [
      // Added within 24h with regulations_url
      makeRow({
        id: "add-reg",
        created_at: "2026-12-10T01:00:00.000Z",
        updated_at: "2026-12-10T02:00:00.000Z",
        regulations_url: "https://example.com/propozice.pdf",
      }),
      // Added within 24h with populated practical_details only
      makeRow({
        id: "add-details",
        created_at: "2026-12-09T12:00:00.000Z", // exactly 24h boundary (inclusive)
        updated_at: "2026-12-09T12:00:00.000Z",
        practical_details: { venue: { value: { locality: "Brno" } } },
      }),
      // Added within 24h without regulations (blank URL + null/empty practical_details)
      makeRow({
        id: "add-bare",
        created_at: "2026-12-10T11:00:00.000Z",
        updated_at: "2026-12-10T11:30:00.000Z",
        regulations_url: "   ",
        practical_details: { venue: null },
      }),
      // Created >24h ago, updated within 24h -> updated24h (not added24h, not withRegulations24h)
      makeRow({
        id: "upd-only",
        created_at: "2026-12-09T11:59:59.000Z",
        updated_at: "2026-12-10T08:00:00.000Z",
        regulations_url: "https://example.com/propozice-2.pdf",
      }),
      // Older untouched upcoming race -> only in totalUpcoming
      makeRow({
        id: "older",
        created_at: "2026-11-15T10:00:00.000Z",
        updated_at: "2026-11-20T10:00:00.000Z",
      }),
    ];

    const summary = summarizeLiveDelivered(rows, nowMs);
    expect(summary).toEqual({
      at: "2026-12-10T12:00:00.000Z",
      added24h: 3,
      updated24h: 1,
      withRegulations24h: 2,
      totalUpcoming: 5,
    });
  });
});

describe("local-runner liveDelivered and doctor helpers", () => {
  const now = Date.parse("2026-12-10T12:00:00.000Z");

  it("overrides recent.created and recent.updated when live-delivered is fresh (< 2h)", () => {
    const baseRecent = { runs: 4, reads: 20, created: 1, updated: 0, failed: 0, deferred: 0, unreadable: 0, problems: [] };
    const fresh = {
      at: "2026-12-10T10:30:00.000Z",
      added24h: 14,
      updated24h: 9,
      withRegulations24h: 10,
      totalUpcoming: 420,
    };

    const merged = mergeLiveDelivered(baseRecent, fresh, now);
    expect(merged.liveDelivered).toEqual(fresh);
    expect(merged.recent.created).toBe(14);
    expect(merged.recent.updated).toBe(9);
    expect(merged.recent.reads).toBe(20);
  });

  it("ignores stale (>= 2h) or missing live-delivered.json", () => {
    const baseRecent = { runs: 2, reads: 10, created: 3, updated: 2, failed: 0, deferred: 0, unreadable: 0, problems: [] };
    const stale = {
      at: "2026-12-10T10:00:00.000Z", // exactly 2h old
      added24h: 99,
      updated24h: 88,
      withRegulations24h: 50,
      totalUpcoming: 500,
    };

    expect(freshLiveDelivered(stale, now)).toBeNull();
    const merged = mergeLiveDelivered(baseRecent, stale, now);
    expect(merged.liveDelivered).toBeNull();
    expect(merged.recent).toEqual(baseRecent);
  });

  it("compacts doctor-latest.json with critical priority over warn, or Vše v pořádku", () => {
    expect(compactDoctor(null)).toBeNull();

    expect(
      compactDoctor({
        at: "2026-12-10T11:55:00.000Z",
        status: "ok",
        counts: { ok: 8, warn: 0, critical: 0 },
        checks: [{ id: "c1", status: "ok", summary: "All good" }],
      }),
    ).toEqual({
      at: "2026-12-10T11:55:00.000Z",
      status: "ok",
      ok: 8,
      warn: 0,
      critical: 0,
      headline: "Vše v pořádku",
    });

    expect(
      compactDoctor({
        at: "2026-12-10T11:55:00.000Z",
        status: "critical",
        counts: { ok: 6, warn: 1, critical: 1 },
        checks: [
          { id: "c1", status: "warn", summary: "Warn first in array" },
          { id: "c2", status: "critical", summary: "Critical issue summary" },
        ],
      }),
    ).toEqual({
      at: "2026-12-10T11:55:00.000Z",
      status: "critical",
      ok: 6,
      warn: 1,
      critical: 1,
      headline: "Critical issue summary",
    });
  });
});
