import type { ReactNode } from "react";
import { FACT_ICONS, FactList, FactRow } from "@/components/race/fact-row";
import type { EventListItem } from "@/lib/events";
import { asLocale } from "@/lib/i18n/messages";
import { practicalCopy, type PracticalDetails } from "@/lib/practical-details";
import { FACT_COPY } from "@/lib/race-fact-copy";

/**
 * Before you travel: the race's practical facts in the rows the map's race
 * card uses (`FactRow`), in the same order — the timetable, the fees, the
 * categories, the routes, the venue, the organiser, parking. Here every row of
 * every list is shown, each fact with the document it was read from. The
 * documents themselves are among the page's links.
 */
export function PracticalRaceFacts({ event, locale }: { event: EventListItem; locale: string }) {
  const facts = event.practicalDetails ?? {};
  const loc = asLocale(locale);
  const c = practicalCopy[loc];
  const names = FACT_COPY[loc];
  const venue = facts.venue?.value;
  const venueName = venue?.name || event.location?.venue;
  const location = event.location;
  const hasVenueCoordinates = location?.lat != null && location.lng != null && Number.isFinite(location.lat) && Number.isFinite(location.lng) && (!venue || venue.name === location.venue);
  // The venue's own coordinates from the regulations first, then the place's when it is the venue's.
  const venueQuery = venue?.lat != null && venue.lng != null
    ? `${venue.lat},${venue.lng}`
    : hasVenueCoordinates
    ? `${location.lat},${location.lng}`
    : [venueName, venue?.streetAddress, venue?.postalCode, venue?.locality || location?.municipality, venue?.countryCode || location?.countryCode].filter(Boolean).join(", ");
  const venueMapUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(venueQuery)}`;
  const date = (day: string) => new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${day}T12:00:00Z`));
  const multiDay = Boolean(event.endDate && event.endDate !== event.startDate);
  const sourceAside = (fact: NonNullable<PracticalDetails[Exclude<keyof PracticalDetails, "documents">]>) => {
    let host = fact.sourceUrl;
    try {
      host = new URL(fact.sourceUrl).hostname.replace(/^www\./, "");
    } catch {
      /* keep raw url */
    }
    return (
      <a
        href={fact.sourceUrl}
        target="_blank"
        rel="noopener noreferrer"
        title={fact.quote ? `${c.source}: ${host}\n„${fact.quote}“` : `${c.source}: ${host}`}
        className="wrap-anywhere text-xs text-muted-foreground underline-offset-2 transition-colors hover:text-foreground hover:underline"
      >
        {host}
      </a>
    );
  };
  const statusNote = (fact: NonNullable<PracticalDetails[Exclude<keyof PracticalDetails, "documents">]>) =>
    fact.status !== "current" ? (
      <p className="mt-2 text-xs text-muted-foreground">{fact.status === "inherited" ? c.previous : c.neutral}</p>
    ) : null;

  const rows: { key: string; icon: ReactNode; label: string; aside?: ReactNode; content: ReactNode }[] = [];
  if (facts.schedule) rows.push({ key: "schedule", icon: FACT_ICONS.schedule, label: names.schedule, aside: sourceAside(facts.schedule), content: <>
    <ol className="divide-y divide-border/60">
      {facts.schedule.value.toSorted((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time)).map((item, i, items) => (
        <li key={i} className="py-2 first:pt-0 last:pb-0">
          {multiDay && item.date !== items[i - 1]?.date && (
            <time dateTime={item.date} className="mb-2 block text-xs font-semibold text-muted-foreground">{date(item.date)}</time>
          )}
          <div className="grid grid-cols-[minmax(6rem,auto)_1fr] items-baseline gap-2">
            <span className="whitespace-nowrap font-medium tabular-nums">
              {item.approximate && "≈ "}<time dateTime={`${item.date}T${item.time}`}>{item.time.replace(/^(\d\d:\d\d):00$/, "$1")}</time>
              {item.endTime && <>–<time dateTime={item.endTime}>{item.endTime}</time></>}
            </span>
            <span className="min-w-0 wrap-anywhere">{item.label}</span>
          </div>
        </li>
      ))}
    </ol>
    {facts.schedule.value.some(item => item.approximate) && <p className="mt-2 text-xs text-muted-foreground">{c.approximateNote}</p>}
    {statusNote(facts.schedule)}
  </> });
  if (facts.fees) rows.push({ key: "fees", icon: FACT_ICONS.fees, label: names.fees, aside: sourceAside(facts.fees), content: <>
    <FactList rows={facts.fees.value.map((item, i) => ({ key: i, label: <>{item.label}{item.validUntil ? <span className="block text-xs text-muted-foreground">{c.until} {date(item.validUntil)}</span> : null}</>, value: <span className="font-medium tabular-nums text-foreground">{new Intl.NumberFormat(locale, { style: "currency", currency: item.currency, maximumFractionDigits: 2 }).format(item.amount)}</span> }))} />
    {statusNote(facts.fees)}
  </> });
  if (facts.categories) rows.push({ key: "categories", icon: FACT_ICONS.categories, label: names.categories, aside: sourceAside(facts.categories), content: <>
    <FactList rows={facts.categories.value.map((item, i) => ({ key: i, label: item.label, value: item.birthYears ? <span className="tabular-nums">{item.birthYears}</span> : undefined }))} />
    {statusNote(facts.categories)}
  </> });
  if (facts.routes) rows.push({ key: "routes", icon: FACT_ICONS.routes, label: names.routes, aside: sourceAside(facts.routes), content: <>
    <ul className="flex flex-col gap-2">{facts.routes.value.map((item, i) => <li key={i}>
      <div className="flex min-w-0 items-baseline gap-3">
        <span className="min-w-0 flex-1 break-words">{item.name}</span>
        <span className="shrink-0 tabular-nums text-muted-foreground">{[item.distanceKm != null ? `${new Intl.NumberFormat(locale).format(item.distanceKm)} km` : null, item.elevationM != null ? `↗ ${new Intl.NumberFormat(locale).format(item.elevationM)} m` : null].filter(Boolean).join(" · ")}</span>
      </div>
      {item.surface || item.gpxUrl || item.mapUrl ? <p className="flex flex-wrap gap-x-3 text-muted-foreground">{item.surface ? <span>{item.surface}</span> : null}{item.gpxUrl && <a className="underline underline-offset-4" href={item.gpxUrl} target="_blank" rel="noopener noreferrer">{c.gpx}</a>}{item.mapUrl && <a className="underline underline-offset-4" href={item.mapUrl} target="_blank" rel="noopener noreferrer">{c.map}</a>}</p> : null}
    </li>)}</ul>
    {statusNote(facts.routes)}
  </> });
  if (venueName) rows.push({ key: "venue", icon: FACT_ICONS.venue, label: names.venue, aside: facts.venue ? sourceAside(facts.venue) : undefined, content: <>
    <a href={venueMapUrl} target="_blank" rel="noopener noreferrer" className="font-medium underline-offset-4 hover:underline" title={c.viewOnMap}>{venueName}</a>
    {venue && <p className="text-muted-foreground">{[venue.streetAddress, [venue.postalCode, venue.locality].filter(Boolean).join(" ")].filter(Boolean).join(", ")}</p>}
    {venue?.precision === "municipality" && <p className="text-xs text-muted-foreground">{c.municipalityOnly}</p>}
    {facts.venue && statusNote(facts.venue)}
  </> });
  if (facts.organizer) {
    const o = facts.organizer.value;
    rows.push({ key: "organizer", icon: FACT_ICONS.organizer, label: names.organizer, aside: sourceAside(facts.organizer), content: <>
      <p className="font-medium">{o.url ? <a className="underline-offset-4 hover:underline" href={o.url} target="_blank" rel="noopener noreferrer">{o.name}</a> : o.name}</p>
      {o.contactName || o.phone || o.email ? <p className="text-muted-foreground">{[o.contactName, o.phone ? <a key="phone" className="underline-offset-4 hover:underline" href={`tel:${o.phone.replace(/[^\d+]/g, "")}`}>{o.phone}</a> : null, o.email ? <a key="email" className="underline-offset-4 hover:underline" href={`mailto:${o.email}`}>{o.email}</a> : null].filter(Boolean).flatMap((part, i) => i ? [" · ", part] : [part])}</p> : null}
      {statusNote(facts.organizer)}
    </> });
  }
  if (facts.parking) rows.push({ key: "parking", icon: FACT_ICONS.parking, label: names.parking, aside: sourceAside(facts.parking), content: <><p>{facts.parking.value.note}</p>{statusNote(facts.parking)}</> });
  if (!rows.length) return null;

  return (
    <section className="mt-7" aria-labelledby="practical-facts">
      <h2 id="practical-facts" className="mb-3 text-lg font-semibold">{c.title}</h2>
      <div className="divide-y divide-border/60 rounded-xl border px-4 wrap-anywhere">
        {rows.map((row) => (
          <FactRow key={row.key} icon={row.icon} label={row.label} aside={row.aside} className="py-4">
            {row.content}
          </FactRow>
        ))}
      </div>
    </section>
  );
}
