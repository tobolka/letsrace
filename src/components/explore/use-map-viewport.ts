"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { MapBounds, BoundsChangeReason } from "@/components/map/types";
import type { ExploreFilters, RadiusArea } from "@/components/explore/use-map-feed";
import type { EventListItem } from "@/lib/events";
import { track } from "@/lib/analytics";
import { todayIso } from "@/lib/date-presets";
import { expandViewport, viewportNeedsFetch } from "@/lib/geo/viewport";

type Refetch = (overrides?: Record<string, unknown>) => Promise<EventListItem[] | null>;

/**
 * What the map's search box and its camera ask of the list.
 *
 * Typing in the box is a race name first and a place second; a camera that
 * settles somewhere new asks for the races there; a flight to a place that
 * was just searched for must not be mistaken for the reader moving the map.
 * `handleBoundsChange` is the one place those rules meet: the first settle
 * loads the list, a settle that ends a flight only records the box, and a
 * settle by the reader or by GPS schedules a viewport search.
 */
export function useMapViewport({
  filters,
  filtersReady = true,
  setFilters,
  radiusArea,
  refetch,
  area,
  placed,
  setBounds,
  setCameraBounds,
  flyTo,
}: {
  filters: ExploreFilters;
  filtersReady?: boolean;
  setFilters: (patch: Record<string, unknown>) => Promise<unknown>;
  radiusArea: RadiusArea;
  refetch: Refetch;
  area: { get: () => MapBounds | null; set: (box: MapBounds | null) => void };
  placed: { get: () => string; set: (q: string) => void };
  setBounds: (b: MapBounds) => void;
  setCameraBounds: (b: MapBounds) => void;
  flyTo: (box: MapBounds) => void;
}) {
  const [searchPending, setSearchPending] = useState(false);
  const [searchError, setSearchError] = useState(false);
  const initialBoundsFetchDone = useRef(false);
  const pendingBoundsRef = useRef<MapBounds | null>(null);
  const filtersReadyRef = useRef(filtersReady);
  const filtersRef = useRef(filters);
  const refetchRef = useRef(refetch);
  const destFlyingRef = useRef(false);
  const placeAbortRef = useRef<AbortController | null>(null);
  const searchTimerRef = useRef(0);
  const searchGen = useRef(0);
  const areaTimerRef = useRef(0);
  const searchViewportRef = useRef<(b: MapBounds) => void>(() => {});

  async function flyToPlace(q: string, gen: number): Promise<boolean> {
    placeAbortRef.current?.abort();
    const ac = new AbortController();
    placeAbortRef.current = ac;
    try {
      const res = await fetch(`/api/places?q=${encodeURIComponent(q)}`, { signal: ac.signal });
      if (!res.ok) { if (res.status !== 404 && gen === searchGen.current) setSearchError(true); return false; }
      const data = (await res.json()) as { bounds: MapBounds };
      if (!data.bounds || gen !== searchGen.current) return false;
      placed.set(q);
      destFlyingRef.current = true;
      window.clearTimeout(areaTimerRef.current);
      area.set(data.bounds);
      setBounds(data.bounds);
      flyTo(data.bounds);
      void setFilters({
        west: String(data.bounds.west),
        south: String(data.bounds.south),
        east: String(data.bounds.east),
        north: String(data.bounds.north),
        country: [],
      });
      const races = await refetch({
        q: "",
        country: [],
        bounds: data.bounds,
        forceBounds: true,
      });
      if (gen === searchGen.current && races === null) setSearchError(true);
      return true;
    } catch {
      if (!ac.signal.aborted && gen === searchGen.current) setSearchError(true);
      return false;
    }
  }

  async function runSearch(q: string) {
    const gen = ++searchGen.current;
    const trimmed = q.trim();
    setSearchPending(true);
    setSearchError(false);
    try {
      if (!trimmed) {
        placed.set("");
        void refetch({ q: "" });
        return;
      }

      // Typed text is a race name first. Half the race names in this catalogue
      // are also places — Sudety, Vysočina, Beskydy — and geocoding those threw
      // away the query, flew the map somewhere, and reported nothing found for a
      // race that is in the catalogue. Only when no race matches is the text
      // treated as a place to go to.
      placed.set("");
      // A search is a find, not a filter: the date window widens to upcoming, so
      // a race in October is not missing just because the bar still said "this
      // weekend". Any date stays one click away for looking back.
      const upcoming = todayIso();
      void setFilters({ dateFrom: upcoming, dateTo: "" });
      const hits = await refetch({
        q: trimmed,
        dateFrom: upcoming,
        dateTo: "",
        skipBounds: true,
        fitMap: true,
      });
      if (gen !== searchGen.current) return;
      if (hits === null) { setSearchError(true); return; }
      if (hits.length > 0) return;

      if (trimmed.length >= 3) {
        const ok = await flyToPlace(trimmed, gen);
        if (gen !== searchGen.current) return;
        if (ok) return;
      }

    } finally { if (gen === searchGen.current) setSearchPending(false); }
  }

  function handleSearchChange(q: string) {
    void setFilters({ q });
    window.clearTimeout(searchTimerRef.current);
    searchGen.current += 1;
    placeAbortRef.current?.abort();
    const trimmed = q.trim();
    setSearchPending(trimmed.length >= 2);
    setSearchError(false);
    if (trimmed.length < 2) {
      placed.set("");
      void refetch({ q: trimmed });
      return;
    }
    searchTimerRef.current = window.setTimeout(() => {
      void runSearch(q);
    }, 400);
  }

  function handleSearchSubmit() {
    if (filters.q.trim().length >= 2) track("search_submit", { location: "explore" });
    window.clearTimeout(searchTimerRef.current);
    void runSearch(filters.q);
  }

  // The latest filters, for a timer that fires after they have changed.
  useLayoutEffect(() => {
    filtersReadyRef.current = filtersReady;
    filtersRef.current = filters;
    refetchRef.current = refetch;
    searchViewportRef.current = (b) => {
      if (filters.series || filters.country.length) return;
      // A name search is a find, not a filter on the current window: let the map
      // move without quietly dropping matches that sit outside it.
      if (filters.q.trim() && !placed.get()) return;
      const last = area.get();
      if (last && !viewportNeedsFetch(last, b)) return;
      const query = expandViewport(b);
      area.set(query);
      void setFilters({
        west: String(query.west),
        south: String(query.south),
        east: String(query.east),
        north: String(query.north),
      });
      void refetchRef.current({ bounds: query, forceBounds: true });
    };
  });

  function runInitialBoundsFetch(b: MapBounds) {
    initialBoundsFetchDone.current = true;
    const f = filtersRef.current;
    if (f.q.trim().length >= 3) {
      void runSearch(f.q);
      return;
    }
    if (f.series || f.country.length) {
      area.set(expandViewport(b));
      void refetchRef.current({ skipBounds: true, fitMap: true });
    } else {
      const query = expandViewport(b);
      area.set(query);
      void refetchRef.current({ bounds: query, forceBounds: true });
    }
  }

  useEffect(() => {
    if (!filtersReady || radiusArea || initialBoundsFetchDone.current) return;
    const b = pendingBoundsRef.current;
    if (!b) return;
    pendingBoundsRef.current = null;
    runInitialBoundsFetch(b);
    // Fires once saved filters have been restored, using the latest refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtersReady, radiusArea]);

  function scheduleSearchViewport(b: MapBounds, immediate = false) {
    window.clearTimeout(areaTimerRef.current);
    if (immediate) {
      searchViewportRef.current(b);
      return;
    }
    areaTimerRef.current = window.setTimeout(() => {
      searchViewportRef.current(b);
    }, 160);
  }

  useEffect(() => {
    return () => {
      window.clearTimeout(searchTimerRef.current);
      window.clearTimeout(areaTimerRef.current);
      placeAbortRef.current?.abort();
    };
  }, []);

  function handleBoundsChange(b: MapBounds, reason: BoundsChangeReason, camera: MapBounds) {
    setBounds(b);
    // The padded box decides when to fetch; the camera box decides
    // what the list shows. If a pin is on the map it belongs in the
    // list beside it.
    setCameraBounds(camera);
    if (radiusArea) { initialBoundsFetchDone.current = true; return; }
    // Wait until saved filters have been restored before issuing the first
    // viewport fetch, otherwise an initial unfiltered request can overwrite
    // the restored filter's results.
    if (!filtersReadyRef.current) {
      pendingBoundsRef.current = b;
      return;
    }
    // First camera settle → load races for this viewport (padded query box)
    if (!initialBoundsFetchDone.current) {
      runInitialBoundsFetch(b);
      return;
    }
    if (destFlyingRef.current) {
      destFlyingRef.current = false;
      area.set(expandViewport(b));
      return;
    }
    if (reason === "user" || reason === "sync") {
      scheduleSearchViewport(b);
      return;
    }
    if (reason === "gps" || reason === "locate") {
      scheduleSearchViewport(b, true);
    }
  }

  return { handleBoundsChange, handleSearchChange, handleSearchSubmit, searchPending, searchError };
}
