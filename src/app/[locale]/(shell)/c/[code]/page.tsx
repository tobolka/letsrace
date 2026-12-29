import { paginateRaces, raceListPagePath } from "@/lib/race-list-pagination";
import { RaceListPagination } from "@/components/seo/race-list-pagination";
import type { Metadata } from "next";
import Link from "next/link";
import { cache, Suspense } from "react";
import { notFound } from "next/navigation";
import { listHubEvents } from "@/lib/race-hub-data";
import {
  CZ_MONTHS,
  CZ_REGIONS,
  czMonthName,
  czRegionName,
  matchCzRegion,
  MIN_CZ_SUBHUB_RACES,
} from "@/lib/geo/cz-hubs";
import {
  countryDisplayName,
  isListedCountry,
} from "@/lib/geo/europe";
import { defaultLocale, locales, messages, type Locale } from "@/lib/i18n/messages";
import { absoluteUrl, brandedTitle, counted, fillCopy, hubCopy, inCountry, localeAlternates, localeOgImagePath, SITE_NAME, socialCard } from "@/lib/seo";
import { hubPath } from "@/lib/localized-paths";
import { addDaysIso, raceCopy, seasonLabel, seriesIn } from "@/lib/seo-race-copy";
import { HubJsonLd } from "@/components/seo/hub-json-ld";
import { CzHubGuide } from "@/components/seo/cz-hub-guide";
import { RaceLinkList } from "@/components/seo/race-link-list";
import { listCountryTallies, type HubDiscipline } from "@/lib/discipline-hubs";
import { disciplineLabel } from "@/lib/i18n/taxonomy";
import { DISCIPLINE_TREE } from "@/lib/taxonomy";
import { BrowseActions } from "@/components/browse/browse-actions";
import { BrowseHeader, BrowseIntro, DisciplineTile, TileGrid } from "@/components/browse/browse-ui";
import { CollectionGrid } from "@/components/browse/collection-grid";
import { SeriesGrid } from "@/components/browse/series-grid";
import { HubSkeleton } from "./hub-skeleton";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";

type Props = { searchParams: Promise<{ page?: string | string[] }>; params: Promise<{ locale: string; code: string }> };

/** Paginated variants share one weekly ISR window; rows come from the tagged hub cache. */
export const revalidate = 604800;

const getHubEvents = cache((code: string, today: string) =>
  listHubEvents({ countryCodes: [code], dateFrom: today, dateTo: addDaysIso(today, 365) }),
);

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { locale: raw, code: rawCode } = await params;
  const locale = (locales.includes(raw as Locale) ? raw : defaultLocale) as Locale;
  const code = rawCode.toUpperCase();
  // notFound() here, not just in the page: crawlers get the head before
  // `loading.tsx` streams, so this is where a real 404 status is still possible.
  if (!isListedCountry(code)) notFound();
  const where = inCountry(code, countryDisplayName(code, locale), locale);
  const copy = hubCopy[locale];
  // The visible title carries the query someone actually types — the country
  // name alone competes with the country, not with race calendars.
  const heading = `${fillCopy(copy.countryTitle, { in: where })} ${seasonLabel()} – ${raceCopy[locale].calendar}`;
  const description = fillCopy(copy.country, { in: where });
  // Match the rendered slice, including malformed and out-of-range requests.
  // The route already reads searchParams; catalogue rows retain their shared cache.
  const today = new Date().toISOString().slice(0, 10);
  const events = await getHubEvents(code, today);
  const { page } = paginateRaces(events, (await searchParams).page);
  const pagedHeading = page > 1 ? `${heading} (${page})` : heading;
  const pagedTitle = `${pagedHeading} · ${SITE_NAME}`;
  const pagePath = (l: Locale) => raceListPagePath(hubPath(l, code), String(page));
  const url = absoluteUrl(`/${locale}/${pagePath(locale)}`);
  return {
    title: brandedTitle(pagedHeading),
    description,
    alternates: {
      canonical: url,
      languages: localeAlternates(pagePath),
    },
    robots: events.length > 0 ? undefined : { index: false, follow: true },
    ...socialCard({
      title: pagedHeading,
      ogTitle: pagedTitle,
      description,
      url,
      localeKey: locale,
      imagePath: localeOgImagePath(locale),
      imageAlt: pagedTitle,
    }),
  };
}

export default async function CountryHubPage({ params, searchParams }: Props) {
  const { locale: raw, code: rawCode } = await params;
  if (!locales.includes(raw as Locale)) notFound();
  const code = rawCode.toUpperCase();
  if (!isListedCountry(code)) notFound();
  // searchParams stay inside Suspense so the route can still ISR on the CDN.
  return (
    <Suspense fallback={<HubSkeleton />}>
      <CountryHub locale={raw as Locale} code={code} searchParams={searchParams} />
    </Suspense>
  );
}

async function CountryHub({
  locale,
  code,
  searchParams,
}: {
  locale: Locale;
  code: string;
  searchParams: Promise<{ page?: string | string[] }>;
}) {
  const rawPage = (await searchParams).page;
  const t = messages[locale];
  const name = countryDisplayName(code, locale);
  const today = new Date().toISOString().slice(0, 10);
  // The whole coming year, every race a link: the hub is how a crawler — and
  // a reader planning a season — reaches the races beyond next month.
  const [events, tally] = await Promise.all([
    getHubEvents(code, today),
    listCountryTallies([code]).then((r) => r[0] ?? null).catch(() => null),
  ]);

  const paginated = paginateRaces(events, rawPage);
  const copy = hubCopy[locale];
  const rc = raceCopy[locale];
  const where = inCountry(code, name, locale);
  const heading = fillCopy(copy.countryTitle, { in: where });
  const seriesCount = seriesIn(events, locale).length;
  const disciplineOrder = DISCIPLINE_TREE.map(({ id }) => id);
  const families = (Object.entries(tally?.families ?? {}) as [HubDiscipline, number][])
    .sort((a, b) => disciplineOrder.indexOf(a[0]) - disciplineOrder.indexOf(b[0]));

  return (
    <article className="min-h-full bg-background">
      <HubJsonLd
        locale={locale}
        title={heading}
        description={fillCopy(copy.country, { in: where })}
        path={raceListPagePath(hubPath(locale, code), String(paginated.page))}
        breadcrumb={[{ name: rc.browse, path: hubPath(locale) }]}
        events={paginated.events.map((e) => ({
          name: e.name,
          slug: e.slug,
          startDate: e.startDate,
          place: e.location?.municipality ?? e.location?.name ?? null,
        }))}
      />
      <BrowseHeader
        locale={locale}
        crumbBandClassName="bg-surface"
        crumbs={[{ label: rc.browse, href: `/${locale}/${hubPath(locale)}` }, { label: name }]}
        actions={
          <BrowseActions
            locale={locale}
            mapHref={`/${locale}?country=${code}&dateFrom=${today}&dateTo=`}
            shareTitle={`${heading} ${seasonLabel()}`}
            sharePath={`/${locale}/${hubPath(locale, code)}`}
            location="country_hub"
            slug={code.toLowerCase()}
          />
        }
      />
      <div className="bg-surface">
        <div className="mx-auto max-w-3xl px-4 pb-8 pt-4 sm:px-6">
          <BrowseIntro
            title={`${heading} ${seasonLabel()}`}
            description={(() => {
              const races = counted(events.length, "race", locale);
              const discs = families.length ? counted(families.length, "discipline", locale) : null;
              const ser = seriesCount ? counted(seriesCount, "series", locale) : null;
              const extra = [discs, ser].filter(Boolean).join(" · ");
              return {
                cs: `${races}${extra ? ` (${extra})` : ""} ${inCountry(code, name, locale)} na nadcházejících 12 měsíců — s termíny, místy a odkazy na registraci.`,
                sk: `${races}${extra ? ` (${extra})` : ""} ${inCountry(code, name, locale)} na najbližších 12 mesiacov — s termínmi, miestami a odkazmi na registráciu.`,
                pl: `${races}${extra ? ` (${extra})` : ""} ${inCountry(code, name, locale)} na najbliższe 12 miesięcy — z terminami, miejscami i linkami do zapisów.`,
                de: `${races}${extra ? ` (${extra})` : ""} ${inCountry(code, name, locale)} in den nächsten 12 Monaten — mit Terminen, Orten und Anmeldelinks.`,
                en: `${races}${extra ? ` (${extra})` : ""} ${inCountry(code, name, locale)} over the next 12 months — with dates, venues and entry links.`,
              }[locale];
            })()}
          />
        </div>
      </div>
      <div className="mx-auto max-w-3xl px-4 pb-12 pt-2 sm:px-6">

        <CollectionGrid locale={locale} countryCode={code} />

        {families.length > 0 && (
          <TileGrid title={rc.disciplines} className="mt-8">
            {families.map(([family, n]) => (
              <DisciplineTile
                key={family}
                href={`/${locale}/${hubPath(locale, code, family)}`}
                family={family}
                name={disciplineLabel(family, locale)}
                count={counted(n, "race", locale)}
              />
            ))}
          </TileGrid>
        )}

        {code === "CZ" && events.length > 0 && (() => {
          const regionCounts = new Map<string, number>();
          const monthCounts = new Map<number, number>();
          for (const e of events) {
            const reg = matchCzRegion(e.location);
            if (reg) regionCounts.set(reg.slug, (regionCounts.get(reg.slug) ?? 0) + 1);
            const m = Number(e.startDate.slice(5, 7));
            if (m >= 1 && m <= 12) monthCounts.set(m, (monthCounts.get(m) ?? 0) + 1);
          }
          const regions = CZ_REGIONS.map((r) => ({ region: r, count: regionCounts.get(r.slug) ?? 0 })).filter((r) => r.count > 0);
          const months = CZ_MONTHS.map((m) => ({ month: m, count: monthCounts.get(m.month) ?? 0 })).filter((m) => m.count >= MIN_CZ_SUBHUB_RACES);
          return (
            <>
              {regions.length > 0 && (
                <section className="mt-8">
                  <h2 className="mb-3 text-base font-semibold">
                    {{ cs: "Podle kraje", sk: "Podľa kraja", pl: "Według regionu", de: "Nach Region", en: "By region" }[locale]}
                  </h2>
                  <div className="flex flex-wrap gap-2">
                    {regions.map(({ region, count }) => (
                      <Link
                        key={region.slug}
                        href={`/${locale}/${hubPath(locale, code, region.slug)}`}
                        className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-3 py-1.5 text-sm hover:border-foreground/30"
                      >
                        <span>{czRegionName(region, locale)}</span>
                        <span className="text-xs text-muted-foreground">{count}</span>
                      </Link>
                    ))}
                  </div>
                </section>
              )}
              {months.length > 0 && (
                <section className="mt-8">
                  <h2 className="mb-3 text-base font-semibold">
                    {{ cs: "Podle měsíce", sk: "Podľa mesiaca", pl: "Według miesiąca", de: "Nach Monat", en: "By month" }[locale]}
                  </h2>
                  <div className="flex flex-wrap gap-2">
                    {months.map(({ month, count }) => (
                      <Link
                        key={month.slug}
                        href={`/${locale}/${hubPath(locale, code, month.slug)}`}
                        className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-3 py-1.5 text-sm hover:border-foreground/30"
                      >
                        <span>{czMonthName(month, locale)}</span>
                        <span className="text-xs text-muted-foreground">{count}</span>
                      </Link>
                    ))}
                  </div>
                </section>
              )}
            </>
          );
        })()}

        {families.length === 0 && (
          <Empty className="mt-8 border-0 p-0 md:p-0">
            <EmptyHeader>
              <EmptyTitle>{t.noResults}</EmptyTitle>
              <EmptyDescription>{t.weekendNearYou}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}

        <SeriesGrid events={events} locale={locale} title={rc.series} className="mt-8" />

        {/* The list the comment above promises. Without it the races were only in
            the JSON-LD, and most race pages had no link in from anywhere. */}
        {events.length ? (
          <section className="mt-10">
            <h2 className="mb-3 text-lg font-semibold">{rc.allRaces}</h2>
            <RaceLinkList events={paginated.events} locale={locale} headingLevel="h3" />
            <RaceListPagination page={paginated.page} pages={paginated.pages} path={`/${locale}/${hubPath(locale, code)}`} locale={locale} />
          </section>
        ) : null}

        {code === "CZ" && <CzHubGuide locale={locale} topic="cz" showKidsTable />}
      </div>
    </article>
  );
}
