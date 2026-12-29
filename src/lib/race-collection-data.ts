import { cache } from "react";
import { unstable_cache } from "next/cache";
import { PUBLIC_CATALOGUE_TAG, PUBLIC_CATALOGUE_VIEWS_TAG } from "@/lib/catalogue-cache";
import { listEvents } from "@/lib/events";
import { listEarlyBirdRaces, type EarlyBirdOffer } from "@/lib/early-bird";
import { PUBLIC_COUNTRY_CODES } from "@/lib/geo/europe";
import { belongsToCollection, collectionAgeCategories, collectionDates, collectionFixedCountry, isSeasonCollection, collectionWindow, COLLECTION_SLUGS, type CollectionSlug, type CollectionWindow } from "@/lib/race-collections";

export type CollectionSummary = { slug: CollectionSlug; countryCode: string | null; count: number };

const loadSummaries = unstable_cache(async (window: CollectionWindow): Promise<CollectionSummary[]> => {
  const [events, earlyBird] = await Promise.all([
    listEvents({ dateFrom: window.from < "2027-01-01" ? window.from : "2027-01-01", dateTo: window.to > "2027-12-31" ? window.to : "2027-12-31" }),
    listEarlyBirdRaces({ today: window.today, maxDays: 60 }),
  ]);
  return COLLECTION_SLUGS.flatMap((slug): CollectionSummary[] => {
    if (slug === "early-bird") {
      return [
        { slug, countryCode: null, count: earlyBird.length },
        ...PUBLIC_COUNTRY_CODES.map((countryCode) => ({
          slug,
          countryCode,
          count: earlyBird.filter((r) => r.event.location?.countryCode === countryCode).length,
        })),
      ];
    }
    const matches = events.filter((event) => belongsToCollection(event, slug, window));
    return [
      { slug, countryCode: null, count: matches.length },
      ...(collectionFixedCountry(slug) ? [] : PUBLIC_COUNTRY_CODES.map((countryCode) => ({ slug, countryCode, count: matches.filter((event) => event.location?.countryCode === countryCode).length }))),
    ];
  });
}, ["race-collection-summaries-v5"], { revalidate: 60 * 60 * 6, tags: [PUBLIC_CATALOGUE_TAG, PUBLIC_CATALOGUE_VIEWS_TAG] });

/** Cache the small counts, rather than megabytes of full race records. */
export const listCollectionSummaries = cache(() => loadSummaries(collectionWindow()));

const loadRaceCollection = unstable_cache(
  async (slug: CollectionSlug, countryCode: string | null, window: CollectionWindow) => {
    if (slug === "early-bird") {
      const earlyBird = await listEarlyBirdRaces({ today: window.today, countryCode, maxDays: 60 });
      const offers: Record<string, EarlyBirdOffer> = {};
      for (const item of earlyBird) offers[item.event.id] = item.offer;
      return { window, events: earlyBird.map((r) => r.event), earlyBirdOffers: offers };
    }
    const { from, to } = collectionDates(slug, window);
    const events = await listEvents({
      countryCodes: (collectionFixedCountry(slug) ?? countryCode) ? [(collectionFixedCountry(slug) ?? countryCode)!] : undefined,
      includeCategories: isSeasonCollection(slug),
      disciplines: slug === "cz-mtb-2027" ? ["mtb"] : slug === "road-amateur" ? ["road"] : undefined,
      dateFrom: from,
      dateTo: to,
      ageCategories: collectionAgeCategories(slug),
    });
    return {
      window,
      events: events.filter((event) => belongsToCollection(event, slug, window)),
      earlyBirdOffers: undefined as Record<string, EarlyBirdOffer> | undefined,
    };
  },
  ["race-collection-v3"],
  { revalidate: 60 * 60 * 6, tags: [PUBLIC_CATALOGUE_TAG, PUBLIC_CATALOGUE_VIEWS_TAG] },
);

/** Shared by metadata and the page, with the same membership rules as the sitemap. */
export const getRaceCollection = cache((slug: CollectionSlug, countryCode?: string) =>
  loadRaceCollection(slug, countryCode ?? null, collectionWindow()),
);
