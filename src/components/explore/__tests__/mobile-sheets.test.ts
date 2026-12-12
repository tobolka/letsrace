import { describe, expect, it } from "vitest";
import { cappedStop, visibleContentHeight } from "@/components/explore/mobile-sheets";

describe("cappedStop", () => {
  it("leaves the stop alone when the browser keeps the page under its own bar", () => {
    expect(cappedStop(0.92, 660, 0, 52)).toBe(0.92);
  });

  it("keeps a full list under the clock when added to the home screen", () => {
    // iPhone 15 standalone: 852 tall, 59 status bar, 86 tab bar with the home indicator.
    const stop = cappedStop(0.92, 852, 59, 86);
    expect(stop).toBe("695px");
    const top = 852 - 86 - visibleContentHeight(stop, 852);
    expect(top).toBeGreaterThanOrEqual(59);
  });

  it("keeps a full race card under the clock as well", () => {
    const stop = cappedStop(0.94, 852, 59, 0);
    expect(852 - visibleContentHeight(stop, 852)).toBeGreaterThanOrEqual(59);
  });

  it("does not raise a stop that already fits", () => {
    expect(cappedStop(0.5, 852, 59, 86)).toBe(0.5);
  });
});
