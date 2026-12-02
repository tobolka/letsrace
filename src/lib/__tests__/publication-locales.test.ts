import { beforeEach, expect, it, vi } from "vitest";
import { localePath } from "@/lib/localized-paths";

const state = vi.hoisted(() => ({ fetchPublic: vi.fn() }));
vi.mock("@/lib/http/safe-url", () => ({ fetchPublic: state.fetchPublic }));
vi.mock("@/lib/seo", () => ({ getSiteUrl: () => "https://letsrace.test" }));
import { checkPublicationLocales, publicationCheckLocales, publicationLocaleWaves } from "@/lib/pipeline/publication-locales";

beforeEach(() => {
  state.fetchPublic.mockReset().mockImplementation(async (url: string) =>
    new Response(`<html lang="${new URL(url).pathname.split("/")[1]}"><body></body></html>`),
  );
});

it("verifies only the primary locales (cs, en) in a single wave using their normal public addresses", async () => {
  const verify = vi.fn();
  expect(publicationCheckLocales).toEqual(["cs", "en"]);
  expect(publicationLocaleWaves).toEqual([["cs", "en"]]);
  expect(await checkPublicationLocales("series/cup", 2000, verify)).toEqual(["cs", "en"]);
  expect(state.fetchPublic.mock.calls.map(([url]) => url)).toEqual(
    ["cs", "en"].map(locale => `https://letsrace.test${localePath(locale, "series/cup")}`),
  );
  expect(verify.mock.calls.map(([, , locale]) => locale)).toEqual(["cs", "en"]);
});

it("cannot finish when a locale silently falls back to a different language", async () => {
  state.fetchPublic.mockImplementation(async () => new Response('<html lang="en"></html>'));
  await expect(checkPublicationLocales("series/cup", 2000, vi.fn())).rejects.toThrow("cs: Public page returned a different language");
});
