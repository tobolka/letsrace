import { afterEach, expect, it, vi } from "vitest";
import { parseEventiv, parseEventivCountryHtml } from "@/lib/watcher/extractors/eventiv";

afterEach(() => vi.unstubAllGlobals());

it("reports blocked country page access instead of an empty successful calendar", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response('{"detail":"Not authenticated"}', { status: 401 })));
  await expect(parseEventiv("https://eventivsport.com/map")).rejects.toThrow("eventiv_country_http_401");
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("rejects a country page that returns no cycling events", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("<html><body>Sign in</body></html>", { status: 200 })));
  await expect(parseEventiv("https://eventivsport.com/map")).rejects.toThrow("eventiv_country_empty_response");
});

it("extracts upcoming cycling events from EventivSport SSR country HTML", () => {
  const html = `<script>self.__next_f.push([1,"[{\\"id\\":\\"c95a4adc-134f-45d0-bb89-2b82214562c0\\",\\"title\\":\\"Czech National Championships\\",\\"slug\\":\\"czech-national-championships-1\\",\\"sport_type\\":\\"cyclocross\\",\\"date_start\\":\\"2027-01-10T00:00:00\\",\\"location_name\\":\\"Mladá Boleslav, Czechia\\",\\"country\\":\\"Czechia\\",\\"country_code\\":\\"CZ\\"}]"])</script>`;
  const events = parseEventivCountryHtml(html);
  expect(events).toHaveLength(1);
  expect(events[0]?.name).toBe("Czech National Championships");
  expect(events[0]?.startDate).toBe("2027-01-10");
  expect(events[0]?.countryHint).toBe("CZ");
  expect(events[0]?.discipline).toEqual(["cx"]);
});
