import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { digest, escape, readCache } from "../../../scripts/local-target-delta.cjs";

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
});
