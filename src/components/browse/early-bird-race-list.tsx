import Link from "next/link";
import { format, parseISO } from "date-fns";
import type { EventListItem } from "@/lib/events";
import type { Locale } from "@/lib/i18n/messages";
import { dateFnsLocale } from "@/lib/i18n/dates";
import { formatFeeAmount, type EarlyBirdOffer } from "@/lib/early-bird";
import { eventPagePath } from "@/lib/event-url";
import { disciplineColor } from "@/lib/map-visuals";
import { racePlace } from "@/lib/race-place";
import { SaveRaceButton } from "@/components/race/save-race-button";

const COPY: Record<
  Locale,
  {
    thenHigher: string;
    thenPrice: (price: string) => string;
    until: (date: string) => string;
    today: string;
    tomorrow: string;
    inDays: (n: number) => string;
  }
> = {
  cs: {
    thenHigher: "pak dráž",
    thenPrice: (p) => `pak ${p}`,
    until: (d) => `do ${d}`,
    today: "končí dnes",
    tomorrow: "končí zítra",
    inDays: (n) => (n >= 2 && n <= 4 ? `za ${n} dny` : `za ${n} dní`),
  },
  en: {
    thenHigher: "higher after",
    thenPrice: (p) => `then ${p}`,
    until: (d) => `until ${d}`,
    today: "ends today",
    tomorrow: "ends tomorrow",
    inDays: (n) => `in ${n} days`,
  },
  sk: {
    thenHigher: "potom drahšie",
    thenPrice: (p) => `potom ${p}`,
    until: (d) => `do ${d}`,
    today: "končí dnes",
    tomorrow: "končí zajtra",
    inDays: (n) => (n >= 2 && n <= 4 ? `za ${n} dni` : `za ${n} dní`),
  },
  pl: {
    thenHigher: "potem drożej",
    thenPrice: (p) => `potem ${p}`,
    until: (d) => `do ${d}`,
    today: "kończy się dziś",
    tomorrow: "kończy się jutro",
    inDays: (n) => `za ${n} dni`,
  },
  de: {
    thenHigher: "danach teurer",
    thenPrice: (p) => `danach ${p}`,
    until: (d) => `bis ${d}`,
    today: "endet heute",
    tomorrow: "endet morgen",
    inDays: (n) => `in ${n} Tagen`,
  },
};

export function EarlyBirdRaceList({
  events,
  offers,
  locale,
}: {
  events: EventListItem[];
  offers: Record<string, EarlyBirdOffer>;
  locale: Locale;
}) {
  const c = COPY[locale];
  const df = dateFnsLocale(locale);

  return (
    <ul className="divide-y divide-border/60 rounded-xl border bg-card">
      {events.map((event) => {
        const offer = offers[event.id];
        if (!offer) return null;
        const accent = disciplineColor(event.disciplines);
        const startDay = format(parseISO(event.startDate), "d", { locale: df });
        const startMon = format(parseISO(event.startDate), "LLL", { locale: df });
        const deadlineText = format(parseISO(offer.deadline), "d. M.", { locale: df });
        const urgency =
          offer.daysLeft === 0
            ? c.today
            : offer.daysLeft === 1
              ? c.tomorrow
              : c.inDays(offer.daysLeft);
        const place = [racePlace(event), event.location?.countryCode].filter(Boolean).join(" · ");
        const urgent = offer.daysLeft <= 5;

        return (
          <li key={event.id} className="flex items-center gap-3 px-3.5 py-3 sm:gap-4 sm:px-4">
            <div
              className="flex w-11 shrink-0 flex-col items-center justify-center rounded-lg border bg-background py-1.5 text-center"
              style={{ borderTopWidth: 3, borderTopColor: accent }}
            >
              <span className="text-base font-bold leading-none tabular-nums">{startDay}</span>
              <span className="mt-0.5 text-[11px] font-medium lowercase text-muted-foreground">{startMon}</span>
            </div>

            <div className="min-w-0 flex-1">
              <Link
                href={eventPagePath(locale, event.slug)}
                className="block truncate text-sm font-semibold text-foreground underline-offset-4 hover:underline sm:text-[15px]"
              >
                {event.name}
              </Link>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                {place ? <span className="truncate">{place}</span> : null}
                <span
                  className={
                    urgent
                      ? "inline-flex items-center rounded-full bg-amber-100 px-2 py-0.5 font-semibold text-amber-900 dark:bg-amber-950/60 dark:text-amber-200"
                      : "inline-flex items-center rounded-full bg-muted px-2 py-0.5 font-medium text-foreground/80"
                  }
                >
                  {c.until(deadlineText)} · {urgency}
                </span>
              </div>
            </div>

            <div className="shrink-0 text-right">
              <div className="text-sm font-bold tabular-nums text-foreground sm:text-base">
                {formatFeeAmount(offer.currentAmount, offer.currency, locale)}
              </div>
              <div className="text-xs font-medium tabular-nums text-amber-700 dark:text-amber-400">
                {offer.nextAmount != null
                  ? c.thenPrice(formatFeeAmount(offer.nextAmount, offer.currency, locale))
                  : c.thenHigher}
              </div>
            </div>

            <div className="shrink-0">
              <SaveRaceButton
                eventId={event.id}
                raceName={event.name}
                slug={event.slug}
                startDate={event.startDate}
                place={racePlace(event)}
                locale={locale}
                variant="icon"
              />
            </div>
          </li>
        );
      })}
    </ul>
  );
}
