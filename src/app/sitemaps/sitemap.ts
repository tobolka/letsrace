import type { MetadataRoute } from "next";
import { locales, type Locale } from "@/lib/i18n/messages";
import { listSitemapEvents, listSitemapSeries } from "@/lib/events";
import { listQualifyingHubs } from "@/lib/discipline-hubs";
import { PUBLIC_COUNTRY_CODES } from "@/lib/geo/europe";
import { CZ_MONTHS, CZ_REGIONS } from "@/lib/geo/cz-hubs";
import { absoluteUrl, localeAlternates } from "@/lib/seo";
import { listCollectionSummaries } from "@/lib/race-collection-data";
import { MIN_COLLECTION_RACES } from "@/lib/race-collections";
import { collectionPath, hubPath, localePath } from "@/lib/localized-paths";
import { ANNOUNCED_RACE_LOCALES, SITEMAP_HUBS, SITEMAP_IDS, raceSitemapId } from "@/lib/sitemap-sections";

// Built at most once an hour and served from the cache: a crawler never waits on the
// database, which a cold start could make slow enough for it to give up.
export const revalidate = 86400;

type Freq = NonNullable<MetadataRoute.Sitemap[number]["changeFrequency"]>;

// Served at /sitemaps/sitemap/<id>.xml and listed by the index at /sitemap.xml.
export async function generateSitemaps() {
  return SITEMAP_IDS.map((id) => ({ id }));
}

export default async function sitemap(props: { id: Promise<string> }): Promise<MetadataRoute.Sitemap> {
  const id = await props.id;
  const entries: MetadataRoute.Sitemap = [];
  const raceLocale = locales.find((l) => raceSitemapId(l) === id);
  if (id !== SITEMAP_HUBS && !raceLocale) return entries;

  /**
   * Every language of a page as an entry of its own, each naming the others.
   * Only the English address used to be listed, with the rest as alternates:
   * the Czech, Polish and Slovak pages — the ones people here search in — were
   * left for Google to find by itself, and the queries it showed us were all
   * English.
   */
  const add = (
    path: string | ((l: Locale) => string),
    lastModified: Date | undefined,
    changeFrequency: Freq,
    priority: number,
    only: readonly Locale[] = ANNOUNCED_RACE_LOCALES,
  ) => {
    const languages = localeAlternates(path);
    for (const l of only) {
      // A string is an internal path (`e/slug`), translated for each language.
      const url = typeof path === "function" ? absoluteUrl(`/${l}/${path(l)}`) : absoluteUrl(localePath(l, path));
      entries.push({
        url,
        lastModified,
        changeFrequency,
        priority,
        alternates: { languages },
      });
    }
  };

  if (raceLocale) {
    // Throw on an incomplete rebuild: ISR keeps the last successful file.
    // A successful empty sitemap would replace it and hide all race URLs.
    for (const event of await listSitemapEvents()) {
      const lastModified = event.updatedAt ? new Date(event.updatedAt) : new Date(event.startDate);
      add(`e/${event.slug}`, lastModified, "weekly", 0.6, [raceLocale]);
    }
    return entries;
  }

  // The bare domain is not listed: it redirects to a language.
  // Keep all five locale homepages in the hub sitemap; deeper hubs follow
  // ANNOUNCED_RACE_LOCALES so Google focuses its crawl budget on the core
  // language first while still seeing every other locale via hreflang.
  add("", undefined, "daily", 1, locales);
  add("list", undefined, "daily", 0.8);
  add("schedule", undefined, "daily", 0.8);

  add((l) => hubPath(l), undefined, "daily", 0.9);
  add("about", new Date("2026-10-10"), "monthly", 0.5);
  add("widget", new Date("2026-12-02"), "monthly", 0.6);
  add("privacy", new Date("2026-11-18"), "yearly", 0.2);
  add("terms", new Date("2026-11-18"), "yearly", 0.2);
  for (const code of PUBLIC_COUNTRY_CODES) add((l) => hubPath(l, code), undefined, "daily", 0.8);

  {
    for (const collection of await listCollectionSummaries()) {
      if (collection.count < MIN_COLLECTION_RACES) continue;
      // No invented modification timestamp: membership changes with dates and
      // source updates, independently of when this sitemap is requested.
      add((l) => collectionPath(l, collection.slug, collection.countryCode), undefined, "daily", 0.75);
    }
  }

  {
    // Only combinations that clear the race threshold — a thin hub in the
    // sitemap asks Google to index a page competing with its own parent.
    for (const hub of await listQualifyingHubs([...PUBLIC_COUNTRY_CODES])) {
      add((l) => hubPath(l, hub.countryCode, hub.discipline), undefined, "daily", 0.75);
    }
  }

  {
    // Czech regional hubs (14 regions) and main season months (April–October).
    for (const region of CZ_REGIONS) {
      add((l) => hubPath(l, "CZ", region.slug), undefined, "daily", 0.7, ["cs"]);
    }
    for (const month of CZ_MONTHS) {
      if (month.month >= 4 && month.month <= 10) {
        add((l) => hubPath(l, "CZ", month.slug), undefined, "daily", 0.7, ["cs"]);
      }
    }
  }

  {
    for (const s of await listSitemapSeries()) {
      add(`series/${s.slug}`, s.updatedAt ? new Date(s.updatedAt) : undefined, "weekly", 0.7);
    }
  }

  return entries;
}
