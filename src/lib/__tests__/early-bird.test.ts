import { describe, expect, it } from "vitest";
import { extractEarlyBirdOffer, formatFeeAmount, parseFeeDeadline } from "@/lib/early-bird";

describe("early-bird fee parser", () => {
  it("parses explicit validUntil and localized label deadlines", () => {
    expect(parseFeeDeadline({ validUntil: "2026-12-31", label: "Early" }, "2027-05-30")).toBe("2026-12-31");
    expect(parseFeeDeadline({ label: "Do 31. prosince 2026: 1290 Kč (krátká trať)" }, "2027-06-12")).toBe("2026-12-31");
    expect(parseFeeDeadline({ label: "Trasa A (Do 15. 3.)" }, "2027-04-10")).toBe("2027-03-15");
    expect(parseFeeDeadline({ label: "Trasa A (16. 3.–2. 4.)" }, "2027-04-10")).toBe("2027-04-02");
    expect(parseFeeDeadline({ label: "Frühbucher bis 31.01.2027" }, "2027-04-04")).toBe("2027-01-31");
    expect(parseFeeDeadline({ label: "Trasa A (Od 9. 4. / na místě)" }, "2027-04-10")).toBeNull();
  });

  it("extracts active early-bird offer with next wave price and savings", () => {
    const offer = extractEarlyBirdOffer(
      [
        { label: "Do 31. prosince 2026: 1290 Kč (krátká trať)", amount: 1290, currency: "CZK" },
        { label: "Do 31. prosince 2026: 1490 Kč (dlouhá trať)", amount: 1490, currency: "CZK" },
        { label: "Do 12. května 2027: 1590 Kč (krátká trať)", amount: 1590, currency: "CZK" },
        { label: "Do 12. května 2027: 1790 Kč (dlouhá trať)", amount: 1790, currency: "CZK" },
      ],
      "2027-06-12",
      "2026-12-29",
    );
    expect(offer).not.toBeNull();
    expect(offer!.deadline).toBe("2026-12-31");
    expect(offer!.daysLeft).toBe(2);
    expect(offer!.currentAmount).toBe(1490);
    expect(offer!.nextAmount).toBe(1790);
    expect(offer!.savings).toBe(300);
  });

  it("supports early-bird offers without published next price when well before race day", () => {
    const offer = extractEarlyBirdOffer(
      [
        { label: "Mediofondo", amount: 1600, currency: "CZK", validUntil: "2026-12-31" },
        { label: "Granfondo", amount: 1800, currency: "CZK", validUntil: "2026-12-31" },
      ],
      "2027-05-09",
      "2026-12-29",
    );
    expect(offer).not.toBeNull();
    expect(offer!.currentAmount).toBe(1800);
    expect(offer!.nextAmount).toBeNull();
    expect(offer!.savings).toBeNull();
  });

  it("ignores race-week registration cutoffs with no price increase", () => {
    const offer = extractEarlyBirdOffer(
      [{ label: "Online registration", amount: 25, currency: "EUR", validUntil: "2027-01-10" }],
      "2027-01-14",
      "2026-12-29",
    );
    expect(offer).toBeNull();
  });

  it("formats fee amounts cleanly", () => {
    expect(formatFeeAmount(1490, "CZK", "cs").replace(/\s+/g, " ")).toBe("1 490 Kč");
    expect(formatFeeAmount(35, "EUR", "en")).toBe("35 €");
  });
});
