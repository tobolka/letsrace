import { beforeEach, describe, expect, it, vi } from "vitest";

const loadWeatherMock = vi.fn().mockResolvedValue(null);

vi.mock("@/lib/weather-cache", () => ({
  createWeatherLoader: () => loadWeatherMock,
  currentWeather: (w: unknown) => w,
}));

const effectCleanups: Array<() => void> = [];
const pendingEffects: Array<() => void> = [];

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useState: <T,>(init: T) => [init, vi.fn()],
    useEffect: (fn: () => void | (() => void)) => {
      pendingEffects.push(() => {
        const cleanup = fn();
        if (typeof cleanup === "function") effectCleanups.push(cleanup);
      });
    },
  };
});

beforeEach(() => {
  vi.resetModules();
  loadWeatherMock.mockClear();
  pendingEffects.length = 0;
  while (effectCleanups.length > 0) effectCleanups.pop()?.();
});

describe("RaceWeather polling", () => {
  it("uses a 5-minute poll interval and skips polling when the tab is hidden", async () => {
    const intervals: Array<{ fn: () => void; ms: number }> = [];
    const docListeners: Record<string, () => void> = {};
    const doc = {
      hidden: true,
      visibilityState: "hidden" as DocumentVisibilityState,
      addEventListener: (ev: string, fn: () => void) => {
        docListeners[ev] = fn;
      },
      removeEventListener: vi.fn(),
    };

    vi.stubGlobal("document", doc);
    vi.stubGlobal("window", {
      setInterval: (fn: () => void, ms: number) => {
        intervals.push({ fn, ms });
        return 1;
      },
      clearInterval: vi.fn(),
    });

    const { RaceWeather, WEATHER_POLL_INTERVAL_MS } = await import("@/components/race/race-weather");
    expect(WEATHER_POLL_INTERVAL_MS).toBe(5 * 60_000);

    RaceWeather({ lat: 50, lng: 14, date: "2027-05-10", locale: "en" });
    while (pendingEffects.length > 0) pendingEffects.shift()!();

    expect(intervals).toHaveLength(1);
    expect(intervals[0]!.ms).toBe(5 * 60_000);

    // Tab is hidden: initial load and interval tick do not hit /api/weather
    expect(loadWeatherMock).toHaveBeenCalledTimes(0);
    intervals[0]!.fn();
    expect(loadWeatherMock).toHaveBeenCalledTimes(0);

    // Tab becomes visible: visibilitychange and interval ticks load weather
    doc.hidden = false;
    doc.visibilityState = "visible";
    docListeners.visibilitychange?.();
    expect(loadWeatherMock).toHaveBeenCalledTimes(1);

    intervals[0]!.fn();
    expect(loadWeatherMock).toHaveBeenCalledTimes(2);
  });
});
