"use client";

import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * The page's heading, repeated in the middle of the sticky logo bar once the
 * real one has scrolled under it — so a long list still says what it is.
 * Reads the `h1[data-page-title]` the page renders; the button returns to the heading.
 */
export function StickyPageTitle({ hasActions = false }: { hasActions?: boolean }) {
  const [title, setTitle] = useState("");
  const [shown, setShown] = useState(false);

  useEffect(() => {
    const heading = document.querySelector<HTMLElement>("h1[data-page-title]");
    if (!heading) return;
    // The 48px bar covers the top of the scroller: the heading counts as gone
    // once it is fully under the bar.
    const observer = new IntersectionObserver(
      ([entry]) => {
        setTitle(heading.textContent ?? "");
        setShown(!entry!.isIntersecting && entry!.boundingClientRect.top < 0);
      },
      { root: document.getElementById("shell-stage"), rootMargin: "-48px 0px 0px 0px" },
    );
    observer.observe(heading);
    return () => observer.disconnect();
  }, []);

  return (
    <button
      type="button"
      disabled={!shown}
      aria-hidden={!shown}
      onClick={() => document.getElementById("shell-stage")?.scrollTo({ top: 0, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" })}
      className={cn(
        // Desktop only. On a phone the bar holds the way back, and the tab bar
        // already names the section: a third copy of the title in small type
        // next to them said nothing the screen did not.
        "ml-3 mr-3 hidden min-w-0 flex-1 truncate text-left text-sm font-semibold tracking-tight transition-[opacity,translate] duration-200 ease-out motion-reduce:transition-none sm:block",
        !hasActions && "sm:absolute sm:left-1/2 sm:top-1/2 sm:ml-0 sm:mr-0 sm:max-w-[min(40rem,calc(100%-16rem))] sm:flex-none sm:-translate-x-1/2 sm:text-center",
        shown
          ? cn("translate-y-0 opacity-100", !hasActions && "sm:-translate-y-1/2")
          : cn("pointer-events-none translate-y-1 opacity-0", !hasActions && "sm:-translate-y-[30%]"),
      )}
    >
      {title}
    </button>
  );
}
