"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Check, MapPinned, Share } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useSwapClass } from "@/hooks/use-swap-class";
import { track } from "@/lib/analytics";
import { messagesFor } from "@/lib/i18n/messages";
import { cn } from "@/lib/utils";

/**
 * Compact top-right action buttons (Map + Share) for country, discipline and series headers.
 */
export function BrowseActions({
  locale,
  mapHref,
  shareTitle,
  sharePath,
  location,
  slug,
  className,
}: {
  locale: string;
  mapHref: string;
  shareTitle: string;
  sharePath: string;
  location: string;
  slug: string;
  className?: string;
}) {
  const t = messagesFor(locale);
  const [linkCopied, setLinkCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const shareSwap = useSwapClass(linkCopied ? "copied" : "share");

  useEffect(() => {
    return () => {
      if (copyTimerRef.current != null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  async function onShare() {
    if (linkCopied) return;
    const url = typeof window !== "undefined" ? `${window.location.origin}${sharePath}` : sharePath;
    try {
      if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
        await navigator.share({ title: shareTitle, url });
        track("share_native", { slug, location });
        return;
      }
      await navigator.clipboard.writeText(url);
      setLinkCopied(true);
      toast.success(t.linkCopied);
      track("share_link", { slug, location });
      if (copyTimerRef.current != null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setLinkCopied(false), 1800);
    } catch {
      /* user cancelled share or clipboard blocked */
    }
  }

  return (
    <div className={cn("flex items-center gap-1.5", className)}>
      <Button
        type="button"
        variant="outline"
        size="icon-sm"
        tooltip={linkCopied ? t.linkCopied : t.actionShare}
        aria-label={linkCopied ? t.linkCopied : t.actionShare}
        aria-pressed={linkCopied}
        onClick={(e) => {
          e.currentTarget.blur();
          void onShare();
        }}
      >
        <span key={linkCopied ? "copied" : "share"} className={cn("inline-flex", shareSwap)}>
          {linkCopied ? <Check /> : <Share />}
        </span>
      </Button>
      <Button asChild variant="outline" size="sm" className="max-sm:px-2">
        <Link
          href={mapHref}
          aria-label={t.viewOnMap}
          title={t.viewOnMap}
          onClick={() => track("cta_click", { slug, location, source: "show_on_map" })}
        >
          <MapPinned data-icon="inline-start" />
          <span className="max-sm:hidden">{t.navMap}</span>
        </Link>
      </Button>
    </div>
  );
}
