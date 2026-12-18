"use client";

import { useEffect, useState, type ReactNode } from "react";
import { FACT_ICONS, FactList, FactRow, type FactListRow } from "@/components/race/fact-row";
import { RaceLinkRows, type RaceLink } from "@/components/race/race-link-rows";
import { windyLabel, windyUrl } from "@/lib/windy";
import { buildRaceLinks, raceDestination } from "@/lib/race-links";
import { Skeleton } from "@/components/ui/skeleton";
import { categoryDetail, distinctCategories } from "@/lib/category-detail";
import type { EventListItem } from "@/lib/events";
import { asLocale, messagesFor } from "@/lib/i18n/messages";
import { FACT_COPY } from "@/lib/race-fact-copy";
// Types only: the schemas behind them stay out of the card's download.
import type { PracticalDetails } from "@/lib/practical-details";

export type CardLink = RaceLink;

/** A group of the card, set off by a line from edge to edge — no boxes, no room wasted. */
export function CardSection({ children, className }: { children: ReactNode; className?: string }) {
  return <section className={`-mx-4 border-t px-4 ${className ?? ""}`}>{children}</section>;
}

/**
 * The lower half of the race card: every link in one list, then the rest of
 * what the race's own page knows — the timetable, the fees, the categories,
 * the routes, the venue, the organiser, parking and a few lines about the
 * race. The map's list rows carry none of the facts, so the card asks for the
 * whole race when it opens and fills them in when it arrives; nothing above
 * waits for it.
 *
 * Long lists and the description are cut short and open in place: the card is
 * for deciding whether to go, and nobody should have to leave it to read the
 * seventh category.
 */
export function RaceMoreDetails({
  event,
  locale,
  onLink,
}: {
  event: EventListItem;
  locale: string;
  onLink?: (kind: string) => void;
}) {
  const full = useFullRace(event.slug);
  const t = messagesFor(locale);

  // The same list, in the same order and under the same names, as on the race's own page: the
  // organiser's pages, the regulations' other documents, the series and the forecast.
  const race = full ?? event;
  const spot = raceDestination(race);
  const upcoming = event.status !== "cancelled" && (event.endDate ?? event.startDate) >= new Date().toISOString().slice(0, 10);
  const allLinks: CardLink[] = buildRaceLinks(race, locale, {
    documents: full?.practicalDetails?.documents,
    routes: full?.practicalDetails?.routes,
    forecast: upcoming && spot ? { href: windyUrl(spot.lat, spot.lng), label: windyLabel(locale) } : null,
  });

  // The framed list, ruled off above and below like every other part of the card.
  const linkSection = allLinks.length ? (
    <CardSection className="py-5">
      <RaceLinkRows compact links={allLinks} onLink={onLink} websiteIconUrl={race.iconUrl} bleed />
    </CardSection>
  ) : null;

  if (full === undefined) {
    return (
      <>
        {linkSection}
        <CardSection className="py-4">
          <div className="flex flex-col gap-3" role="status" aria-label={t.raceMoreLoading}>
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="h-4 w-3/5" />
          </div>
        </CardSection>
      </>
    );
  }
  const rows = full ? raceFactRows(full, event, locale) : [];
  return (
    <>
      {linkSection}
      {rows.length ? (
        <CardSection className="divide-y divide-border/60">
          {rows.map((row) => (
            <FactRow key={row.key} icon={row.icon} label={row.label} className="py-5">
              {row.body}
            </FactRow>
          ))}
        </CardSection>
      ) : null}
    </>
  );
}

/** The facts the card shows, in the order the race page shows them. */
function raceFactRows(full: EventListItem, event: EventListItem, locale: string) {
  const t = messagesFor(locale);
  const c = FACT_COPY[asLocale(locale)];
  const facts: PracticalDetails = full.practicalDetails ?? {};
  const date = (day: string) =>
    new Intl.DateTimeFormat(locale, { weekday: "short", day: "numeric", month: "numeric", timeZone: "UTC" }).format(new Date(`${day}T12:00:00Z`));
  const multiDay = Boolean(event.endDate && event.endDate !== event.startDate);
  const money = (amount: number, currency: string) =>
    new Intl.NumberFormat(locale, { style: "currency", currency, maximumFractionDigits: 2 }).format(amount);
  const rows: { key: string; icon: ReactNode; label: string; body: ReactNode }[] = [];
  function list<T>(items: T[], toRow: (item: T, i: number) => FactListRow) {
    return <ExpandableList rows={items.map(toRow)} more={c.more} less={c.less} />;
  }

  if (facts.schedule) {
    rows.push({
      key: "schedule",
      icon: FACT_ICONS.schedule,
      label: c.schedule,
      body: list(facts.schedule.value, (item, i) => ({
        key: i,
        lead: `${multiDay ? `${date(item.date)} ` : ""}${item.approximate ? "≈ " : ""}${item.time.slice(0, 5)}${item.endTime ? `–${item.endTime}` : ""}`,
        label: item.label,
      })),
    });
  }
  if (facts.fees) {
    rows.push({
      key: "fees",
      icon: FACT_ICONS.fees,
      label: c.fees,
      body: list(facts.fees.value, (item, i) => ({
        key: i,
        label: item.label,
        value: <span className="font-medium text-foreground">{money(item.amount, item.currency)}</span>,
      })),
    });
  }
  // The organiser's own category list first; the categories read from a
  // calendar only when the regulations have not been read.
  const own = facts.categories?.value ?? [];
  const listed = own.length ? [] : distinctCategories(full.categories ?? []);
  if (own.length) {
    rows.push({
      key: "categories",
      icon: FACT_ICONS.categories,
      label: c.categories,
      body: list(own, (item, i) => ({ key: i, label: item.label, value: item.birthYears })),
    });
  } else if (listed.length) {
    rows.push({
      key: "categories",
      icon: FACT_ICONS.categories,
      label: c.categories,
      body: list(listed, (item) => ({ key: item.id, label: item.name, value: categoryDetail(item, asLocale(locale)) || undefined })),
    });
  }
  if (facts.routes) {
    rows.push({
      key: "routes",
      icon: FACT_ICONS.routes,
      label: c.routes,
      body: list(facts.routes.value, (item, i) => ({
        key: i,
        label: item.gpxUrl || item.mapUrl ? (
          <>
            {item.name}
            <span className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
              {item.gpxUrl ? (
                <a className="underline underline-offset-4 hover:text-foreground" href={item.gpxUrl} target="_blank" rel="noopener noreferrer">
                  {t.routeGpx}
                </a>
              ) : null}
              {item.mapUrl ? (
                <a className="underline underline-offset-4 hover:text-foreground" href={item.mapUrl} target="_blank" rel="noopener noreferrer">
                  {t.routeMap}
                </a>
              ) : null}
            </span>
          </>
        ) : item.name,
        value:
          [
            item.distanceKm != null ? `${new Intl.NumberFormat(locale).format(item.distanceKm)} km` : null,
            item.elevationM != null ? `↗ ${new Intl.NumberFormat(locale).format(item.elevationM)} m` : null,
          ].filter(Boolean).join(" · ") || undefined,
      })),
    });
  }

  const venue = facts.venue?.value;
  const venueName = venue?.name || full.location?.venue;
  if (venueName) {
    const address = venue
      ? [venue.streetAddress, [venue.postalCode, venue.locality].filter(Boolean).join(" ")].filter(Boolean).join(", ")
      : "";
    // The venue's own coordinates when the regulations give them; else its name and address.
    const query = venue?.lat != null && venue.lng != null
      ? `${venue.lat},${venue.lng}`
      : [venueName, address || full.location?.municipality, full.location?.countryCode].filter(Boolean).join(", ");
    rows.push({
      key: "venue",
      icon: FACT_ICONS.venue,
      label: c.venue,
      body: (
        <>
          <a
            href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium underline-offset-4 hover:underline"
          >
            {venueName}
          </a>
          {address && address !== venueName ? <p className="text-muted-foreground">{address}</p> : null}
        </>
      ),
    });
  }

  const organizer = facts.organizer?.value;
  if (organizer) {
    rows.push({
      key: "organizer",
      icon: FACT_ICONS.organizer,
      label: c.organizer,
      body: (
        <>
          <p className="break-words font-medium">
            {organizer.url ? (
              <a href={organizer.url} target="_blank" rel="noopener noreferrer" className="underline-offset-4 hover:underline">
                {organizer.name}
              </a>
            ) : (
              organizer.name
            )}
          </p>
          {organizer.contactName || organizer.phone || organizer.email ? (
            <p className="break-words text-muted-foreground">
              {[
                organizer.contactName,
                organizer.phone ? (
                  <a key="phone" className="underline-offset-4 hover:underline" href={`tel:${organizer.phone.replace(/[^\d+]/g, "")}`}>
                    {organizer.phone}
                  </a>
                ) : null,
                organizer.email ? (
                  <a key="email" className="underline-offset-4 hover:underline" href={`mailto:${organizer.email}`}>
                    {organizer.email}
                  </a>
                ) : null,
              ]
                .filter(Boolean)
                .flatMap((part, i) => (i ? [" · ", part] : [part]))}
            </p>
          ) : null}
        </>
      ),
    });
  }
  if (facts.parking) {
    rows.push({ key: "parking", icon: FACT_ICONS.parking, label: c.parking, body: <p>{facts.parking.value.note}</p> });
  }
  const about = full.description?.trim();
  if (about) {
    rows.push({
      key: "about",
      icon: FACT_ICONS.about,
      label: t.raceAbout,
      body: <ExpandableText text={about} more={c.more.replace(/\s*\(?\{n\}\)?\s*/, " ").trim()} less={c.less} />,
    });
  }
  return rows;
}

/** How many rows of a list the card shows before the rest is opened. */
const LIMIT = 6;

const TOGGLE = "mt-2 inline-block text-xs font-medium text-muted-foreground underline underline-offset-4 hover:text-foreground";

/** The first rows of a long list, the rest one click away on the card itself. */
function ExpandableList({ rows, more, less }: { rows: FactListRow[]; more: string; less: string }) {
  const [open, setOpen] = useState(false);
  const hidden = rows.length - LIMIT;
  return (
    <>
      <FactList rows={open || hidden <= 0 ? rows : rows.slice(0, LIMIT)} />
      {hidden > 0 ? (
        <button type="button" className={TOGGLE} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {open ? less : more.replace("{n}", String(hidden))}
        </button>
      ) : null}
    </>
  );
}

/** A description cut to four lines, opened in place when it runs longer. */
function ExpandableText({ text, more, less }: { text: string; more: string; less: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > 280 || text.split("\n").length > 4;
  return (
    <>
      <p className={`text-pretty whitespace-pre-line text-muted-foreground ${open ? "" : "line-clamp-4"}`}>{text}</p>
      {long ? (
        <button type="button" className={TOGGLE} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {open ? less : more}
        </button>
      ) : null}
    </>
  );
}

/** Whole races already fetched, kept while the page is open: back to a pin is instant. */
const fetched = new Map<string, Promise<EventListItem | null>>();

function loadFullRace(slug: string): Promise<EventListItem | null> {
  let pending = fetched.get(slug);
  if (!pending) {
    pending = fetch(`/api/events/${encodeURIComponent(slug)}`)
      .then((res) => (res.ok ? (res.json() as Promise<EventListItem>) : null))
      .catch(() => {
        fetched.delete(slug);
        return null;
      });
    fetched.set(slug, pending);
  }
  return pending;
}

/** The whole race: `undefined` while it is on its way, `null` if it could not be had. */
export function useFullRace(slug: string): EventListItem | null | undefined {
  const [result, setResult] = useState<{ slug: string; race: EventListItem | null } | null>(null);
  useEffect(() => {
    let alive = true;
    void loadFullRace(slug).then((race) => {
      if (alive) setResult({ slug, race });
    });
    return () => {
      alive = false;
    };
  }, [slug]);
  return result?.slug === slug ? result.race : undefined;
}
