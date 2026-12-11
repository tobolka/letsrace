"use client";

import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { RaceViewport } from "@/components/shell/race-viewport";
import { EventCard } from "@/components/explore/event-rows";
import { ColumnPicker } from "@/components/shell/column-picker";
import { RaceTable, sortTableEvents, type ListSort } from "@/components/shell/race-table";
import { ListSkeleton } from "@/components/explore/list-skeleton";
import { ExploreActiveChips, ExploreFilterBar } from "@/components/shell/explore-filter-bar";
import { ListMetaRow, SortMenu } from "@/components/shell/active-filters";
import { useLinkedRace, useRaceParam } from "@/components/shell/use-race-param";
import { RacePreview } from "@/components/shell/race-preview";
import { SectionHeader } from "@/components/shell/section-header";
import { useExploreFilters } from "@/components/shell/use-explore-filters";
import { useResultsAnalytics } from "@/components/analytics/use-results-analytics";
import { useRaceFeed } from "@/components/shell/use-race-feed";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { ItemGroup } from "@/components/ui/item";
import { RaceCount } from "@/components/shell/race-count";
import { useIsMobile } from "@/hooks/use-mobile";
import { eventDistanceKm, sortEvents, type EventSort } from "@/lib/geo/distance";
import { messagesFor } from "@/lib/i18n/messages";
import { listViewState } from "@/lib/list-view-state";
import {
  DEFAULT_LAYOUT,
  parseLayout,
  readLayoutRaw,
  subscribeLayout,
  writeLayout,
  type ColumnLayout,
  type ListColumn,
} from "@/lib/list-columns";

/**
 * Every race that matches, on a page of its own.
 *
 * The map's panel is a strip beside a picture; this is the same list given the
 * whole screen, which is what looking around a season needs — more columns, no
 * camera deciding what counts as "here", and the filters that were set on the
 * map still set.
 */
export function ListView({ locale }: { locale: string }) {
  const t = messagesFor(locale);
  const state = useExploreFilters();
  const { filters, setFilters, ready, reset, near, place } = state;
  const countDates = { from: filters.dateFrom, to: filters.dateTo };
  const feed = useRaceFeed(filters, ready, near);
  useResultsAnalytics({ query: filters, count: feed.events.length, ready: ready && feed.settled && !feed.loading, failed: feed.failed, scope: near ? "radius" : "global", radius: state.radius });
  const isMobile = useIsMobile();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const race = useRaceParam();
  const origin = place.origin;

  const sort: EventSort = filters.sort === "distance" && origin ? "distance" : "date";
  const [tableSort, setTableSort] = useState<ListSort | null>(null);
  const activeSort: ListSort = tableSort ?? { column: sort, direction: "asc" };
  const rows = useMemo(() => {
    const ordered = sortEvents(feed.events, "date", origin);
    const order = tableSort ?? { column: sort, direction: "asc" as const };
    if (order.column === "date" && order.direction === "asc" && !ordered.some(event => event.ageRank != null)) return ordered;
    return sortTableEvents(ordered, order, locale, origin);
  }, [feed.events, sort, tableSort, locale, origin]);
  const selected = useLinkedRace(race.slug, feed.events);
  const selectedId = selected?.id ?? null;
  const bySlug = useMemo(() => new Map(feed.events.map((e) => [e.id, e.slug])), [feed.events]);
  const { open } = race;
  const openRace = useCallback(
    (id: string) => {
      const slug = bySlug.get(id);
      if (slug) open(slug);
    },
    [bySlug, open],
  );
  const view = listViewState({ settled: feed.settled, count: rows.length });

  // The server renders the default and local storage only exists in the
  // browser, so the stored layout arrives with the render after hydration.
  const storedLayout = useSyncExternalStore(subscribeLayout, readLayoutRaw, () => null);
  const layout = useMemo(() => parseLayout(storedLayout), [storedLayout]);
  function setLayout(next: ColumnLayout | null) {
    writeLayout(next);
  }
  const columns = useMemo(() => layout.order.filter((c) => !layout.hidden.includes(c)), [layout]);
  const labels: Record<ListColumn, string> = {
    date: t.colDate,
    name: t.colName,
    place: t.colPlace,
    country: t.colCountry,
    discipline: t.colDiscipline,
    level: t.colLevel,
    categories: t.colCategories,
    series: t.colSeries,
    distance: t.colDistance,
    createdAt: t.colCreatedAt,
    updatedAt: t.colUpdatedAt,
    lastSeenAt: t.colLastSeenAt,
    registrationClosesAt: t.colRegistrationClosesAt,
    regulations: t.colRegulations,
    source: t.colSource,
  };
  const isDefault = JSON.stringify(layout) === JSON.stringify(DEFAULT_LAYOUT);

  function setSort(next: EventSort) {
    setTableSort(null);
    void setFilters({ sort: next === "distance" ? "distance" : null });
    // Choosing distance is what asks for the position, as it is on the map.
    if (next === "distance" && !origin) place.locate();
  }

  function sortColumn(column: ListColumn) {
    const newestFirst = column === "createdAt" || column === "updatedAt" || column === "lastSeenAt";
    const nextDirection = activeSort.column === column
      ? (activeSort.direction === "asc" ? "desc" : "asc")
      : (newestFirst ? "desc" : "asc");
    setTableSort({ column, direction: nextDirection });
    if (column === "date" || column === "distance") {
      void setFilters({ sort: column === "distance" ? "distance" : null });
    }
    if (column === "distance" && !origin) place.locate();
  }

  return (
    <div className="absolute inset-0 flex">
      <section className="flex min-w-0 flex-1 flex-col">
        <SectionHeader title={t.navList} brandHref={`/${locale}`}>
          <ExploreFilterBar
            locale={locale}
            state={state}
            filtersOpen={filtersOpen}
            onFiltersOpenChange={setFiltersOpen}
            resultCount={feed.settled && !feed.failed ? rows.length : null}
          />
        </SectionHeader>

        <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b px-4 max-md:hidden">
          <RaceCount count={feed.settled && !feed.failed ? rows.length : null} dates={countDates} locale={locale} loading={feed.loading} />
          <div className="flex items-center gap-1">
          {isMobile ? null : (
            <ColumnPicker
              layout={layout}
              labels={labels}
              title={t.listColumns}
              resetLabel={t.listColumnsReset}
              isDefault={isDefault}
              onChange={setLayout}
              onReset={() => setLayout(null)}
            />
          )}
          <SortMenu
            locale={locale}
            sort={activeSort.column === "date" || activeSort.column === "distance" ? activeSort.column : null}
            onSort={setSort}
            className="-mr-2.5"
          />
          </div>
        </div>

        {isMobile ? (
          <ExploreActiveChips
            locale={locale}
            state={state}
            onOpenFilters={() => setFiltersOpen(true)}
            className="shrink-0 border-b border-border/50 bg-background py-2"
          />
        ) : null}

        <RaceViewport count={feed.failed ? 0 : rows.length} mobile={isMobile} locale={locale}
          resetKey={JSON.stringify([feed.answeredKey, activeSort.column, activeSort.direction])}>
          {(range) => <>
            {/* On a phone the count and the order head the list and scroll away
                with it; the filter row and active chips above stay visible. */}
            {isMobile ? (
              <div className="border-b border-border/50">
                <ListMetaRow
                  locale={locale}
                  count={feed.settled && !feed.failed ? rows.length : null}
                  dates={countDates}
                  loading={feed.loading}
                  sort={activeSort.column === "distance" ? "distance" : "date"}
                  onSort={setSort}
                />
              </div>
            ) : null}
            {feed.failed ? (
              <Empty className="border-0 p-8" role="alert">
                <EmptyHeader><EmptyTitle>{t.loadFailed}</EmptyTitle></EmptyHeader>
                <Button type="button" variant="outline" disabled={feed.loading} onClick={feed.retry}>{t.retry}</Button>
              </Empty>
            ) : view === "empty" ? (
              <Empty className="border-0 p-8">
                <EmptyHeader>
                  <EmptyTitle>{t.noResults}</EmptyTitle>
                </EmptyHeader>
                <EmptyContent>
                  <Button type="button" variant="outline" size="sm" onClick={reset}>
                    {t.clearFilters}
                  </Button>
                </EmptyContent>
              </Empty>
            ) : (
              <>
                {view === "skeleton" ? (
                  <ItemGroup>
                    <ListSkeleton rows={10} />
                  </ItemGroup>
                ) : null}
                {view === "rows" && isMobile ? (
                  <ItemGroup data-keyboard-list data-race-count={rows.length} className="pb-[env(safe-area-inset-bottom)]">
                    {range.before > 0 && <div aria-hidden style={{ height: range.before }} />}
                    {rows.slice(range.start, range.end).map((event, index) => (
                      <div role="listitem" key={event.id} data-race-index={range.start + index}
                        aria-posinset={range.start + index + 1} aria-setsize={rows.length}
                        className="h-[4.75rem] border-b border-border/50 last:border-b-0 [&>button]:h-full">
                        <EventCard
                          event={event}
                          locale={locale}
                          distanceKm={eventDistanceKm(event, origin)}
                          active={event.id === selectedId}
                          onSelect={openRace}
                          wrapName
                        />
                      </div>
                    ))}
                    {range.after > 0 && <div aria-hidden style={{ height: range.after }} />}
                  </ItemGroup>
                ) : null}
                {view === "rows" && !isMobile ? (
                  <RaceTable
                    events={rows}
                    range={range}
                    columns={columns}
                    labels={labels}
                    locale={locale}
                    origin={origin}
                    selectedId={selectedId}
                    onSelect={openRace}
                    sort={activeSort}
                    onSort={sortColumn}
                  />
                ) : null}
              </>
            )}
          </>}
        </RaceViewport>
      </section>

      <RacePreview
        event={selected}
        locale={locale}
        onClose={race.close}
        onSelectSeries={(slug) => {
          race.drop();
          void setFilters({ series: slug });
        }}
      />
    </div>
  );
}
