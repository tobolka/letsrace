import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { BrandMark } from "@/components/brand-mark";

/**
 * The logo bar at the top of the race views — map, list, calendar, browse —
 * the same height, padding and mark in each, so it does not move between them.
 */
export function BrandBar({ href, sticky = false, back, children }: {
  href: string;
  sticky?: boolean;
  /**
   * On a phone, the way up in place of the logo: the tab bar already says
   * where you are, and the thumb wants the way back, the way every phone app
   * puts it in the top left corner.
   */
  back?: { href: string; label: string };
  children?: React.ReactNode;
}) {
  return (
    <div className={`${sticky ? "sticky top-0" : "relative"} z-30 flex h-12 shrink-0 items-center border-b bg-background/95 px-4 backdrop-blur-md supports-[backdrop-filter]:bg-background/80`}>
      {back ? (
        <>
          <Link
            href={back.href}
            className="-ml-2 inline-flex min-h-11 min-w-0 max-w-[70%] items-center gap-0.5 rounded-md pr-2 text-[15px] font-medium text-foreground [-webkit-tap-highlight-color:transparent] active:opacity-60 sm:hidden"
          >
            <ChevronLeft className="size-[22px] shrink-0" strokeWidth={1.75} aria-hidden />
            <span className="truncate">{back.label}</span>
          </Link>
          <span className="hidden sm:flex"><BrandMark href={href} size="xs" /></span>
        </>
      ) : sticky && children ? (
        <>
          <span className="flex sm:hidden"><BrandMark href={href} size="xs" mark="lr" /></span>
          <span className="hidden sm:flex"><BrandMark href={href} size="xs" /></span>
        </>
      ) : <BrandMark href={href} size="xs" />}
      {children}
    </div>
  );
}

/**
 * The top of a page in the frame. The race views (list, calendar) lead with
 * the same logo bar as the map; the profile's pages say where you are.
 */
export function SectionHeader({
  title,
  meta,
  actions,
  children,
  brandHref,
}: {
  title: string;
  /** Small text beside the title: a count, a month. */
  meta?: React.ReactNode;
  /** Controls at the right end of the title row. */
  actions?: React.ReactNode;
  /** A row of controls under the title — the filters. */
  children?: React.ReactNode;
  /**
   * The race views lead with the logo bar the map has, the title then only
   * for screen readers; the profile's pages keep their visible title.
   */
  brandHref?: string;
}) {
  if (brandHref) {
    // On a phone the logo bar was a row of a small screen spent saying where
    // you already are — the map dropped it long ago, and the tab bar names the
    // view. The filter row is the whole header there, with its own gutter.
    return (
      <header className="shrink-0 border-b">
        <div className="max-md:hidden">
          <BrandBar href={brandHref} />
        </div>
        <h1 className="sr-only">{title}</h1>
        {/* The map panel's filter row to the pixel — 48 high, 16 in — so
            switching views moves nothing. */}
        {children ? <div className="md:flex md:min-h-12 md:items-center md:px-4 md:py-2">{children}</div> : null}
      </header>
    );
  }
  return (
    <header className="shrink-0 border-b">
      <div className="flex h-14 items-center gap-3 px-4 md:px-6">
        <h1 className="text-lg font-semibold tracking-tight">{title}</h1>
        {meta ? <div className="min-w-0 text-sm text-muted-foreground">{meta}</div> : null}
        {actions ? <div className="ml-auto flex items-center gap-2">{actions}</div> : null}
      </div>
      {children ? <div className="px-4 pb-3 md:px-6">{children}</div> : null}
    </header>
  );
}
