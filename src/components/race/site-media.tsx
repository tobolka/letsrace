"use client";

import { useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Renders a small site icon/favicon loaded directly from the organiser's HTTPS URL.
 * Falls back silently to `fallback` (or nothing) if the URL is missing or fails to load.
 */
export function SiteIcon({
  src,
  fallback = null,
  size = 24,
  className,
  imgClassName,
}: {
  src?: string | null;
  fallback?: ReactNode;
  size?: number;
  className?: string;
  imgClassName?: string;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const active = src && failedSrc !== src ? src : null;

  if (!active) {
    return fallback ? <>{fallback}</> : null;
  }

  return (
    <span className={cn("inline-flex shrink-0 items-center justify-center", className)}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={active}
        alt=""
        width={size}
        height={size}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        className={cn("object-contain", imgClassName)}
        onError={() => setFailedSrc(active)}
      />
    </span>
  );
}

/**
 * Renders a landscape cover/Open Graph image loaded directly from the organiser's HTTPS URL.
 * Disappears cleanly if missing, broken, or too small to look sharp as a banner.
 */
export function SiteBanner({
  src,
  alt,
  className,
}: {
  src?: string | null;
  alt: string;
  className?: string;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const active = src && failedSrc !== src ? src : null;

  if (!active) return null;

  return (
    <figure className={cn("overflow-hidden rounded-xl border bg-muted/40", className)}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={active}
        alt={alt}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        className="max-h-56 w-full object-cover sm:max-h-64"
        onLoad={(e) => {
          const img = e.currentTarget;
          // Reject tiny favicons/icons accidentally published as og:image so they never stretch.
          if (img.naturalWidth < 200 || img.naturalHeight < 100) {
            setFailedSrc(active);
          }
        }}
        onError={() => setFailedSrc(active)}
      />
    </figure>
  );
}
