import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { pullNewFromTarget, TABLES } = require("../../../scripts/local-pull-new-from-target.cjs");

type Row = Record<string, unknown>;
type DbState = Record<string, Row[]>;

function makeStore(initial: Record<string, DbState>) {
  const dbs = structuredClone(initial);
  const ops: { db: string; sql: string }[] = [];

  const rowKey = (table: string, row: Row) =>
    table === "event_series" ? `${row.event_id}\x1f${row.series_id}` : String(row.id);

  const psql = (db: string, sql: string): string => {
    ops.push({ db, sql });
    const state = dbs[db];
    if (!state) throw new Error(`Unknown db: ${db}`);

    // Reconcile queries (series id/slug and events id/slug/fingerprint)
    if (sql.includes("json_build_object('id', id, 'slug', slug)") && sql.includes("from public.series")) {
      return JSON.stringify(state.series.map((r) => ({ id: r.id, slug: r.slug ?? null })));
    }
    if (sql.includes("json_build_object('id', id, 'slug', slug, 'fingerprint', fingerprint)") && sql.includes("from public.events")) {
      return JSON.stringify(state.events.map((r) => ({ id: r.id, slug: r.slug ?? null, fingerprint: r.fingerprint ?? null })));
    }
    if (sql.includes("delete from public.events where id = any")) {
      const delIds = new Set(Array.from(sql.matchAll(/'([^']+)'::uuid/g)).map((m) => m[1]!));
      state.events = state.events.filter((e) => !delIds.has(String(e.id)));
      return "";
    }

    // Key queries
    if (sql.includes("json_build_array(event_id, series_id)")) {
      return JSON.stringify(state.event_series.map((r) => [r.event_id, r.series_id]));
    }
    const idKeyMatch = /^select coalesce\(json_agg\(id\), '\[\]'\) from public\.([a-z_]+)$/.exec(sql);
    if (idKeyMatch) {
      return JSON.stringify(state[idKeyMatch[1]!]!.map((r) => r.id));
    }

    // Fetch full rows
    const fetchMatch = /^select coalesce\(json_agg\(t\), '\[\]'\) from public\.([a-z_]+) t where t\.id = any\(array\[(.*)\]\)$/.exec(sql);
    if (fetchMatch) {
      const table = fetchMatch[1]!;
      const ids = new Set(Array.from(fetchMatch[2]!.matchAll(/'([^']+)'::uuid/g)).map((m) => m[1]!));
      return JSON.stringify(state[table]!.filter((r) => ids.has(String(r.id))));
    }
    const fetchCompositeMatch = /^select coalesce\(json_agg\(t\), '\[\]'\) from public\.event_series t join \(select \(x->>0\)::uuid as event_id, \(x->>1\)::uuid as series_id from json_array_elements\('(.*)'::json\) x\) k using \(event_id, series_id\)$/.exec(sql);
    if (fetchCompositeMatch) {
      const pairs = JSON.parse(fetchCompositeMatch[1]!.replaceAll("''", "'")) as [string, string][];
      const set = new Set(pairs.map(([e, s]) => `${e}\x1f${s}`));
      return JSON.stringify(state.event_series.filter((r) => set.has(`${r.event_id}\x1f${r.series_id}`)));
    }

    // Columns lookup
    const colMatch = /attrelid = 'public\.([a-z_]+)'::regclass/.exec(sql);
    if (colMatch) {
      const sample = state[colMatch[1]!]![0] ?? dbs.remote?.[colMatch[1]!]?.[0];
      if (!sample) return "";
      return Object.keys(sample).join(",");
    }

    // Insert with session_replication_role = replica + on conflict do nothing
    const insertMatch = /insert into public\.([a-z_]+) \([^)]+\) select [^)]+ from json_populate_recordset\(null::public\.\1, '([\s\S]*)'::json\) on conflict do nothing returning 1/.exec(sql);
    if (insertMatch) {
      expect(sql).toContain("set local session_replication_role = replica;");
      const table = insertMatch[1]!;
      const rows = JSON.parse(insertMatch[2]!.replaceAll("''", "'")) as Row[];
      const existing = new Set(state[table]!.map((r) => rowKey(table, r)));
      let count = 0;
      for (const row of rows) {
        const key = rowKey(table, row);
        if (existing.has(key)) continue;
        // Simulate slug uniqueness on events/series
        if ((table === "events" || table === "series") && row.slug && state[table]!.some((r) => r.slug === row.slug)) {
          continue;
        }
        existing.add(key);
        state[table]!.push(row);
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

    // Propagate merged_into_id
    const mergeUpd = /from json_array_elements\('([\s\S]*)'::json\) x\),[\s\S]*set merged_into_id = v\.merged_into_id/.exec(sql);
    if (mergeUpd) {
      expect(sql).toContain("set local session_replication_role = replica;");
      const pairs = JSON.parse(mergeUpd[1]!.replaceAll("''", "'")) as { id: string; merged_into_id: string }[];
      const allIds = new Set(state.events.map((e) => String(e.id)));
      let count = 0;
      for (const p of pairs) {
        if (!allIds.has(p.merged_into_id)) continue;
        const row = state.events.find((e) => e.id === p.id && e.merged_into_id == null);
        if (row) {
          row.merged_into_id = p.merged_into_id;
          count++;
        }
      }
      return String(count);
    }

    // Propagate visibility = 'hidden'
    const hideUpd = /set visibility = 'hidden' where e\.id in \(select \(x#>>'\{\}'\)::uuid from json_array_elements\('([\s\S]*)'::json\) x\)/.exec(sql);
    if (hideUpd) {
      expect(sql).toContain("set local session_replication_role = replica;");
      const ids = new Set(JSON.parse(hideUpd[1]!.replaceAll("''", "'")) as string[]);
      let count = 0;
      for (const row of state.events) {
        if (ids.has(String(row.id)) && row.visibility !== "hidden") {
          row.visibility = "hidden";
          count++;
        }
      }
      return String(count);
    }

    throw new Error(`Unexpected SQL in mock: ${sql}`);
  };

  return { dbs, ops, psql };
}

describe("pullNewFromTarget", () => {
  it("pulls missing rows in dependency order into work and base and propagates merges/hides", () => {
    const loc1 = { id: "loc-1", name: "Praha" };
    const loc2 = { id: "loc-2", name: "Brno" };
    const ser1 = { id: "ser-1", slug: "cup-1", name: "Cup 1" };
    const evKeep = { id: "ev-keep", slug: "keep-2027", name: "Keep Race", visibility: "public", merged_into_id: null };
    const evMerged = { id: "ev-merged", slug: "dup-2027", name: "Dup Race", visibility: "public", merged_into_id: null };
    const evAlreadyMergedLocal = { id: "ev-local-merge", slug: "local-m", name: "Local Merge", visibility: "public", merged_into_id: "ev-keep" };
    const evHidden = { id: "ev-hidden", slug: "hide-2027", name: "Hide Race", visibility: "public", merged_into_id: null };
    const evNew = { id: "ev-new", slug: "new-2027", name: "Prod Only Race", location_id: "loc-2", series_id: "ser-1", visibility: "public", merged_into_id: null };
    const srcNew = { id: "src-new", event_id: "ev-new", watched_url_id: "w-prod", external_id: "x-1" };
    const esNew = { event_id: "ev-new", series_id: "ser-1", is_primary: true };
    const catNew = { id: "cat-new", event_id: "ev-new", name: "Elite" };

    const { dbs, ops, psql } = makeStore({
      remote: {
        locations: [loc1, loc2],
        series: [ser1],
        events: [
          evKeep,
          { ...evMerged, merged_into_id: "ev-keep" },
          { ...evAlreadyMergedLocal, merged_into_id: "ev-new" },
          { ...evHidden, visibility: "hidden" },
          evNew,
        ],
        event_sources: [srcNew],
        event_series: [esNew],
        event_categories: [catNew],
      },
      work: {
        locations: [loc1],
        series: [],
        events: [evKeep, evMerged, evAlreadyMergedLocal, evHidden],
        event_sources: [],
        event_series: [],
        event_categories: [],
      },
      base: {
        locations: [loc1],
        series: [],
        events: [evKeep, evMerged, { ...evAlreadyMergedLocal, merged_into_id: null }, evHidden],
        event_sources: [],
        event_series: [],
        event_categories: [],
      },
    });

    const result = pullNewFromTarget("remote", { work: "work", base: "base", psql });

    expect(result).toEqual({
      inserted: {
        locations: 1,
        series: 1,
        events: 1,
        event_sources: 1,
        event_series: 1,
        event_categories: 1,
      },
      propagated: {
        merged: 1,
        hidden: 1,
      },
      reconciled: {
        reconciledEvents: 0,
        reconciledSeries: 0,
        deletedEventIds: [],
      },
    });

    // All 6 tables exist in work and base now
    for (const table of TABLES) {
      expect(dbs.work[table]).toHaveLength(dbs.remote[table]!.length);
      expect(dbs.base[table]).toHaveLength(dbs.remote[table]!.length);
    }

    // Merged and hidden propagated to work and base, without overwriting local merge
    expect(dbs.work.events.find((e) => e.id === "ev-merged")?.merged_into_id).toBe("ev-keep");
    expect(dbs.base.events.find((e) => e.id === "ev-merged")?.merged_into_id).toBe("ev-keep");
    expect(dbs.work.events.find((e) => e.id === "ev-local-merge")?.merged_into_id).toBe("ev-keep");
    expect(dbs.base.events.find((e) => e.id === "ev-local-merge")?.merged_into_id).toBeNull();
    expect(dbs.work.events.find((e) => e.id === "ev-hidden")?.visibility).toBe("hidden");
    expect(dbs.base.events.find((e) => e.id === "ev-hidden")?.visibility).toBe("hidden");

    // Inserts happened in dependency order
    const insertOrder = ops
      .filter((o) => o.db === "work" && o.sql.includes("insert into public."))
      .map((o) => /insert into public\.([a-z_]+)/.exec(o.sql)![1]);
    expect(insertOrder).toEqual(TABLES);

    // Second run is a complete no-op
    const second = pullNewFromTarget("remote", { work: "work", base: "base", psql });
    expect(second).toEqual({
      inserted: { locations: 0, series: 0, events: 0, event_sources: 0, event_series: 0, event_categories: 0 },
      propagated: { merged: 0, hidden: 0 },
      reconciled: { reconciledEvents: 0, reconciledSeries: 0, deletedEventIds: [] },
    });
  });

  it("handles baseline-protected slug conflicts gracefully via ON CONFLICT DO NOTHING without failing", () => {
    const { dbs, psql } = makeStore({
      remote: {
        locations: [],
        series: [],
        events: [{ id: "ev-remote", slug: "same-slug-2027", name: "Race", visibility: "public", merged_into_id: null }],
        event_sources: [],
        event_series: [],
        event_categories: [],
      },
      work: {
        locations: [],
        series: [],
        events: [{ id: "ev-local", slug: "same-slug-2027", name: "Race", visibility: "public", merged_into_id: null }],
        event_sources: [],
        event_series: [],
        event_categories: [],
      },
      base: {
        locations: [],
        series: [],
        events: [{ id: "ev-local", slug: "same-slug-2027", name: "Race", visibility: "public", merged_into_id: null }],
        event_sources: [],
        event_series: [],
        event_categories: [],
      },
    });

    const result = pullNewFromTarget("remote", { work: "work", base: "base", psql });
    expect(result.inserted.events).toBe(0);
    expect(dbs.work.events).toHaveLength(1);
    expect(dbs.base.events).toHaveLength(1);
  });
});
