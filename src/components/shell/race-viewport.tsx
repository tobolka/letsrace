"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ArrowUp } from "lucide-react";
import { asLocale } from "@/lib/i18n/messages";
import { focusKeyboardItem } from "@/lib/keyboard-navigation";
import { raceWindow, type RaceWindow } from "@/lib/race-window";

const back = { cs: "Na začátek seznamu", sk: "Na začiatok zoznamu", en: "Back to top", de: "Zum Listenanfang", pl: "Na początek listy" };

/** Keep scroll updates local, so the filters and preview stay still while the list moves. */
export function RaceViewport({ count, mobile, locale, resetKey, children }: {
  count: number;
  mobile: boolean;
  locale: string;
  resetKey: string;
  children: (range: RaceWindow) => ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ top: 0, viewport: 900, height: mobile ? 76 : 40 });
  const pending = useRef<number | null>(null);
  const range = raceWindow(count, position.top, position.viewport, position.height);

  useLayoutEffect(() => {
    const el = root.current!;
    el.scrollTop = 0;
    pending.current = null;
  }, [resetKey]);

  useLayoutEffect(() => {
    const el = root.current!;
    let height = mobile ? 76 : 40;
    let offset = 0;
    let viewport = el.clientHeight;
    let frame = 0;
    function update() {
      frame = 0;
      const top = Math.max(0, el.scrollTop - offset);
      setPosition(old => old.height === height && old.viewport === viewport && Math.floor(old.top / height) === Math.floor(top / height)
        ? old : { top, viewport, height });
    }
    function measure() {
      const row = el.querySelector<HTMLElement>("[data-race-index]");
      height = row?.getBoundingClientRect().height || height;
      offset = mobile ? el.firstElementChild?.getBoundingClientRect().height ?? 0 : 0;
      viewport = el.clientHeight;
      update();
    }
    function scroll() {
      if (!frame) frame = requestAnimationFrame(update);
    }
    function jump(event: Event) {
      const index = (event as CustomEvent<number>).detail;
      if (index < 0 || index >= count) return;
      pending.current = index;
      el.scrollTop = index === 0 ? 0 : index * height + offset;
      update();
    }
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    measure();
    el.addEventListener("scroll", scroll, { passive: true });
    el.addEventListener("race-jump", jump);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      el.removeEventListener("scroll", scroll);
      el.removeEventListener("race-jump", jump);
    };
  }, [count, mobile, resetKey]);

  useLayoutEffect(() => {
    if (pending.current == null) return;
    const target = root.current?.querySelector<HTMLElement>(`[data-race-index="${pending.current}"] [data-keyboard-item]`);
    if (target) {
      pending.current = null;
      focusKeyboardItem(target);
      target.click();
    }
  });

  return (
    <div className="relative min-h-0 flex-1">
      <div id="race-list" ref={root} tabIndex={-1}
        className="scroll-fade-b h-full overflow-y-auto overscroll-contain outline-none [overflow-anchor:none] scroll-pb-16 md:scroll-pt-10 [&>[data-slot=table-container]]:overflow-x-visible">
        {children(range)}
        {count > 12 && <div aria-hidden className="h-16" />}
      </div>
      {range.first > 12 && (
        <button type="button" aria-label={back[asLocale(locale)]} title={back[asLocale(locale)]}
          className="absolute right-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-10 inline-flex min-h-10 items-center gap-2 rounded-full border bg-background px-3 text-xs font-medium tabular-nums shadow-sm hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
          onClick={() => {
            const el = root.current!;
            el.scrollTop = 0;
            el.focus({ preventScroll: true });
          }}>
          <ArrowUp className="size-4" aria-hidden />
          <span aria-hidden>{(range.first + 1).toLocaleString(locale)} <span className="text-muted-foreground">/ {count.toLocaleString(locale)}</span></span>
        </button>
      )}
    </div>
  );
}
