import { afterEach, describe, expect, it, vi } from "vitest";
import { parseRadsportEvents } from "@/lib/watcher/extractors/radsport";

const detail = "https://radsport-events.de/events/28078";
const row = { id: 28078, title: "36. Ostholstein-Rundfahrt", city: "Bad Schwartau", country: "DE", eventDate: "2027-04-25" };
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Radsport source identity", () => {
  it("only requests the exact detail even for a tracked URL", async () => {
    vi.useFakeTimers().setSystemTime(new Date("2026-12-12"));
    const mock = vi.fn(async () => Response.json(row));
    vi.stubGlobal("fetch", mock);
    const events = await parseRadsportEvents(detail + "/?utm_source=calendar#start");
    expect(mock).toHaveBeenCalledExactlyOnceWith("https://api.radsport-events.de/api/v1/events/28078", expect.anything());
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ sourceUrl: detail, name: row.title, countryHint: "DE" });
  });

  it("does not substitute the calendar for a missing, mismatched or malformed detail", async () => {
    const mock = vi.fn()
      .mockResolvedValueOnce(new Response("", { status: 404 }))
      .mockResolvedValueOnce(Response.json({ ...row, id: 28079, eventDate: "2099-12-01" }));
    vi.stubGlobal("fetch", mock);
    expect(await parseRadsportEvents(detail)).toEqual([]);
    expect(await parseRadsportEvents(detail)).toEqual([]);
    expect(await parseRadsportEvents(detail + "/related")).toEqual([]);
    expect(mock).toHaveBeenCalledTimes(2);
  });

  it("retains pagination on the calendar itself", async () => {
    vi.useFakeTimers().setSystemTime(new Date("2026-12-12"));
    const mock = vi.fn()
      .mockResolvedValueOnce(Response.json({ content: [row], totalPages: 2 }))
      .mockResolvedValueOnce(Response.json({ content: [{ ...row, id: 28079 }], totalPages: 2 }));
    vi.stubGlobal("fetch", mock);
    expect(await parseRadsportEvents("https://radsport-events.de/events")).toHaveLength(2);
    expect(mock).toHaveBeenCalledTimes(2);
  });
});
