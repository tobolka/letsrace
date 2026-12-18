import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { INDEXNOW_ENDPOINT, INDEXNOW_KEY, indexNowRaceUrls, notifyIndexNow } from "@/lib/indexnow";

describe("indexnow", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("keeps the static public key file in sync with INDEXNOW_KEY", () => {
    const keyFile = path.join(process.cwd(), "public", `${INDEXNOW_KEY}.txt`);
    expect(readFileSync(keyFile, "utf8").trim()).toBe(INDEXNOW_KEY);
  });

  it("builds deduplicated localized public race URLs", () => {
    const urls = indexNowRaceUrls(["beskyd-tour-2027", "beskyd-tour-2027", "  "], "https://letsrace.cz/");
    expect(urls).toEqual([
      "https://letsrace.cz/en/race/beskyd-tour-2027",
      "https://letsrace.cz/cs/zavod/beskyd-tour-2027",
      "https://letsrace.cz/pl/wyscig/beskyd-tour-2027",
      "https://letsrace.cz/sk/pretek/beskyd-tour-2027",
      "https://letsrace.cz/de/rennen/beskyd-tour-2027",
    ]);
  });

  it("skips non-production hosts without calling IndexNow", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const res = await notifyIndexNow(["https://letsrace.test/cs/zavod/x"], "https://letsrace.test");
    expect(res).toEqual({ ok: true, skipped: true, submitted: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("posts the IndexNow JSON payload for production URLs", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const urls = ["https://letsrace.cz/cs/zavod/beskyd-tour-2027"];
    const res = await notifyIndexNow(urls, "https://letsrace.cz");
    expect(res).toEqual({ ok: true, status: 200, submitted: 1 });
    expect(fetchMock).toHaveBeenCalledWith(
      INDEXNOW_ENDPOINT,
      expect.objectContaining({
        method: "POST",
        redirect: "manual",
        body: JSON.stringify({
          host: "letsrace.cz",
          key: INDEXNOW_KEY,
          keyLocation: `https://letsrace.cz/${INDEXNOW_KEY}.txt`,
          urlList: urls,
        }),
      }),
    );
  });

  it("swallows network errors and reports ok=false", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("timeout")));
    const res = await notifyIndexNow(["https://letsrace.cz/cs/zavod/x"], "https://letsrace.cz");
    expect(res).toEqual({ ok: false, submitted: 1 });
  });
});
