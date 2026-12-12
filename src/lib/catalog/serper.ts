/**
 * Serper.dev Google Search API: real Google results (titles, snippets, PDFs,
 * regional `gl`/`hl` targeting) with 2,500 free queries and no card required.
 * Excludes social hosts the pipeline never reads so free quota goes to real
 * race, club and timing websites.
 */

import type { BraveHit } from "./brave";

export type SerperHit = BraveHit;

export function serperAvailable(): boolean {
  return Boolean(process.env.SERPER_API_KEY);
}

export class SerperUnavailable extends Error {}

const COUNTRY_HL: Record<string, string> = {
  cz: "cs",
  sk: "sk",
  pl: "pl",
  de: "de",
  at: "de",
  ch: "de",
  it: "it",
};

const SOCIAL_EXCLUSION = "-site:facebook.com -site:instagram.com -site:youtube.com -site:tiktok.com";

// Some free accounts reject Google operators. Cache the rejection only for this process.
let plainQueries = false;
let searches = 0;
let last = 0;
let queue: Promise<void> = Promise.resolve();

async function searchSlot(): Promise<void> {
  const slot = queue.then(async () => {
    const wait = last + 350 - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    last = Date.now();
  });
  queue = slot.catch(() => {});
  await slot;
}

export function resetSerperProcessCounter() {
  searches = 0;
  plainQueries = false;
}

// Shared by website lookup, regulations, discovery and fast-track. Reserve before every
// Google request (including retries), independently of the local search ledger.
async function reserveSerperRequest(path: string): Promise<void> {
  const { mkdirSync, writeFileSync, unlinkSync, readFileSync, renameSync } = await import("node:fs");
  const { dirname } = await import("node:path");
  const lock = path + ".lock";
  mkdirSync(dirname(path), { recursive: true });
  try {
    writeFileSync(lock, String(process.pid), { flag: "wx" });
  } catch {
    throw new SerperUnavailable("Serper budget is locked; request skipped");
  }
  try {
    const day = new Date().toISOString().slice(0, 10);
    const month = day.slice(0, 7);
    type Ledger = { days: Record<string, number>; months: Record<string, number> };
    let used: Ledger;
    try {
      used = JSON.parse(readFileSync(path, "utf8")) as Ledger;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      used = { days: {}, months: {} };
    }
    const daily = used.days[day] ?? 0, monthly = used.months[month] ?? 0;
    if (![daily, monthly].every(count => Number.isSafeInteger(count) && count >= 0)) throw new Error("Invalid counters");
    if (daily >= 14 || monthly >= 500) throw new SerperUnavailable("Serper shared search limit reached");
    used.days[day] = daily + 1;
    used.months[month] = monthly + 1;
    writeFileSync(path + ".tmp", JSON.stringify(used));
    renameSync(path + ".tmp", path);
  } catch (error) {
    if (error instanceof SerperUnavailable) throw error;
    throw new SerperUnavailable("Serper budget cannot be verified; request skipped");
  } finally { unlinkSync(lock); }
}

export async function serperSearch(
  query: string,
  opts?: { count?: number; country?: string | null; excludeSocial?: boolean },
): Promise<SerperHit[]> {
  const key = process.env.SERPER_API_KEY;
  if (!key) throw new SerperUnavailable("SERPER_API_KEY is not set");
  await searchSlot();
  const limit = Number(process.env.SERPER_SEARCH_LIMIT ?? 15);
  if (!Number.isFinite(limit) || limit <= 0 || searches >= limit) {
    throw new SerperUnavailable(`Serper search limit of ${limit} for this process reached`);
  }
  searches += 1;
  if (process.env.SERPER_LEDGER_PATH) await reserveSerperRequest(process.env.SERPER_LEDGER_PATH);
  const gl = opts?.country?.toLowerCase();
  const q = plainQueries || opts?.excludeSocial === false || query.includes("-site:facebook.com")
    ? query
    : `${query} ${SOCIAL_EXCLUSION}`;
  const payload: Record<string, unknown> = {
    q,
    num: Math.min(20, Math.max(1, opts?.count ?? 10)),
  };
  if (gl && /^[a-z]{2}$/.test(gl)) {
    payload.gl = gl;
    if (COUNTRY_HL[gl]) payload.hl = COUNTRY_HL[gl];
  }
  const res = await fetch("https://google.serper.dev/search", {
    method: "POST",
    headers: {
      "X-API-KEY": key,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) {
    const detail = (await res.text()).slice(0, 200);
    if (res.status === 400 && q !== query && /query pattern not allowed/i.test(detail)) {
      plainQueries = true;
      // The retry passes through the same spacing and process budget.
      if (searches < limit) return serperSearch(query, opts);
    }
    throw new SerperUnavailable(`Serper HTTP ${res.status}: ${detail}`);
  }
  const body = (await res.json()) as {
    organic?: { link?: string; title?: string; snippet?: string }[];
  };
  return (body.organic ?? [])
    .filter((r): r is { link: string; title?: string; snippet?: string } => Boolean(r.link))
    .filter(r => {
      if (opts?.excludeSocial === false) return true;
      try { return !/(^|\.)(facebook\.com|instagram\.com|fb\.com|fb\.me|youtube\.com|youtu\.be|tiktok\.com)\.?$/i.test(new URL(r.link).hostname); }
      catch { return false; }
    })
    .map((r) => ({
      url: r.link,
      title: (r.title ?? "").trim(),
      description: (r.snippet ?? "").trim(),
    }));
}
