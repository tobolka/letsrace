"use client";

import { useState, type ReactNode } from "react";
import { isLogoFile } from "@/lib/catalog/generic-media";
import { DISCIPLINE_FAMILY_COLORS } from "@/lib/map-visuals";
import { cn } from "@/lib/utils";

function bannerGradient(color?: string) {
  const base = color ?? DISCIPLINE_FAMILY_COLORS.other;
  return `linear-gradient(135deg, color-mix(in oklab, ${base} 84%, white) 0%, ${base} 52%, color-mix(in oklab, ${base} 72%, black) 100%)`;
}

export function RaceMedia({
  cover, coverBadge, icon, alt = "", compact = false, accentColor, children,
}: {
  cover?: string | null;
  coverBadge?: ReactNode;
  icon?: string | null;
  alt?: string;
  compact?: boolean;
  accentColor?: string;
  children: ReactNode;
}) {
  const [failedCover, setFailedCover] = useState<string | null>(null);
  const [failedIcon, setFailedIcon] = useState<string | null>(null);
  const showCover = Boolean(cover && cover !== failedCover && cover !== icon && !isLogoFile(cover));
  const showIcon = Boolean(icon && icon !== failedIcon);

  return (
    <div>
      <div
        className={cn(
          "relative overflow-hidden",
          compact
            ? "-mx-4 -mt-4 mb-3.5 aspect-[2.55] max-h-44"
            : "mb-4 aspect-[2.5] rounded-xl sm:aspect-[2.8]",
          showCover && "bg-muted",
        )}
        style={!showCover ? { background: bannerGradient(accentColor) } : undefined}
      >
        {showCover && cover && (
          // eslint-disable-next-line @next/next/no-img-element -- external organiser artwork
          <img
            src={cover}
            alt={alt}
            draggable={false}
            referrerPolicy="no-referrer"
            className="block size-full object-cover"
            onLoad={({ currentTarget: img }) => {
              // Keep riders near the foreground in the crop of 4:3 photos.
              if (img.naturalWidth / img.naturalHeight <= 1.4) img.style.objectPosition = "50% 62%";
              if (img.naturalWidth < 200 || img.naturalHeight < 100) setFailedCover(cover);
            }}
            key={cover}
            onError={() => setFailedCover(cover)}
          />
        )}
        {showIcon && icon && (
          <span
            className={cn(
              "absolute flex shrink-0 items-center justify-center overflow-hidden border border-black/10 bg-white shadow-md",
              compact
                ? "bottom-3 left-4 size-12 rounded-xl p-1.5"
                : "bottom-3 left-3 size-14 rounded-xl p-2 sm:bottom-5 sm:left-5 sm:size-20 sm:rounded-2xl sm:p-2.5",
            )}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- external organiser icon */}
            <img
              src={icon}
              alt=""
              draggable={false}
              referrerPolicy="no-referrer"
              className="size-full object-contain"
              onError={() => setFailedIcon(icon)}
            />
          </span>
        )}
        {coverBadge && (
          <span
            className={cn(
              "absolute bottom-3 inline-flex items-center gap-1.5 rounded-full bg-white/95 px-3 py-1.5 text-xs font-medium text-neutral-900 shadow-sm backdrop-blur-sm [&>svg]:size-3.5",
              compact ? "right-4" : "right-3 sm:right-5 sm:bottom-5 sm:text-sm sm:[&>svg]:size-4",
            )}
          >
            {coverBadge}
          </span>
        )}
      </div>
      <div className="min-w-0">
        {children}
      </div>
    </div>
  );
}
