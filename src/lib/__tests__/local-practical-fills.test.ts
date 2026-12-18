import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const { eventFills, confirmedDetails, valueHash, fillPlan } = createRequire(import.meta.url)("../../../scripts/local-fills.cjs");
const race = { name: "Race", start_date: "2027-05-01" };
const venue = { value: { name: "Park" } }, fees = { value: [{ label: "Elite", amount: 20, currency: "EUR" }] }, schedule = { value: [{ label: "Start", date: "2027-05-01", time: "10:00" }] };

it("adds a missing programme to a race that already has a venue, keeping what the server holds", () => {
  const fill = eventFills({ ...race, practical_details: { venue: { value: { name: "Other" } }, schedule } }, { ...race, practical_details: {} }, { ...race, practical_details: { venue } });
  expect(fill.after.practical_details).toEqual({ venue, schedule });
  expect(fill.before.practical_details).toEqual({ venue });
});
it("does not bring back a part that was in the copy and removed since", () => {
  expect(eventFills({ ...race, practical_details: { fees } }, { ...race, practical_details: { fees } }, { ...race, practical_details: {} })).toBeNull();
});
it("respects a lock on one part and on all of them", () => {
  const work = { ...race, practical_details: { fees, schedule } }, base = { ...race, practical_details: {} };
  expect(eventFills(work, base, { ...race, practical_details: {}, locked_fields: ["practical.fees"] }).after.practical_details).toEqual({ schedule });
  expect(eventFills(work, base, { ...race, practical_details: {}, locked_fields: ["practical_details"] })).toBeNull();
});
it("sends nothing when the edition no longer matches", () => {
  expect(eventFills({ ...race, start_date: "2027-05-02", practical_details: { fees } }, { ...race, practical_details: {} }, { ...race, practical_details: {} })).toBeNull();
});

it("lets out only what the second reader confirmed, for the value it saw", () => {
  const details = { fees, schedule, venue };
  const entry = { fields: { fees: { verdict: "confirmed", value: valueHash(fees.value) }, schedule: { verdict: "wrong_value", value: valueHash(schedule.value) }, venue: { verdict: "confirmed", value: "changed since" } } };
  expect(confirmedDetails(details, entry)).toEqual({ fees });
});
it("lets out nothing a race has no check for, except links to its documents", () => {
  const documents = { value: [{ kind: "regulations", url: "https://a.cz/p.pdf" }] };
  expect(confirmedDetails({ fees, documents }, undefined)).toEqual({ documents });
});

it("needs no second reader for what a federation's fixed page says, while anything else still does", () => {
  const fact = (sourceUrl: string) => ({ value: { name: "Klub" }, sourceUrl });
  const kept = confirmedDetails({ organizer: fact("https://www.rad-net.de/rad-net-portal/a.htm"), venue: fact("https://club.test/propozice.pdf") }, undefined);
  expect(Object.keys(kept)).toEqual(["organizer"]);
});

it("needs no second reader for iprimacup.cz round pages without an AI gate entry", () => {
  const fact = (sourceUrl: string) => ({ value: { name: "Prima CUP" }, sourceUrl });
  const kept = confirmedDetails({ organizer: fact("https://www.iprimacup.cz/27-hk/"), venue: fact("https://club.test/propozice.pdf") }, undefined);
  expect(Object.keys(kept)).toEqual(["organizer"]);
});

it("passes deterministic parser methods without an AI gate entry while keeping LLM facts gated", () => {
  const deterministicMethods = ["jsonld", "rule", "programme", "deterministic", "federciclismo", "radnet", "primacup", "route_links"];
  for (const method of deterministicMethods) {
    const details = {
      venue: { value: { name: "Náměstí" }, sourceUrl: "https://club.test/", method },
      fees: { value: [{ label: "Standard", amount: 500, currency: "CZK" }], sourceUrl: "https://club.test/", method: "llm" },
      schedule: { value: [{ label: "Start", date: "2027-05-01", time: "10:00" }], sourceUrl: "https://club.test/", method: "ai" },
      organizer: { value: { name: "Club" }, sourceUrl: "https://club.test/" },
    };
    expect(Object.keys(confirmedDetails(details, undefined))).toEqual(["venue"]);

    const entry = {
      fields: {
        fees: { verdict: "confirmed", value: valueHash(details.fees.value) },
        schedule: { verdict: "wrong_value", value: valueHash(details.schedule.value) },
        organizer: { verdict: "confirmed", value: valueHash(details.organizer.value) },
      },
    };
    expect(Object.keys(confirmedDetails(details, entry))).toEqual(["venue", "fees", "organizer"]);
  }
});

describe("additive route GPX/map sync", () => {
  const baseRoutes = {
    sourceUrl: "https://club.test/propozice",
    quote: "Trasa 50 km",
    checkedAt: "2027-01-01T00:00:00Z",
    editionYear: 2027,
    status: "current",
    value: [{ name: "50 km", distanceKm: 50, elevationM: 900 }],
  };

  it("fills missing gpxUrl/mapUrl on existing routes and adds new GPX/map routes without overwriting existing links", () => {
    const base = { ...race, practical_details: { routes: baseRoutes } };
    const target = {
      ...race,
      practical_details: {
        routes: {
          ...baseRoutes,
          value: [
            { name: "50 km", distanceKm: 50, elevationM: 900, mapUrl: "https://mapy.cz/s/manual" },
          ],
        },
      },
    };
    const work = {
      ...race,
      practical_details: {
        routes: {
          ...baseRoutes,
          method: "route_links",
          value: [
            { name: "50 km", distanceKm: 50, gpxUrl: "https://club.test/50.gpx", mapUrl: "https://mapy.cz/s/other" },
            { name: "30 km", distanceKm: 30, mapUrl: "https://komoot.com/tour/123" },
            { name: "Text only", distanceKm: 15 },
          ],
        },
      },
    };

    const fill = eventFills(work, base, target);
    expect(fill.after.practical_details.routes.value).toEqual([
      { name: "50 km", distanceKm: 50, elevationM: 900, mapUrl: "https://mapy.cz/s/manual", gpxUrl: "https://club.test/50.gpx" },
      { name: "30 km", distanceKm: 30, mapUrl: "https://komoot.com/tour/123" },
    ]);
  });

  it("does not restore a gpxUrl, mapUrl, or route that was in base and removed from target", () => {
    const base = {
      ...race,
      practical_details: {
        routes: {
          ...baseRoutes,
          value: [
            { name: "50 km", distanceKm: 50, gpxUrl: "https://club.test/deleted.gpx" },
            { name: "Removed map", mapUrl: "https://mapy.cz/s/deleted" },
          ],
        },
      },
    };
    const target = {
      ...race,
      practical_details: {
        routes: {
          ...baseRoutes,
          value: [{ name: "50 km", distanceKm: 50 }],
        },
      },
    };
    const work = {
      ...race,
      practical_details: {
        routes: {
          ...baseRoutes,
          value: [
            { name: "50 km", distanceKm: 50, gpxUrl: "https://club.test/deleted.gpx" },
            { name: "Removed map", mapUrl: "https://mapy.cz/s/deleted" },
          ],
        },
      },
    };

    expect(eventFills(work, base, target)).toBeNull();
  });

  it("respects practical.routes lock and rejects non-regulation route sourceUrl", () => {
    const base = { ...race, practical_details: { routes: baseRoutes } };
    const work = {
      ...race,
      practical_details: {
        routes: {
          ...baseRoutes,
          value: [{ name: "50 km", distanceKm: 50, gpxUrl: "https://club.test/50.gpx" }],
        },
      },
    };

    expect(eventFills(work, base, { ...base, locked_fields: ["practical.routes"] })).toBeNull();
    expect(eventFills({
      ...race,
      practical_details: {
        routes: {
          ...baseRoutes,
          value: [{ name: "50 km", gpxUrl: "https://club.test/50.gpx", sourceUrl: "https://club.test/startovni-listina.pdf" }],
        },
      },
    }, base, base)).toBeNull();
  });
});

describe("explicit age-category upgrades and locks", () => {
  it("never sends ages from another source over ages read from the regulations", () => {
    const server = { ...race, age_categories: ["u15"], age_confidence: "default", audience: "youth", age_method: "regulation_categories", age_read_at: "2026-12-10T00:00:00Z" };
    const copy = { ...race, age_categories: ["elite"], age_confidence: "explicit", audience: "adults", age_method: "watcher_update_v2", age_read_at: "2026-12-12T00:00:00Z" };
    expect(eventFills(copy, server, server)).toBeNull();
    expect(eventFills({ ...copy, age_method: "regulation_ages" }, server, server).after.age_categories).toEqual(["elite"]);
  });

  it("does not bring its older ages back over a later decision on the server", () => {
    const server = { ...race, age_categories: ["u15", "elite"], age_confidence: "default", audience: "mixed" };
    const copy = { ...race, age_categories: ["elite"], age_confidence: "explicit", audience: "adults" };
    expect(eventFills({ ...copy, age_read_at: "2026-12-09T11:00:00Z" }, server, { ...server, age_read_at: "2026-12-14T08:00:00Z" })).toBeNull();
    expect(eventFills(copy, server, { ...server, age_read_at: "2026-12-14T08:00:00Z" })).toBeNull();
    expect(eventFills({ ...copy, age_read_at: "2026-12-15T11:00:00Z" }, server, { ...server, age_read_at: "2026-12-14T08:00:00Z" }).after.age_categories).toEqual(["elite"]);
  });

  it("upgrades non-explicit categories to explicit even when only age_confidence changed", () => {
    const base = { ...race, age_categories: ["u15", "u17"], age_confidence: "default", audience: "youth" };
    const target = { ...base };
    const work = { ...base, age_confidence: "explicit" };
    expect(eventFills(work, base, target)).toEqual({
      after: { age_confidence: "explicit" },
      before: { age_confidence: "default" },
    });
  });

  it("upgrades previous categories and audience when work becomes explicit", () => {
    const base = { ...race, age_categories: ["elite"], age_confidence: "previous", audience: "adults" };
    const target = { ...base };
    const work = { ...race, age_categories: ["u15", "elite"], age_confidence: "explicit", audience: "mixed" };
    expect(eventFills(work, base, target)).toEqual({
      after: { age_categories: ["u15", "elite"], age_confidence: "explicit", audience: "mixed" },
      before: { age_categories: ["elite"], age_confidence: "previous", audience: "adults" },
    });
  });

  it("does not overwrite explicit target or server downgrade from explicit", () => {
    const work = { ...race, age_categories: ["u15"], age_confidence: "explicit", audience: "youth" };
    expect(eventFills(work, { ...race, age_categories: ["elite"], age_confidence: "default" }, { ...race, age_categories: ["elite"], age_confidence: "explicit" })).toBeNull();
    expect(eventFills(work, { ...race, age_categories: ["elite"], age_confidence: "explicit" }, { ...race, age_categories: ["elite"], age_confidence: "default" })).toBeNull();
  });

  it("skips all AGE_FIELDS when any category lock is set on target", () => {
    const work = { ...race, age_categories: ["u15"], age_confidence: "explicit", audience: "youth" };
    for (const lock of ["categories", "event_categories", "age_categories", "age_confidence", "audience"]) {
      expect(eventFills(work, { ...race, age_categories: [] }, { ...race, age_categories: [], locked_fields: [lock] })).toBeNull();
      expect(eventFills(work, { ...race, age_categories: ["elite"], age_confidence: "default" }, { ...race, age_categories: ["elite"], age_confidence: "default", locked_fields: [lock] })).toBeNull();
    }
  });
});

describe("last_seen_at forward sync", () => {
  it("syncs last_seen_at when missing on target or more than 60 minutes newer on work", () => {
    expect(eventFills({ ...race, last_seen_at: "2027-01-02T12:00:00Z" }, race, race)).toEqual({
      after: { last_seen_at: "2027-01-02T12:00:00Z" },
      before: { last_seen_at: null },
    });
    expect(eventFills({ ...race, last_seen_at: "2027-01-02T13:01:00Z" }, race, { ...race, last_seen_at: "2027-01-02T12:00:00Z" })).toEqual({
      after: { last_seen_at: "2027-01-02T13:01:00Z" },
      before: { last_seen_at: "2027-01-02T12:00:00Z" },
    });
  });

  it("skips last_seen_at when within 60 minutes, older, invalid, or locked", () => {
    expect(eventFills({ ...race, last_seen_at: "2027-01-02T13:00:00Z" }, race, { ...race, last_seen_at: "2027-01-02T12:00:00Z" })).toBeNull();
    expect(eventFills({ ...race, last_seen_at: "2027-01-02T11:00:00Z" }, race, { ...race, last_seen_at: "2027-01-02T12:00:00Z" })).toBeNull();
    expect(eventFills({ ...race, last_seen_at: "not-a-date" }, race, race)).toBeNull();
    expect(eventFills({ ...race, last_seen_at: "2027-01-02T14:00:00Z" }, race, { ...race, last_seen_at: "2027-01-02T12:00:00Z", locked_fields: ["last_seen_at"] })).toBeNull();
  });
});

describe("fillPlan", () => {
  it("keeps last_seen_at-only rows out of maxRaces, caps them at maxSeen, and includes age_categories facts on confidence-only upgrades", () => {
    const dir = mkdtempSync(join(tmpdir(), "local-fills-"));
    try {
      const idAge = "11111111-1111-1111-1111-111111111111";
      const idContent = "22222222-2222-2222-2222-222222222222";
      const idSeen1 = "33333333-3333-3333-3333-333333333333";
      const idSeen2 = "44444444-4444-4444-4444-444444444444";
      const idSeen3 = "55555555-5555-5555-5555-555555555555";
      const ageFactNew = { id: "f-new", event_id: idAge, field: "age_categories", status: "active", value: ["u15"] };
      const ageFactOld = { id: "f-old", event_id: idAge, field: "age_categories", status: "active", value: ["u15"] };

      const baseRows = [
        { id: idAge, name: "Age Race", start_date: "2027-05-01", merged_into_id: null, practical_details: {}, age_categories: ["u15"], age_confidence: "default", audience: "youth", last_seen_at: "2027-01-01T00:00:00Z" },
        { id: idContent, name: "Content Race", start_date: "2027-05-02", merged_into_id: null, practical_details: {}, website_url: null, last_seen_at: "2027-01-01T00:00:00Z" },
        { id: idSeen1, name: "Seen 1", start_date: "2027-05-03", merged_into_id: null, practical_details: {}, last_seen_at: "2027-01-01T00:00:00Z" },
        { id: idSeen2, name: "Seen 2", start_date: "2027-05-04", merged_into_id: null, practical_details: {}, last_seen_at: "2027-01-01T00:00:00Z" },
        { id: idSeen3, name: "Seen 3", start_date: "2027-05-05", merged_into_id: null, practical_details: {}, last_seen_at: "2027-01-01T00:00:00Z" },
      ];
      const workRows = [
        { ...baseRows[0], age_confidence: "explicit" },
        { ...baseRows[1], website_url: "https://content.test/race", last_seen_at: "2027-01-01T03:00:00Z" },
        { ...baseRows[2], last_seen_at: "2027-01-01T03:00:00Z" },
        { ...baseRows[3], last_seen_at: "2027-01-01T03:00:00Z" },
        { ...baseRows[4], last_seen_at: "2027-01-01T03:00:00Z" },
      ];
      const dbData: Record<string, Record<string, unknown>[]> = { work: workRows, base: baseRows, target: baseRows };
      let selectSql = "";
      const query = (db: string, sql: string) => {
        if (sql.includes("from (select ") && sql.includes("from public.events")) {
          selectSql = sql;
          return JSON.stringify(dbData[db]);
        }
        if (sql.includes("public.event_overrides")) return "[]";
        if (sql.includes("max(created_at)")) return "[]";
        if (sql.includes("public.event_facts") && db === "base") return JSON.stringify([ageFactOld.id]);
        if (sql.includes("public.event_facts") && db === "work") return JSON.stringify([ageFactOld, ageFactNew]);
        if (sql.includes("public.event_categories")) return "[]";
        if (sql.includes("public.locations")) return "[]";
        if (sql.includes("public.series")) return "[]";
        throw new Error(`Unexpected SQL for ${db}: ${sql}`);
      };

      const summary = fillPlan(dir, { work: "work", base: "base", target: "target", maxRaces: 1, maxSeen: 2, query });
      expect(selectSql).toContain(",last_seen_at,");
      expect(summary).toMatchObject({ races: 1, seenRaces: 2, places: 0, waiting: 1, rows: 4 });
      const lines = readFileSync(summary.file, "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line));
      expect(lines.filter(l => l.tab === "public.events")).toHaveLength(3);
      expect(lines.find(l => l.pk.id === idAge)?.after).toEqual({ age_confidence: "explicit" });
      expect(lines.find(l => l.tab === "public.event_facts")?.pk.id).toBe(ageFactNew.id);
      const planJson = JSON.parse(readFileSync(join(dir, "plan.json"), "utf8"));
      expect(planJson).toMatchObject({ races: 1, seenRaces: 2, waiting: 1, rows: 4 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

it("holds false source documents and their facts without blocking other evidence", () => {
  const url = "https://www.czechcyclingfederation.com/wp-content/uploads/2021/03/CSC-manual-znacky.pdf";
  const documents = { value: [{ kind: "regulations", url }] };
  const work = { ...race, practical_details: { documents, fees: { ...fees, sourceUrl: url }, schedule } };
  expect(eventFills(work, race, race).after.practical_details).toEqual({ schedule });
});
