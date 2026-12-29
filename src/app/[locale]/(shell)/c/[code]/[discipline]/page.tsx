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
import {
  czMonthHeading,
  czMonthName,
  czRegionHeading,
  czRegionName,
  findCzMonth,
  findCzRegion,
  matchCzRegion,
  MIN_CZ_SUBHUB_RACES,
  type CzMonth,
  type CzRegion,
} from "@/lib/geo/cz-hubs";
import { disciplineLabel } from "@/lib/i18n/taxonomy";
import { BrowseActions } from "@/components/browse/browse-actions";
import { BrowseHeader, BrowseIntro } from "@/components/browse/browse-ui";
import { SeriesGrid } from "@/components/browse/series-grid";
import { RaceDetailMap } from "@/components/race/race-detail-map";
import { addDaysIso, raceCopy, seasonLabel, seriesIn } from "@/lib/seo-race-copy";
import { RaceLinkList } from "@/components/seo/race-link-list";
import { HubJsonLd } from "@/components/seo/hub-json-ld";
import { CzHubGuide } from "@/components/seo/cz-hub-guide";
import { HubSkeleton } from "../hub-skeleton";

/** Paginated variants share one weekly ISR window; rows come from the tagged hub cache. */
export const revalidate = 604800;

type Props = { searchParams: Promise<{ page?: string | string[] }>; params: Promise<{ locale: string; code: string; discipline: string }> };

type SubHub =
  | { kind: "discipline"; slug: HubDiscipline }
  | { kind: "cz_region"; slug: string; region: CzRegion }
  | { kind: "cz_month"; slug: string; month: CzMonth };

function resolveSubHub(code: string, rawSlug: string): SubHub | null {
  const slug = rawSlug.toLowerCase();
  if (isHubDiscipline(slug)) return { kind: "discipline", slug };
  if (code === "CZ") {
    const region = findCzRegion(slug);
    if (region) return { kind: "cz_region", slug: region.slug, region };
    const month = findCzMonth(slug);
    if (month) return { kind: "cz_month", slug: month.slug, month };
  }
  return null;
}

async function load(rawLocale: string, rawCode: string, rawDiscipline: string) {
  const locale = (locales.includes(rawLocale as Locale) ? rawLocale : defaultLocale) as Locale;
  const code = rawCode.toUpperCase();
  if (!isListedCountry(code)) return null;
  const sub = resolveSubHub(code, rawDiscipline);
  if (!sub) return null;

  const today = new Date().toISOString().slice(0, 10);
  if (sub.kind === "discipline") {
    const events = await listHubEvents({
      countryCodes: [code],
      disciplines: disciplineLeaves(sub.slug),
      dateFrom: today,
      dateTo: addDaysIso(today, 365),
    });
    return { locale, code, sub, events };
  }

  const allCz = await listHubEvents({
    countryCodes: ["CZ"],
    dateFrom: today,
    dateTo: addDaysIso(today, 365),
  });
  const events = sub.kind === "cz_region"
    ? allCz.filter((e) => matchCzRegion(e.location)?.slug === sub.region.slug)
    : allCz.filter((e) => Number(e.startDate.slice(5, 7)) === sub.month.month);
  return { locale, code, sub, events };
}

function subHubCopy(locale: Locale, code: string, sub: SubHub, raceCount: number) {
  const name = countryDisplayName(code, locale);
  const where = inCountry(code, name, locale);
  const races = counted(raceCount, "race", locale);
  if (sub.kind === "discipline") {
    const copy = disciplineCopy(locale, sub.slug);
    return {
      heading: fillCopy(copy.title, { in: where }),
      description: fillCopy(copy.description, { in: where, races }),
      crumbLabel: disciplineLabel(sub.slug, locale),
      minRaces: MIN_RACES,
    };
  }
  if (sub.kind === "cz_region") {
    const heading = czRegionHeading(sub.region, locale);
    const description = locale === "cs"
      ? `${races} ${sub.region.inCs} na sezónu ${seasonLabel()} — silnice, MTB, gravel, cyklokros i dětské závody. Termíny, místa startu, kategorie a přihlášky.`
      : `${races} ${sub.region.inEn} for ${seasonLabel()} — road, MTB, gravel, cyclocross and kids' races. Dates, venues, categories and entry links.`;
    return {
      heading,
      description,
      crumbLabel: czRegionName(sub.region, locale),
      minRaces: MIN_CZ_SUBHUB_RACES,
    };
  }
  const heading = czMonthHeading(sub.month, locale);
  const description = locale === "cs"
    ? `${races} v Česku ${sub.month.inCs} ${seasonLabel()} — přehled všech silničních, MTB, gravelových i dětských závodů s termíny, místy a odkazy na registraci.`
    : `${races} in Czechia ${sub.month.inEn} ${seasonLabel()} — road, MTB, gravel and kids' cycling races with dates, venues and entry links.`;
  return {
    heading,
    description,
    crumbLabel: czMonthName(sub.month, locale),
    minRaces: MIN_CZ_SUBHUB_RACES,
  };
}

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { locale: rawLocale, code: rawCode, discipline: rawDiscipline } = await params;
  const data = await load(rawLocale, rawCode, rawDiscipline);
  // notFound() here, not just in the page: crawlers get the head before
  // `loading.tsx` streams, so this is where a real 404 status is still possible.
  if (!data) notFound();

  const { locale, code, sub, events } = data;
  const meta = subHubCopy(locale, code, sub, events.length);
  const heading = `${meta.heading} ${seasonLabel()} – ${raceCopy[locale].calendar}`;
  const description = meta.description;
  const { page } = paginateRaces(events, (await searchParams).page);
  const pagedHeading = page > 1 ? `${heading} (${page})` : heading;
  const pagePath = (l: Locale) => raceListPagePath(hubPath(l, code, sub.slug), String(page));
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
    robots: events.length >= meta.minRaces ? undefined : { index: false, follow: true },
  };
}

export default async function DisciplineHubPage({ params, searchParams }: Props) {
  const { locale: rawLocale, code: rawCode, discipline: rawDiscipline } = await params;
  if (!locales.includes(rawLocale as Locale)) notFound();
  // Checked before the skeleton streams, so an unknown address is a real 404.
  const code = rawCode.toUpperCase();
  if (!isListedCountry(code) || !resolveSubHub(code, rawDiscipline)) notFound();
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

  const { locale, code, sub, events } = data;
  const seriesCount = seriesIn(events, locale).length;
  const paginated = paginateRaces(events, (await searchParams).page);
  const t = messages[locale];
  const rc = raceCopy[locale];
  const name = countryDisplayName(code, locale);
  const where = inCountry(code, name, locale);
  const meta = subHubCopy(locale, code, sub, events.length);
  const heading = meta.heading;
  const countryHeading = fillCopy(hubCopy[locale].countryTitle, { in: where });
  const today = new Date().toISOString().slice(0, 10);
  const mapHref = sub.kind === "discipline"
    ? `/${locale}?country=${code}&disciplines=${sub.slug}&dateFrom=${today}&dateTo=`
    : `/${locale}?country=${code}&dateFrom=${today}&dateTo=`;

  return (
    <article className="min-h-full bg-background">
      <HubJsonLd
        locale={locale}
        title={heading}
        description={meta.description}
        path={raceListPagePath(hubPath(locale, code, sub.slug), String(paginated.page))}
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
        crumbBandClassName="bg-surface"
        crumbs={[
          { label: rc.browse, href: `/${locale}/${hubPath(locale)}` },
          { label: name, href: `/${locale}/${hubPath(locale, code)}` },
          { label: meta.crumbLabel },
        ]}
        actions={
          <BrowseActions
            locale={locale}
            mapHref={mapHref}
            shareTitle={`${heading} ${seasonLabel()}`}
            sharePath={`/${locale}/${hubPath(locale, code, sub.slug)}`}
            location="discipline_hub"
            slug={`${code.toLowerCase()}-${sub.slug}`}
          />
        }
      />
      <div className="bg-surface">
        <div className="mx-auto max-w-3xl px-4 pb-8 pt-4 sm:px-6">
          <BrowseIntro
            title={`${heading} ${seasonLabel()}`}
            description={meta.description}
          />
        </div>
      </div>
      <div className="mx-auto max-w-3xl px-4 pb-12 pt-2 sm:px-6">

        {paginated.events.length > 0 ? (
          <section className="mt-8">
            <RaceDetailMap events={paginated.events} locale={locale} href={mapHref} label={t.viewOnMap} />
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
            <RaceListPagination page={paginated.page} pages={paginated.pages} path={`/${locale}/${hubPath(locale, code, sub.slug)}`} locale={locale} />
          </section>
        ) : null}

        {code === "CZ" && sub.kind === "discipline" && (sub.slug === "mtb" || sub.slug === "road" || sub.slug === "gravel" || sub.slug === "cx") && (
          <CzHubGuide locale={locale} topic={sub.slug} />
        )}

      </div>
    </article>
  );
}
