"use client";

import type { ReactNode } from "react";
import { ArrowRight, CalendarDays, Download, ExternalLink, FileText, Globe, Map as MapIcon, Medal, Trophy, Wind } from "lucide-react";
import Link from "next/link";
import { SiteIcon } from "@/components/race/site-media";
import { track } from "@/lib/analytics";
import { cn } from "@/lib/utils";

/** A way off a race: the organiser's pages and documents, the series, the forecast. */
export type RaceLink = { href: string; label: string; kind: string; external: boolean };

const LINK_ICONS: Record<string, ReactNode> = {
  website: <Globe />,
  register: <Globe />,
  regulations: <FileText />,
  instructions: <FileText />,
  series_rules: <FileText />,
  gpx: <Download />,
  route_map: <MapIcon />,
  results: <Medal />,
  listing: <CalendarDays />,
  series: <Trophy />,
  weather: <Wind />,
  facebook: <FacebookGlyph />,
};

/** Lucide carries no brand marks; the plain "f", drawn like its icons. */
function FacebookGlyph() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M15 3h-2a4 4 0 0 0-4 4v3H7v4h2v7h4v-7h3l1-4h-4V7a1 1 0 0 1 1-1h2z" />
    </svg>
  );
}

/**
 * Every link of a race as one list in one look: an icon, the name, and an
 * arrow that says whether it leaves the site. The map's card and the race page
 * both use it, instead of a mix of buttons, chips and underlined text.
 *
 * `bleed` is kept for callers; the rows are grey buttons inside the card's gutter.
 */
export function RaceLinkRows({
  links,
  onLink,
  analytics,
  websiteIconUrl,
  compact = false,
  className,
}: {
  links: RaceLink[];
  onLink?: (kind: string) => void;
  /** For a page that cannot hand down a handler: what to report on a click. */
  analytics?: { raceId?: string; slug: string; seriesSlug?: string; location: string; presentation: string };
  /** Optional site icon/favicon for the organiser's website row. */
  websiteIconUrl?: string | null;
  /** Kept so callers need not change: the rows are buttons inside the gutter now. */
  bleed?: boolean;
  /** Keep links stacked in narrow previews, even on a desktop. */
  compact?: boolean;
  className?: string;
}) {
  if (!links.length) return null;
  function clicked(kind: string) {
    onLink?.(kind);
    if (analytics) {
      track(kind === "register" ? "race_registration_start" : "outbound_click", {
        ...(analytics.raceId ? { race_id: analytics.raceId, slug: analytics.slug } : { series_slug: analytics.seriesSlug ?? analytics.slug }),
        kind,
        location: analytics.location,
        presentation: analytics.presentation,
      });
    }
  }
  // Each link a grey button, as the action buttons above, on the card and the race page alike.
  const row =
    "grid min-h-11 grid-cols-[1rem_minmax(0,1fr)_1rem] items-center gap-x-3 rounded-lg bg-secondary px-3 text-sm font-medium [-webkit-tap-highlight-color:transparent] transition-transform duration-100 ease-out active:scale-[0.99] motion-reduce:transition-none motion-reduce:active:scale-100 [@media(hover:hover)_and_(pointer:fine)]:hover:bg-secondary/70 active:bg-secondary/70 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none";
  return (
    <ul className={cn("grid grid-cols-1 gap-1.5 [&>li]:min-w-0", !compact && "sm:grid-cols-2 sm:gap-2", className)}>
      {links.map((link) => {
        const inner = (
          <>
            <span className="flex size-4 items-center justify-center text-muted-foreground [&_svg]:size-4" aria-hidden>
              {link.kind === "website" && websiteIconUrl ? (
                <SiteIcon
                  src={websiteIconUrl}
                  size={16}
                  imgClassName="size-4 rounded-[3px]"
                  fallback={LINK_ICONS.website}
                />
              ) : (
                LINK_ICONS[link.kind] ?? <Globe />
              )}
            </span>
            <span className="min-w-0 truncate">{link.label}</span>
            {link.external ? (
              <ExternalLink className="size-4 text-muted-foreground" aria-hidden />
            ) : (
              <ArrowRight className="size-4 text-muted-foreground" aria-hidden />
            )}
          </>
        );
        return (
          <li key={link.href}>
            {link.external ? (
              <a href={link.href} target="_blank" rel="noopener noreferrer" className={row} onClick={() => clicked(link.kind)}>
                {inner}
              </a>
            ) : (
              <Link href={link.href} className={row} onClick={() => clicked(link.kind)}>
                {inner}
              </Link>
            )}
          </li>
        );
      })}
    </ul>
  );
}
