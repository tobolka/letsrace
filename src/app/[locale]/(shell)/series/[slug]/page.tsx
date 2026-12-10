import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { Bike, ChartNoAxesColumnIncreasing, Trophy, UserRound } from "lucide-react";
import { notFound } from "next/navigation";
import { getPublicSeriesRow, getSeriesBySlug } from "@/lib/events";
import { BadgeCheck } from "lucide-react";
import { organizerCopy } from "@/lib/i18n/organizer-copy";
import { defaultLocale, locales, messages, type Locale } from "@/lib/i18n/messages";
import { absoluteUrl, brandedTitle, counted, fillCopy, hubCopy, inCountry, localeAlternates, localeOgImagePath, SITE_NAME, socialCard } from "@/lib/seo";
import { hubPath, localePath } from "@/lib/localized-paths";
import { DESCRIPTION_MAX, raceCopy, seasonLabel } from "@/lib/seo-race-copy";
import { RaceLinkList } from "@/components/seo/race-link-list";
import { BrowseActions } from "@/components/browse/browse-actions";
import { BrowseHeader } from "@/components/browse/browse-ui";
import { disciplineColor } from "@/lib/map-visuals";
import { browseCrumbs, browsePlace } from "@/lib/browse-trail";
import { countryDisplayName, isListedCountry } from "@/lib/geo/europe";
import { HubJsonLd } from "@/components/seo/hub-json-ld";
import { RaceDetailMap } from "@/components/race/race-detail-map";
import { todayIso } from "@/lib/date-presets";
import { Button } from "@/components/ui/button";
import { RaceLinkRows, type RaceLink } from "@/components/race/race-link-rows";
import { ProfileHero } from "@/components/race/profile-hero";
import { FACT_COPY } from "@/lib/race-fact-copy";
import { SeriesSkeleton } from "./series-skeleton";
import { Badge } from "@/components/ui/badge";
import { ExplainedBadge } from "@/components/explore/explained-badge";
import { MetaRow } from "@/components/explore/meta-row";
import { AGE_CATEGORIES, formatEventCategoryLabel } from "@/lib/taxonomy";
import { ageCategoryHelp, ageCategoryLabel, disciplineLabel, raceLevelLabel } from "@/lib/i18n/taxonomy";
import { lastCheckedLabel } from "@/lib/trust";
import { competitionTypeLabel, seriesLabels, seriesTypeLabel } from "@/lib/series-copy";

/** Same as race details: CDN for a week; admin edits refresh the tag. */
export const revalidate = 604800;

type Props = { params: Promise<{ locale: string; slug: string }> };

/**
 * The words a series page is found by. The season is the series' own — the
 * years its rounds are in — not the calendar's, and a name that already
 * carries a year ("3Lions-GRAVEL-Cup 2026") is not given a second one.
 *
 * The description an editor wrote for a series is Czech; it leads the Czech
 * page and stays off the others, which used to show it to English and German
 * readers as their page's description.
 */
function seriesWords(data: NonNullable<Awaited<ReturnType<typeof getSeriesBySlug>>>, locale: Locale) {
  const copy = hubCopy[locale];
  const name = data.series.name;
  const years = data.events.map((e) => Number(e.startDate.slice(0, 4)));
  const first = years.length ? Math.min(...years) : null;
  const last = years.length ? Math.max(...years) : null;
  const season =
    first == null ? seasonLabel() : first === last ? String(first) : last === first + 1 ? `${first}/${String(last).slice(2)}` : `${first}–${last}`;
  const named = /\b20\d\d\b/.test(name) ? name : `${name} ${season}`;
  const generated = fillCopy(copy.series, { name, rounds: counted(data.events.length, "round", locale), season });
  const own = locale === "cs" ? data.series.description?.trim() || null : null;
  const description = own && `${own} ${generated}`.length <= DESCRIPTION_MAX ? `${own} ${generated}` : own ?? generated;
  return { title: fillCopy(copy.seriesTitle, { name: named }), description, generated, own, season };
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale: raw, slug } = await params;
  const locale = (locales.includes(raw as Locale) ? raw : defaultLocale) as Locale;
  const data = await getSeriesBySlug(slug);
  // notFound() here, not just in the page: crawlers get the head before
  // `loading.tsx` streams, so this is where a real 404 status is still possible.
  if (!data) notFound();
  const { title: heading, description } = seriesWords(data, locale);
  const title = `${heading} · ${SITE_NAME}`;
  const url = absoluteUrl(localePath(locale, `series/${slug}`));
  return {
    title: brandedTitle(heading),
    description,
    alternates: { canonical: url, languages: localeAlternates(`series/${slug}`) },
    ...socialCard({
      title: heading,
      ogTitle: title,
      description,
      url,
      localeKey: locale,
      imagePath: localeOgImagePath(locale),
      imageAlt: title,
    }),
    // Every round outside the countries we publish: the page lists nothing.
    ...(data.events.length === 0 ? { robots: { index: false, follow: true } } : {}),
  };
}

export default async function SeriesPage({ params }: Props) {
  const { locale: raw, slug } = await params;
  if (!locales.includes(raw as Locale)) notFound();
  // One row, before the skeleton streams: an unknown series is a real 404.
  if (!(await getPublicSeriesRow(slug))) notFound();
  return (
    <Suspense fallback={<SeriesSkeleton />}>
      <Series locale={raw as Locale} slug={slug} />
    </Suspense>
  );
}

async function Series({ locale, slug }: { locale: Locale; slug: string }) {
  const data = await getSeriesBySlug(slug);
  if (!data) notFound();
  const t = messages[locale];
  const today = new Date().toISOString().slice(0, 10);
  const upcoming = data.events.filter((e) => e.startDate >= today);
  const past = data.events.filter((e) => e.startDate < today);
  const rc = raceCopy[locale];
  const oc = organizerCopy[locale];
  const countries = [...new Set(data.events.map((e) => e.location?.countryCode).filter((c): c is string => Boolean(c) && isListedCountry(c!)))];

  const copy = hubCopy[locale];
  const words = seriesWords(data, locale);
  const heading = words.title;
  // The series' own pages, in the same rows a race page uses: its website, then where the data came from.
  const seriesHost = (url: string) => {
    try {
      return new URL(url).hostname.replace(/^www\./, "");
    } catch {
      return url;
    }
  };
  const seriesLinks: RaceLink[] = [
    data.series.websiteUrl ? { href: data.series.websiteUrl, label: t.seriesWebsite, kind: "website", external: true } : null,
    data.series.facebookUrl ? { href: data.series.facebookUrl, label: "Facebook", kind: "facebook", external: true } : null,
    data.series.sourceUrl
      ? { href: data.series.sourceUrl, label: seriesHost(data.series.sourceUrl), kind: "listing", external: true }
      : null,
  ]
    .filter((l): l is RaceLink => Boolean(l))
    .filter((l, i, all) => all.findIndex((x) => x.href === l.href) === i);

  return (
    <article className="min-h-full bg-background">
      <HubJsonLd
        locale={locale}
        title={heading}
        description={words.description}
        path={`series/${slug}`}
        events={upcoming.map((e) => ({
          name: e.name,
          slug: e.slug,
          startDate: e.startDate,
          place: e.location?.municipality ?? e.location?.name ?? null,
        }))}
      />
      <BrowseHeader
        locale={locale}
        crumbBandClassName="bg-surface"
        crumbs={[...browseCrumbs(locale, browsePlace(data.events)), { label: data.series.name }]}
        actions={
          <BrowseActions
            locale={locale}
            mapHref={`/${locale}?series=${data.series.slug}&dateFrom=${todayIso()}&dateTo=`}
            shareTitle={data.series.name}
            sharePath={localePath(locale, `series/${data.series.slug}`)}
            location="series_page"
            slug={data.series.slug}
          />
        }
      />
      <div className="bg-surface">
        <div className="mx-auto max-w-3xl px-4 pb-8 pt-4 sm:px-6">
          <ProfileHero
            coverUrl={data.series.ogImageUrl}
            coverAlt={data.series.name}
            coverBadge={
              <Badge className="gap-1.5 bg-background/90 px-2.5 py-1 text-xs font-medium text-foreground shadow-xs backdrop-blur-sm">
                <Trophy className="size-3.5 text-muted-foreground" aria-hidden />
                {t.seriesFilter}
              </Badge>
            }
            iconUrl={data.series.iconUrl}
            accentColor={disciplineColor(data.series.disciplines.length ? data.series.disciplines : (data.events[0]?.disciplines ?? []))}
            fallbackIcon={<Trophy className="size-7 text-muted-foreground" aria-hidden />}
            title={data.series.name}
            badge={
              data.series.organizerVerified ? (
                <span title={oc.badgeHelp} aria-label={oc.badge}>
                  <BadgeCheck className="size-5 text-sky-600 dark:text-sky-400" aria-hidden />
                </span>
              ) : undefined
            }
            subtitle={
              <p className="max-w-xl text-pretty text-sm leading-relaxed text-muted-foreground">
                {words.own ?? [data.events.length ? counted(data.events.length, "round", locale) : null, words.season ? fillCopy(seriesLabels(locale).season, { season: words.season }) : null, ...countries.map((c) => countryDisplayName(c, locale))].filter(Boolean).join(" · ")}
              </p>
            }
            meta={<SeriesFacts series={data.series} season={words.season} locale={locale} />}
          />
        </div>
      </div>

      <div className="mx-auto max-w-3xl px-4 pb-12 pt-2 sm:px-6">
        {seriesLinks.length ? <h2 className="mt-6 mb-2 text-[13px] font-semibold">{FACT_COPY[locale].links}</h2> : null}
        <RaceLinkRows
          links={seriesLinks}
          websiteIconUrl={data.series.iconUrl}
          analytics={{ slug, seriesSlug: slug, location: "series_page", presentation: "page" }}
        />
        {upcoming.length > 0 && (
          <section className="mt-8">
            <h2 className="mb-3 text-lg font-semibold">{rc.upcoming}</h2>
            <RaceLinkList events={upcoming} locale={locale} headingLevel="h3" seriesSlug={slug} />
          </section>
        )}
        <section className="mt-8">
          <RaceDetailMap events={upcoming.length ? upcoming : data.events} locale={locale} href={`/${locale}?series=${data.series.slug}&dateFrom=${todayIso()}&dateTo=`} label={t.viewOnMap} />
        </section>
        {past.length > 0 && (
          <section className="mt-10">
            <h2 className="mb-3 text-lg font-semibold">{rc.pastRounds}</h2>
            <RaceLinkList events={past} locale={locale} groupByMonth={false} seriesSlug={slug} />
          </section>
        )}
        {countries.length > 0 && (
          <nav aria-label={rc.byCountry} className="mt-10 flex flex-wrap gap-2">
            {countries.map((c) => (
              <Button key={c} asChild variant="outline" size="sm">
                <Link href={`/${locale}/${hubPath(locale, c)}`}>
                  {fillCopy(copy.countryTitle, { in: inCountry(c, countryDisplayName(c, locale), locale) })}
                </Link>
              </Button>
            ))}
          </nav>
        )}
        {lastCheckedLabel(data.series.lastSeenAt, locale, t.trustChecked) ? (
          <p className="mt-8 text-xs text-muted-foreground">
            <time className="tabular-nums" dateTime={data.series.lastSeenAt ?? undefined}>
              {lastCheckedLabel(data.series.lastSeenAt, locale, t.trustChecked)}
            </time>
          </p>
        ) : null}
      </div>
    </article>
  );
}

/**
 * The series at a glance, in the rows a race page uses: who it is for, what
 * kind of racing, how high it reaches, what kind of series it is and its
 * season — then where we read it and when.
 */
function SeriesFacts({
  series,
  season,
  locale,
}: {
  series: NonNullable<Awaited<ReturnType<typeof getSeriesBySlug>>>["series"];
  /** The years its rounds are in, as the page's title gives them — not the stored season, which lags. */
  season: string;
  locale: Locale;
}) {
  const t = messages[locale];
  const labels = seriesLabels(locale);
  const who = formatEventCategoryLabel(
    { audience: series.audience, ageCategories: series.ageCategories },
    { kids: t.kids, youth: t.youth, adults: t.adults },
    (id) => ageCategoryLabel(id, locale),
  );
  const whoChips = who ? who.split(" · ").filter(Boolean) : [];
  const helpFor = (label: string) => {
    const id = AGE_CATEGORIES.find((c) => ageCategoryLabel(c, locale) === label);
    return id ? ageCategoryHelp(id, locale) : "";
  };
  const disciplines = series.disciplines.map((d) => disciplineLabel(d, locale)).filter(Boolean);
  const kind = [seriesTypeLabel(series.seriesType, locale), competitionTypeLabel(series.competitionType, locale)].filter(
    (v): v is string => Boolean(v),
  );

  return (
    <div className="flex flex-col gap-3">
      {whoChips.length ? (
        <MetaRow icon={<UserRound />} label={t.audience}>
          {whoChips.map((chip) => (
            <ExplainedBadge key={chip} explanation={helpFor(chip)} className={series.ageCategoriesConfirmed ? undefined : "border-dashed"}>
              {chip}
            </ExplainedBadge>
          ))}
          {series.ageCategoriesConfirmed ? null : (
            <span className="text-xs text-muted-foreground" title={t.ageUnconfirmedHelp}>
              {t.ageGuessed}
            </span>
          )}
        </MetaRow>
      ) : null}
      {disciplines.length ? (
        <MetaRow icon={<Bike />} label={t.formatLabel}>
          {disciplines.map((d) => (
            <Badge key={d} variant="outline">{d}</Badge>
          ))}
        </MetaRow>
      ) : null}
      {series.level ? (
        <MetaRow icon={<ChartNoAxesColumnIncreasing />} label={t.levelFilter}>
          <Badge variant="outline">{raceLevelLabel(series.level, locale)}</Badge>
        </MetaRow>
      ) : null}
      {kind.length || season ? (
        <MetaRow icon={<Trophy />} label={labels.kind}>
          {kind.map((k) => (
            <Badge key={k} variant="outline">{k}</Badge>
          ))}
          {season ? <span className="text-sm text-muted-foreground">{labels.season.replace("{season}", season)}</span> : null}
        </MetaRow>
      ) : null}
    </div>
  );
}
