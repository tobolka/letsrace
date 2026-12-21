"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactElement } from "react";
import { LocateFixed, Minus, Plus, X } from "lucide-react";
import type { EventListItem } from "@/lib/events";
import type { MapBounds, BoundsChangeReason, RaceMapProps } from "./types";
import { EUROPE_CAMERA_BOUNDS, isInEuropeMap } from "@/lib/geo/europe";
import { disciplineColor, disciplineIcon, DISCIPLINE_FAMILY_COLORS, DISCIPLINE_FAMILY_ICONS } from "@/lib/map-visuals";
import { canonicalEventDisciplines, disciplineFamily } from "@/lib/taxonomy";
import { disciplineLabel } from "@/lib/i18n/taxonomy";
import { messagesFor } from "@/lib/i18n/messages";
import { racePlace } from "@/lib/race-place";
import { loadLeaflet, type LeafletMap, type LeafletApi, type LayerGroup, type Marker, type Circle } from "./leaflet-runtime";
import { attachSmoothWheelZoom, type WheelMap } from "./smooth-wheel-zoom";
import { clusterAction } from "./cluster-action";
import { addLightBasemap, drawCityLabels, loadCities, type City } from "./light-basemap";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import "./light-race-map.css";

const defaultPadding = { top: 16, right: 56, bottom: 56, left: 48 };
function clusterFamilies(events: EventListItem[]) {
  const counts = new Map<string, number>();
  for (const event of events) {
    const known = canonicalEventDisciplines(event.disciplines)
      .map(disciplineFamily)
      .filter((family) => family !== "other");
    const families = known.length === 0 ? ["other"] : [...new Set(known)];
    for (const family of families) counts.set(family, (counts.get(family) ?? 0) + 1);
  }
  // Keep a discipline in the same position when the results are resorted.
  return Object.keys(DISCIPLINE_FAMILY_COLORS)
    .filter((family) => counts.has(family))
    .map((family) => ({ family, count: counts.get(family)! }));
}

type FamilyShare = ReturnType<typeof clusterFamilies>[number];

// A loose bunch of bubbles, the biggest first. Hand-placed so the group looks
// tossed rather than lined up, with the top right left free for the count;
// px from the marker's centre.
const BUBBLE_SPOTS: [number, number][][] = [
  [],
  [[0, 0]],
  [[-3, -2], [8, 6]],
  [[-2, -3], [9, 6], [-8, 8]],
  [[-1, -3], [10, 6], [-10, 4], [-1, 11]],
  [[-1, -3], [10, 6], [-10, 3], [-1, 11], [-9, -10]],
  [[-1, -3], [10, 6], [-10, 3], [-1, 11], [-9, -10], [-11, 13]],
  [[-1, -3], [10, 6], [-10, 3], [-1, 11], [-9, -10], [-11, 13], [10, 15]],
];

function rosette(shares: FamilyShare[]) {
  const root = document.createElement("span");
  root.className = "fast-pin-rosette";
  root.setAttribute("aria-hidden", "true");
  const most = Math.max(...shares.map((share) => share.count));
  const crowded = shares.length > 4;
  const [small, big] = crowded ? [11, 17] : [14, 21];
  const spots = BUBBLE_SPOTS[Math.min(shares.length, 7)];
  // Bigger bubble, more races of that discipline.
  [...shares].sort((a, b) => b.count - a.count).forEach(({ family, count }, index) => {
    const size = Math.round(small + (big - small) * Math.sqrt(count / most));
    const [x, y] = spots[index] ?? [0, 0];
    const dot = document.createElement("span");
    dot.className = "fast-pin-rosette-dot";
    dot.style.setProperty("--dot-size", `${size}px`);
    dot.style.setProperty("--dot-x", `${x}px`);
    dot.style.setProperty("--dot-y", `${y}px`);
    dot.style.setProperty("--dot-color", DISCIPLINE_FAMILY_COLORS[family]);
    // The biggest bubble sits on top of the smaller ones.
    dot.style.zIndex = String(shares.length - index);
    root.append(dot);
  });
  return root;
}

function pin(event: EventListItem, count: number, selected: boolean, place: string | null, shares: FamilyShare[]) {
  const root = document.createElement("div");
  root.className = `fast-pin${selected ? " fast-pin-selected" : ""}`;
  if (shares.length > 1) {
    root.append(rosette(shares));
  } else {
    root.style.setProperty("--pin-color", disciplineColor(event.disciplines));
    const disc = document.createElement("span"); disc.className = "fast-pin-disc";
    const icon = DISCIPLINE_FAMILY_ICONS[disciplineIcon(event.disciplines)];
    if (icon) {
      const img = document.createElement("img"); img.src = icon; img.alt = ""; img.width = 16; img.height = 16;
      disc.append(img);
    }
    root.append(disc);
  }
  if (place) {
    const caption = document.createElement("span");
    caption.className = "fast-pin-place";
    caption.textContent = place;
    caption.setAttribute("aria-hidden", "true");
    root.append(caption);
  }
  if (count > 1) {
    const badge = document.createElement("span"); badge.className = "fast-pin-count"; badge.textContent = String(count); root.append(badge);
  }
  return root;
}
function cameraBounds(map: LeafletMap): MapBounds {
  const b = map.getBounds();
  return { west: b.getWest(), south: b.getSouth(), east: b.getEast(), north: b.getNorth() };
}
function paddingFor(props: RaceMapProps) {
  return { ...defaultPadding, ...props.padding };
}
function fitOptions(props: RaceMapProps, animate = true) {
  const p = paddingFor(props);
  return { paddingTopLeft: [p.left, p.top], paddingBottomRight: [p.right, p.bottom],
    animate: animate && !window.matchMedia("(prefers-reduced-motion: reduce)").matches, duration: 0.45 };
}
function fitBox(map: LeafletMap, b: MapBounds, props: RaceMapProps, animate = true, maxZoom = 11) {
  map.fitBounds([[b.south, b.west], [b.north, b.east]], { ...fitOptions(props, animate), maxZoom });
}
function focusPoint(map: LeafletMap, lat: number, lng: number, props: RaceMapProps, animate = false) {
  // Match the original camera: a 200 km radius, never less detailed than zoom 7.
  const dLat = 200 / 111, dLng = dLat / Math.max(0.2, Math.cos(lat * Math.PI / 180));
  const p = paddingFor(props);
  const zoom = Math.max(7, Math.min(9, map.getBoundsZoom([[lat - dLat, lng - dLng], [lat + dLat, lng + dLng]], false,
    [p.left + p.right, p.top + p.bottom])));
  const projected = map.project([lat, lng], zoom);
  const center = map.unproject([projected.x + (p.right - p.left) / 2, projected.y + (p.bottom - p.top) / 2], zoom);
  map.setView([center.lat, center.lng], zoom, fitOptions(props, animate));
}

export function LightRaceMap(props: RaceMapProps) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const latest = useRef(props);
  useLayoutEffect(() => { latest.current = props; }, [props]);
  const redraw = useRef<() => void>(() => {});
  const highlight = useRef<() => void>(() => {});
  const radiusLayer = useRef<Circle | null>(null);
  const apiRef = useRef<LeafletApi | null>(null);
  const locateRef = useRef<() => void>(() => {});
  const reportRef = useRef<() => void>(() => {});
  const reason = useRef<BoundsChangeReason>("sync");
  const handled = useRef({ fit: 0, destination: 0, locate: 0, initialFocus: false });
  const userMoved = useRef(false);
  const selectionPan = useRef<{ id?: string | null; epoch: number; done: boolean }>({ epoch: 0, done: false });
  const [epoch, setEpoch] = useState(0);
  const [error, setError] = useState("");
  const [locationError, setLocationError] = useState("");
  useEffect(() => {
    if (!locationError) return;
    const timeout = window.setTimeout(() => setLocationError(""), 6000);
    return () => window.clearTimeout(timeout);
  }, [locationError]);
  const [locating, setLocating] = useState(false);
  const locale = props.locale ?? "en";
  const messages = messagesFor(locale);

  useEffect(() => {
    let disposed = false;
    let cleanup: (() => void) | undefined;
    void loadLeaflet().then((L) => {
      if (disposed || !container.current) return;
      const embedded = Boolean(latest.current.embedded);
      const map = L.map(container.current, {
        dragging: !(embedded && window.matchMedia("(pointer: coarse)").matches),
        zoomControl: false, attributionControl: true, zoomSnap: 0, zoomDelta: 0.5, scrollWheelZoom: false,
        minZoom: 4, maxZoom: 18, maxBounds: EUROPE_CAMERA_BOUNDS.map(([lng, lat]) => [lat, lng]),
      });
      mapRef.current = map; apiRef.current = L;
      map.attributionControl.setPrefix(false);
      const initial = latest.current;
      const focus = initial.initialFocus;
      if (initial.destination && initial.destinationSeq) {
        fitBox(map, initial.destination, initial, false);
        handled.current.destination = initial.destinationSeq;
        handled.current.initialFocus = true;
      } else {
        const [lng, lat] = initial.fallbackCenter ?? [15.5, 49.75];
        focusPoint(map, focus?.lat ?? lat, focus?.lng ?? lng, initial);
        handled.current.initialFocus = Boolean(focus);
      }
      addLightBasemap(L, map);
      map.createPane("city-labels").style.zIndex = "450";
      const labels = L.layerGroup().addTo(map), markers = L.layerGroup().addTo(map);
      let cities: City[] = [], expanded = "";
      let userMarker: Marker | undefined;
      let watchId: number | undefined;
      let gpsCentered = false;
      let rendered: { marker: Marker; ids: string[]; active: boolean }[] = [];
      const applyHighlight = () => {
        const id = latest.current.hoveredId;
        for (const item of rendered) {
          const active = Boolean(id && item.ids.includes(id));
          if (active === item.active) continue;
          item.active = active;
          item.marker.getElement()?.classList.toggle("fast-marker-highlighted", active);
          item.marker.setZIndexOffset(active ? 2000 : item.ids.includes(latest.current.selectedId ?? "") ? 1000 : 0);
        }
      };
      highlight.current = applyHighlight;
      const draw = () => {
        markers.clearLayers(); labels.clearLayers(); rendered = [];
        const bounds = map.getBounds();
        const occupied: [number, number, number, number][] = [];
        // Group by actual distance, including across cell boundaries, so touch targets never overlap.
        const groups: { x: number; y: number; events: EventListItem[]; point: [number, number] }[] = [];
        for (const e of latest.current.events) {
          if (e.location?.lat == null || e.location.lng == null) continue;
          const lat = Number(e.location.lat), lng = Number(e.location.lng);
          if (!Number.isFinite(lat) || !Number.isFinite(lng) || !bounds.contains([lat, lng])) continue;
          const p = map.latLngToContainerPoint([lat, lng]);
          const group = groups.find((g) => Math.abs(g.x - p.x) < 48 && Math.abs(g.y - p.y) < 48);
          if (group) group.events.push(e);
          else groups.push({ x: p.x, y: p.y, events: [e], point: [lat, lng] });
        }
        for (const { events, point, x, y } of groups) {
          const bucket = events.map((e) => e.id).join(":");
          const chosen = events.find((e) => e.id === latest.current.selectedId) ?? events[0];
          occupied.push([x - 26, y - 26, x + 26, y + 26]);
          if (expanded === bucket && events.length > 1) {
            const radius = Math.max(56, events.length * 48 / (2 * Math.PI));
            events.forEach((e, i) => {
              const angle = i / events.length * Math.PI * 2 - Math.PI / 2;
              const p = map.containerPointToLatLng([x + Math.cos(angle) * radius, y + Math.sin(angle) * radius]);
              const marker = addMarker(L, markers, e, [p.lat, p.lng], [e], latest.current, () => latest.current.onSelect(e.id));
              rendered.push({ marker, ids: [e.id], active: false });
            });
          } else {
            const marker = addMarker(L, markers, chosen, point, events, latest.current, () => {
              if (events.length > 1) {
                const action = clusterAction(events.map((e) => ({ lat: Number(e.location!.lat), lng: Number(e.location!.lng) })), map.getZoom());
                if (action.type === "expand") { expanded = bucket; draw(); }
                else {
                  userMoved.current = true; reason.current = "user";
                  fitBox(map, action.bounds, latest.current, true, action.maxZoom);
                }
              } else latest.current.onSelect(chosen.id);
            });
            rendered.push({ marker, ids: events.map((e) => e.id), active: false });
          }
        }
        applyHighlight();
        drawCityLabels(L, map, labels, cities, occupied);
      };
      redraw.current = draw;
      let lastReport = "";
      const report = () => {
        const size = map.getSize();
        if (size.x <= 0 || size.y <= 0) return;
        const camera = cameraBounds(map), p = paddingFor(latest.current);
        let visible = camera;
        if (size.x - p.left - p.right >= 160 && size.y - p.top - p.bottom >= 160) {
          const sw = map.containerPointToLatLng([p.left, size.y - p.bottom]), ne = map.containerPointToLatLng([size.x - p.right, p.top]);
          visible = { west: sw.lng, south: sw.lat, east: ne.lng, north: ne.lat };
        }
        const signature = [reason.current, ...Object.values(visible).map((n) => n.toFixed(5)), ...Object.values(camera).map((n) => n.toFixed(5))].join(":");
        const why = reason.current; reason.current = "sync";
        if (signature === lastReport) return;
        lastReport = signature;
        latest.current.onBoundsChange(visible, why, camera);
      };
      reportRef.current = report;
      const settled = () => { expanded = ""; draw(); report(); };
      const gesture = () => { userMoved.current = true; reason.current = "user"; };
      map.on("moveend", settled).on("click", () => { expanded = ""; draw(); latest.current.onBackgroundClick?.(); }).on("dragstart", gesture);
      const el = container.current;
      el.addEventListener("wheel", gesture, { passive: true });
      const detachWheel = embedded ? () => {} : attachSmoothWheelZoom(map as WheelMap, el);
      el.addEventListener("keydown", gesture);
      // Outside Europe the map has nothing to show, so the camera stays put and
      // says why — once for a remembered permission, every time when asked.
      let outsideNoticed = false;
      const applyLocation = (pos: GeolocationPosition, explicit: boolean) => {
        if (disposed) return;
        setLocating(false);
        const { latitude: lat, longitude: lng } = pos.coords;
        if (!isInEuropeMap(lat, lng)) {
          if (explicit || !outsideNoticed) setLocationError(messagesFor(latest.current.locale ?? "en").locationOutside);
          outsideNoticed = true;
          return;
        }
        setLocationError("");
        userMarker?.remove();
        const dot = document.createElement("div"); dot.className = "fast-user-location";
        userMarker = L.marker([lat, lng], { interactive: false, keyboard: false, zIndexOffset: 500,
          icon: L.divIcon({ html: dot, className: "", iconSize: [22, 22], iconAnchor: [11, 11] }) }).addTo(map);
        latest.current.onUserLocation?.({ lat, lng });
        if (explicit || (!gpsCentered && !userMoved.current && !latest.current.skipInitialLocate && !handled.current.initialFocus)) {
          gpsCentered = true; reason.current = explicit ? "locate" : "gps";
          focusPoint(map, lat, lng, latest.current, explicit); report();
        }
      };
      locateRef.current = () => {
        if (!navigator.geolocation) { setLocationError(latest.current.locationDeniedLabel ?? messagesFor(latest.current.locale ?? "en").locationDenied); return; }
        setLocating(true); setLocationError("");
        navigator.geolocation.getCurrentPosition((pos) => applyLocation(pos, true), () => {
          if (disposed) return;
          setLocating(false); setLocationError(latest.current.locationDeniedLabel ?? messagesFor(latest.current.locale ?? "en").locationDenied);
        }, { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 });
      };
      // Restore an already granted location without prompting first-time visitors.
      if (!embedded && navigator.permissions && navigator.geolocation) {
        void navigator.permissions.query({ name: "geolocation" }).then((status) => {
          if (!disposed && status.state === "granted") {
            watchId = navigator.geolocation.watchPosition((pos) => applyLocation(pos, false), () => {}, { enableHighAccuracy: false, maximumAge: 60000 });
          }
        }).catch(() => {});
      }
      draw(); report(); setEpoch((n) => n + 1);
      void loadCities().then((data) => { if (!disposed) { cities = data; draw(); } }).catch(() => {});
      // Where the map's left edge sits on screen. It moves when the list beside
      // the map is put away or brought back, and when its edge is dragged.
      let lastLeft = el.getBoundingClientRect().left;
      const observer = new ResizeObserver(([entry]) => {
        // A sheet or responsive transition can temporarily hide the container.
        // Preserve the camera rather than publishing a zero-area URL/fetch.
        if (!entry || entry.contentRect.width <= 0 || entry.contentRect.height <= 0) return;
        const left = el.getBoundingClientRect().left;
        const shift = Math.round(left - lastLeft);
        lastLeft = left;
        map.invalidateSize({ pan: false });
        // The map pans by as much as its edge moved, so the races stay where
        // they were on screen instead of sliding along with the edge. It does
        // not zoom: a map that rescales whenever the list opens is unsettling.
        if (shift) map.panBy([shift, 0], { animate: false });
        report();
      });
      observer.observe(el);
      cleanup = () => {
        detachWheel(); observer.disconnect(); el.removeEventListener("wheel", gesture); el.removeEventListener("keydown", gesture);
        if (watchId !== undefined) navigator.geolocation.clearWatch(watchId);
        map.remove(); mapRef.current = null; radiusLayer.current = null; apiRef.current = null; highlight.current = () => {}; redraw.current = () => {}; reportRef.current = () => {}; locateRef.current = () => {};
      };
    }).catch(() => { if (!disposed) setError(messagesFor(latest.current.locale ?? "en").mapLoadFailed); });
    return () => { disposed = true; cleanup?.(); };
  }, []);

  useEffect(() => { redraw.current(); }, [props.events, props.selectedId, props.embedded]);
  useEffect(() => { highlight.current(); }, [props.hoveredId]);
  useEffect(() => {
    const map = mapRef.current, L = apiRef.current, area = props.radiusArea;
    if (!map || !L) return;
    if (!area) { radiusLayer.current?.remove(); radiusLayer.current = null; return; }
    if (!radiusLayer.current) {
      radiusLayer.current = L.circle([area.lat, area.lng], { radius: area.km * 1000, color: "#c81d25", weight: 1.5, dashArray: "5 5", fillColor: "#c81d25", fillOpacity: 0.05, interactive: false }).addTo(map);
    } else radiusLayer.current.setLatLng([area.lat, area.lng]).setRadius(area.km * 1000);
  }, [props.radiusArea, epoch]);
  useEffect(() => {
    const map = mapRef.current, e = props.events.find((e) => e.id === props.selectedId);
    if (selectionPan.current.id !== props.selectedId || selectionPan.current.epoch !== epoch) {
      selectionPan.current = { id: props.selectedId, epoch, done: false };
    }
    // Fetching a new viewport must not pull the camera back to an old selection.
    if (!map || selectionPan.current.done || e?.location?.lat == null || e.location.lng == null) return;
    selectionPan.current.done = true;
    map.panInside([Number(e.location.lat), Number(e.location.lng)], fitOptions(latest.current));
  }, [props.selectedId, props.events, epoch]);
  useEffect(() => { reportRef.current(); }, [props.padding]);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !props.initialFocus || handled.current.initialFocus) return;
    handled.current.initialFocus = true; reason.current = "gps";
    focusPoint(map, props.initialFocus.lat, props.initialFocus.lng, latest.current); reportRef.current();
  }, [props.initialFocus, epoch]);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !props.fitSeq || props.fitSeq === handled.current.fit) return;
    const coords = props.events.flatMap((e) => e.location?.lat != null && e.location.lng != null && Number.isFinite(Number(e.location.lat)) && Number.isFinite(Number(e.location.lng)) ? [[Number(e.location.lat), Number(e.location.lng)]] : []);
    if (!coords.length) return;
    handled.current.fit = props.fitSeq;
    const lats = coords.map((c) => c[0]), lngs = coords.map((c) => c[1]);
    fitBox(map, { west: Math.min(...lngs), east: Math.max(...lngs), south: Math.min(...lats), north: Math.max(...lats) }, latest.current, true, coords.length === 1 ? 9 : 8);
  }, [props.fitSeq, props.events, epoch]);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !props.destination || !props.destinationSeq || props.destinationSeq === handled.current.destination) return;
    handled.current.destination = props.destinationSeq; handled.current.initialFocus = true; userMoved.current = true;
    fitBox(map, props.destination, latest.current);
  }, [props.destination, props.destinationSeq, epoch]);
  useEffect(() => {
    if (!epoch || !props.locateSeq || props.locateSeq === handled.current.locate) return;
    handled.current.locate = props.locateSeq; locateRef.current();
  }, [props.locateSeq, epoch]);
  return <div className={`fast-map light-race-map${props.embedded ? " light-race-map-embedded" : ""}`}>
    <div ref={container} className="absolute inset-0 h-full w-full" />
    <div className="fast-map-controls">
      <MapControlTip label={props.myLocationLabel ?? messages.myLocation}><button type="button" aria-label={props.myLocationLabel ?? messages.myLocation} disabled={locating} aria-busy={locating} onClick={() => locateRef.current()}><LocateFixed size={19} /></button></MapControlTip>
      <div className="fast-map-zoom"><MapControlTip label={messages.mapZoomIn}><button type="button" aria-label={messages.mapZoomIn} onClick={() => { reason.current = "user"; userMoved.current = true; mapRef.current?.zoomIn(); }}><Plus size={19} /></button></MapControlTip><MapControlTip label={messages.mapZoomOut}><button type="button" aria-label={messages.mapZoomOut} onClick={() => { reason.current = "user"; userMoved.current = true; mapRef.current?.zoomOut(); }}><Minus size={19} /></button></MapControlTip></div>
    </div>
    {(error || locationError) && <div className="absolute left-1/2 top-16 z-[600] flex w-max max-w-[calc(100%_-_1.5rem)] -translate-x-1/2 md:top-3 md:max-w-md items-start gap-3 rounded-lg border bg-background px-3 py-2 text-sm shadow-sm" role="status">
      <span>{error || locationError}</span>
      <button type="button" aria-label={messages.close} className="-mr-1 -mt-1 grid size-8 shrink-0 place-items-center rounded-md hover:bg-muted" onClick={() => { setError(""); setLocationError(""); }}><X size={16} /></button>
    </div>}
  </div>;
}
/** The map's own controls are bare buttons, not `Button`, so they get their tooltip here. */
function MapControlTip({ label, children }: { label: string; children: ReactElement }) {
  return <Tooltip><TooltipTrigger asChild>{children}</TooltipTrigger><TooltipContent side="left">{label}</TooltipContent></Tooltip>;
}
function coarsePointer(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches;
}
function addMarker(L: LeafletApi, layer: LayerGroup, e: EventListItem, point: [number, number], events: EventListItem[], props: RaceMapProps, onClick: () => void) {
  const locale = props.locale ?? "en";
  const messages = messagesFor(locale);
  const count = events.length;
  const shares = count > 1 ? clusterFamilies(events) : [];
  const families = shares.map((share) => share.family);
  const place = props.embedded && props.events.length === 1 ? racePlace(e) : null;
  const label = count > 1 ? `${count} ${messages.racesCount} · ${e.location?.municipality ?? e.name}` : [e.name, place].filter(Boolean).join(" · ");
  const accessibleLabel = families.length > 1
    ? `${label} · ${families.map((family) => disciplineLabel(family, locale)).join(", ")}`
    : label;
  const tooltip = document.createElement("div"); tooltip.className = "fast-tooltip-text"; tooltip.textContent = place ? e.name : accessibleLabel;
  const marker = L.marker(point, { title: accessibleLabel, alt: accessibleLabel, keyboard: true, riseOnHover: true, bubblingMouseEvents: false,
    zIndexOffset: e.id === props.selectedId ? 1000 : 0,
    icon: L.divIcon({ html: pin(e, count, e.id === props.selectedId, place, shares), className: "fast-marker", iconSize: [40, 40], iconAnchor: [20, 20] }),
  }).addTo(layer).on("click", onClick);
  // A name on hover is for a mouse. On a phone a tap counts as the hover, so
  // the label stuck on after the card had opened with the same name, and a
  // pin near the edge pushed it off the screen.
  if (!coarsePointer()) marker.bindTooltip(tooltip, { direction: "top", offset: [0, -16], opacity: 1 });
  const el = marker.getElement();
  if (el) {
    el.setAttribute("role", "button"); el.setAttribute("aria-label", accessibleLabel);
    if (count > 1) el.setAttribute("aria-expanded", "false");
    el.addEventListener("keydown", (event) => { if (event.key === " ") { event.preventDefault(); onClick(); } });
  }
  return marker;
}
