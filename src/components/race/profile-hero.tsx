"use client";

import type { ReactNode } from "react";
import { RaceMedia } from "./race-media";
import { cn } from "@/lib/utils";

/** Races and series share a compact identity row and optional organiser artwork. */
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
  coverBadge: ReactNode;
  iconUrl?: string | null;
  fallbackIcon: ReactNode;
  /** Tint for the fallback icon. */
  accentColor?: string;
  title: ReactNode;
  /** Optional inline badge (e.g. verified organiser shield) right after the title. */
  badge?: ReactNode;
  subtitle?: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <header className={cn("browse-intro", className)}>
      <RaceMedia cover={coverUrl} icon={iconUrl} alt={coverAlt} fallbackIcon={fallbackIcon} accentColor={accentColor}>
        <div className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
          <span className="inline-flex items-center gap-1.5 [&>svg]:size-4">{coverBadge}</span>
          {badge}
          {actions}
        </div>
        <h1 data-page-title className="mt-1 text-[1.65rem] leading-[1.15] font-semibold tracking-tight text-balance wrap-anywhere sm:text-[2rem]">
          {title}
        </h1>
      </RaceMedia>
      {subtitle ? <div className="mt-4">{subtitle}</div> : null}
      {meta ? <div className="mt-4">{meta}</div> : null}
    </header>
  );
}
