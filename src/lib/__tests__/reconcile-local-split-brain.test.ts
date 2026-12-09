import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { reconcileLocalDuplicates, CHILD_EVENT_TABLES } = require("../../../scripts/reconcile-local-split-brain.cjs");
const { pullNewFromTarget, TABLES } = require("../../../scripts/local-pull-new-from-target.cjs");

type Row = Record<string, unknown>;
type DbState = {
  locations: Row[];
  series: Row[];
  events: Row[];
  event_sources: Row[];
  event_series: Row[];
  event_categories: Row[];
  event_facts: Row[];
  catalog_probes: Row[];
};

const emptyState = (over: Partial<DbState> = {}): DbState => ({
  locations: [],
  series: [],
  events: [],
  event_sources: [],
  event_series: [],
  event_categories: [],
  event_facts: [],
  catalog_probes: [],
  ...over,
});

function parseUuidArray(fragment: string): string[] {
  return Array.from(fragment.matchAll(/'([^']+)'::uuid/g)).map((m) => m[1]!);
}

function makeSplitBrainStore(initial: Record<string, DbState>) {
  const dbs = structuredClone(initial);
  const ops: { db: string; sql: string }[] = [];

  const rowKey = (table: string, row: Row) =>
    table === "event_series" ? `${row.event_id}\x1f${row.series_id}` : String(row.id);

  const psql = (db: string, sql: string): string => {
    ops.push({ db, sql });
    const state = dbs[db];
    if (!state) throw new Error(`Unknown db: ${db}`);

    // Reconciliation metadata queries
    if (sql === "select coalesce(json_agg(json_build_object('id', id, 'slug', slug)), '[]') from public.series") {
      return JSON.stringify(state.series.map((r) => ({ id: r.id, slug: r.slug ?? null })));
    }
    if (sql === "select coalesce(json_agg(json_build_object('id', id, 'slug', slug, 'fingerprint', fingerprint)), '[]') from public.events") {
      return JSON.stringify(
        state.events.map((r) => ({ id: r.id, slug: r.slug ?? null, fingerprint: r.fingerprint ?? null })),
      );
    }

    // Reconciliation atomic transaction
    if (
      sql.startsWith("begin;\nset local session_replication_role = replica;") &&
      sql.trimEnd().endsWith("commit;") &&
      !sql.includes("insert into public.")
    ) {
      expect(db).toBe("work");
      const lines = sql
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => l && l !== "begin;" && l !== "set local session_replication_role = replica;" && l !== "commit;");

      for (const stmt of lines) {
        const pairMatch = /\(values ([\s\S]*?)\)\s+as m\(local_id, remote_id\)/.exec(stmt);

        if (stmt.startsWith("update public.events e set series_id = m.remote_id") && pairMatch) {
          const pairs = Array.from(pairMatch[1]!.matchAll(/\('([^']+)'::uuid, '([^']+)'::uuid\)/g)).map((m) => ({
            localId: m[1]!,
            remoteId: m[2]!,
          }));
          const map = new Map(pairs.map((p) => [p.localId, p.remoteId]));
          for (const ev of state.events) {
            const next = ev.series_id ? map.get(String(ev.series_id)) : undefined;
            if (next) ev.series_id = next;
          }
          continue;
        }

        if (stmt.startsWith("delete from public.event_series es using") && pairMatch) {
          const pairs = Array.from(pairMatch[1]!.matchAll(/\('([^']+)'::uuid, '([^']+)'::uuid\)/g)).map((m) => ({
            localId: m[1]!,
            remoteId: m[2]!,
          }));
          const map = new Map(pairs.map((p) => [p.localId, p.remoteId]));
          const existingPairs = new Set(state.event_series.map((r) => `${r.event_id}\x1f${r.series_id}`));
          state.event_series = state.event_series.filter((r) => {
            const targetSeriesId = map.get(String(r.series_id));
            return !(targetSeriesId && existingPairs.has(`${r.event_id}\x1f${targetSeriesId}`));
          });
          continue;
        }

        if (stmt.startsWith("update public.event_series es set series_id = m.remote_id") && pairMatch) {
          const pairs = Array.from(pairMatch[1]!.matchAll(/\('([^']+)'::uuid, '([^']+)'::uuid\)/g)).map((m) => ({
            localId: m[1]!,
            remoteId: m[2]!,
          }));
          const map = new Map(pairs.map((p) => [p.localId, p.remoteId]));
          for (const row of state.event_series) {
            const next = map.get(String(row.series_id));
            if (next) {
              const dup = state.event_series.some(
                (other) => other !== row && other.event_id === row.event_id && other.series_id === next,
              );
              if (dup) throw new Error('duplicate key value violates unique constraint "event_series_pkey"');
              row.series_id = next;
            }
          }
          continue;
        }

        const delSeriesMatch = /^delete from public\.series where id = any\(array\[(.*)\]\);$/.exec(stmt);
        if (delSeriesMatch) {
          const ids = new Set(parseUuidArray(delSeriesMatch[1]!));
          state.series = state.series.filter((r) => !ids.has(String(r.id)));
          continue;
        }

        const delChildMatch = /^delete from public\.([a-z_]+) where event_id = any\(array\[(.*)\]\);$/.exec(stmt);
        if (delChildMatch) {
          const table = delChildMatch[1]! as keyof DbState;
          const ids = new Set(parseUuidArray(delChildMatch[2]!));
          state[table] = state[table].filter((r) => !ids.has(String(r.event_id)));
          continue;
        }

        const delEventsMatch = /^delete from public\.events where id = any\(array\[(.*)\]\);$/.exec(stmt);
        if (delEventsMatch) {
          const ids = new Set(parseUuidArray(delEventsMatch[1]!));
          state.events = state.events.filter((r) => !ids.has(String(r.id)));
          continue;
        }

        throw new Error(`Unexpected reconciliation statement in mock: ${stmt}`);
      }
      return "";
    }

    // pullNewFromTarget key queries
    if (sql.includes("json_build_array(event_id, series_id)")) {
      return JSON.stringify(state.event_series.map((r) => [r.event_id, r.series_id]));
    }
    const idKeyMatch = /^select coalesce\(json_agg\(id\), '\[\]'\) from public\.([a-z_]+)$/.exec(sql);
    if (idKeyMatch) {
      const table = idKeyMatch[1]! as keyof DbState;
      return JSON.stringify(state[table].map((r) => r.id));
    }

    // Fetch full rows
    const fetchMatch =
      /^select coalesce\(json_agg\(t\), '\[\]'\) from public\.([a-z_]+) t where t\.id = any\(array\[(.*)\]\)$/.exec(sql);
    if (fetchMatch) {
      const table = fetchMatch[1]! as keyof DbState;
      const ids = new Set(parseUuidArray(fetchMatch[2]!));
      return JSON.stringify(state[table].filter((r) => ids.has(String(r.id))));
    }
    const fetchCompositeMatch =
      /^select coalesce\(json_agg\(t\), '\[\]'\) from public\.event_series t join \(select \(x->>0\)::uuid as event_id, \(x->>1\)::uuid as series_id from json_array_elements\('(.*)'::json\) x\) k using \(event_id, series_id\)$/.exec(
        sql,
      );
    if (fetchCompositeMatch) {
      const pairs = JSON.parse(fetchCompositeMatch[1]!.replaceAll("''", "'")) as [string, string][];
      const set = new Set(pairs.map(([e, s]) => `${e}\x1f${s}`));
      return JSON.stringify(state.event_series.filter((r) => set.has(`${r.event_id}\x1f${r.series_id}`)));
    }

    // Columns lookup
    const colMatch = /attrelid = 'public\.([a-z_]+)'::regclass/.exec(sql);
    if (colMatch) {
      const table = colMatch[1]! as keyof DbState;
      const sample = state[table][0] ?? dbs.remote?.[table]?.[0];
      return sample ? Object.keys(sample).join(",") : "";
    }

    // Insert with session_replication_role = replica + on conflict do nothing + unique constraints
    const insertMatch =
      /insert into public\.([a-z_]+) \([^)]+\) select [^)]+ from json_populate_recordset\(null::public\.\1, '([\s\S]*)'::json\) on conflict do nothing returning 1/.exec(
        sql,
      );
    if (insertMatch) {
      expect(sql).toContain("set local session_replication_role = replica;");
      const table = insertMatch[1]! as keyof DbState;
      const rows = JSON.parse(insertMatch[2]!.replaceAll("''", "'")) as Row[];
      const existingKeys = new Set(state[table].map((r) => rowKey(table, r)));
      let count = 0;
      for (const row of rows) {
        const key = rowKey(table, row);
        if (existingKeys.has(key)) continue;
        if (table === "events") {
          if (row.slug && state.events.some((r) => r.slug === row.slug)) continue;
          if (row.fingerprint && state.events.some((r) => r.fingerprint === row.fingerprint)) continue;
        }
        if (table === "series" && row.slug && state.series.some((r) => r.slug === row.slug)) {
          continue;
        }
        if (
          table === "event_sources" &&
          row.watched_url_id &&
          row.external_id &&
          state.event_sources.some((r) => r.watched_url_id === row.watched_url_id && r.external_id === row.external_id)
        ) {
          continue;
        }
        existingKeys.add(key);
        state[table].push(row);
        count++;
      }
      return String(count);
    }

    // Merged & hidden queries
    if (sql.includes("json_build_object('id', id, 'merged_into_id', merged_into_id)")) {
      return JSON.stringify(
        state.events.filter((e) => e.merged_into_id != null).map((e) => ({ id: e.id, merged_into_id: e.merged_into_id })),
      );
    }
    if (sql.endsWith("from public.events where merged_into_id is not null")) {
      return JSON.stringify(state.events.filter((e) => e.merged_into_id != null).map((e) => e.id));
    }
    if (sql.endsWith("from public.events where visibility = 'hidden'")) {
      return JSON.stringify(state.events.filter((e) => e.visibility === "hidden").map((e) => e.id));
    }

    throw new Error(`Unexpected SQL in mock: ${sql}`);
  };

  return { dbs, ops, psql };
}

describe("reconcileLocalDuplicates", () => {
  it("deletes local-only duplicate events matching prod slug or fingerprint and all their child rows", () => {
    const prodSlugEv = "10000000-0000-4000-8000-000000000001";
    const localSlugEv = "20000000-0000-4000-8000-000000000001";
    const prodFpEv = "10000000-0000-4000-8000-000000000002";
    const localFpEv = "20000000-0000-4000-8000-000000000002";
    const localNewEv = "20000000-0000-4000-8000-000000000099";

    const { dbs, ops, psql } = makeSplitBrainStore({
      remote: emptyState({
        events: [
          { id: prodSlugEv, slug: "krakonosuv-cyklomaraton-2027", fingerprint: "2027-06-05:u2g8:krakonos", name: "Krakonoš", visibility: "public" },
          { id: prodFpEv, slug: "rallye-sudety-official-2027", fingerprint: "2027-09-12:u2u3:sudety", name: "Rallye Sudety", visibility: "public" },
        ],
        event_sources: [
          { id: "s-prod-1", event_id: prodSlugEv, watched_url_id: "w-1", external_id: "ext-1" },
          { id: "s-prod-2", event_id: prodFpEv, watched_url_id: "w-2", external_id: "ext-2" },
        ],
        event_categories: [{ id: "c-prod-1", event_id: prodSlugEv, name: "Elite" }],
      }),
      work: emptyState({
        events: [
          // Collides by slug (different fingerprint)
          { id: localSlugEv, slug: "krakonosuv-cyklomaraton-2027", fingerprint: "2027-06-05:nogps:krakonos", name: "Krakonoš", visibility: "public" },
          // Collides by fingerprint (different slug)
          { id: localFpEv, slug: "rallye-sudety-teplice-2027", fingerprint: "2027-09-12:u2u3:sudety", name: "Rallye Sudety", visibility: "public" },
          // Legitimate local-only race with no prod collision (must survive)
          { id: localNewEv, slug: "local-only-race-2027", fingerprint: "2027-07-01:u2f:local", name: "Local Race", visibility: "public" },
        ],
        event_sources: [
          { id: "s-loc-1", event_id: localSlugEv, watched_url_id: "w-1", external_id: "ext-1" },
          { id: "s-loc-2", event_id: localFpEv, watched_url_id: "w-2", external_id: "ext-2" },
          { id: "s-loc-keep", event_id: localNewEv, watched_url_id: "w-9", external_id: "ext-9" },
        ],
        event_series: [{ event_id: localSlugEv, series_id: "ser-any", is_primary: true }],
        event_categories: [
          { id: "c-loc-1", event_id: localSlugEv, name: "Elite" },
          { id: "c-loc-keep", event_id: localNewEv, name: "Hobby" },
        ],
        event_facts: [{ id: "f-loc-1", event_id: localFpEv, field: "start_date" }],
        catalog_probes: [{ event_id: localFpEv, probe: "site_docs", outcome: "silent" }],
      }),
      base: emptyState(),
    });

    const result = pullNewFromTarget("remote", { work: "work", base: "base", psql });

    expect(result.reconciled).toEqual({
      reconciledEvents: 2,
      reconciledSeries: 0,
      deletedEventIds: [localSlugEv, localFpEv],
    });
    expect(result.inserted).toEqual({
      locations: 0,
      series: 0,
      events: 2,
      event_sources: 2,
      event_series: 0,
      event_categories: 1,
    });

    // Authoritative prod events inserted into work; local-only non-colliding race kept
    expect(dbs.work.events.map((e) => e.id).sort()).toEqual([prodSlugEv, prodFpEv, localNewEv].sort());
    expect(dbs.work.event_sources.map((s) => s.id).sort()).toEqual(["s-loc-keep", "s-prod-1", "s-prod-2"]);
    expect(dbs.work.event_categories.map((c) => c.id).sort()).toEqual(["c-loc-keep", "c-prod-1"]);
    expect(dbs.work.event_series).toEqual([]);
    expect(dbs.work.event_facts).toEqual([]);
    expect(dbs.work.catalog_probes).toEqual([]);

    // Reconcile ran inside a single replica transaction before any inserts on work
    const txOps = ops.filter((o) => o.db === "work" && o.sql.includes("delete from public.events"));
    expect(txOps).toHaveLength(1);
    expect(txOps[0]!.sql).toContain("set local session_replication_role = replica;");
    for (const child of CHILD_EVENT_TABLES) {
      expect(txOps[0]!.sql).toContain(`delete from public.${child} where event_id = any(`);
    }
    const firstDeleteIndex = ops.findIndex((o) => o.db === "work" && o.sql.includes("delete from public.events"));
    const firstInsertIndex = ops.findIndex((o) => o.db === "work" && o.sql.includes("insert into public."));
    expect(firstDeleteIndex).toBeGreaterThan(-1);
    expect(firstDeleteIndex).toBeLessThan(firstInsertIndex);

    // Second run is a complete no-op with zero write transactions
    const opsBeforeSecond = ops.length;
    const second = pullNewFromTarget("remote", { work: "work", base: "base", psql });
    expect(second).toEqual({
      reconciled: { reconciledEvents: 0, reconciledSeries: 0, deletedEventIds: [] },
      inserted: Object.fromEntries((TABLES as string[]).map((t: string) => [t, 0])),
      propagated: { merged: 0, hidden: 0 },
    });
    expect(ops.slice(opsBeforeSecond).some((o) => o.sql.startsWith("begin;"))).toBe(false);
  });

  it("NEVER deletes events or series that exist in baseline (base) or remoteDb", () => {
    const baseEvId = "30000000-0000-4000-8000-000000000001";
    const prodDupEvId = "10000000-0000-4000-8000-000000000003";
    const baseSerId = "30000000-0000-4000-8000-000000000010";
    const prodDupSerId = "10000000-0000-4000-8000-000000000010";
    const sharedEvId = "40000000-0000-4000-8000-000000000001";

    const { dbs, ops, psql } = makeSplitBrainStore({
      remote: emptyState({
        series: [{ id: prodDupSerId, slug: "protected-series" }],
        events: [
          { id: prodDupEvId, slug: "protected-race-2027", fingerprint: "2027-05-01:u2:protected" },
          { id: sharedEvId, slug: "already-shared-2027", fingerprint: "2027-05-02:u2:shared" },
        ],
      }),
      work: emptyState({
        series: [{ id: baseSerId, slug: "protected-series" }],
        events: [
          { id: baseEvId, slug: "protected-race-2027", fingerprint: "2027-05-01:u2:protected" },
          { id: sharedEvId, slug: "already-shared-2027", fingerprint: "2027-05-02:u2:shared" },
        ],
        event_sources: [{ id: "src-base", event_id: baseEvId, watched_url_id: "w-1", external_id: "ext-b" }],
      }),
      base: emptyState({
        series: [{ id: baseSerId, slug: "protected-series" }],
        events: [{ id: baseEvId, slug: "protected-race-2027", fingerprint: "2027-05-01:u2:protected" }],
      }),
    });

    const reconciled = reconcileLocalDuplicates("remote", { work: "work", base: "base", psql });

    expect(reconciled).toEqual({
      reconciledEvents: 0,
      reconciledSeries: 0,
      deletedEventIds: [],
    });
    expect(dbs.work.events.map((e) => e.id).sort()).toEqual([baseEvId, sharedEvId].sort());
    expect(dbs.work.series.map((s) => s.id)).toEqual([baseSerId]);
    expect(dbs.work.event_sources).toHaveLength(1);
    expect(ops.some((o) => o.sql.startsWith("begin;"))).toBe(false);
  });

  it("remaps events.series_id and event_series.series_id on series.slug collision before deleting local-only series", () => {
    const prodSerId = "11000000-0000-4000-8000-000000000001";
    const localSerId = "22000000-0000-4000-8000-000000000001";
    const survivingEvId = "33000000-0000-4000-8000-000000000001";
    const evAlreadyLinkedId = "33000000-0000-4000-8000-000000000002";
    const prodEvId = "11000000-0000-4000-8000-000000000099";

    const { dbs, psql } = makeSplitBrainStore({
      remote: emptyState({
        series: [{ id: prodSerId, slug: "cp-mtb", name: "Český pohár MTB" }],
        events: [{ id: prodEvId, slug: "cp-mtb-brno-2027", fingerprint: "2027-06-10:u2f:brno", series_id: prodSerId }],
      }),
      work: emptyState({
        series: [{ id: localSerId, slug: "cp-mtb", name: "Český pohár MTB" }],
        events: [
          { id: survivingEvId, slug: "cp-mtb-praha-2027", fingerprint: "2027-05-10:u2f:praha", series_id: localSerId },
          { id: evAlreadyLinkedId, slug: "cp-mtb-plzen-2027", fingerprint: "2027-05-17:u2f:plzen", series_id: localSerId },
        ],
        event_series: [
          { event_id: survivingEvId, series_id: localSerId, is_primary: true },
          // Both local and remote links exist on evAlreadyLinkedId to ensure PK conflict is avoided
          { event_id: evAlreadyLinkedId, series_id: localSerId, is_primary: false },
          { event_id: evAlreadyLinkedId, series_id: prodSerId, is_primary: true },
        ],
      }),
      base: emptyState(),
    });

    const result = pullNewFromTarget("remote", { work: "work", base: "base", psql });

    expect(result.reconciled).toEqual({
      reconciledEvents: 0,
      reconciledSeries: 1,
      deletedEventIds: [],
    });
    expect(result.inserted.series).toBe(1);
    expect(result.inserted.events).toBe(1);

    expect(dbs.work.series).toEqual([{ id: prodSerId, slug: "cp-mtb", name: "Český pohár MTB" }]);
    expect(dbs.work.events.find((e) => e.id === survivingEvId)?.series_id).toBe(prodSerId);
    expect(dbs.work.events.find((e) => e.id === evAlreadyLinkedId)?.series_id).toBe(prodSerId);
    expect(dbs.work.event_series).toEqual([
      { event_id: survivingEvId, series_id: prodSerId, is_primary: true },
      { event_id: evAlreadyLinkedId, series_id: prodSerId, is_primary: true },
    ]);
  });

  it("ignores null or empty slugs/fingerprints and guards invalid arguments", () => {
    const { dbs, psql } = makeSplitBrainStore({
      remote: emptyState({
        events: [{ id: "10000000-0000-4000-8000-000000000010", slug: "", fingerprint: null }],
      }),
      work: emptyState({
        events: [{ id: "20000000-0000-4000-8000-000000000010", slug: "", fingerprint: null }],
      }),
      base: emptyState(),
    });

    expect(reconcileLocalDuplicates("remote", { work: "work", base: "base", psql })).toEqual({
      reconciledEvents: 0,
      reconciledSeries: 0,
      deletedEventIds: [],
    });
    expect(dbs.work.events).toHaveLength(1);

    expect(() => reconcileLocalDuplicates("", { psql })).toThrow(/remoteDb is required/);
    expect(() => reconcileLocalDuplicates("letsrace", { work: "letsrace", psql })).toThrow(/different databases/);
  });
});
