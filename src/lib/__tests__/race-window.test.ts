import { expect, it } from "vitest";
import { raceWindow } from "../race-window";

it.each([40, 76, 47.5])("bounds mounted rows and preserves scroll height at %i pixels", height => {
  const count = 5000;
  for (const top of [-30, 0, 40, 340, height * 2500, height * count - 720, height * count + 50]) {
    const { start, end, before, after, first } = raceWindow(count, top, 720, height);
    expect(before + (end - start) * height + after).toBe(count * height);
    expect(start).toBeLessThanOrEqual(first);
    expect(end).toBeGreaterThan(first);
    expect(end - start).toBeLessThanOrEqual(43);
    expect(end).toBeGreaterThanOrEqual(Math.min(count, Math.ceil((top + 720) / height)));
  }
});
it("handles an empty result and a filter change while scrolled to the bottom", () => {
  expect(raceWindow(0, 200000, 700, 40)).toMatchObject({ start: 0, end: 0, before: 0, after: 0 });
  expect(raceWindow(4, 200000, 700, 40)).toMatchObject({ start: 0, end: 4, before: 0, after: 0 });
});
