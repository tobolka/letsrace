/**
 * Reads cyklokalendar.cz/api/races across all covered countries (CZ, SK, PL, DE, AT, IT, HR, SI),
 * enriches existing races with missing links/routes/organiser/schedule, and publishes missing
 * cycling races without duplicates. Dry unless --apply.
 */
import {
  cyklokalendarParsedEvent,
  cyklokalendarPracticalDetails,
  isCyklokalendarRace,
  type CyklokalendarRace,
} from "../src/lib/catalog/cyklokalendar";
import { differentInstalment } from "../src/lib/catalog/merge-duplicates";
import { assessDuplicate, isGarbagePlace, nameSimilarity } from "../src/lib/dedup";
import type { ParsedEvent } from "../src/lib/domain";
import { fetchPublic } from "../src/lib/http/safe-url";
import {
  distinctiveWords,
  findCatalogueMatch,
  foldText,
  loadCatalogue,
  loadLocalEnv,
  publishAndEnrich,
  sha256,
  type CatalogueRow,
} from "./lib/harvest-helpers";

const HDR = {
  "user-agent": "Mozilla/5.0 (compatible; LetsRace race calendar)",
  accept: "application/json",
};

function normalizePlace(s: string | null | undefined): string {
  if (!s) return "";
  return foldText(s)
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/(?:^| )\d+(?= |$)/g, " ")
    .replace(/ +/g, " ")
    .trim();
}

function samePlace(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b || isGarbagePlace(a) || isGarbagePlace(b)) return false;
  const pa = normalizePlace(a);
  const pb = normalizePlace(b);
  if (!pa || !pb) return false;
  return ` ${pa} `.includes(` ${pb} `) || ` ${pb} `.includes(` ${pa} `);
}

function findNearDuplicate(catalogue: CatalogueRow[], event: ParsedEvent): CatalogueRow | null {
  const inEnd = event.endDate ?? event.startDate;
  const inWords = distinctiveWords(event.name);
  for (const row of catalogue) {
    if (row.start_date > inEnd || (row.end_date ?? row.start_date) < event.startDate) continue;
    const country = row.location?.country_code;
    if (country && event.countryHint && country.toUpperCase() !== event.countryHint.toUpperCase()) continue;
    if (differentInstalment(event.name, row.name)) continue;

    const a = assessDuplicate(
      {
        name: event.name,
        startDate: event.startDate,
        endDate: event.endDate ?? null,
        countryCode: event.countryHint ?? null,
        placeText: event.placeText,
        disciplines: event.discipline,
      },
      {
        name: row.name,
        startDate: row.start_date,
        endDate: row.end_date,
        countryCode: country ?? null,
        placeText: row.location?.municipality ?? null,
        disciplines: row.disciplines,
      },
    );
    if (a.decision === "match") return row;
    if (a.decision === "review" && a.score >= 30) return row;

    const sim = nameSimilarity(event.name, row.name);
    if (sim >= 0.55) return row;

    if (samePlace(event.placeText, row.location?.municipality)) {
      const rowWords = distinctiveWords(row.name);
      for (const w of inWords) {
        if (rowWords.has(w)) return row;
      }
    }
  }
  return null;
}

const MAX_API_BODY_BYTES = 5 * 1024 * 1024;

async function readBoundedJson<T>(res: Response): Promise<T> {
  const len = Number(res.headers.get("content-length") ?? 0);
  if (len > MAX_API_BODY_BYTES) throw Error(`cyklokalendar API response too large (${len} bytes)`);
  const text = await res.text();
  if (Buffer.byteLength(text, "utf8") > MAX_API_BODY_BYTES) {
    throw Error("cyklokalendar API response exceeded size limit");
  }
  return JSON.parse(text) as T;
}

async function fetchAllRaces(): Promise<CyklokalendarRace[]> {
  const all: CyklokalendarRace[] = [];
  let total = Infinity;
  for (let offset = 0; offset < total; ) {
    const res = await fetchPublic(`https://cyklokalendar.cz/api/races?offset=${offset}`, {
      headers: HDR,
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw Error(`cyklokalendar API offset=${offset} HTTP ${res.status}`);
    const body = await readBoundedJson<{ total?: number; races?: CyklokalendarRace[] }>(res);
    if (typeof body.total === "number") total = body.total;
    const batch = body.races ?? [];
    if (!batch.length) break;
    all.push(...batch);
    offset += batch.length;
  }
  return all;
}

async function main() {
  loadLocalEnv();
  const apply = process.argv.includes("--apply");
  const max = Number(process.argv.find(a => a.startsWith("--max="))?.slice(6) ?? 2000);
  const countryArg = process.argv.find(a => a.startsWith("--country="))?.slice("--country=".length)?.toUpperCase();
  const concurrency = Math.max(1, Number(process.argv.find(a => a.startsWith("--concurrency="))?.slice("--concurrency=".length) ?? 2));

  const { savePracticalDetails, saveFoundLinks } = await import("../src/lib/catalog/practical-enrichment");

  const today = new Date().toISOString().slice(0, 10);
  const raw = await fetchAllRaces();
  const filtered = raw.filter(item => {
    if (!isCyklokalendarRace(item)) return false;
    if (item.startDate.slice(0, 10) < today) return false;
    if (countryArg && item.country?.toUpperCase() !== countryArg) return false;
    return true;
  });

  const todo = filtered.slice(0, max);
  const catalogue = await loadCatalogue(today, { bypassCache: apply });
  const stats = { fetched: raw.length, listed: todo.length, matched: 0, nearDuplicate: 0, enriched: 0, missing: 0, published: 0, failed: 0 };

  let cursor = 0;
  let consecutive429 = 0;
  let rateLimited = false;
  async function worker() {
    while (cursor < todo.length && !rateLimited) {
      const item = todo[cursor++]!;
      const event = cyklokalendarParsedEvent(item);
      if (!event) continue;
      const practical = cyklokalendarPracticalDetails(item);

      const match = findCatalogueMatch(catalogue, {
        disciplines: event.discipline,
        name: event.name,
        startDate: event.startDate,
        endDate: event.endDate,
        place: event.placeText,
        countryCode: event.countryHint,
      });

      if (match) {
        stats.matched++;
        if (apply && match.visibility === "public" && !match.merged_into_id) {
          let didEnrich = false;
          if (Object.keys(practical).length) {
            const saved = await savePracticalDetails(match.id, match.public_revision, practical).catch(() => ({ changed: [] })) as { changed?: string[] };
            if (saved.changed?.length) didEnrich = true;
          }
          const addedLinks = await saveFoundLinks(match, {
            ...(event.websiteUrl ? { website: event.websiteUrl } : {}),
            ...(event.registrationUrl ? { registration: event.registrationUrl } : {}),
            ...(event.regulationsUrl ? { regulations: event.regulationsUrl } : {}),
          }).catch(() => 0);
          if (didEnrich || (typeof addedLinks === "number" && addedLinks > 0)) stats.enriched++;
        }
        continue;
      }

      const near = findNearDuplicate(catalogue, event);
      if (near) {
        stats.nearDuplicate++;
        continue;
      }

      stats.missing++;
      if (!apply) {
        console.log(`[dry] + ${event.startDate} ${event.countryHint ?? "?"} ${event.discipline?.[0]} ${event.name} | ${event.placeText} | ${event.websiteUrl ?? event.regulationsUrl ?? ""}`);
        continue;
      }

      catalogue.push({
        id: `pending:${event.externalId}`,
        name: event.name,
        start_date: event.startDate,
        end_date: event.endDate ?? null,
        disciplines: event.discipline ?? null,
        visibility: "public",
        merged_into_id: null,
        public_revision: "",
        website_url: event.websiteUrl ?? null,
        regulations_url: event.regulationsUrl ?? null,
        registration_url: event.registrationUrl ?? null,
        registration_closes_at: event.registrationClosesAt ?? null,
        location: { municipality: event.placeText, country_code: event.countryHint ?? null },
      });

      const serialized = JSON.stringify(item);
      await new Promise(resolve => setTimeout(resolve, 400));
      const result = await publishAndEnrich(
        event,
        {
          sourceUrl: event.sourceUrl,
          documentHash: sha256(serialized),
          textHash: sha256(serialized),
          reason: "Published cycling race on cyklokalendar.cz.",
          country: event.countryHint,
        },
        practical,
        "official",
      );
      if (result.published) {
        stats.published++;
        consecutive429 = 0;
      } else {
        stats.failed++;
        console.log(`  Cyklokalendar fail ${event.startDate} ${event.name.slice(0, 45)}: ${result.error}`);
        if (result.error?.includes("HTTP 429")) {
          if (++consecutive429 >= 3) {
            rateLimited = true;
            console.log("  Cyklokalendar rate-limited (HTTP 429); stopping early so next cycle resumes cleanly.");
          }
        } else {
          consecutive429 = 0;
        }
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, todo.length)) }, () => worker()));
  console.log(JSON.stringify(stats));
}

main().catch(err => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
