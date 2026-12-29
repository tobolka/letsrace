/**
 * Reads Czech national/regional cycling series directly from their official websites:
 *   1. amaterskaliga.cz (Severočeská amatérská liga — SAL, including full detail pages)
 *   2. poharmtb.cz (Český pohár MTB XCO/XCC)
 *   3. enduroserie.cz (Česká Enduro Série)
 *   4. spac-os.cz (SPAC — Slezský pohár amatérských cyklistů)
 *
 * Enriches existing races with missing organiser/contact/schedule/routes/regulations/registration
 * links and publishes missing races without duplicates. Dry unless --apply.
 */
import {
  enduroSerieParsedEvent,
  isSalHostUrl,
  parseEnduroSerieCalendar,
  parsePoharMtbTable,
  parseSalDetail,
  parseSalList,
  parseSpacTable,
  poharMtbParsedEvent,
  salParsedEvent,
  salPracticalDetails,
  spacParsedEvent,
} from "../src/lib/catalog/cz-series";
import { fetchPublic } from "../src/lib/http/safe-url";
import { differentInstalment } from "../src/lib/catalog/merge-duplicates";
import { assessDuplicate, nameSimilarity } from "../src/lib/dedup";
import type { ParsedEvent } from "../src/lib/domain";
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

async function fetchHtml(url: string): Promise<string | null> {
  const res = await fetchPublic(url, { headers: HDR, signal: AbortSignal.timeout(15_000) }).catch(() => null);
  if (!res?.ok) return null;
  return await res.text();
}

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

async function main() {
  loadLocalEnv();
  const apply = process.argv.includes("--apply");
  const today = new Date().toISOString().slice(0, 10);
  const currentYear = Number(today.slice(0, 4));
  const years = [currentYear, currentYear + 1];

  const { pageAsText } = await import("../src/lib/watcher/extractors/llm-calendar");
  const { saveFoundLinks, savePracticalDetails } = await import("../src/lib/catalog/practical-enrichment");
  const catalogue = await loadCatalogue(today, { bypassCache: true });

  type Stat = { parsed: number; matched: number; nearDuplicate: number; enriched: number; missing: number; published: number; failed: number };
  const mk = (): Stat => ({ parsed: 0, matched: 0, nearDuplicate: 0, enriched: 0, missing: 0, published: 0, failed: 0 });
  const summary: Record<"sal" | "poharmtb" | "enduroserie" | "spac", Stat> = {
    sal: mk(),
    poharmtb: mk(),
    enduroserie: mk(),
    spac: mk(),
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
          ...(event.resultsUrl ? { results: event.resultsUrl } : {}),
        }).catch(() => 0);
        if (didEnrich || (typeof added === "number" && added > 0)) stat.enriched++;
      }
      return;
    }

    const near = findNearDuplicate(catalogue, event);
    if (near) {
      stat.nearDuplicate++;
      return;
    }

    stat.missing++;
    if (!apply) {
      console.log(`[dry:${key}] + ${event.startDate}${event.endDate ? `..${event.endDate}` : ""} ${event.discipline?.[0]} ${event.name} | ${event.placeText} | ${event.regulationsUrl ?? event.websiteUrl ?? ""}`);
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
      location: { municipality: event.placeText, country_code: event.countryHint ?? "CZ" },
    });

    const res = await publishAndEnrich(
      event,
      { ...evidence, country: event.countryHint ?? "CZ" },
      practical,
      "series",
    );
    if (res.published) stat.published++;
    else {
      stat.failed++;
      console.log(`  [${key}] fail ${event.startDate} ${event.name.slice(0, 45)}: ${res.error}`);
    }
  }

  // 1. amaterskaliga.cz (SAL)
  for (const year of years) {
    const listUrl = `https://www.amaterskaliga.cz/zavody/${year}`;
    const listHtml = await fetchHtml(listUrl);
    if (!listHtml) continue;
    const listText = pageAsText(listHtml, listUrl).text;
    for (const row of parseSalList(listHtml, listUrl)) {
      if (row.startDate < today || !isSalHostUrl(row.url)) continue;
      const detHtml = await fetchHtml(row.url);
      const detail = detHtml ? parseSalDetail(detHtml, row.url) : null;
      const ev = salParsedEvent(row, detail);
      if (!ev) continue;
      const practical = detail ? salPracticalDetails(row, detail) : {};
      const docSrc = detHtml ?? listHtml;
      const docText = detHtml ? pageAsText(detHtml, row.url).text : listText;
      await processCandidate("sal", ev, practical, {
        sourceUrl: ev.sourceUrl,
        documentHash: sha256(docSrc),
        textHash: sha256(docText),
        reason: "Official calendar of Severočeská amatérská liga (amaterskaliga.cz).",
      });
    }
  }

  // 2. poharmtb.cz (Český pohár MTB XCO/XCC)
  {
    const url = "https://www.poharmtb.cz/cross-country";
    const html = await fetchHtml(url);
    if (html) {
      const text = pageAsText(html, url).text;
      for (const row of parsePoharMtbTable(html, url)) {
        const ev = poharMtbParsedEvent(row);
        await processCandidate("poharmtb", ev, {}, {
          sourceUrl: url,
          documentHash: sha256(html),
          textHash: sha256(text),
          reason: "Official calendar of Český pohár MTB (poharmtb.cz).",
        });
      }
    }
  }

  // 3. enduroserie.cz (Česká Enduro Série — check 2027 announcement + /zavody/)
  {
    const enduroUrls: Array<{ url: string; year: number }> = [
      { url: "https://www.enduroserie.cz/novinky/ceska-enduro-serie-vstupuje-do-jubilejni-15-sezony/", year: 2027 },
      { url: "https://www.enduroserie.cz/zavody/", year: currentYear + 1 },
    ];
    for (const { url, year } of enduroUrls) {
      const html = await fetchHtml(url);
      if (!html) continue;
      if (!html.includes(String(year))) continue;
      const text = pageAsText(html, url).text;
      for (const row of parseEnduroSerieCalendar(html, url, year)) {
        const ev = enduroSerieParsedEvent(row);
        await processCandidate("enduroserie", ev, {}, {
          sourceUrl: url,
          documentHash: sha256(html),
          textHash: sha256(text),
          reason: "Official calendar of Česká Enduro Série (enduroserie.cz).",
        });
      }
    }
  }

  // 4. spac-os.cz (SPAC)
  for (const year of years) {
    const url = `https://spac-os.cz/sezona-${year}/`;
    const html = await fetchHtml(url);
    if (!html) continue;
    const text = pageAsText(html, url).text;
    for (const row of parseSpacTable(html, url, year)) {
      const ev = spacParsedEvent(row);
      await processCandidate("spac", ev, {}, {
        sourceUrl: url,
        documentHash: sha256(html),
        textHash: sha256(text),
        reason: "Official calendar of SPAC — Slezský pohár amatérských cyklistů (spac-os.cz).",
      });
    }
  }

  console.log(JSON.stringify(summary));
}

main().catch(err => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
