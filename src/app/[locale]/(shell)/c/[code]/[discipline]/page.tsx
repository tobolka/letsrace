import { paginateRaces, raceListPagePath } from "@/lib/race-list-pagination";
import { RaceListPagination } from "@/components/seo/race-list-pagination";
import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { listHubEvents } from "@/lib/race-hub-data";
import { countryDisplayName, isListedCountry } from "@/lib/geo/europe";
import { defaultLocale, locales, messages, type Locale } from "@/lib/i18n/messages";
import { absoluteUrl, brandedTitle, counted, fillCopy, hubCopy, inCountry, localeAlternates, localeOgImagePath, SITE_NAME, socialCard } from "@/lib/seo";
import { hubPath } from "@/lib/localized-paths";
import {
  disciplineCopy,
  disciplineLeaves,
  isHubDiscipline,
  MIN_RACES,
  type HubDiscipline,
} from "@/lib/discipline-hubs";
import { disciplineLabel } from "@/lib/i18n/taxonomy";
import { BrowseActions } from "@/components/browse/browse-actions";
import { BrowseHeader, BrowseIntro } from "@/components/browse/browse-ui";
import { SeriesGrid } from "@/components/browse/series-grid";
import { RaceDetailMap } from "@/components/race/race-detail-map";
import { addDaysIso, raceCopy, seasonLabel, seriesIn } from "@/lib/seo-race-copy";
import { familyColor } from "@/lib/map-visuals";
import { RaceLinkList } from "@/components/seo/race-link-list";
import { HubJsonLd } from "@/components/seo/hub-json-ld";
import { HubSkeleton } from "../hub-skeleton";

/** Paginated variants share one weekly ISR window; rows come from the tagged hub cache. */
export const revalidate = 604800;

type Props = { searchParams: Promise<{ page?: string | string[] }>; params: Promise<{ locale: string; code: string; discipline: string }> };

async function load(rawLocale: string, rawCode: string, rawDiscipline: string) {
  const locale = (locales.includes(rawLocale as Locale) ? rawLocale : defaultLocale) as Locale;
  const code = rawCode.toUpperCase();
  const discipline = rawDiscipline.toLowerCase();
  if (!isListedCountry(code) || !isHubDiscipline(discipline)) return null;

  const today = new Date().toISOString().slice(0, 10);
  const events = await listHubEvents({
    countryCodes: [code],
    disciplines: disciplineLeaves(discipline as HubDiscipline),
    dateFrom: today,
    dateTo: addDaysIso(today, 365),
  });
  return { locale, code, discipline: discipline as HubDiscipline, events };
}

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { locale: rawLocale, code: rawCode, discipline: rawDiscipline } = await params;
  const data = await load(rawLocale, rawCode, rawDiscipline);
  // notFound() here, not just in the page: crawlers get the head before
  // `loading.tsx` streams, so this is where a real 404 status is still possible.
  if (!data) notFound();

  const { locale, code, discipline, events } = data;
  const where = inCountry(code, countryDisplayName(code, locale), locale);
  const copy = disciplineCopy(locale, discipline);
  const heading = `${fillCopy(copy.title, { in: where })} ${seasonLabel()} – ${raceCopy[locale].calendar}`;
  const description = fillCopy(copy.description, { in: where, races: counted(events.length, "race", locale) });
  const { page } = paginateRaces(events, (await searchParams).page);
  const pagedHeading = page > 1 ? `${heading} (${page})` : heading;
  const pagePath = (l: Locale) => raceListPagePath(hubPath(l, code, discipline), String(page));
  const path = pagePath(locale);
  const url = absoluteUrl(`/${locale}/${path}`);
  const ogTitle = `${pagedHeading} · ${SITE_NAME}`;

  return {
    title: brandedTitle(pagedHeading),
    description,
    // Per language, not this language's path: `/en/zavody/cz/road` is not a page.
    alternates: { canonical: url, languages: localeAlternates(pagePath) },
    ...socialCard({
      title: pagedHeading,
      ogTitle,
      description,
      url,
      localeKey: locale,
      imagePath: localeOgImagePath(locale),
      imageAlt: ogTitle,
    }),
    // A hub thinner than the country page it splits off from competes with its
    // own parent. It stays reachable, it just does not ask to be indexed.
    robots: events.length >= MIN_RACES ? undefined : { index: false, follow: true },
  };
}

export default async function DisciplineHubPage({ params, searchParams }: Props) {
  const { locale: rawLocale, code: rawCode, discipline: rawDiscipline } = await params;
  if (!locales.includes(rawLocale as Locale)) notFound();
  // Checked before the skeleton streams, so an unknown address is a real 404.
  if (!isListedCountry(rawCode.toUpperCase()) || !isHubDiscipline(rawDiscipline.toLowerCase())) notFound();
  return (
    <Suspense fallback={<HubSkeleton />}>
      <DisciplineHub
        rawLocale={rawLocale}
        rawCode={rawCode}
        rawDiscipline={rawDiscipline}
        searchParams={searchParams}
      />
    </Suspense>
  );
}

async function DisciplineHub({
  rawLocale,
  rawCode,
  rawDiscipline,
  searchParams,
}: {
  rawLocale: string;
  rawCode: string;
  rawDiscipline: string;
  searchParams: Promise<{ page?: string | string[] }>;
}) {
  const data = await load(rawLocale, rawCode, rawDiscipline);
  if (!data) return null;

  const { locale, code, discipline, events } = data;
  const seriesCount = seriesIn(events, locale).length;
  const paginated = paginateRaces(events, (await searchParams).page);
  const t = messages[locale];
  const rc = raceCopy[locale];
  const name = countryDisplayName(code, locale);
  const copy = disciplineCopy(locale, discipline);
  const where = inCountry(code, name, locale);
  const heading = fillCopy(copy.title, { in: where });
  const countryHeading = fillCopy(hubCopy[locale].countryTitle, { in: where });
  const today = new Date().toISOString().slice(0, 10);
  const mapHref = `/${locale}?country=${code}&disciplines=${discipline}&dateFrom=${today}&dateTo=`;

  return (
    <article className="min-h-full bg-background">
      <HubJsonLd
        locale={locale}
        title={heading}
        description={fillCopy(copy.description, { in: where, races: counted(events.length, "race", locale) })}
        path={raceListPagePath(hubPath(locale, code, discipline), String(paginated.page))}
        breadcrumb={[{ name: countryHeading, path: hubPath(locale, code) }]}
        events={paginated.events.map((e) => ({
          name: e.name,
          slug: e.slug,
          startDate: e.startDate,
          place: e.location?.municipality ?? e.location?.name ?? null,
        }))}
      />
      <BrowseHeader
        locale={locale}
        crumbs={[
          { label: rc.browse, href: `/${locale}/${hubPath(locale)}` },
          { label: name, href: `/${locale}/${hubPath(locale, code)}` },
          { label: disciplineLabel(discipline, locale) },
        ]}
      />
      <div className="mx-auto max-w-3xl px-4 pb-12 pt-4 sm:px-6">
        <BrowseIntro
          title={`${heading} ${seasonLabel()}`}
          description={
            <span className="inline-flex items-baseline gap-2">
              <span
                aria-hidden
                className="inline-block size-2.5 shrink-0 self-center rounded-full"
                style={{ backgroundColor: familyColor(discipline) }}
              />
              <span>
                {(() => {
                  const races = counted(events.length, "race", locale);
                  const ser = seriesCount ? counted(seriesCount, "series", locale) : null;
                  return {
                    cs: `${races}${ser ? ` (${ser})` : ""} ${inCountry(code, name, locale)} na nadcházejících 12 měsíců — s termíny, místy, kategoriemi a odkazy na přihlášku.`,
                    sk: `${races}${ser ? ` (${ser})` : ""} ${inCountry(code, name, locale)} na najbližších 12 mesiacov — s termínmi, miestami, kategóriami a odkazmi na registráciu.`,
                    pl: `${races}${ser ? ` (${ser})` : ""} ${inCountry(code, name, locale)} na najbliższe 12 miesięcy — z terminami, miejscami, kategoriami i linkami do zapisów.`,
                    de: `${races}${ser ? ` (${ser})` : ""} ${inCountry(code, name, locale)} in den nächsten 12 Monaten — mit Terminen, Orten, Klassen und Anmeldelinks.`,
                    en: `${races}${ser ? ` across ${ser}` : ""} ${inCountry(code, name, locale)} over the next 12 months — with dates, venues, categories and entry links.`,
                  }[locale];
                })()}
              </span>
            </span>
          }
        >
          <BrowseActions
            locale={locale}
            mapHref={mapHref}
            shareTitle={`${heading} ${seasonLabel()}`}
            sharePath={`/${locale}/${hubPath(locale, code, discipline)}`}
            location="discipline_hub"
            slug={`${code.toLowerCase()}-${discipline}`}
          />
        </BrowseIntro>

        {events.length > 0 ? (
          <section className="mt-8">
            <RaceDetailMap events={events} locale={locale} href={mapHref} label={t.viewOnMap} />
          </section>
        ) : null}

        <SeriesGrid
          events={events}
          locale={locale}
          title={rc.series}
          className="mt-8"
        />

        {events.length ? (
          <section className="mt-10">
            <h2 className="mb-3 text-lg font-semibold">{rc.allRaces}</h2>
            <RaceLinkList events={paginated.events} locale={locale} headingLevel="h3" />
            <RaceListPagination page={paginated.page} pages={paginated.pages} path={`/${locale}/${hubPath(locale, code, discipline)}`} locale={locale} />
          </section>
        ) : null}

      </div>
    </article>
  );
}
