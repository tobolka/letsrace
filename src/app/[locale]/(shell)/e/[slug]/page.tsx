import type { Metadata } from "next";
import { getRaceEditionLinks } from "@/lib/race-editions";
import { cache, Suspense } from "react";
import Link from "next/link";
import { notFound, permanentRedirect } from "next/navigation";
import { format, parseISO } from "date-fns";
import { BadgeCheck, Bike, CalendarHeart, ChartNoAxesColumnIncreasing, Trophy, UserRound } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { ExplainedBadge } from "@/components/explore/explained-badge";
import { MetaRow } from "@/components/explore/meta-row";
import { findRacesForMissingSlug, getPublicEventBySlug, getSeriesBySlug, hostOfUrl, listOrganiserRaces, type EventListItem } from "@/lib/events";
import { listNearbyRaces } from "@/lib/nearby-races";
import { RaceWeather, RaceWeatherSection } from "@/components/race/race-weather";
import { windyLabel, windyUrl } from "@/lib/windy";
import { categoryDetail, distinctCategories } from "@/lib/category-detail";
import { roundOf } from "@/lib/series-rounds";
import { raceHolidays } from "@/lib/holidays";
import { birthYears } from "@/lib/birth-years";
import { organizerCopy } from "@/lib/i18n/organizer-copy";
import { asLocale, defaultLocale, locales, messages, type Locale } from "@/lib/i18n/messages";
import { AGE_CATEGORIES, UCI_CLASS_LABELS, type UciClass, formatEventCategoryLabel } from "@/lib/taxonomy";
import { ageCategoryHelp, ageCategoryLabel, disciplineLabel, raceLevelLabel, uciClassHelp } from "@/lib/i18n/taxonomy";
import { absoluteUrl, brandedTitle, fillCopy, hubCopy, localeAlternates, raceOgImagePath, SITE_NAME, socialCard } from "@/lib/seo";
import { hubPath, localePath } from "@/lib/localized-paths";
import { czRegionName, matchCzRegion } from "@/lib/geo/cz-hubs";
import { fill, raceCopy, raceDescription, raceSummary, raceTitle, unshout } from "@/lib/seo-race-copy";
import { RaceLinkList } from "@/components/seo/race-link-list";
import { BrowseHeader } from "@/components/browse/browse-ui";
import { disciplineColor, disciplineIcon, DISCIPLINE_FAMILY_ICONS } from "@/lib/map-visuals";
import { browseCrumbs, browsePlace } from "@/lib/browse-trail";
import { disciplineLeaves as disciplineLeavesOf, isHubDiscipline, listQualifyingHubs, type HubDiscipline } from "@/lib/discipline-hubs";
import { dateFnsLocale } from "@/lib/i18n/dates";
import { countryDisplayName, isListedCountry } from "@/lib/geo/europe";
import { EventJsonLd } from "@/components/seo/event-json-ld";
import { PracticalRaceFacts } from "@/components/race/practical-race-facts";
import { RaceLinkRows, type RaceLink } from "@/components/race/race-link-rows";
import { ProfileHero } from "@/components/race/profile-hero";
import { FACT_COPY } from "@/lib/race-fact-copy";
import { buildRaceLinks, raceDestination } from "@/lib/race-links";
import { RacePageView } from "@/components/analytics/race-page-view";
import { Button } from "@/components/ui/button";
import { eventMapPath } from "@/lib/event-url";
import { RaceTimePlace } from "@/components/race/race-time-place";
import { RaceDetailMap } from "@/components/race/race-detail-map";
import { RaceActions } from "@/components/race/race-actions";
import { RacePlanNoteCard } from "@/components/race/race-plan-note-card";
import { RaceReportDialog } from "@/components/race/race-report-dialog";
import { RiderCategoryLine } from "@/components/race/rider-category-line";
import { SameDayNote } from "@/components/race/same-day-note";
import { googleDirectionsUrl } from "@/components/explore/event-detail-model";
import { lastCheckedLabel } from "@/lib/trust";
import { RaceSkeleton } from "./race-skeleton";
import { racePlace } from "@/lib/race-place";

// Race HTML is cached by the Worker. On a miss use the current detail
// instead of serving a second, independently stale HTML snapshot.
export const revalidate = 0;

const findMissing = cache((slug: string) =>
  findRacesForMissingSlug(slug).catch(() => ({ match: null })),
);

type Props = {
  params: Promise<{ locale: string; slug: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale: raw, slug } = await params;
  const locale = (locales.includes(raw as Locale) ? raw : defaultLocale) as Locale;
  const event = await getPublicEventBySlug(slug);
  if (!event) {
    // Same answer as the page: the edition that replaced it, or 404.
    const { match } = await findMissing(slug);
    if (match) permanentRedirect(localePath(locale, `e/${match.slug}`));
    notFound();
  }

  // What someone types: the race, its year, the kind of racing and the town —
  // and a description that says what is on the page (classes, entry, rules).
  const title = raceTitle(event, locale);
  const description = raceDescription(event, locale);
  const url = absoluteUrl(localePath(locale, `e/${event.slug}`));

  return {
    title: brandedTitle(title),
    description,
    alternates: {
      canonical: url,
      languages: localeAlternates(`e/${event.slug}`),
    },
    ...socialCard({
      title,
      description,
      url,
      localeKey: locale,
      imagePath: raceOgImagePath(locale, event.slug),
      imageAlt: `${event.name} — ${SITE_NAME}`,
      imageSize: { width: 1200, height: 630 },
    }),
  };
}

export default async function EventPage({ params }: Props) {
  const { locale: raw, slug } = await params;
  if (!locales.includes(raw as Locale)) notFound();
  const locale = raw as Locale;
  const event = await getPublicEventBySlug(slug);
  if (!event) {
    // An old edition's address goes to the race that replaced it; anything
    // else is a real 404 — decided before the skeleton streams a 200.
    // `not-found.tsx` beside this page offers the races it may have meant.
    const { match } = await findMissing(slug);
    if (match) permanentRedirect(localePath(locale, `e/${match.slug}`));
    notFound();
  }
  if (event.slug !== slug) permanentRedirect(localePath(locale, `e/${event.slug}`));
  return (
    <Suspense fallback={<RaceSkeleton />}>
      <Race locale={locale} event={event} />
    </Suspense>
  );
}

async function Race({ locale, event }: { locale: Locale; event: EventListItem }) {
  const t = messages[locale];
  const rc = raceCopy[locale];
  const oc = organizerCopy[locale];
  const today = new Date().toISOString().slice(0, 10);
  const isPast = (event.endDate ?? event.startDate) < today;
  const place =
    [racePlace(event), event.location?.countryCode]
      .filter(Boolean)
      .join(" · ") || "—";
  // In the reader's language: "sobota 26. září 2026", not "Saturday 26 September".
  const df = dateFnsLocale(locale);
  const dateLabel =
    format(parseISO(event.startDate), "EEEE PPP", { locale: df }) +
    (event.endDate && event.endDate !== event.startDate
      ? ` – ${format(parseISO(event.endDate), "PPP", { locale: df })}`
      : "");
  const whoLabel = formatEventCategoryLabel(
    event,
    { kids: t.kids, youth: t.youth, adults: t.adults },
    (id) => ageCategoryLabel(id, locale),
  );
  const levelLabel = event.level ? raceLevelLabel(event.level, locale) : null;
  const mapHref = eventMapPath(locale, event, { upcoming: true });
  const checkedText = lastCheckedLabel(event.lastSeenAt, locale, t.trustChecked);
  // Only markets that actually have a hub page — linking to a 404 is worse than
  // not linking.
  const rawCountry = event.location?.countryCode ?? null;
  const hubCountry = rawCountry && isListedCountry(rawCountry) ? rawCountry : null;
  const countryName = hubCountry ? countryDisplayName(hubCountry, locale) : null;
  const whoChips = whoLabel ? whoLabel.split(" · ").filter(Boolean) : [];
  // The ages a chip stands for, by its label: "Junior" → "17–18 let".
  const categoryOf = (label: string) => AGE_CATEGORIES.find((c) => ageCategoryLabel(c, locale) === label);
  // Birth years only where the categories are the organiser's, this year or last.
  const showYears = event.ageConfidence === "explicit" || event.ageConfidence === "previous";
  const yearsFor = (label: string) => {
    const id = categoryOf(label);
    return id && showYears ? birthYears(id, event.startDate, event.disciplines, locale) : null;
  };
  const ageHintFor = (label: string) => {
    const id = categoryOf(label);
    if (!id) return "";
    const years = yearsFor(label);
    return [ageCategoryHelp(id, locale), years ? fill(rc.bornIn, { years }) : null].filter(Boolean).join(" · ");
  };
  const discChips = event.disciplines.slice(0, 4).map((d) => disciplineLabel(d, locale)).filter(Boolean);
  const spot = raceDestination(event);
  const upcoming = !isPast && event.status !== "cancelled";
  const links: RaceLink[] = buildRaceLinks(event, locale, {
    documents: event.practicalDetails?.documents,
    routes: event.practicalDetails?.routes,
    forecast: upcoming && spot ? { href: windyUrl(spot.lat, spot.lng), label: windyLabel(locale) } : null,
  });
  // The series already has its own row next to the round number.
  const pageLinks = links.filter(link => link.kind !== "series");

  // What links this page into the rest of the site: its series' other rounds,
  // similar races nearby, and the hub for its kind of racing.
  const here = event.location;
  const [seriesData, hubs, nearby, editions, organiserRaces, holidays] = await Promise.all([
    event.series ? getSeriesBySlug(event.series.slug).catch(() => null) : Promise.resolve(null),
    hubCountry ? listQualifyingHubs([hubCountry]).catch(() => []) : Promise.resolve([]),
    // A race already run still points on to the next ones like it.
    listNearbyRaces(event, today).catch(() => []),
    getRaceEditionLinks(event).catch((error: unknown) => {
      console.error("race_edition_links_failed", event.slug, error);
      return { previous: [], next: [] };
    }),
    listOrganiserRaces(event).catch(() => []),
    isPast
      ? Promise.resolve([] as string[])
      : raceHolidays({ startDate: event.startDate, endDate: event.endDate, countryCode: event.location?.countryCode ?? null }, locale).catch(() => []),
  ]);
  const categories = distinctCategories(event.categories ?? []);
  // One row per website: a calendar we read several pages of is one source,
  // shown under the most trustworthy kind it was read as.
  const sources = [...(event.sources ?? [])]
    .sort((a, b) => SOURCE_ORDER.indexOf(a.kind) - SOURCE_ORDER.indexOf(b.kind))
    .filter((s, i, all) => all.findIndex((o) => hostOf(o.url) === hostOf(s.url)) === i);
  const otherRounds = (seriesData?.events ?? []).filter((e) => e.id !== event.id);
  // Which round of its season this race is, counted over the rounds we list.
  const round = seriesData ? roundOf(event.id, [...otherRounds, event]) : null;
  const upcomingRounds = otherRounds.filter((e) => e.startDate >= today);
  const rounds = (upcomingRounds.length ? upcomingRounds : otherRounds).slice(0, 12);
  const hub = hubs.find((h) => event.disciplines.some((d) => isHubDiscipline(h.discipline) && disciplineMatches(h.discipline, d)));
  const czRegion = hubCountry === "CZ" ? matchCzRegion(event.location) : null;

  return (
    <article className="relative min-h-full bg-background" data-race-revision={event.publicRevision ?? undefined} data-race-id={event.id}>
      {event.status === "cancelled" && (
        <p role="status" className="mx-auto max-w-5xl px-4 py-4 font-semibold text-destructive">
          {{ cs: "Tento závod je zrušený.", en: "This race is cancelled.", sk: "Tieto preteky sú zrušené.", pl: "Ten wyścig został odwołany.", de: "Dieses Rennen wurde abgesagt." }[locale]}
        </p>
      )}
      <RacePageView raceId={event.id} slug={event.slug} hasRegistration={Boolean(event.registrationUrl)} hasPrimaryOutbound={Boolean(event.registrationUrl || event.websiteUrl || event.listingUrl || event.regulationsUrl)} isPast={isPast} />
      {/* Show raw organiser description only when the event's country language matches the page locale; otherwise use the localized summary so Czech/German text does not leak onto English/other pages. */}
      <EventJsonLd
        event={event}
        locale={locale}
        description={(() => {
          const cc = event.location?.countryCode?.toUpperCase();
          const sameLanguage = (cc === "CZ" && locale === "cs") || (cc === "SK" && (locale === "sk" || locale === "cs")) || (cc === "PL" && locale === "pl") || ((cc === "DE" || cc === "AT" || cc === "CH") && locale === "de");
          return (sameLanguage ? event.description?.trim() : null) || raceSummary(event, locale).join(" ");
        })()}
        breadcrumb={[
          { name: SITE_NAME, path: "" },
          ...(hubCountry && countryName ? [{ name: countryName, path: hubPath(locale, hubCountry) }] : []),
          ...(czRegion ? [{ name: czRegionName(czRegion, locale), path: hubPath(locale, "CZ", czRegion.slug) }] : []),
          ...(hubCountry && hub ? [{ name: disciplineLabelForHub(locale, hub.discipline), path: hubPath(locale, hubCountry, hub.discipline) }] : []),
          { name: event.name, path: `e/${event.slug}` },
        ]}
      />

      <BrowseHeader
        locale={locale}
        crumbBandClassName="bg-surface"
        crumbs={[
          ...browseCrumbs(locale, browsePlace([event])),
          ...(event.series ? [{ label: event.series.name, href: localePath(locale, `series/${event.series.slug}`), shrink: true }] : []),
          { label: event.name },
        ]}
        actions={
          <RaceActions
            event={event}
            locale={locale}
            layout="row"
            location="race_page"
            show={!upcoming ? ["directions", "share", "map"] : ["directions", "plan", "share", "map"]}
            directionsUrl={googleDirectionsUrl(spot, "")}
            mapHref={spot ? mapHref : ""}
          />
        }
      />
      <div className="bg-surface">
        <div className="relative mx-auto max-w-3xl px-4 pb-6 pt-1 sm:px-6 sm:pt-4">
          {(() => {
            const accent = disciplineColor(event.disciplines);
            const glyph = DISCIPLINE_FAMILY_ICONS[disciplineIcon(event.disciplines)];
            return (
              <ProfileHero
                coverUrl={event.ogImageUrl ?? event.series?.ogImageUrl}
                coverAlt={unshout(event.name)}
                coverBadge={<><Bike aria-hidden />{t.colName}</>}
                iconUrl={event.iconUrl ?? event.series?.iconUrl}
                accentColor={accent}
                fallbackIcon={glyph ? (
                  <span aria-hidden className="size-7 sm:size-9" style={{ backgroundColor: accent, mask: `url(${glyph}) center / contain no-repeat` }} />
                ) : <Bike className="size-7" style={{ color: accent }} aria-hidden />}
                title={unshout(event.name)}
                badge={
                  event.organizerVerified ? (
                    <span title={oc.badgeHelp} aria-label={oc.badge}>
                      <BadgeCheck className="size-5 text-sky-600 dark:text-sky-400" aria-hidden />
                    </span>
                  ) : undefined
                }
                subtitle={
                  <>
                    <RaceTimePlace
                      startDate={event.startDate}
                      dateLabel={dateLabel}
                      placeLabel={place}
                      placeUrl={spot && place !== "—" ? `https://www.google.com/maps/search/?api=1&query=${spot.lat},${spot.lng}` : null}
                      discChips={discChips}
                      formatLabel={t.formatLabel}
                    />
                    {isPast ? <p className="mt-1.5 text-sm font-medium">{rc.taken}</p> : null}
                  </>
                }
                meta={
                  <div className="flex flex-col gap-3">
                    <MetaRow icon={<UserRound />} label={t.audience}>
                      {whoChips.length > 0 ? (
                        <>
                          {whoChips.map((chip) => (
                            <ExplainedBadge
                              key={chip}
                              explanation={ageHintFor(chip)}
                              className={event.ageConfidence === "explicit" ? undefined : "border-dashed"}
                            >
                              {chip}
                              {yearsFor(chip) ? <span className="ml-1 font-normal tabular-nums text-muted-foreground">{yearsFor(chip)}</span> : null}
                            </ExplainedBadge>
                          ))}
                          {event.ageConfidence === "explicit" ? null : (
                            <span className="text-xs text-muted-foreground" title={t.ageUnconfirmedHelp}>
                              {event.ageConfidence === "previous" ? t.ageLastYear : t.ageGuessed}
                            </span>
                          )}
                        </>
                      ) : (
                        <span className="text-sm text-muted-foreground">{t.whoUnknown}</span>
                      )}
                    </MetaRow>
                    {levelLabel || event.uciClass ? (
                      <MetaRow icon={<ChartNoAxesColumnIncreasing />} label={t.levelFilter}>
                        {levelLabel ? <Badge variant="outline">{levelLabel}</Badge> : null}
                        {event.uciClass ? (
                          <ExplainedBadge explanation={uciClassHelp(event.uciClass, locale)}>UCI {UCI_CLASS_LABELS[event.uciClass as UciClass] ?? event.uciClass.toUpperCase()}</ExplainedBadge>
                        ) : null}
                      </MetaRow>
                    ) : null}
                    {event.series ? (
                      <MetaRow icon={<Trophy />} label={t.seriesFilter}>
                        <Button asChild variant="outline" size="xs" className="max-w-full min-w-0 shrink justify-start overflow-hidden bg-background">
                          <Link href={localePath(locale, `series/${event.series.slug}`)} title={event.series.name} className="min-w-0">
                            <span className="truncate">{event.series.name}</span>
                            {round ? (
                              <span className="ml-1 shrink-0 font-normal tabular-nums text-muted-foreground">{fill(round.of == null ? rc.round : rc.roundOf, { n: String(round.n), of: String(round.of ?? "") })}</span>
                            ) : null}
                          </Link>
                        </Button>
                      </MetaRow>
                    ) : null}
                    {!isPast && event.status !== "cancelled" && here?.lat != null && here.lng != null ? (
                      <RaceWeather lat={here.lat} lng={here.lng} date={event.startDate} locale={locale} hideLink />
                    ) : null}
                    {holidays.length > 0 ? (
                      <MetaRow icon={<CalendarHeart />} label={holidays.join(", ")}>
                        <span className="text-sm">{holidays.join(" · ")}</span>
                      </MetaRow>
                    ) : null}
                  </div>
                }
              />
            );
          })()}
        </div>
      </div>

      <div className="relative mx-auto max-w-3xl px-4 pb-12 pt-2 sm:px-6">
        <div className="mt-4">
          <RacePlanNoteCard
            eventId={event.id}
            raceName={event.name}
            slug={event.slug}
            startDate={event.startDate}
            place={place !== "—" ? place : null}
            locale={locale}
          />
        </div>

        {isPast ? null : (
          <RiderCategoryLine
            className="mt-4"
            locale={locale}
            race={{
              startDate: event.startDate,
              disciplines: event.disciplines,
              categories: event.practicalDetails?.categories?.value.map(({ label, birthYears }) => ({ label, ...(birthYears ? { birthYears } : {}) })),
              fees: event.practicalDetails?.fees?.value.map(({ label, amount, currency, validUntil }) => ({ label, amount, currency, ...(validUntil ? { validUntil } : {}) })),
              ageCategories: event.ageCategories,
              ageConfidence: event.ageConfidence,
              listedCategories: categories.filter((c) => c.ageMin != null || c.ageMax != null).map(({ name, ageMin, ageMax }) => ({ name, ageMin, ageMax })),
            }}
          />
        )}
        {isPast || event.status === "cancelled" ? null : (
          <SameDayNote className="mt-3" locale={locale} race={{ id: event.id, startDate: event.startDate, endDate: event.endDate }} />
        )}
        {/* The organiser's other pages and documents: one list, the same rows as the map's race card. */}
        {pageLinks.length ? <h2 className="mt-5 mb-3 text-lg font-semibold">{FACT_COPY[asLocale(locale)].links}</h2> : null}
        <RaceLinkRows
          links={pageLinks}
          websiteIconUrl={event.iconUrl}
          analytics={{ raceId: event.id, slug: event.slug, location: "race_page", presentation: "page" }}
        />

        <PracticalRaceFacts event={event} locale={locale} />

        {(() => {
          const cc = event.location?.countryCode?.toUpperCase();
          const sameLanguage = (cc === "CZ" && locale === "cs") || (cc === "SK" && (locale === "sk" || locale === "cs")) || (cc === "PL" && locale === "pl") || ((cc === "DE" || cc === "AT" || cc === "CH") && locale === "de");
          const ownDescription = sameLanguage ? event.description?.trim() : null;
          if (!ownDescription) return null;
          return (
            <section className="mt-10">
              <h2 className="mb-3 text-lg font-semibold">{rc.about}</h2>
              <p className="max-w-xl text-pretty text-sm leading-relaxed text-muted-foreground">
                {ownDescription}
              </p>
            </section>
          );
        })()}

        {categories.length > 0 && !(event.practicalDetails?.categories?.value?.length) ? (
          // The routes and classes as the organiser published them, each with
          // what its name does not already say — the distance, the ages.
          <section className="mt-10">
            <h2 className="mb-3 text-lg font-semibold">{t.sourceCategories}</h2>
            <ul className="divide-y divide-border/60 rounded-xl border px-4 text-sm">
              {categories.map((category) => {
                const detail = categoryDetail(category, locale);
                return (
                  <li key={category.id} className="flex min-w-0 items-baseline justify-between gap-3 py-3 leading-snug">
                    <span className="min-w-0 break-words font-medium">{category.name}</span>
                    {detail ? <span className="shrink-0 tabular-nums text-muted-foreground">{detail}</span> : null}
                  </li>
                );
              })}
            </ul>
            <p className="mt-2 text-xs text-muted-foreground">{t.sourceCategoriesHelp}</p>
          </section>
        ) : null}

        <section className="mt-10">
          <RaceDetailMap events={[event]} locale={locale} href={mapHref} label={t.viewOnMap} />
        </section>

        {!isPast && event.status !== "cancelled" && spot ? (
          <RaceWeatherSection lat={spot.lat} lng={spot.lng} date={event.startDate} locale={locale} />
        ) : null}

        {event.series && rounds.length > 0 ? (
          <section className="mt-10">
            <h2 className="mb-3 text-lg font-semibold">{fill(rc.otherRounds, { name: event.series.name })}</h2>
            <RaceLinkList events={rounds} locale={locale} groupByMonth={false} />
            <Button asChild variant="link" className="mt-1 px-0">
              <Link href={localePath(locale, `series/${event.series.slug}`)}>
                {fillCopy(hubCopy[locale].seriesTitle, { name: event.series.name })}
              </Link>
            </Button>
          </section>
        ) : null}

        {([{ id: "previous-editions", title: rc.previousEditions, rows: editions.previous }, { id: "next-editions", title: rc.nextEditions, rows: editions.next }]).filter(group => group.rows.length > 0).map(group => (
          <section key={group.id} className="mt-10" aria-labelledby={group.id}>
            <h2 id={group.id} className="mb-3 text-lg font-semibold">{group.title}</h2>
            {/* The same rows as the routes and sources lists: the name, then the date on the right. */}
            <ul className="divide-y divide-border/60 rounded-xl border px-4 text-sm">
              {group.rows.map(edition => (
                <li key={edition.id} className="flex min-w-0 items-baseline justify-between gap-3 py-3 leading-snug">
                  <Link href={localePath(locale, `e/${edition.slug}`)} className="min-w-0 truncate font-medium underline-offset-4 hover:underline">
                    {unshout(edition.name)}
                  </Link>
                  <time className="shrink-0 tabular-nums text-muted-foreground" dateTime={edition.start_date}>
                    {format(parseISO(edition.start_date), "PPP", { locale: df })}
                  </time>
                </li>
              ))}
            </ul>
          </section>
        ))}

        {organiserRaces.length > 0 ? (
          <section className="mt-10">
            <h2 className="mb-3 text-lg font-semibold">{rc.organiserRaces}</h2>
            <RaceLinkList events={organiserRaces} locale={locale} groupByMonth={false} />
            <p className="mt-2 text-xs text-muted-foreground">{fill(rc.organiserVia, { host: hostOfUrl(event.websiteUrl) ?? "" })}</p>
          </section>
        ) : null}

        {sources.length > 0 ? (
          // Where the race was read from: the organiser's own page first, then
          // federations, series and calendars. Links, not endorsements.
          <section className="mt-10">
            <h2 className="mb-3 text-lg font-semibold">{rc.sources}</h2>
            <ul className="divide-y divide-border/60 rounded-xl border px-4 text-sm">
              {sources.map((s) => (
                <li key={s.url} className="flex min-w-0 items-baseline justify-between gap-3 py-3 leading-snug">
                  <a href={s.url} target="_blank" rel="nofollow noopener noreferrer" className="min-w-0 truncate font-medium underline-offset-4 hover:underline">
                    {hostOf(s.url)}
                  </a>
                  <span className="shrink-0 text-muted-foreground">{rc.sourceKinds[s.kind] ?? rc.sourceKinds.other}</span>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs text-muted-foreground">
              {rc.sourcesHelp}
              {checkedText && event.lastSeenAt ? (
                <>
                  <span aria-hidden> · </span>
                  <time className="tabular-nums" dateTime={event.lastSeenAt}>
                    {checkedText}
                  </time>
                </>
              ) : null}
            </p>
          </section>
        ) : checkedText && event.lastSeenAt ? (
          <p className="mt-10 text-xs text-muted-foreground">
            <time className="tabular-nums" dateTime={event.lastSeenAt}>
              {checkedText}
            </time>
          </p>
        ) : null}

        <div className="mt-6">
          <RaceReportDialog
            eventId={event.id}
            eventSlug={event.slug}
            eventName={event.name}
            startDate={event.startDate}
            endDate={event.endDate}
            websiteUrl={event.websiteUrl}
            locale={locale}
          />
        </div>
      </div>

      {/* Other races, not this one: a grey band across the whole page says the
          race ends here, and the white rows on it are something else. */}
      {nearby.length > 0 ? (
        <section className="bg-surface [&_.race-list]:bg-card">
          <div className="mx-auto max-w-3xl px-4 pt-10 pb-12 sm:px-6">
            <h2 className="mb-3 text-lg font-semibold">{rc.nearbySimilar}</h2>
            <RaceLinkList
              events={nearby.map((n) => n.event)}
              distances={new Map(nearby.map((n) => [n.event.id, n.km]))}
              locale={locale}
              groupByMonth={false}
            />
          </div>
        </section>
      ) : null}

    </article>
  );
}

/** A race's discipline belongs to a hub's family. */
/** The organiser's own word first, a calendar's last. */
const SOURCE_ORDER = ["official", "race", "national_federation", "uci", "series", "aggregator", "other"];

/** "www.inveloveritas.at" for a source's address, or the address itself if it will not parse. */
function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function disciplineMatches(family: HubDiscipline, discipline: string): boolean {
  return (disciplineLeavesOf(family) as string[]).includes(discipline);
}

function disciplineLabelForHub(locale: Locale, family: HubDiscipline): string {
  return disciplineLabel(family, locale);
}


