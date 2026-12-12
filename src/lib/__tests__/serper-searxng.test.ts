import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resetSerperProcessCounter, serperSearch } from "@/lib/catalog/serper";
import { checkSearxngHealth, resetSearxngProcessCounter, searxngSearch, SearxngUnavailable } from "@/lib/catalog/searxng";
import { activeSearchProviders, runWebSearch } from "@/lib/catalog/web-search";
import { organizerLinks } from "@/lib/discovery/organizer-links";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetSerperProcessCounter();
  resetSearxngProcessCounter();
});

describe("Serper & SearXNG search providers", () => {
  it("sends regional Google query to Serper with social exclusions and maps organic hits", async () => {
    vi.stubEnv("SERPER_API_KEY", "test-key");
    vi.stubEnv("SERPER_SEARCH_LIMIT", "5");
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        organic: [
          { link: "https://zavod.cz/propozice", title: "Závod 2027", snippet: "Termín 15.5.2027" },
        ],
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const hits = await serperSearch("mtb závody 2027", { country: "CZ", count: 10 });
    expect(hits).toEqual([
      { url: "https://zavod.cz/propozice", title: "Závod 2027", description: "Termín 15.5.2027" },
    ]);
    const [, init] = fetchMock.mock.calls[0]!;
    const body = JSON.parse(String(init.body));
    expect(body.gl).toBe("cz");
    expect(body.hl).toBe("cs");
    expect(body.q).toContain("-site:facebook.com");
  });

  it("uses a plain Google query on operator rejection, retains filtering and counts both requests", async () => {
    vi.stubEnv("SERPER_API_KEY", "k");
    vi.stubEnv("SERPER_SEARCH_LIMIT", "3");
    const mock = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 400, text: async () => "Query pattern not allowed for free accounts." })
      .mockResolvedValue({ ok: true, json: async () => ({ organic: [
        { link: "https://m.facebook.com/club" }, { link: "https://club.sk/" }, { link: "https://instagram.com/club" },
      ] }) });
    vi.stubGlobal("fetch", mock);
    const hits = await serperSearch("preteky", { country: "SK" });
    expect(hits.map(hit => hit.url)).toEqual(["https://club.sk/"]);
    expect(JSON.parse(mock.mock.calls[1]![1].body)).toMatchObject({ q: "preteky", gl: "sk", hl: "sk" });
    await serperSearch("rozpis");
    expect(JSON.parse(mock.mock.calls[2]![1].body).q).toBe("rozpis");
    await expect(serperSearch("štart")).rejects.toThrow("limit");
    expect(mock).toHaveBeenCalledTimes(3);
  });

  it("caps Google fallbacks across processes independently of local searches", async () => {
    const dir = mkdtempSync(join(tmpdir(), "serper-ledger-"));
    try {
      const ledger = join(dir, "budget.json");
      vi.stubEnv("SERPER_LEDGER_PATH", ledger);
      vi.stubEnv("SERPER_API_KEY", "k");
      vi.stubEnv("SEARXNG_URL", "http://127.0.0.1:8888");
      vi.stubEnv("BRAVE_SEARCH_LIMIT", "0");
      const mock = vi.fn()
        .mockResolvedValueOnce({ ok: true, json: async () => ({ results: [] }) })
        .mockResolvedValue({ ok: true, json: async () => ({ organic: [] }) });
      vi.stubGlobal("fetch", mock);
      const day = new Date().toISOString().slice(0, 10), month = day.slice(0, 7);
      writeFileSync(ledger, JSON.stringify({ days: { [day]: 13 }, months: { [month]: 30 } }));
      await runWebSearch("race");
      expect(JSON.parse(readFileSync(ledger, "utf8"))).toEqual({ days: { [day]: 14 }, months: { [month]: 31 } });
      resetSerperProcessCounter();
      await expect(serperSearch("another")).rejects.toThrow("shared search limit");
      writeFileSync(ledger, JSON.stringify({ days: {}, months: { [month]: 500 } }));
      await expect(serperSearch("another")).rejects.toThrow("shared search limit");
      writeFileSync(ledger, "{");
      await expect(serperSearch("another")).rejects.toThrow("cannot be verified");
      expect(mock).toHaveBeenCalledTimes(2);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("queries local SearXNG JSON endpoint", async () => {
    vi.stubEnv("SEARXNG_URL", "http://127.0.0.1:8888/");
    vi.stubEnv("SEARXNG_SEARCH_LIMIT", "5");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          results: [{ url: "https://klub.cz/kalendar", title: "Kalendář", content: "Závody 2027" }],
        }),
      }),
    );
    const hits = await searxngSearch("cyklo 2027", { country: "CZ", count: 5 });
    expect(hits).toEqual([
      { url: "https://klub.cz/kalendar", title: "Kalendář", description: "Závody 2027" },
    ]);
  });

  it("prefers searxng -> serper -> brave in activeSearchProviders", () => {
    vi.stubEnv("SERPER_API_KEY", "k");
    vi.stubEnv("SEARXNG_URL", "http://127.0.0.1:8888");
    vi.stubEnv("BRAVE_API_KEY", "b");
    vi.stubEnv("BRAVE_SEARCH_LIMIT", "10");
    expect(activeSearchProviders()).toEqual(["searxng", "serper", "brave"]);
  });

  it("falls back to serper when searxng returns empty results", async () => {
    vi.stubEnv("SEARXNG_URL", "http://127.0.0.1:8888");
    vi.stubEnv("SERPER_API_KEY", "k");
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ results: [] }) })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          organic: [{ link: "https://zavod.cz", title: "Závod", snippet: "2027" }],
        }),
      });
    vi.stubGlobal("fetch", fetchMock);
    const out = await runWebSearch("zavod 2027", { country: "CZ" });
    expect(out.provider).toBe("serper");
    expect(out.hits).toHaveLength(1);
  });

  it("throws SearxngUnavailable on network error and circuit-breaks subsequent calls in the same process", async () => {
    vi.stubEnv("SEARXNG_URL", "http://127.0.0.1:8888");
    const err = Object.assign(new TypeError("fetch failed"), {
      cause: Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:8888"), { code: "ECONNREFUSED" }),
    });
    const fetchMock = vi.fn().mockRejectedValue(err);
    vi.stubGlobal("fetch", fetchMock);

    await expect(searxngSearch("mtb 2027")).rejects.toThrow(SearxngUnavailable);
    await expect(searxngSearch("gravel 2027")).rejects.toThrow(SearxngUnavailable);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    resetSearxngProcessCounter();
    await expect(searxngSearch("road 2027")).rejects.toThrow(SearxngUnavailable);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("throws SearxngUnavailable when SearXNG returns invalid JSON", async () => {
    vi.stubEnv("SEARXNG_URL", "http://127.0.0.1:8888");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => {
          throw new SyntaxError("Unexpected token <");
        },
      }),
    );

    await expect(searxngSearch("mtb 2027")).rejects.toThrow(SearxngUnavailable);
  });

  it("falls back cleanly from dead searxng to serper and skips dead searxng on next runWebSearch", async () => {
    vi.stubEnv("SEARXNG_URL", "http://127.0.0.1:8888");
    vi.stubEnv("SERPER_API_KEY", "k");
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.startsWith("http://127.0.0.1:8888")) {
        throw Object.assign(new TypeError("fetch failed"), {
          cause: Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:8888"), { code: "ECONNREFUSED" }),
        });
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          organic: [{ link: "https://zavod.cz", title: "Závod", snippet: "2027" }],
        }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);

    const first = await runWebSearch("zavod 2027", { country: "CZ" });
    expect(first.provider).toBe("serper");
    expect(first.hits).toHaveLength(1);

    const second = await runWebSearch("jiny zavod 2027", { country: "CZ" });
    expect(second.provider).toBe("serper");
    expect(second.hits).toHaveLength(1);
    const searxngCalls = fetchMock.mock.calls.filter(([u]) => String(u).startsWith("http://127.0.0.1:8888"));
    expect(searxngCalls).toHaveLength(1);
  });

  it("reports SearXNG health status cleanly", async () => {
    vi.stubEnv("SEARXNG_URL", "");
    expect(await checkSearxngHealth(500)).toEqual({ configured: false, ok: false });

    vi.stubEnv("SEARXNG_URL", "http://127.0.0.1:8888");
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, status: 200 })
      .mockRejectedValueOnce(new TypeError("fetch failed"));
    vi.stubGlobal("fetch", fetchMock);

    expect(await checkSearxngHealth(500)).toEqual({ configured: true, ok: true });
    expect(await checkSearxngHealth(500)).toEqual({ configured: true, ok: false, error: "fetch failed" });
  });

  it("extracts same-host calendar/race subpages in organizerLinks", () => {
    const html = `<html><body>
      <a href="/kalendar-2027">Kalendář</a>
      <a href="/propozice">Propozice</a>
      <a href="https://facebook.com/club">FB</a>
      <a href="/kontakt">Kontakt</a>
    </body></html>`;
    expect(organizerLinks(html, "https://cykloklub.cz/")).toEqual([
      "https://cykloklub.cz/kalendar-2027",
      "https://cykloklub.cz/propozice",
    ]);
  });
});
