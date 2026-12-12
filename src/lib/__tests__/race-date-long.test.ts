import { describe, expect, it } from "vitest";
import { formatRaceDateLong } from "@/lib/i18n/dates";

describe("formatRaceDateLong", () => {
  it("gives the year once, at the end of a range", () => {
    expect(formatRaceDateLong("2026-12-12", "2026-12-13", "en")).toBe("Sat 12 – 13 December 2026");
    expect(formatRaceDateLong("2026-05-30", "2026-06-01", "cs")).toBe("sob 30. května – 1. června 2026");
  });

  it("keeps both years when a race crosses New Year", () => {
    expect(formatRaceDateLong("2026-12-30", "2027-01-02", "en")).toBe("Wed 30 December 2026 – 2 January 2027");
  });

  it("formats a one-day race in full", () => {
    expect(formatRaceDateLong("2026-05-30", null, "en")).toBe("Sat 30 May 2026");
  });
});
