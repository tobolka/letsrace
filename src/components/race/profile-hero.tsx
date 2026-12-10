"use client";

import { useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Open, borderless profile header: a framed cover image (or subtle accent band)
 * with an overlapping square logo avatar that has a clearly visible border,
 * followed by flush-aligned title, subtitle, metadata and actions directly on
 * the page background.
 */
export function ProfileHero({
  coverUrl,
  coverAlt,
  coverBadge,
  iconUrl,
  fallbackIcon,
  accentColor,
  title,
  badge,
  subtitle,
  meta,
  actions,
  className,
}: {
  coverUrl?: string | null;
  coverAlt: string;
  /** Optional pill placed in the bottom-right corner over the cover image (e.g. "Series"). */
  coverBadge?: ReactNode;
  iconUrl?: string | null;
  fallbackIcon: ReactNode;
  /** Subtle tint for the cover fallback when no og:image is available. */
  accentColor?: string;
  title: ReactNode;
  /** Optional inline badge (e.g. verified organiser shield) right after the title. */
  badge?: ReactNode;
  subtitle?: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  const [coverFailed, setCoverFailed] = useState<string | null>(null);
  const [iconFailed, setIconFailed] = useState<string | null>(null);
  const [smallIconSrc, setSmallIconSrc] = useState<string | null>(null);

  const activeCover = coverUrl && coverFailed !== coverUrl ? coverUrl : null;
  const activeIcon = iconUrl && iconFailed !== iconUrl ? iconUrl : null;
  const isTinyIcon = Boolean(activeIcon && smallIconSrc === activeIcon);

  return (
    <header className={cn("browse-intro", className)}>
      {/* Framed top cover image or subtle accent band */}
      <div
        className="relative h-32 w-full overflow-hidden rounded-xl border border-border bg-muted sm:h-48"
        style={
          !activeCover && accentColor
            ? {
                background: `linear-gradient(135deg, color-mix(in srgb, ${accentColor} 20%, transparent), color-mix(in srgb, ${accentColor} 6%, transparent))`,
              }
            : undefined
        }
      >
        {activeCover ? (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={activeCover}
              alt={coverAlt}
              loading="eager"
              decoding="async"
              referrerPolicy="no-referrer"
              className="h-full w-full object-cover"
              onLoad={(e) => {
                const img = e.currentTarget;
                if (img.naturalWidth < 200 || img.naturalHeight < 100) {
                  setCoverFailed(activeCover);
                }
              }}
              onError={() => setCoverFailed(activeCover)}
            />
            <div
              aria-hidden
              className="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-black/20 to-transparent"
            />
          </>
        ) : (
          <div
            aria-hidden
            className="h-full w-full bg-[radial-gradient(circle_at_top_right,hsl(var(--foreground)/0.06),transparent_60%)]"
          />
        )}
        {coverBadge ? (
          <div className="pointer-events-none absolute right-3 bottom-3 z-10">
            {coverBadge}
          </div>
        ) : null}
      </div>

      {/* Overlapping square logo on the left, compact action buttons top-right below the cover */}
      <div className="relative -mt-10 mb-5 flex flex-wrap items-end justify-between gap-3 sm:-mt-12">
        <div className="ml-4 flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border bg-background shadow-xs ring-4 ring-background sm:ml-5 sm:size-20">
          {activeIcon ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              src={activeIcon}
              alt=""
              loading="eager"
              decoding="async"
              referrerPolicy="no-referrer"
              className={cn("object-contain", isTinyIcon ? "size-8" : "size-full")}
              onLoad={(e) => {
                const img = e.currentTarget;
                if (img.naturalWidth > 0 && img.naturalWidth <= 32 && img.naturalHeight <= 32) {
                  setSmallIconSrc(activeIcon);
                }
              }}
              onError={() => setIconFailed(activeIcon)}
            />
          ) : (
            fallbackIcon
          )}
        </div>
        {actions ? <div className="pt-12 sm:pt-14">{actions}</div> : null}
      </div>

      {/* Open header body directly on the page background */}
      <div className="flex items-start gap-2">
        <h1
          data-page-title
          className="text-balance text-3xl font-semibold leading-[1.12] tracking-[-0.045em] sm:text-[2.125rem]"
        >
          {title}
        </h1>
        {badge ? <span className="mt-1.5 shrink-0">{badge}</span> : null}
      </div>

      {subtitle ? <div className="mt-2.5">{subtitle}</div> : null}
      {meta ? <div className="mt-6">{meta}</div> : null}
    </header>
  );
}
