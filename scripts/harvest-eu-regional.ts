/**
 * Reads European regional federation & timing portals directly:
 *   1. wzkol.pl (Wielkopolski Związek Kolarski — PL, Tribe Events API)
 *   2. radsportverband-niedersachsen.de (Niedersachsen — DE, Tribe Events API)
 *   3. kronoservice.com (Krono Service — IT, HTML calendar)
 *
 * Uses fetchPublic for every HTTP request. Dry unless --apply.
 */
import {
  kronoServiceParsedEvent,
  parseKronoServiceList,
  TRIBE_SOURCES,
  tribeParsedEvent,
  tribePracticalDetails,
  type TribeEventItem,
  type TribeSourceKey,
} from "../src/lib/catalog/eu-regional-portals";
import { differentInstalment } from "../src/lib/catalog/merge-duplicates";
import { assessDuplicate, nameSimilarity } from "../src/lib/dedup";
import type { ParsedEvent } from "../src/lib/domain";
import { fetchPublic } from "../src/lib/http/safe-url";
import type { PracticalDetails } from "../src/lib/practical-details";
import {
  findCatalogueMatch,
  loadCatalogue,
  loadLocalEnv,
  publishAndEnrich,
  sha256,
  type CatalogueRow,
} from "./lib/harvest-helpers";

const HDR = { "user-agent": "Mozilla/5.0 (compatible; LetsRace race calendar)" };

function findNearDuplicate(catalogue: CatalogueRow[], event: ParsedEvent): CatalogueRow | null {
  const inEnd = event.endDate ?? event.startDate;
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
    if (a.decision === "match" || (a.decision === "review" && a.score >= 30)) return row;
    if (nameSimilarity(event.name, row.name) >= 0.55) return row;
  }
  return null;
}

async function fetchTribeEvents(key: TribeSourceKey, since: string): Promise<TribeEventItem[]> {
  const base = TRIBE_SOURCES[key].apiBase;
  const out: TribeEventItem[] = [];
  for (let page = 1; page <= 10; page++) {
    const url = `${base}?per_page=50&page=${page}&start_date=${encodeURIComponent(since)}`;
    const res = await fetchPublic(url, { headers: { ...HDR, accept: "application/json" }, signal: AbortSignal.timeout(15_000) }).catch(() => null);
    if (!res?.ok) break;
    const body = (await res.json().catch(() => null)) as { events?: TribeEventItem[]; total_pages?: number } | null;
    const batch = body?.events ?? [];
    out.push(...batch);
    if (page >= (body?.total_pages ?? 1) || !batch.length) break;
  }
  return out;
}

async function main() {
  loadLocalEnv();
  const apply = process.argv.includes("--apply");
  const today = new Date().toISOString().slice(0, 10);
  const { pageAsText } = await import("../src/lib/watcher/extractors/llm-calendar");
  const { saveFoundLinks, savePracticalDetails } = await import("../src/lib/catalog/practical-enrichment");
  const catalogue = await loadCatalogue(today, { bypassCache: apply });

  type Stat = { parsed: number; matched: number; nearDuplicate: number; enriched: number; missing: number; published: number; failed: number };
  const mk = (): Stat => ({ parsed: 0, matched: 0, nearDuplicate: 0, enriched: 0, missing: 0, published: 0, failed: 0 });
  const summary: Record<"wzkol" | "niedersachsen" | "kronoservice", Stat> = {
    wzkol: mk(),
    niedersachsen: mk(),
    kronoservice: mk(),
  };

  async function processCandidate(
    key: keyof typeof summary,
    event: ParsedEvent,
    practical: PracticalDetails,
    evidence: { sourceUrl: string; documentHash: string; textHash: string; reason: string },
  ) {
    const stat = summary[key];
    if (event.startDate < today) return;
    stat.parsed++;

    const match = findCatalogueMatch(catalogue, {
      disciplines: event.discipline,
      name: event.name,
      startDate: event.startDate,
      endDate: event.endDate,
      place: event.placeText,
      countryCode: event.countryHint,
    });
    if (match) {
      stat.matched++;
      if (apply && match.visibility === "public" && !match.merged_into_id) {
        let didEnrich = false;
        if (Object.keys(practical).length) {
          const saved = (await savePracticalDetails(match.id, match.public_revision, practical).catch(() => ({ changed: [] }))) as { changed?: string[] };
          if (saved.changed?.length) didEnrich = true;
        }
        const added = await saveFoundLinks(match, {
          ...(event.websiteUrl ? { website: event.websiteUrl } : {}),
          ...(event.registrationUrl ? { registration: event.registrationUrl } : {}),
          ...(event.regulationsUrl ? { regulations: event.regulationsUrl } : {}),
        }).catch(() => 0);
        if (didEnrich || (typeof added === "number" && added > 0)) stat.enriched++;
      }
      return;
    }

    if (findNearDuplicate(catalogue, event)) {
      stat.nearDuplicate++;
      return;
    }

    stat.missing++;
    if (!apply) {
      console.log(`[dry:${key}] + ${event.startDate} ${event.countryHint} ${event.discipline?.[0]} ${event.name} | ${event.placeText}`);
      return;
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
      registration_closes_at: null,
      location: { municipality: event.placeText, country_code: event.countryHint ?? null },
    });

    const res = await publishAndEnrich(
      event,
      { ...evidence, country: event.countryHint ?? null },
      practical,
      key === "kronoservice" ? "official" : "national_federation",
    );
    if (res.published) stat.published++;
    else {
      stat.failed++;
      console.log(`  [${key}] fail ${event.startDate} ${event.name.slice(0, 45)}: ${res.error}`);
    }
  }

  // 1 & 2. Tribe Events API (wzkol.pl, radsportverband-niedersachsen.de)
  for (const key of ["wzkol", "niedersachsen"] as const) {
    const items = await fetchTribeEvents(key, today);
    for (const item of items) {
      const ev = tribeParsedEvent(key, item);
      if (!ev) continue;
      const practical = tribePracticalDetails(item);
      const raw = JSON.stringify(item);
      await processCandidate(key, ev, practical, {
        sourceUrl: ev.sourceUrl,
        documentHash: sha256(raw),
        textHash: sha256(raw),
        reason: `Official regional cycling calendar (${TRIBE_SOURCES[key].label}).`,
      });
    }
  }

  // 3. Krono Service (Italy)
  {
    const url = "https://www.kronoservice.com/it/eventi";
    const res = await fetchPublic(url, { headers: HDR, signal: AbortSignal.timeout(15_000) }).catch(() => null);
    if (res?.ok) {
      const html = await res.text();
      const text = pageAsText(html, url).text;
      for (const row of parseKronoServiceList(html, url)) {
        const ev = kronoServiceParsedEvent(row);
        await processCandidate("kronoservice", ev, {}, {
          sourceUrl: url,
          documentHash: sha256(html),
          textHash: sha256(text),
          reason: "Italian cycling race on kronoservice.com.",
        });
      }
    }
  }

  console.log(JSON.stringify(summary));
}

main().catch(err => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
