import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  digest,
  escape,
  intersectColumns,
  readCache,
  syncTarget,
} from "../../../scripts/local-target-delta.cjs";
import {
  isAlreadyExistsError,
  listMigrationFiles,
  syncLocalCluster,
  syncMigrations,
} from "../../../scripts/local-schema-sync.cjs";

const tempDirs: string[] = [];

function makeTempCache(content: string): string {
  const dir = mkdtempSync(join(tmpdir(), "local-target-delta-test-"));
  tempDirs.push(dir);
  const file = join(dir, "target-rows-v1.json");
  writeFileSync(file, content, "utf8");
  return file;
}

afterEach(() => {
  while (tempDirs.length) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("local-target-delta helpers", () => {
  describe("escape", () => {
    it("escapes null as PostgreSQL COPY \\N", () => {
      expect(escape(null)).toBe("\\N");
    });

    it("escapes backslashes, tabs, CR, LF, and COPY end-of-data marker \\.", () => {
      expect(escape("plain text")).toBe("plain text");
      expect(escape("a\\b")).toBe("a\\\\b");
      expect(escape("a\tb")).toBe("a\\tb");
      expect(escape("a\rb")).toBe("a\\rb");
      expect(escape("a\nb")).toBe("a\\nb");
      expect(escape("\\.")).toBe("\\\\.");
      expect(escape("line1\r\nline2\t\\.")).toBe("line1\\r\\nline2\\t\\\\.");
    });
  });

  describe("digest", () => {
    it("computes SHA-256 hex digest of UTF-8 payloads", () => {
      const payload = JSON.stringify(["1", "Závod ČSC\n2026"]);
      const expected = createHash("sha256").update(payload).digest("hex");
      expect(digest(payload)).toBe(expected);
      expect(digest(payload)).toHaveLength(64);
    });
  });

  describe("readCache", () => {
    it("returns parsed cache when all requested tables have matching columns and row checksums", () => {
      const rowA = JSON.stringify(["1", "Tour de Brdy"]);
      const rowB = JSON.stringify(["2", null]);
      const cache = {
        events: {
          columns: ["id", "name"],
          rows: {
            [digest(rowA)]: rowA,
            [digest(rowB)]: rowB,
          },
        },
        locations: {
          columns: ["id"],
          rows: {},
        },
      };
      const file = makeTempCache(JSON.stringify(cache));
      expect(readCache(file, ["events", "locations"])).toEqual(cache);
    });

    it("returns empty object when file is missing or contains corrupt JSON", () => {
      const dir = mkdtempSync(join(tmpdir(), "local-target-delta-missing-"));
      tempDirs.push(dir);
      expect(readCache(join(dir, "does-not-exist.json"), ["events"])).toEqual({});

      const corrupt = makeTempCache("{not valid json");
      expect(readCache(corrupt, ["events"])).toEqual({});

      const nonObject = makeTempCache("[]");
      expect(readCache(nonObject, ["events"])).toEqual({});
    });

    it("returns empty object on row checksum mismatch", () => {
      const row = JSON.stringify(["1", "Tour de Brdy"]);
      const wrongHash = "0".repeat(64);
      const file = makeTempCache(
        JSON.stringify({
          events: {
            columns: ["id", "name"],
            rows: { [wrongHash]: row },
          },
        }),
      );
      expect(readCache(file, ["events"])).toEqual({});
    });

    it("returns empty object on column mismatch or missing columns metadata", () => {
      const oneColRow = JSON.stringify(["1"]);
      const fileWrongCount = makeTempCache(
        JSON.stringify({
          events: {
            columns: ["id", "name"],
            rows: { [digest(oneColRow)]: oneColRow },
          },
        }),
      );
      expect(readCache(fileWrongCount, ["events"])).toEqual({});

      const twoColRow = JSON.stringify(["1", "Race"]);
      const fileMissingCols = makeTempCache(
        JSON.stringify({
          events: {
            rows: { [digest(twoColRow)]: twoColRow },
          },
        }),
      );
      expect(readCache(fileMissingCols, ["events"])).toEqual({});

      const objectPayload = JSON.stringify({ id: "1", name: "Race" });
      const fileNonArrayRow = makeTempCache(
        JSON.stringify({
          events: {
            columns: ["id", "name"],
            rows: { [digest(objectPayload)]: objectPayload },
          },
        }),
      );
      expect(readCache(fileNonArrayRow, ["events"])).toEqual({});
    });
  });

  describe("intersectColumns", () => {
    it("preserves source order and indices while reporting missing target columns", () => {
      const result = intersectColumns(
        ["id", "name", "og_image_url", "slug", "icon_url"],
        ["slug", "id", "extra_local_col", "name"],
      );
      expect(result).toEqual({
        columns: ["id", "name", "slug"],
        indices: [0, 1, 3],
        missing: ["og_image_url", "icon_url"],
      });
    });

    it("returns empty intersection when no columns overlap", () => {
      expect(intersectColumns(["og_image_url"], ["id", "name"])).toEqual({
        columns: [],
        indices: [],
        missing: ["og_image_url"],
      });
    });
  });

  describe("syncTarget column intersection safety net", () => {
    it("intersects production columns with local pg_attribute columns, warns, projects COPY rows, and keeps full cache", () => {
      const dir = mkdtempSync(join(tmpdir(), "local-target-delta-sync-"));
      tempDirs.push(dir);
      const cacheFile = join(dir, "target-rows-v1.json");

      const row1 = JSON.stringify(["e1", "Tour de Brdy", "https://cdn.example/og.png", null]);
      const row2 = JSON.stringify(["e2", "Grand Prix\n2026", null, "https://cdn.example/icon.png"]);
      const sourceResponse = [
        JSON.stringify(["columns", "events", ["id", "name", "og_image_url", "icon_url"]]),
        JSON.stringify(["delta", "events", digest(row1), row1]),
        JSON.stringify(["delta", "events", digest(row2), row2]),
        JSON.stringify(["columns", "series", ["id", "slug", "media_checked_at"]]),
      ].join("\n") + "\n";

      const destinationCalls: string[] = [];
      const runPsql = (env: { PGDATABASE?: string }, sql: string) => {
        if (env.PGDATABASE === "prod") return sourceResponse;
        destinationCalls.push(sql);
        if (sql.includes("from pg_class c")) {
          return [
            JSON.stringify(["events", ["id", "name"]]),
            JSON.stringify(["series", ["id", "slug"]]),
          ].join("\n") + "\n";
        }
        return "";
      };

      const warnings: string[] = [];
      const result = syncTarget(
        { PGDATABASE: "prod" },
        { PGDATABASE: "letsrace_auto_1_1" },
        cacheFile,
        ["events", "series"],
        {
          syncSchema: false,
          runPsql,
          warn: (msg: string) => warnings.push(msg),
        },
      );

      expect(result.received).toBe(2);
      expect(result.removed).toBe(0);
      expect(warnings).toHaveLength(2);
      expect(warnings[0]).toContain("public.events");
      expect(warnings[0]).toContain("og_image_url, icon_url");
      expect(warnings[1]).toContain("public.series");
      expect(warnings[1]).toContain("media_checked_at");

      const copySql = destinationCalls[1];
      expect(copySql).toContain('copy public."events" ("id","name") from stdin;');
      expect(copySql).toContain("e1\tTour de Brdy");
      expect(copySql).toContain("e2\tGrand Prix\\n2026");
      expect(copySql).not.toContain("https://cdn.example/og.png");
      expect(copySql).not.toContain("https://cdn.example/icon.png");
      expect(copySql).toContain('copy public."series" ("id","slug") from stdin;');

      // Cache retains the full production columns and payloads so future hash comparisons stay valid.
      const saved = readCache(cacheFile, ["events", "series"]);
      expect(saved.events.columns).toEqual(["id", "name", "og_image_url", "icon_url"]);
      expect(saved.events.rows[digest(row1)]).toBe(row1);
      expect(saved.series.columns).toEqual(["id", "slug", "media_checked_at"]);
    });

    it("throws a clear error if a target table does not exist locally", () => {
      const dir = mkdtempSync(join(tmpdir(), "local-target-delta-missing-table-"));
      tempDirs.push(dir);
      const cacheFile = join(dir, "target-rows-v1.json");
      const sourceResponse = JSON.stringify(["columns", "events", ["id", "name"]]) + "\n";

      expect(() =>
        syncTarget(
          { PGDATABASE: "prod" },
          { PGDATABASE: "letsrace_auto_1_1" },
          cacheFile,
          ["events"],
          {
            syncSchema: false,
            runPsql: (env: { PGDATABASE?: string }) =>
              env.PGDATABASE === "prod" ? sourceResponse : "",
          },
        ),
      ).toThrow("Target table public.events does not exist locally");
    });
  });

  describe("local-schema-sync helpers", () => {
    it("lists and sorts only valid migration SQL filenames, and returns null when dir is missing", () => {
      const dir = mkdtempSync(join(tmpdir(), "local-schema-sync-list-"));
      tempDirs.push(dir);
      writeFileSync(join(dir, "20261203110000_site_media_urls.sql"), "-- media", "utf8");
      writeFileSync(join(dir, "20261105150000_pipeline_sync_batches.sql"), "-- batches", "utf8");
      writeFileSync(join(dir, "20260814_baseline_indexes.sql"), "-- baseline", "utf8");
      writeFileSync(join(dir, "README.md"), "ignore", "utf8");

      expect(listMigrationFiles(dir)).toEqual([
        "20260814_baseline_indexes.sql",
        "20261105150000_pipeline_sync_batches.sql",
        "20261203110000_site_media_urls.sql",
      ]);
      expect(listMigrationFiles(join(dir, "missing"))).toBeNull();
    });

    it("detects PostgreSQL duplicate-object errors reliably", () => {
      expect(
        isAlreadyExistsError({ stderr: 'ERROR:  relation "pipeline_proposals" already exists' }),
      ).toBe(true);
      expect(
        isAlreadyExistsError({
          stderr: 'ERROR:  function "pipeline_close_unsampled_race_checks" already exists with same argument types',
        }),
      ).toBe(true);
      expect(
        isAlreadyExistsError({ stderr: 'ERROR:  column "og_image_url" of relation "events" already exists' }),
      ).toBe(true);
      expect(isAlreadyExistsError({ stderr: "ERROR:  syntax error at or near \"SELECT\"" })).toBe(
        false,
      );
    });

    it("seeds pre-baseline migrations, marks pre-existing objects on bootstrap, and applies pending migrations", () => {
      const dir = mkdtempSync(join(tmpdir(), "local-schema-sync-run-"));
      tempDirs.push(dir);
      writeFileSync(join(dir, "20261104000000_old.sql"), "select 1;", "utf8");
      writeFileSync(
        join(dir, "20261105150000_pipeline_sync_batches.sql"),
        "create table public.pipeline_sync_batches (id int);",
        "utf8",
      );
      writeFileSync(
        join(dir, "20261203110000_site_media_urls.sql"),
        "alter table public.events add column if not exists og_image_url text;",
        "utf8",
      );

      const appliedInDb = new Set<string>();
      const warnings: string[] = [];
      const execPsql = vi.fn((_env: { PGDATABASE?: string }, sql: string) => {
        if (sql.includes("select filename from local_meta.applied_migrations")) {
          return [...appliedInDb].sort().join("\n");
        }
        if (sql.includes("create table public.pipeline_sync_batches")) {
          if (sql.includes("begin;")) {
            throw Object.assign(new Error("psql failed"), {
              stderr: 'ERROR:  relation "pipeline_sync_batches" already exists',
            });
          }
        }
        const inserts = [...sql.matchAll(/\('([^']+\.sql)'\)/g)];
        for (const match of inserts) {
          appliedInDb.add(match[1]);
        }
        return "";
      });

      const first = syncMigrations(
        { PGDATABASE: "letsrace" },
        {
          migrationsDir: dir,
          baselineFloor: "20261105150000_pipeline_sync_batches.sql",
          execPsql,
          warn: (msg: string) => warnings.push(msg),
        },
      );

      expect(first.seeded).toEqual(["20261104000000_old.sql"]);
      expect(first.skippedExisting).toEqual(["20261105150000_pipeline_sync_batches.sql"]);
      expect(first.applied).toEqual(["20261203110000_site_media_urls.sql"]);
      expect(execPsql).toHaveBeenCalledWith(
        { PGDATABASE: "letsrace" },
        expect.stringContaining("create or replace function auth.jwt()"),
      );
      expect(warnings).toHaveLength(1);
      expect(execPsql).toHaveBeenCalledWith(
        { PGDATABASE: "letsrace" },
        "notify pgrst, 'reload schema';",
      );

      // Second pass does nothing because everything is recorded.
      const second = syncMigrations(
        { PGDATABASE: "letsrace" },
        {
          migrationsDir: dir,
          baselineFloor: "20261105150000_pipeline_sync_batches.sql",
          execPsql,
          warn: (msg: string) => warnings.push(msg),
        },
      );
      expect(second.applied).toEqual([]);
      expect(second.seeded).toEqual([]);
      expect(second.skippedExisting).toEqual([]);
    });

    it("handles missing migrations directory gracefully without throwing", () => {
      const warnings: string[] = [];
      const result = syncMigrations(
        { PGDATABASE: "letsrace_auto_1_1" },
        {
          migrationsDir: "/tmp/nonexistent-letsrace-migrations-dir",
          execPsql: vi.fn(),
          warn: (msg: string) => warnings.push(msg),
        },
      );
      expect(result.missingDir).toBe(true);
      expect(result.applied).toEqual([]);
      expect(warnings[0]).toContain("Migrations directory not found");
    });

    it("syncLocalCluster syncs destination and existing sibling databases", () => {
      const dir = mkdtempSync(join(tmpdir(), "local-schema-sync-cluster-"));
      tempDirs.push(dir);
      writeFileSync(
        join(dir, "20261203110000_site_media_urls.sql"),
        "alter table public.events add column if not exists og_image_url text;",
        "utf8",
      );

      const tracked = new Map<string, Set<string>>();
      const execPsql = (env: { PGDATABASE?: string }, sql: string) => {
        const db = env.PGDATABASE || "";
        if (db === "postgres" && sql.includes("from pg_database")) {
          return "letsrace\nletsrace_baseline\n";
        }
        if (!tracked.has(db)) tracked.set(db, new Set());
        if (sql.includes("select filename from local_meta.applied_migrations")) {
          return [...tracked.get(db)!].join("\n");
        }
        for (const match of sql.matchAll(/\('([^']+\.sql)'\)/g)) {
          tracked.get(db)!.add(match[1]);
        }
        return "";
      };

      const results = syncLocalCluster(
        { PGDATABASE: "letsrace_auto_1_2" },
        {
          migrationsDir: dir,
          baselineFloor: "20261105150000_pipeline_sync_batches.sql",
          execPsql,
        },
      );

      expect(results.map((r: { database: string }) => r.database)).toEqual([
        "letsrace_auto_1_2",
        "letsrace_baseline",
        "letsrace",
      ]);
      for (const r of results) {
        expect(r.applied).toEqual(["20261203110000_site_media_urls.sql"]);
      }
    });
  });
});
