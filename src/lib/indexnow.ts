import { locales } from "@/lib/i18n/messages";
import { localePath } from "@/lib/localized-paths";
import { getSiteUrl } from "@/lib/seo";

/**
 * Public IndexNow verification key. Must match `public/<INDEXNOW_KEY>.txt`.
 * Not a secret — IndexNow verifies domain ownership by fetching that file.
 */
export const INDEXNOW_KEY = "a4f8c2e19b7d4063b5e21c8a9f3d7042";

export const INDEXNOW_ENDPOINT = "https://api.indexnow.org/indexnow";

const MAX_URLS_PER_REQUEST = 10_000;

/** Build public localized URLs for updated race slugs. */
export function indexNowRaceUrls(slugs: readonly string[], siteUrl = getSiteUrl()): string[] {
  const base = siteUrl.replace(/\/+$/, "");
  const seen = new Set<string>();
  const urls: string[] = [];
  for (const raw of slugs) {
    const slug = raw.trim();
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    for (const locale of locales) {
      urls.push(`${base}${localePath(locale, `e/${slug}`)}`);
      if (urls.length >= MAX_URLS_PER_REQUEST) return urls;
    }
  }
  return urls;
}

export type IndexNowResult = {
  ok: boolean;
  skipped?: boolean;
  status?: number;
  submitted: number;
};

/**
 * Notify IndexNow (Bing, Seznam.cz, Yandex, …) about newly published or updated URLs.
 * Best-effort: never throws, so search-engine hiccups never block publication.
 */
export async function notifyIndexNow(
  urls: readonly string[],
  siteUrl = getSiteUrl(),
): Promise<IndexNowResult> {
  const urlList = Array.from(new Set(urls.filter(Boolean))).slice(0, MAX_URLS_PER_REQUEST);
  if (!urlList.length) return { ok: true, skipped: true, submitted: 0 };

  let parsed: URL;
  try {
    parsed = new URL(siteUrl);
  } catch {
    return { ok: false, skipped: true, submitted: 0 };
  }
  if (
    parsed.protocol !== "https:" ||
    parsed.hostname === "localhost" ||
    parsed.hostname.endsWith(".test") ||
    parsed.hostname.endsWith(".workers.dev")
  ) {
    return { ok: true, skipped: true, submitted: 0 };
  }

  const origin = parsed.origin;
  try {
    const response = await fetch(INDEXNOW_ENDPOINT, {
      method: "POST",
      redirect: "manual",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        host: parsed.hostname,
        key: INDEXNOW_KEY,
        keyLocation: `${origin}/${INDEXNOW_KEY}.txt`,
        urlList,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    return { ok: response.ok, status: response.status, submitted: urlList.length };
  } catch {
    return { ok: false, submitted: urlList.length };
  }
}
