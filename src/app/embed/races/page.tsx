import { getPublicSeriesRow, listEvents } from "@/lib/events";
import { eventPagePath } from "@/lib/event-url";
import { sortEvents } from "@/lib/geo/distance";
import { countryDisplayName } from "@/lib/geo/europe";
import { compactRaceDates } from "@/lib/i18n/dates";
import { ageCategoryLabel, disciplineLabel, raceLevelLabel } from "@/lib/i18n/taxonomy";
import { disciplineColor } from "@/lib/map-visuals";
import { absoluteUrl, SITE_NAME } from "@/lib/seo";
import { ageCategoryMatch, matchesDisciplineFilter } from "@/lib/taxonomy";
import { cn } from "@/lib/utils";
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

  const [rawEvents, seriesRow] = await Promise.all([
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
  ]);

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
    <div
      lang={lang}
      className={cn(
        "flex min-h-screen flex-col justify-between font-sans",
        dark ? "dark bg-stone-950 text-stone-100" : "bg-white text-stone-900",
      )}
    >
      <div>
        <header
          className={cn(
            "flex items-center justify-between gap-3 border-b px-4 py-3",
            dark ? "border-stone-800 bg-stone-900/80" : "border-stone-200 bg-stone-50/80",
          )}
        >
          <div className="min-w-0">
            <h1 className="truncate text-sm font-semibold tracking-tight">{copy.embedHeading}</h1>
            {filterTags.length > 0 ? (
              <p className={cn("mt-0.5 truncate text-xs", dark ? "text-stone-400" : "text-stone-500")}>
                {filterTags.join(" · ")}
              </p>
            ) : null}
          </div>
          <a
            href={absoluteUrl(`/${lang}`)}
            target="_blank"
            rel="noopener"
            className={cn(
              "inline-flex shrink-0 items-center gap-1.5 text-xs font-semibold transition-colors",
              dark ? "text-stone-300 hover:text-white" : "text-stone-600 hover:text-stone-950",
            )}
          >
            <span
              aria-hidden
              className={cn("size-2 rounded-full", dark ? "bg-[#e8323b]" : "bg-[#c81d25]")}
            />
            {SITE_NAME}
          </a>
        </header>

        {events.length > 0 ? (
          <ul className={cn("divide-y", dark ? "divide-stone-800/80" : "divide-stone-100")}>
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
                <li
                  key={event.id}
                  className={cn(
                    "relative flex items-center justify-between gap-3 py-2.5 pr-4 pl-5 transition-colors",
                    dark ? "hover:bg-stone-900/70" : "hover:bg-stone-50",
                  )}
                >
                  <span
                    aria-hidden
                    className="absolute inset-y-2 left-1.5 w-[3px] rounded-full"
                    style={{ backgroundColor: color }}
                  />
                  <div className="min-w-0 flex-1">
                    <a
                      href={raceUrl}
                      target="_blank"
                      rel="noopener"
                      className={cn(
                        "block truncate text-sm font-medium underline-offset-2 hover:underline",
                        dark ? "text-stone-100 hover:text-[#f87171]" : "text-stone-900 hover:text-[#c81d25]",
                      )}
                    >
                      {event.name}
                    </a>
                    <div
                      className={cn(
                        "mt-0.5 flex min-w-0 items-center gap-2 text-xs",
                        dark ? "text-stone-400" : "text-stone-500",
                      )}
                    >
                      <time
                        dateTime={event.startDate}
                        className={cn(
                          "shrink-0 font-medium tabular-nums",
                          dark ? "text-stone-300" : "text-stone-700",
                        )}
                      >
                        {dateLabel}
                      </time>
                      {place ? <span className="truncate">{place}</span> : null}
                    </div>
                  </div>
                  {discText ? (
                    <span
                      className={cn(
                        "shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium",
                        dark
                          ? "border-stone-800 bg-stone-900 text-stone-300"
                          : "border-stone-200 bg-stone-50 text-stone-700",
                      )}
                    >
                      {discText}
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="px-4 py-10 text-center">
            <p className={cn("text-sm", dark ? "text-stone-400" : "text-stone-500")}>
              {copy.embedEmpty}
            </p>
          </div>
        )}
      </div>

      <footer
        className={cn(
          "border-t px-4 py-2.5",
          dark ? "border-stone-800 bg-stone-900/80" : "border-stone-200 bg-stone-50/80",
        )}
      >
        <a
          href={hubUrl}
          target="_blank"
          rel="noopener"
          className={cn(
            "inline-flex items-center text-xs font-medium underline-offset-2 hover:underline",
            dark ? "text-[#f87171]" : "text-[#c81d25]",
          )}
        >
          {copy.embedFooterLink}
        </a>
      </footer>
    </div>
  );
}
