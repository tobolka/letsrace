"use client";

import { RaceAccent } from "@/components/race/race-accent";
import type { RaceWindow } from "@/lib/race-window";
import { memo } from "react";
import { ArrowDown, ArrowUp, FileText } from "lucide-react";
import { messagesFor } from "@/lib/i18n/messages";
import { useSavedRaceIds } from "@/hooks/use-saved-races";
import { PlannedRaceMarker, PLANNED_RACE_SURFACE } from "@/components/race/planned-race-marker";
import { format, parseISO } from "date-fns";
import { levelFromClassLabel, UnconfirmedAges } from "@/components/explore/event-rows";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { EventListItem } from "@/lib/events";
import { countryDisplayName } from "@/lib/geo/europe";
import { eventDistanceKm, formatDistanceKm } from "@/lib/geo/distance";
import { dateFnsLocale, otherYear, raceIsPast, usesDottedDay } from "@/lib/i18n/dates";
import { ageCategoryLabel, disciplineLabel, raceLevelLabel } from "@/lib/i18n/taxonomy";
import { UCI_CLASS_LABELS, type UciClass } from "@/lib/taxonomy";
import type { ListColumn } from "@/lib/list-columns";
import { disciplineColor } from "@/lib/map-visuals";
import { cn } from "@/lib/utils";

/** How wide each column is. The name takes whatever is left. */
const WIDTH: Record<ListColumn, string> = {
  date: "w-36",
  name: "w-auto",
  place: "w-48",
  country: "w-36",
  discipline: "w-40",
  level: "w-36",
  categories: "w-48",
  series: "w-56",
  distance: "w-24 text-right",
  createdAt: "w-28",
  updatedAt: "w-28",
  lastSeenAt: "w-28",
  registrationClosesAt: "w-28",
  regulations: "w-32",
  source: "w-44",
};

/** Pixel widths of the fixed columns (w-36 = 144px …), the name at least 256. */
const MIN_PX: Record<ListColumn, number> = {
  date: 144,
  name: 256,
  place: 192,
  country: 144,
  discipline: 160,
  level: 144,
  categories: 192,
  series: 224,
  distance: 96,
  createdAt: 112,
  updatedAt: 112,
  lastSeenAt: 112,
  registrationClosesAt: 112,
  regulations: 128,
  source: 176,
};

function formatMetaDate(iso: string | null | undefined, df: ReturnType<typeof dateFnsLocale>): string {
  if (!iso) return "";
  try {
    return format(parseISO(iso), df.code?.startsWith("en") ? "d MMM yyyy" : "d. M. yyyy", { locale: df });
  } catch {
    return "";
  }
}

function sourceHost(url: string | null | undefined): string {
  if (!url) return "";
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function tableMinWidth(columns: ListColumn[]): number {
  return columns.reduce((sum, col) => sum + MIN_PX[col], 0);
}

function cellText(col: ListColumn, event: EventListItem, locale: string, origin: { lat: number; lng: number } | null): string {
  const df = dateFnsLocale(locale);
  switch (col) {
    case "date": {
      const start = parseISO(event.startDate);
      // The year only outside this one: "so 29. 3." from 2025 read as next spring.
      const year = (iso: string) => (otherYear(iso) ? ` ${iso.slice(0, 4)}` : "");
      if (!usesDottedDay(locale)) {
        // English reads "Sat 12 Dec", not the Czech "Sa 12. 12." it was given.
        const day = format(start, "EEE", { locale: df });
        if (!event.endDate || event.endDate === event.startDate) return `${day} ${format(start, "d MMM", { locale: df })}${year(event.startDate)}`;
        const end = parseISO(event.endDate);
        return (start.getMonth() === end.getMonth()
          ? `${day} ${format(start, "d")}–${format(end, "d MMM", { locale: df })}`
          : `${day} ${format(start, "d MMM", { locale: df })} – ${format(end, "d MMM", { locale: df })}`) + year(event.endDate);
      }
      const day = format(start, "EEEEEE", { locale: df });
      if (!event.endDate || event.endDate === event.startDate) return `${day} ${format(start, "d. M.")}${year(event.startDate)}`;
      const end = parseISO(event.endDate);
      // "so 3.–4. 10." within a month; both months only when it crosses one.
      return (start.getMonth() === end.getMonth()
        ? `${day} ${format(start, "d.")}–${format(end, "d. M.")}`
        : `${day} ${format(start, "d. M.")} – ${format(end, "d. M.")}`) + year(event.endDate);
    }
    case "name":
      return event.name;
    case "place":
      return event.location?.municipality || event.location?.name || "—";
    case "country":
      return event.location?.countryCode ? countryDisplayName(event.location.countryCode, locale) : "";
    case "discipline":
      return event.disciplines.map((d) => disciplineLabel(d, locale)).filter(Boolean).join(", ");
    case "level": {
      const classLevel = levelFromClassLabel(event.classLabel);
      const id = event.level ?? classLevel;
      const uci = event.uciClass ? `UCI ${UCI_CLASS_LABELS[event.uciClass as UciClass] ?? event.uciClass.toUpperCase()}` : "";
      return [uci, id ? raceLevelLabel(id, locale) : "", classLevel ? "" : event.classLabel].filter(Boolean).join(" · ");
    }
    case "categories":
      return event.ageCategories.map((a) => ageCategoryLabel(a, locale)).join(", ");
    case "series":
      return event.series?.name ?? "";
    case "distance": {
      const km = eventDistanceKm(event, origin);
      return km != null ? formatDistanceKm(km, locale) : "";
    }
    case "createdAt":
      return formatMetaDate(event.createdAt, df);
    case "updatedAt":
      return formatMetaDate(event.updatedAt, df);
    case "lastSeenAt":
      return formatMetaDate(event.lastSeenAt, df);
    case "registrationClosesAt":
      return formatMetaDate(event.registrationClosesAt, df);
    case "regulations":
      return event.regulationsUrl ? "✓" : "";
    case "source":
      return sourceHost(event.websiteUrl || event.listingUrl);
  }
}

export type ListSort = { column: ListColumn; direction: "asc" | "desc" };

export function sortTableEvents(events: EventListItem[], sort: ListSort, locale: string, origin: { lat: number; lng: number } | null): EventListItem[] {
  const collator = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
  const values = new Map(events.map((event) => [event.id,
    sort.column === "distance" ? eventDistanceKm(event, origin)
      : sort.column === "date" ? event.startDate
        : sort.column === "createdAt" ? (event.createdAt ?? "")
          : sort.column === "updatedAt" ? (event.updatedAt ?? "")
            : sort.column === "lastSeenAt" ? (event.lastSeenAt ?? "")
              : sort.column === "registrationClosesAt" ? (event.registrationClosesAt ?? "")
                : cellText(sort.column, event, locale, origin),
  ]));
  return [...events].sort((a, b) => {
    const av = values.get(a.id);
    const bv = values.get(b.id);
    // Missing values stay at the end in both directions.
    if (av == null || av === "" || av === "—") return bv == null || bv === "" || bv === "—" ? 0 : 1;
    if (bv == null || bv === "" || bv === "—") return -1;
    const comparison = typeof av === "number" && typeof bv === "number" ? av - bv : collator.compare(String(av), String(bv));
    return comparison * (sort.direction === "asc" ? 1 : -1);
  });
}

/**
 * The races as a table, one line each.
 *
 * Every cell is a single truncated line — the full text is in its tooltip and
 * in the race card — so a screen holds three times as many races as the
 * two-line rows did, and the columns are the ones this person chose.
 */
export function RaceTable({
  events,
  range,
  columns,
  labels,
  locale,
  origin,
  selectedId,
  onSelect,
  sort,
  onSort,
}: {
  events: EventListItem[];
  range: RaceWindow;
  columns: ListColumn[];
  labels: Record<ListColumn, string>;
  locale: string;
  origin: { lat: number; lng: number } | null;
  selectedId: string | null;
  onSelect: (id: string) => void;
  sort: ListSort;
  onSort: (column: ListColumn) => void;
}) {
  const plannedIds = useSavedRaceIds();
  const Direction = sort.direction === "asc" ? ArrowUp : ArrowDown;
  return (
    // A fixed layout ignores a column's min-width, so the free column — the
    // race's name — shrank to nothing on a narrow window and its heading
    // drew over the next one. The table itself holds the minimum instead,
    // and scrolls sideways when the window is narrower.
    <Table aria-rowcount={events.length + 1} className="table-fixed" style={{ minWidth: tableMinWidth(columns) }}>
      <TableHeader className="sticky top-0 z-10 bg-card shadow-[0_1px_0_var(--border)]">
        <TableRow className="hover:bg-transparent">
          {columns.map((col, i) => (
            <TableHead
              key={col}
              aria-sort={sort.column === col ? (sort.direction === "asc" ? "ascending" : "descending") : undefined}
              className={cn(
                "h-9 text-xs font-medium text-muted-foreground",
                WIDTH[col],
                i === 0 && "pl-4",
                i === columns.length - 1 && "pr-4",
              )}
            >
              <button
                type="button"
                onClick={() => onSort(col)}
                className={cn("flex h-full w-full cursor-pointer items-center gap-1.5 rounded-sm text-left hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring", col === "distance" && "justify-end", sort.column === col && "text-foreground")}
              >
                <span className="truncate" title={labels[col]}>{labels[col]}</span>
                {sort.column === col ? <Direction className="size-3.5 shrink-0" aria-hidden /> : null}
              </button>
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody data-keyboard-list data-race-count={events.length}>
        {range.before > 0 && <tr aria-hidden><td colSpan={columns.length} style={{ height: range.before, padding: 0 }} /></tr>}
        {events.slice(range.start, range.end).map((event, index) => (
          <Row
            key={event.id}
            index={range.start + index}
            event={event}
            columns={columns}
            locale={locale}
            origin={origin}
            active={event.id === selectedId}
            planned={plannedIds.has(event.id)}
            onSelect={onSelect}
          />
        ))}
        {range.after > 0 && <tr aria-hidden><td colSpan={columns.length} style={{ height: range.after, padding: 0 }} /></tr>}
      </TableBody>
    </Table>
  );
}

const Row = memo(function Row({
  index,
  event,
  columns,
  locale,
  origin,
  active,
  planned,
  onSelect,
}: {
  index: number;
  event: EventListItem;
  columns: ListColumn[];
  locale: string;
  origin: { lat: number; lng: number } | null;
  active: boolean;
  planned: boolean;
  onSelect: (id: string) => void;
}) {
  return (
    <TableRow
      data-race-index={index}
      aria-rowindex={index + 2}
      data-event-id={event.id}
      data-planned={planned || undefined}
      data-state={active ? "selected" : undefined}
      onClick={() => onSelect(event.id)}
      className={cn(
        "cursor-pointer border-border/60 focus-within:bg-accent/70 outline-none focus-visible:bg-muted",
        // Already ridden: still there to look back at, but not one to plan.
        raceIsPast(event) && "opacity-60",
        planned && PLANNED_RACE_SURFACE,
        planned && "focus-visible:bg-blue-100 data-[state=selected]:bg-blue-100 dark:focus-visible:bg-blue-950/60 dark:data-[state=selected]:bg-blue-950/60",
      )}
    >
      {columns.map((col, i) => {
        const value = cellText(col, event, locale, origin);
        const country = event.location?.countryCode;
        const text = col === "place" && country && !columns.includes("country")
          ? value === "—" ? country : `${value} · ${country}`
          : value;
        return (
          <TableCell
            key={col}
            title={text}
            className={cn(
              "relative h-10 truncate py-0",
              WIDTH[col],
              i === 0 && "pl-4",
              i === columns.length - 1 && "pr-4",
              col === "name" ? "font-medium" : "text-muted-foreground",
              col === "name" && planned && "pr-8",
              (col === "date" || col === "distance" || col === "createdAt" || col === "updatedAt" || col === "lastSeenAt" || col === "registrationClosesAt") && "tabular-nums",
              col === "date" && "text-foreground",
            )}
          >
            {i === 0 ? (
              <RaceAccent color={disciplineColor(event.disciplines)} />
            ) : null}
            {col === "name" && planned ? <PlannedRaceMarker locale={locale} iconClassName="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2" /> : null}
            {col === "name" || (!columns.includes("name") && i === 0) ? (
              <button
                type="button"
                data-event-id={event.id}
                data-keyboard-item
                aria-pressed={active}
                aria-label={col === "name" ? undefined : event.name}
                aria-describedby="race-keyboard-help"
                className="max-w-full truncate rounded-sm text-left align-middle after:absolute after:inset-0"
                onClick={(e) => { e.stopPropagation(); onSelect(event.id); }}
              >
                {text}
              </button>
            ) : col === "regulations" && event.regulationsUrl && /^https?:\/\//i.test(event.regulationsUrl) ? (
              <a href={event.regulationsUrl} target="_blank" rel="noopener noreferrer"
                aria-label={`${messagesFor(locale).regulations} · ${event.name}`}
                onClick={e => e.stopPropagation()}
                className="inline-flex h-8 max-w-full items-center gap-1.5 rounded-sm text-xs font-medium text-foreground underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring">
                <FileText className="size-3.5 shrink-0" aria-hidden />
                <span className="truncate">{messagesFor(locale).regulations}</span>
              </a>
            ) : text}
            {col === "name" && event.ageMatch === "possible" ? (
              <UnconfirmedAges locale={locale} className="ml-2 align-middle" />
            ) : null}
          </TableCell>
        );
      })}
    </TableRow>
  );
});
