import { expect, it } from "vitest";
import { candidateAssertion, saveDiscoveryBatch } from "../discovery/review";
import { mismatchedListing } from "../discovery/sync";
import { evaluateSearchProviders } from "../../../scripts/pipeline-doctor";
import type { ParsedEvent } from "../domain";

it("keeps a detail bound to its own Radsport listing", () => {
  const url = "https://radsport-events.de/events/28078";
  expect(mismatchedListing(url, "radsport-26986-2027-07-10")).toBe(true);
  expect(mismatchedListing(url, "radsport-28078-2027-04-25")).toBe(false);
  expect(mismatchedListing("https://radsport-events.de/", "radsport-26986-2027-07-10")).toBe(false);
});

it("retains decisions and skips exact repeats even across pages", async () => {
  function row(id: string, name = "Test Race") {
    return candidateAssertion({ name, externalId: id, startDate: "2027-05-10" } as ParsedEvent,
      { sourceUrl: "https://example.org/race", documentHash: "ab", reason: "test" });
  }
  const rejected = row("reviewed");
  const waiting = row("wait");
  const earlier = [
    ...Array(200).fill(row("same")),
    { ...rejected, evidence_hash: "old", status: "rejected", decision: { reviewedAt: "2026-12-10" } },
    { ...waiting, evidence_hash: "old", status: "waiting" }
  ];
  const saved: unknown[] = [];
  const query = {
    select: () => query, in: () => query, order: () => query,
    range: (start: number, end: number) => ({ data: earlier.slice(start,end+1) }),
    upsert: (rows: unknown[]) => { saved.push(...rows); return {}; }
  };
  const changed = row("reviewed","New facts");
  const count = await saveDiscoveryBatch({ from: () => query } as never, [row("same"), rejected, waiting, changed, changed]);
  expect(count).toBe(1);
  expect(saved).toEqual([changed]);
});

it("reports exhausted search allowance even with a reachable engine", () => {
  expect(evaluateSearchProviders({ searxng: { configured: true, ok: true }, serperConfigured: true,
    localBudget: { today: 300, month: 1000, dayLimit: 300, monthLimit: 9300 } }).status).toBe("warn");
});

it("does not turn a series points table into a guide for one race", async () => {
  const { isNonRegulationDocument } = await import("../catalog/non-regulations");
  expect(isNonRegulationDocument("https://www.roadcycling.cz/shared/clanky/42697/Z%C3%A1vody_bodov%C3%A1n%C3%AD.pdf")).toBe(true);
});
