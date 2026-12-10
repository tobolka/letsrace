"use client";

import type { ComponentProps } from "react";
import { ArrowDownUp, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { RaceCount } from "@/components/shell/race-count";
import type { SeriesOption } from "@/lib/explore-filters";
import type { EventSort } from "@/lib/geo/distance";
import { messagesFor } from "@/lib/i18n/messages";
import { ageCategoryLabel, disciplineLabel, raceLevelLabel } from "@/lib/i18n/taxonomy";
import { cn } from "@/lib/utils";

/** What the phone's filter row says about the query, on every view alike. */
export type ActiveFilters = {
  disciplines: string[];
  categories: string[];
  levels: string[];
  country: string[];
  series: string;
  q: string;
  radius: number | null;
};

/**
 * How many groups the Filters button counts.
 *
 * The date has a button of its own and so has the search, so neither is
 * counted here. The map used to count the date and the list did not, and the
 * same query wore a "1" on one screen and nothing on the next.
 */
export function activeFilterGroups(f: ActiveFilters): number {
  return (
    (f.disciplines.length ? 1 : 0) +
    (f.categories.length ? 1 : 0) +
    (f.levels.length ? 1 : 0) +
    (f.country.length ? 1 : 0) +
    (f.series ? 1 : 0) +
    (f.radius != null ? 1 : 0)
  );
}

export type ActiveFilterClears = {
  onClearDisciplines: () => void;
  onClearCategories: () => void;
  onClearLevels: () => void;
  onClearCountries: () => void;
  onClearSeries: () => void;
  onClearRadius: () => void;
  onClearQ: () => void;
};

/**
 * The filters in force, one chip a group, each with its own way out.
 *
 * A count on a button says that something is narrowing the list but not
 * what; these say what, and the cross takes it off without opening the
 * panel. The label opens the panel, where the group can be changed instead.
 */
export function ActiveFilterChips({
  locale,
  filters,
  seriesList,
  onOpenFilters,
  onReset,
  className,
  ...clear
}: {
  locale: string;
  filters: ActiveFilters;
  seriesList: SeriesOption[];
  onOpenFilters: () => void;
  onReset?: () => void;
  className?: string;
} & ActiveFilterClears) {
  const t = messagesFor(locale);
  const join = (labels: string[]) => labels.filter(Boolean).join(", ");
  const seriesName = seriesList.find((s) => s.slug === filters.series)?.name ?? filters.series;
  const chips = [
    filters.q.trim() ? { key: "q", label: `„${filters.q.trim()}“`, clear: clear.onClearQ } : null,
    filters.disciplines.length
      ? { key: "disciplines", label: join(filters.disciplines.map((d) => disciplineLabel(d, locale))), clear: clear.onClearDisciplines }
      : null,
    filters.categories.length
      ? { key: "categories", label: join(filters.categories.map((c) => ageCategoryLabel(c, locale))), clear: clear.onClearCategories }
      : null,
    filters.levels.length
      ? { key: "levels", label: join(filters.levels.map((l) => raceLevelLabel(l, locale))), clear: clear.onClearLevels }
      : null,
    filters.country.length ? { key: "country", label: filters.country.join(", "), clear: clear.onClearCountries } : null,
    filters.series ? { key: "series", label: seriesName, clear: clear.onClearSeries } : null,
    filters.radius != null
      ? { key: "radius", label: t.distanceWithin.replace("{km}", String(filters.radius)), clear: clear.onClearRadius }
      : null,
  ].filter((c): c is { key: string; label: string; clear: () => void } => Boolean(c));

  if (chips.length === 0) return null;

  return (
    <ul
      aria-label={t.activeFilters}
      className={cn(
        "flex min-w-0 items-center gap-1.5 overflow-x-auto overscroll-x-contain py-1.5 pr-6 pl-4 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
        className,
      )}
      // A chip cut at the edge reads as more to come, not as a broken row.
      style={{
        maskImage: "linear-gradient(to right, black calc(100% - 20px), transparent)",
        WebkitMaskImage: "linear-gradient(to right, black calc(100% - 20px), transparent)",
      }}
    >
      {chips.map((chip) => (
        <li
          key={chip.key}
          className="flex h-8 max-w-[16rem] shrink-0 items-center rounded-md border border-foreground/20 bg-foreground/[0.08] text-xs text-foreground"
        >
          <button
            type="button"
            onClick={onOpenFilters}
            className="h-full min-w-0 truncate pl-2.5 pr-1 font-medium touch-manipulation active:opacity-70"
          >
            {chip.label}
          </button>
          <button
            type="button"
            onClick={chip.clear}
            aria-label={t.removeFilter.replace("{name}", chip.label)}
            className="flex size-8 shrink-0 items-center justify-center rounded-r-md border-l border-foreground/15 text-muted-foreground touch-manipulation transition-colors active:bg-foreground/10"
          >
            <X className="size-3.5" aria-hidden />
          </button>
        </li>
      ))}
      {onReset && chips.length >= 2 ? (
        <li className="shrink-0">
          <button
            type="button"
            onClick={onReset}
            className="flex h-8 items-center rounded-md px-2 text-xs font-medium text-muted-foreground touch-manipulation transition-colors active:bg-accent active:text-foreground"
          >
            {t.clearFilters}
          </button>
        </li>
      ) : null}
    </ul>
  );
}

/**
 * The count of what matched and how it is ordered: the head of every race
 * list on a phone, scrolling away with the races under it.
 */
export function ListMetaRow({
  locale,
  count,
  dates,
  loading,
  sort,
  onSort,
  className,
}: {
  locale: string;
  /** `null` while the first answer is still on its way. */
  count: number | null;
  dates?: ComponentProps<typeof RaceCount>["dates"];
  loading: boolean;
  sort: EventSort;
  onSort: (sort: EventSort) => void;
  className?: string;
}) {
  return (
    <div className={cn("flex h-10 shrink-0 items-center justify-between gap-2 pl-4 pr-2", className)}>
      <RaceCount count={count} dates={dates} locale={locale} loading={loading} />
      <SortMenu locale={locale} sort={sort} onSort={onSort} />
    </div>
  );
}

/**
 * How the races are ordered, as the arrows say it: "↕ Datum", opening the
 * choices. A two-button switch beside the count did not read as an order.
 * One control on the phone and the desktop alike.
 */
export function SortMenu({
  locale,
  sort,
  onSort,
  distanceEnabled = true,
  className,
}: {
  locale: string;
  /** `null` when the list is ordered by another column (a table heading). */
  sort: EventSort | null;
  onSort: (sort: EventSort) => void;
  /** The map's list needs the position first; until then distance is offered but off. */
  distanceEnabled?: boolean;
  className?: string;
}) {
  const t = messagesFor(locale);
  const label = sort === "distance" ? t.sortDistance : sort === "date" ? t.date : t.sortBy;
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          className={cn("h-8 gap-1.5 px-2.5 text-xs font-medium text-muted-foreground touch-manipulation max-md:h-10", className)}
          aria-label={`${t.sortBy}: ${sort === "distance" ? t.sortByDistance : sort === "date" ? t.sortByDate : label}`}
        >
          <ArrowDownUp className="size-3.5" aria-hidden />
          {label}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuRadioGroup
          value={sort ?? ""}
          onValueChange={(value) => {
            if (value === "date" || value === "distance") onSort(value);
          }}
        >
          <DropdownMenuRadioItem value="date" className="min-h-11 md:min-h-8">{t.sortByDate}</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="distance" disabled={!distanceEnabled} className="min-h-11 md:min-h-8">
            <span className="flex flex-col">
              {t.sortByDistance}
              {distanceEnabled ? null : <span className="text-xs text-muted-foreground">{t.sortNeedsLocation}</span>}
            </span>
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
