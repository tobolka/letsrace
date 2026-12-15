import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { clientIp } from "@/lib/security";
import { zipEntries } from "@/lib/catalog/regulation-ages";
import { shouldHideFromMap } from "@/lib/event-visibility";
import { parseWeekdays } from "@/lib/plan-prefs";

function makeZip(entries: { name: string; data: Buffer; declaredSize?: number }[]): Uint8Array {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, "utf8");
    const comp = deflateRawSync(e.data);
    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(e.declaredSize ?? e.data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(local, 30);
    localParts.push(local, comp);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(comp.length, 20);
    central.writeUInt32LE(e.declaredSize ?? e.data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);
    centralParts.push(central);
    offset += local.length + comp.length;
  }
  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...localParts, centralBuf, eocd]));
}

describe("clientIp", () => {
  it("prefers cf-connecting-ip over spoofable x-forwarded-for", () => {
    const req = new Request("https://letsrace.cz/api/feedback", {
      headers: {
        "cf-connecting-ip": "198.51.100.7",
        "x-forwarded-for": "1.2.3.4, 5.6.7.8",
      },
    });
    expect(clientIp(req)).toBe("198.51.100.7");
  });

  it("uses the rightmost x-forwarded-for hop when cf-connecting-ip is absent", () => {
    const req = new Request("https://letsrace.cz/api/feedback", {
      headers: { "x-forwarded-for": "1.2.3.4, 203.0.113.9" },
    });
    expect(clientIp(req)).toBe("203.0.113.9");
  });
});

describe("zipEntries bomb guard", () => {
  it("skips entries whose inflated output exceeds maxEntryBytes even with spoofed header size", () => {
    const bomb = makeZip([
      { name: "bomb.pdf", data: Buffer.alloc(4096, 0x41), declaredSize: 16 },
      { name: "ok.txt", data: Buffer.from("hello") },
    ]);
    const out = zipEntries(bomb, { maxEntryBytes: 512, maxTotalBytes: 1024 });
    expect(out.map((e) => e.name)).toEqual(["ok.txt"]);
  });
});

describe("shouldHideFromMap", () => {
  it("hides admin-only tbc events", () => {
    expect(shouldHideFromMap("Spring Cup 2027", "tbc", "public")).toBe(true);
  });
});

describe("parseWeekdays", () => {
  it("deduplicates and bounds huge duplicate weekday arrays", () => {
    const huge = Array.from({ length: 100_000 }, () => 6);
    expect(parseWeekdays(huge)).toEqual([6]);
    expect(parseWeekdays([1, 2, 2, 3, 7, 9, 0, "5"])).toEqual([1, 2, 3, 7, 5]);
  });
});
