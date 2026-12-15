import { unstable_cache } from "next/cache";
import { getPublicSeriesRow, listEvents } from "@/lib/events";
import { eventPagePath } from "@/lib/event-url";
import { sortEvents } from "@/lib/geo/distance";
import { countryDisplayName } from "@/lib/geo/europe";
import { compactRaceDates } from "@/lib/i18n/dates";
import { ageCategoryLabel, disciplineLabel, raceLevelLabel } from "@/lib/i18n/taxonomy";
import { disciplineColor } from "@/lib/map-visuals";
import { absoluteUrl, SITE_NAME } from "@/lib/seo";
import { ageCategoryMatch, matchesDisciplineFilter } from "@/lib/taxonomy";
import { parseEmbedParams, widgetCopy, widgetHubUrl } from "@/lib/widget";

export const revalidate = 3600;

type Props = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

function todayPragueIso(): string {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Prague",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export default async function EmbedRacesPage({ searchParams }: Props) {
  const opts = parseEmbedParams(await searchParams);
  const { lang, countries, disciplines, categories, levels, series, q, limit, theme } = opts;
  const copy = widgetCopy(lang);
  const dark = theme === "dark";
  const today = todayPragueIso();

  const loadEmbedData = unstable_cache(
    async () =>
      Promise.all([
        listEvents({
          dateFrom: today,
          countryCodes: countries.length ? countries : undefined,
          disciplines: disciplines.length ? disciplines : undefined,
          ageCategories: categories.length ? categories : undefined,
          levels: levels.length ? levels : undefined,
          seriesSlug: series,
          q,
        }),
        series ? getPublicSeriesRow(series) : Promise.resolve(null),
      ]),
    [
      "embed-races",
      today,
      countries.join(","),
      disciplines.join(","),
      categories.join(","),
      levels.join(","),
      series ?? "",
      q ?? "",
    ],
    { revalidate: 900 },
  );

  const [rawEvents, seriesRow] = await loadEmbedData();

  const filtered = rawEvents
    .filter((event) => event.startDate >= today)
    .filter(
      (event) =>
        !countries.length ||
        (event.location?.countryCode != null && countries.includes(event.location.countryCode)),
    )
    .filter((event) => !disciplines.length || matchesDisciplineFilter(event.disciplines, disciplines))
    .filter((event) => !levels.length || levels.includes(event.level))
    .filter((event) => !categories.length || ageCategoryMatch(event, categories) !== "no");

  const events = sortEvents(filtered, "date", null).slice(0, limit);

  const seriesName =
    (seriesRow as { name?: string } | null)?.name ??
    events.find((e) => e.series?.slug === series)?.series?.name ??
    series;

  const hubUrl = widgetHubUrl(opts);
  const filterTags = [
    ...countries.map((code) => countryDisplayName(code, lang)),
    ...disciplines.map((d) => disciplineLabel(d, lang)),
    ...categories.map((c) => ageCategoryLabel(c, lang)),
    ...levels.map((l) => raceLevelLabel(l, lang)),
    series ? seriesName : null,
    q ? `„${q}“` : null,
  ].filter(Boolean);

  return (
    <div lang={lang} className={dark ? "lr-wrap lr-dark" : "lr-wrap"}>
      <div>
        <header className="lr-head">
          <div className="lr-head-main">
            <h1 className="lr-title">{copy.embedHeading}</h1>
            {filterTags.length > 0 ? <p className="lr-tags">{filterTags.join(" · ")}</p> : null}
          </div>
          <a href={absoluteUrl(`/${lang}`)} target="_blank" rel="noopener" className="lr-brand">
            <span aria-hidden className="lr-dot" />
            {SITE_NAME}
          </a>
        </header>

        {events.length > 0 ? (
          <ul className="lr-list">
            {events.map((event) => {
              const primaryDiscipline = event.disciplines[0];
              const discText =
                primaryDiscipline && primaryDiscipline !== "other"
                  ? disciplineLabel(primaryDiscipline, lang)
                  : null;
              const color = disciplineColor(event.disciplines);
              const dateLabel = compactRaceDates(event, lang);
              const place = [
                event.location?.municipality || event.location?.name,
                event.location?.countryCode,
              ]
                .filter(Boolean)
                .join(" · ");
              const raceUrl = absoluteUrl(eventPagePath(lang, event.slug));

              return (
                <li key={event.id} className="lr-row">
                  <span aria-hidden className="lr-bar" style={{ backgroundColor: color }} />
                  <div className="lr-row-main">
                    <a href={raceUrl} target="_blank" rel="noopener" className="lr-name">
                      {event.name}
                    </a>
                    <div className="lr-meta">
                      <time dateTime={event.startDate} className="lr-date">
                        {dateLabel}
                      </time>
                      {place ? <span className="lr-place">{place}</span> : null}
                    </div>
                  </div>
                  {discText ? <span className="lr-pill">{discText}</span> : null}
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="lr-empty">{copy.embedEmpty}</div>
        )}
      </div>

      <footer className="lr-foot">
        <a href={hubUrl} target="_blank" rel="noopener" className="lr-foot-link">
          {copy.embedFooterLink}
        </a>
      </footer>
    </div>
  );
}
