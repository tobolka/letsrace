"use client";

/**
 * The phone layout: a map, a list on top of it, and a race card on top of that.
 *
 * There used to be one sheet doing two jobs. Tapping a race swapped the
 * list out of it and the card in, in the same frame that vaul was animating
 * the sheet to the card's height — the swap and the slide fought, and the
 * list's height and the card's height were two different state variables
 * feeding one `activeSnapPoint`, so every switch between them was a jump.
 * That is where the jerking came from, and "it opens and closes on its own"
 * was the sheet honouring whichever height had been set last.
 *
 * Two sheets, each with one job, and neither knows about the other:
 *
 *   - The list is permanent. It cannot be dismissed, it can be resized, and
 *     only its handle resizes it. Tapping the map does nothing to it.
 *   - The card is a second sheet above the list. It opens at a compact height,
 *     drags up to full, drags down to close, and when it closes the list is
 *     exactly where it was.
 *
 * Not `Drawer.NestedRoot`, deliberately. Nested drawers in vaul rewrite the
 * parent's transform to `scale(.95) translate3d(0,-16px,0)` when the child
 * opens — the parent is assumed to be a fully open sheet. This parent carries
 * its snap height in that same transform, so nesting would fling the list to
 * full screen every time a race was tapped. Two siblings with a z-index
 * between them get the stacking without the fight.
 */
import { useEffect, useMemo, useSyncExternalStore, type ReactNode } from "react";
import { Map as MapIcon } from "lucide-react";
import { Drawer, DrawerContent, DrawerHandle, DrawerTitle } from "@/components/ui/drawer";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export const LIST_PEEK = "120px";
export const COMPACT = 0.5;
export const FULL = 0.92;
/**
 * A race's card at its tallest: everything but a strip of the page above it,
 * enough to see where it came from and to tap away.
 */
export const DETAIL_FULL = 0.94;

/** What stays between the top of a full sheet and the top of the screen. */
const TOP_GAP = 12;

function subscribeResize(onChange: () => void) {
  window.addEventListener("resize", onChange);
  window.addEventListener("orientationchange", onChange);
  return () => {
    window.removeEventListener("resize", onChange);
    window.removeEventListener("orientationchange", onChange);
  };
}

function cssPx(expr: string): number {
  const probe = document.createElement("div");
  probe.style.cssText = `position:fixed;top:0;left:0;width:0;visibility:hidden;pointer-events:none;height:${expr}`;
  document.body.appendChild(probe);
  const px = probe.getBoundingClientRect().height;
  probe.remove();
  return Math.round(px);
}

/**
 * The status bar and the tab bar, in pixels.
 *
 * In Safari the page starts under the status bar, so a sheet at 92% of the
 * window still left a strip of map above it. Added to the home screen the page
 * runs under the clock as well, and the same 92% put the sheet's grabber and
 * filters behind the status bar, where nothing could be tapped. The tallest
 * stop is measured from what the screen really leaves free.
 */
function useScreenChrome(): { top: number; tabbar: number } {
  const key = useSyncExternalStore(
    subscribeResize,
    () => `${cssPx("env(safe-area-inset-top)")},${cssPx("var(--mobile-tabbar)")}`,
    () => "0,0",
  );
  const [top, tabbar] = key.split(",").map(Number);
  return { top: top ?? 0, tabbar: tabbar ?? 0 };
}

/**
 * The tallest stop, as vaul takes it, so the sheet ends `TOP_GAP` under the
 * status bar. `statusBar` is the screen's top inset (zero when the browser
 * keeps the page under its own bar), `under` whatever the sheet stands on.
 */
export function cappedStop<T extends number | string>(
  tallest: T,
  viewportH: number,
  statusBar: number,
  under: number,
): T | string {
  if (statusBar <= 0) return tallest;
  const room = viewportH - statusBar - TOP_GAP - under;
  const shown = typeof tallest === "number" ? tallest * viewportH : Number.parseFloat(tallest);
  return room > 0 && room < shown ? `${Math.round(room)}px` : tallest;
}

/**
 * The snap points as vaul takes them: the tallest stop capped so it ends a
 * little under the status bar, whatever the browser does with the top of the
 * screen. The shell keeps talking in the named stops (`FULL`, `DETAIL_FULL`);
 * only vaul sees pixels.
 */
function useSnapPoints<T extends number | string>(
  stops: readonly T[],
  tallest: T,
  viewportH: number,
  below: "tabbar" | "screen",
) {
  const { top, tabbar } = useScreenChrome();
  const capped = cappedStop(tallest, viewportH, top, below === "tabbar" ? tabbar : 0);
  // One array per distinct set of stops: vaul re-measures whenever the array
  // it is handed is a new one.
  const signature = stops.map((stop) => (stop === tallest ? capped : stop)).join("|");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const points = useMemo(() => stops.map((stop) => (stop === tallest ? capped : stop)), [signature]);
  return {
    points,
    toVaul: (stop: T) => points[stops.indexOf(stop)] ?? stop,
    fromVaul: (point: number | string) => stops[points.indexOf(point as T)] ?? (point as T),
  };
}

/**
 * The sheet vaul moves is an invisible frame; the card you see is drawn
 * inside it, exactly as tall as the part on screen.
 *
 * vaul's sheet is the full height of the viewport and slides down to its snap
 * point. Painting the sheet itself white meant that wherever its height and
 * the browser's idea of the viewport disagreed — and on a phone they do, as
 * the toolbar comes and goes — a white slab showed below the content with
 * nothing in it. The frame is transparent now and cannot show; only the
 * sized box has a background, a radius and a shadow, so there is never more
 * white than there is content.
 */
const FRAME = cn(
  "border-0 bg-transparent shadow-none md:hidden",
  // Edge to edge: an 8px margin on either side of a 360px screen was 16px of
  // every row's name spent on showing the map behind a list.
  "data-[vaul-drawer-direction=bottom]:inset-x-0",
  "data-[vaul-drawer-direction=bottom]:rounded-none data-[vaul-drawer-direction=bottom]:mt-0",
  "data-[vaul-drawer-direction=bottom]:h-[100dvh] data-[vaul-drawer-direction=bottom]:max-h-[100dvh]",
);

/** The list sits on the tab bar, so the tabs stay reachable from the map. */
const LIST_FRAME = "data-[vaul-drawer-direction=bottom]:bottom-[var(--mobile-tabbar)]";

/**
 * A race covers the tab bar: it is a sheet of its own, closed by its cross,
 * and the tabs under it would only be a way to leave it by accident.
 */
const DETAIL_FRAME = "data-[vaul-drawer-direction=bottom]:bottom-0";

const FRAME_STYLE = { height: "100dvh", maxHeight: "100dvh" } as const;

const CARD = cn(
  "relative flex min-h-0 flex-col overflow-hidden rounded-t-2xl bg-card",
  "shadow-sheet",
);

/**
 * The same floating surface for the sheets that open on top — filters,
 * search — so everything that slides up from the bottom of the phone is the
 * same shape. These are modal and sized by their content, so no fixed height.
 */
export const MODAL_SURFACE = cn(
  "border-0 bg-card md:hidden",
  "pb-[max(0.5rem,env(safe-area-inset-bottom))]",
  "shadow-sheet",
  "data-[vaul-drawer-direction=bottom]:inset-x-0 data-[vaul-drawer-direction=bottom]:bottom-0",
  "data-[vaul-drawer-direction=bottom]:rounded-t-2xl",
  // The drawer's own cap is 80vh, and on a phone vh is the height with the
  // browser's toolbar hidden — taller than the screen while it shows, so the
  // top of the panel went off it. dvh is what is actually there.
  "data-[vaul-drawer-direction=bottom]:mt-0 data-[vaul-drawer-direction=bottom]:max-h-[90dvh]",
);

/**
 * How much of the sheet is on screen at a snap point: the snap's share of
 * the viewport. vaul slides the frame down by the rest, and the frame already
 * sits `bottom-2` up, so the float is inside that share, not on top of it.
 *
 * Sizing the content to this is what puts a card's last row at the bottom of
 * the screen and lets the list scroll to its end. Without it the list's
 * scroll box thought it had twice the height it could show, and the last
 * screenful of rows could never be scrolled into view at the compact stop.
 */
export function visibleContentHeight(snap: number | string, viewportH: number): number {
  const shown = typeof snap === "number" ? snap * viewportH : Number.parseFloat(snap) || 0;
  return Math.max(0, Math.round(shown));
}

/** The card: the grab zone, then whatever the sheet holds, sized to the screen. */
function Visible({
  snap,
  viewportH,
  handleLabel,
  compactHandle = false,
  className,
  inert,
  children,
}: {
  snap: number | string;
  viewportH: number;
  handleLabel: string;
  compactHandle?: boolean;
  className?: string;
  inert?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(CARD, className)}
      style={{ height: visibleContentHeight(snap, viewportH) }}
      inert={inert || undefined}
    >
      <GrabZone label={handleLabel} compact={compactHandle} />
      <div className="flex min-h-0 flex-1 flex-col">
        {children}
      </div>
    </div>
  );
}

/**
 * A grab zone a thumb can find, with room around the pill.
 *
 * The grabber is a 40×4 pill. Its hit area spans the full width so the
 * detail sheet remains easy to drag without a tall empty strip above the race.
 */
function GrabZone({ label, compact }: { label: string; compact: boolean }) {
  return (
    <div className={cn("relative flex shrink-0 items-center justify-center", compact ? "h-5" : "h-7")}>
      {/* Inline, because vaul ships unlayered CSS for [data-vaul-handle] that
          sets a 5px height, and unlayered rules beat any utility class. */}
      <DrawerHandle
        aria-label={label}
        className="m-0 w-full py-0"
        style={{ width: "100%", height: compact ? 20 : 28, background: "transparent" }}
      />
    </div>
  );
}

/**
 * Give the page its clicks back while a non-modal sheet is open.
 *
 * vaul renders a Radix dialog, which is modal whatever `modal` says, and a
 * modal layer sets `pointer-events: none` on the body. vaul undoes that only
 * when the sheet opens itself; opened from outside — a race picked on the map —
 * the lock stayed, and the tab bar and everything else outside the card went
 * dead until a reload.
 */
function useUnlockBody(open: boolean) {
  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => {
      document.body.style.pointerEvents = "auto";
    });
    return () => cancelAnimationFrame(frame);
  }, [open]);
}

export function MobileListSheet({
  snap,
  onSnap,
  viewportH,
  title,
  handleLabel,
  mapLabel,
  covered = false,
  children,
}: {
  snap: number | string;
  onSnap: (snap: number | string) => void;
  viewportH: number;
  title: string;
  handleLabel: string;
  mapLabel: string;
  /**
   * A race card is open on top. The card starts at the screen's foot and the
   * list at the tab bar's top, so at the same stop the list's edge — its
   * grabber and half its filter chips — showed above the card, as if two
   * sheets had been dealt one on the other. While covered the list steps
   * down out of sight, and comes back where it was when the card goes.
   */
  covered?: boolean;
  children: ReactNode;
}) {
  useUnlockBody(true);
  const snaps = useSnapPoints<number | string>([LIST_PEEK, COMPACT, FULL], FULL, viewportH, "tabbar");
  const point = snaps.toVaul(snap);
  return (
    <Drawer
      open
      autoFocus={false}
      dismissible={false}
      modal={false}
      shouldScaleBackground={false}
      setBackgroundColorOnScale={false}
      noBodyStyles
      repositionInputs={false}
      // A flick moves one stop, never two. A list that can shoot from peek to
      // full on a hard swipe is a list that ends up somewhere you did not ask.
      snapToSequentialPoint
      /*
       * Only the grab zone moves the sheet. vaul's own rule is that content
       * may scroll only when the sheet sits at translate 0 — the snap point
       * `1` — and at every other snap any movement of the finger is a drag.
       * With snaps at 0.42 and 0.92 the sheet is never at zero, so the list
       * could not be scrolled by touch at all: every attempt resized it.
       * Handle-only is the model Apple Maps uses, and it is unambiguous —
       * the pill resizes, everything else scrolls and taps.
       */
      handleOnly
      snapPoints={snaps.points}
      activeSnapPoint={point}
      setActiveSnapPoint={(next) => {
        if (next != null) onSnap(snaps.fromVaul(next));
      }}
    >
      <DrawerContent showOverlay={false} style={FRAME_STYLE} className={cn(FRAME, LIST_FRAME, "z-20")}>
        <DrawerTitle className="sr-only">{title}</DrawerTitle>
        <Visible
          snap={point}
          viewportH={viewportH}
          handleLabel={handleLabel}
          inert={covered}
          className={cn(
            "transition-[translate,opacity] duration-200 ease-out motion-reduce:translate-y-0 motion-reduce:transition-[opacity]",
            covered && "pointer-events-none translate-y-6 opacity-0",
          )}
        >
          {children}
          {/*
            With the list at full height the map is a strip at the top of the
            screen, the one place a thumb cannot reach. The way back is where
            the thumb already is — a pill at the bottom, the way Maps does it —
            rather than a drag on a handle at the far end of the phone. Inside
            the visible box, not the sheet: the sheet's own bottom edge is off
            the screen at every snap point.
          */}
          {snap === FULL ? (
            <div className="map-pill-in pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
              <Button
                type="button"
                size="lg"
                className="pointer-events-auto h-11 rounded-full px-5 shadow-lg touch-manipulation"
                onClick={() => onSnap(COMPACT)}
              >
                <MapIcon data-icon="inline-start" />
                {mapLabel}
              </Button>
            </div>
          ) : null}
        </Visible>
      </DrawerContent>
    </Drawer>
  );
}

export function MobileDetailSheet({
  open,
  snap,
  onSnap,
  viewportH,
  onClose,
  title,
  handleLabel,
  children,
}: {
  open: boolean;
  snap: number;
  onSnap: (snap: number) => void;
  viewportH: number;
  onClose: () => void;
  title: string;
  handleLabel: string;
  children: ReactNode;
}) {
  useUnlockBody(open);
  const snaps = useSnapPoints<number | string>([COMPACT, DETAIL_FULL], DETAIL_FULL, viewportH, "screen");
  const point = snaps.toVaul(snap);
  return (
    <Drawer
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      // Swiping the card down is how it closes — the same gesture that
      // shrinks the list, doing the one thing a card can do in that direction.
      dismissible
      modal={false}
      shouldScaleBackground={false}
      setBackgroundColorOnScale={false}
      noBodyStyles
      repositionInputs={false}
      snapToSequentialPoint
      // Same rule as the list, for the same reason: the card's content
      // scrolls, the pill resizes or closes.
      handleOnly
      snapPoints={snaps.points}
      activeSnapPoint={point}
      setActiveSnapPoint={(next) => {
        if (next == null) return;
        const stop = snaps.fromVaul(next);
        if (typeof stop === "number") onSnap(stop);
      }}
    >
      {/* Above the tab bar (z-40): the card is a sheet of its own. */}
      <DrawerContent showOverlay={false} style={FRAME_STYLE} className={cn(FRAME, DETAIL_FRAME, "z-50")}>
        <DrawerTitle className="sr-only">{title}</DrawerTitle>
        <Visible snap={point} viewportH={viewportH} handleLabel={handleLabel} compactHandle>
          {children}
        </Visible>
      </DrawerContent>
    </Drawer>
  );
}

/**
 * A race opened from the list or the calendar: the whole card at once, as a
 * modal over the page and the tab bar, sized to the card.
 *
 * There is no map to keep in sight here, so no compact stop on the way up —
 * the half-height preview the map uses would only hide the entry button.
 * The page under it is left exactly as it was, scroll and all, and comes back
 * when the card goes: by its cross, by the back button, or by a swipe on the
 * grab zone. Only the grab zone moves the sheet, so scrolling a long card
 * never shrinks it.
 */
export function MobileRaceModal({
  open,
  onClose,
  title,
  handleLabel,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  handleLabel: string;
  children: ReactNode;
}) {
  return (
    <Drawer
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      shouldScaleBackground={false}
      setBackgroundColorOnScale={false}
      // The page under it never scrolls (the shell does), so there is no body
      // to pin — and pinning it is what left a strip at the foot after closing.
      noBodyStyles
      repositionInputs={false}
      handleOnly
    >
      <DrawerContent
        className={cn(
          "border-0 bg-card md:hidden",
          "data-[vaul-drawer-direction=bottom]:mt-0 data-[vaul-drawer-direction=bottom]:rounded-t-2xl",
          // As tall as the race needs, up to all but a strip of the page: a
          // short card at full height was half a screen of white under it.
          "data-[vaul-drawer-direction=bottom]:max-h-[94dvh]",
          "shadow-sheet",
        )}
      >
        <DrawerTitle className="sr-only">{title}</DrawerTitle>
        <GrabZone label={handleLabel} compact />
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{children}</div>
      </DrawerContent>
    </Drawer>
  );
}
