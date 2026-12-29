"use client";

import { useState, type ReactNode } from "react";
import { isLogoFile } from "@/lib/catalog/generic-media";
import { cn } from "@/lib/utils";

export function RaceMedia({
  cover, coverBadge, icon, alt = "", compact = false, expandedControls, fallbackIcon, accentColor, children,
}: {
  cover?: string | null;
  coverBadge?: ReactNode;
  icon?: string | null;
  alt?: string;
  compact?: boolean;
  expandedControls?: boolean;
  fallbackIcon?: ReactNode;
  accentColor?: string;
  children: ReactNode;
}) {
  const [failedCover, setFailedCover] = useState<string | null>(null);
  const [failedIcon, setFailedIcon] = useState<string | null>(null);
  const showCover = cover && cover !== failedCover && cover !== icon && !isLogoFile(cover);
  const showIcon = icon && icon !== failedIcon;

  const logo = (showIcon || (!showCover && fallbackIcon)) && (
    <span
      className={cn(
        "flex shrink-0 items-center justify-center overflow-hidden border border-black/10 bg-white shadow-sm",
        compact
          ? "size-12 rounded-xl p-1.5"
          : "size-14 rounded-xl p-2 sm:size-20 sm:rounded-2xl sm:p-2.5",
        showCover && (compact
          ? "absolute bottom-3 left-4 shadow-md"
          : "absolute bottom-3 left-3 shadow-md sm:bottom-5 sm:left-5"),
      )}
      style={!showIcon && accentColor ? { backgroundColor: `color-mix(in srgb, ${accentColor} 7%, var(--background))` } : undefined}
    >
      {showIcon ? (
        // eslint-disable-next-line @next/next/no-img-element -- external organiser icon
        <img src={icon} alt="" draggable={false} referrerPolicy="no-referrer"
          className="size-full object-contain" onError={() => setFailedIcon(icon)} />
      ) : fallbackIcon}
    </span>
  );

  return (
    <div>
      {showCover && (
        <div className={cn("relative overflow-hidden", compact ? "-mx-4 -mt-4 mb-3.5" : "mb-4 rounded-xl")}>
          {/* eslint-disable-next-line @next/next/no-img-element -- external organiser artwork */}
          <img
            src={cover}
            alt={alt}
            draggable={false}
            referrerPolicy="no-referrer"
            className={cn("block w-full bg-muted object-cover", compact ? "aspect-[2.55] max-h-44" : "aspect-[2.5] sm:aspect-[2.8]")}
            onLoad={({ currentTarget: img }) => {
              // Keep riders near the foreground in the crop of 4:3 photos.
              if (img.naturalWidth / img.naturalHeight <= 1.4) img.style.objectPosition = "50% 62%";
              if (img.naturalWidth < 200 || img.naturalHeight < 100) setFailedCover(cover);
            }}
            key={cover}
            onError={() => setFailedCover(cover)}
          />
          {logo}
          {coverBadge && (
            <span className={cn(
              "absolute bottom-3 inline-flex items-center gap-1.5 rounded-full bg-white/95 px-3 py-1.5 text-xs font-medium text-neutral-900 shadow-sm backdrop-blur-sm [&>svg]:size-3.5",
              compact ? "right-4" : "right-3 sm:right-5 sm:bottom-5 sm:text-sm sm:[&>svg]:size-4",
            )}>
              {coverBadge}
            </span>
          )}
        </div>
      )}
      <div className={cn(
        "flex items-center gap-3",
        compact && !showCover && (expandedControls ? "min-h-8 pr-22" : "min-h-7 pr-9"),
      )}>
        {!showCover && logo}
        <div className="min-w-0 flex-1">
          {!showCover && !compact && coverBadge && (
            <span className="mb-1 inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground [&>svg]:size-4">
              {coverBadge}
            </span>
          )}
          {children}
        </div>
      </div>
    </div>
  );
}
