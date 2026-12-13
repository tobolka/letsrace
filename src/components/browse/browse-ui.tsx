import { Fragment } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, Trophy } from "lucide-react";
import { BrandMark } from "@/components/brand-mark";
import { SiteIcon } from "@/components/race/site-media";
import { BrandBar } from "@/components/shell/section-header";
import { StickyPageTitle } from "@/components/browse/sticky-page-title";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Skeleton } from "@/components/ui/skeleton";
import { DISCIPLINE_FAMILY_ICONS, familyColor } from "@/lib/map-visuals";
import { cn } from "@/lib/utils";

export type Crumb = { label: string; href?: string; shrink?: boolean };

/** A compact, shared introduction for countries, disciplines and series. */
export function BrowseIntro({ title, description, actions, children }: {
  title: string;
  description: React.ReactNode;
  actions?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <div className="browse-intro">
      <div className="min-w-0 py-1">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
          <div className="min-w-0">
            <h1 data-page-title className="text-balance text-3xl font-semibold leading-[1.12] tracking-[-0.045em] sm:text-[2.125rem]">{title}</h1>
            <div className="mt-3 max-w-lg text-pretty text-sm leading-relaxed text-muted-foreground">{description}</div>
          </div>
          {actions ? <div className="shrink-0 sm:pt-1">{actions}</div> : null}
        </div>
        {children ? <div className="mt-5">{children}</div> : null}
      </div>
    </div>
  );
}

/**
 * The top of every browse page — countries, disciplines, series, a race — the
 * same on each: the logo in the bar the map has, and the trail back up.
 */
export function BrowseHeader({
  locale,
  crumbs,
  actions,
  crumbBandClassName,
  maxWidthClass = "max-w-3xl",
}: {
  locale: string;
  crumbs: Crumb[];
  actions?: React.ReactNode;
  crumbBandClassName?: string;
  maxWidthClass?: string;
}) {
  const parent = crumbs.length > 1 ? crumbs[crumbs.length - 2] : undefined;
  const back = parent?.href ? { href: parent.href, label: parent.label } : undefined;
  return (
    <>
      <BrandBar href={`/${locale}`} sticky back={back}>
        <StickyPageTitle hasActions={Boolean(actions)} />
        {actions ? <div className="ml-auto flex shrink-0 items-center gap-1.5">{actions}</div> : null}
      </BrandBar>
      {crumbs.length > 0 ? (
        <div className={crumbBandClassName}>
          <Breadcrumb className={cn("mx-auto hidden w-full px-4 pt-4 sm:block sm:px-6", maxWidthClass)}>
            <BreadcrumbList className="flex-nowrap overflow-hidden">
              {crumbs.map((c, i) => {
                const last = i === crumbs.length - 1;
                const shrinkable = last || Boolean(c.shrink);
                return (
                  <Fragment key={`${c.label}-${i}`}>
                    <BreadcrumbItem
                      className={shrinkable ? "min-w-0" : "min-w-0 shrink-0 max-w-[30vw] sm:max-w-none"}
                    >
                      {last || !c.href ? (
                        <BreadcrumbPage className="truncate" title={c.label}>
                          {c.label}
                        </BreadcrumbPage>
                      ) : (
                        <BreadcrumbLink asChild>
                          <Link href={c.href} className="truncate" title={c.label}>
                            {c.label}
                          </Link>
                        </BreadcrumbLink>
                      )}
                    </BreadcrumbItem>
                    {last ? null : <BreadcrumbSeparator className="shrink-0" />}
                  </Fragment>
                );
              })}
            </BreadcrumbList>
          </Breadcrumb>
        </div>
      ) : null}
    </>
  );
}

/** A section of tiles with its heading. */
export function TileGrid({ title, children, className }: { title?: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={className}>
      {title ? <h2 className="mb-3 text-base font-semibold tracking-tight">{title}</h2> : null}
      <div className="browse-grid grid auto-rows-fr grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3">{children}</div>
    </section>
  );
}

export const TILE =
  "browse-tile group flex min-w-0 items-center gap-3 rounded-xl border bg-card p-4 [-webkit-tap-highlight-color:transparent] transition-transform duration-100 ease-out active:scale-[0.985] [@media(hover:hover)_and_(pointer:fine)]:hover:border-foreground/20 [@media(hover:hover)_and_(pointer:fine)]:hover:bg-accent/40 focus-visible:outline-2 focus-visible:outline-foreground focus-visible:outline-offset-2 motion-reduce:transition-none motion-reduce:active:scale-100";

/** The one size every browse tile's picture comes in, flag, glyph or logo. */
export const TILE_ICON = "flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-[10px] bg-muted";

export function TileText({ name, count }: { name: string; count: string }) {
  return (
    <>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="line-clamp-2 text-sm font-semibold leading-tight sm:text-[15px]">{name}</span>
        <span className="mt-1 text-xs text-muted-foreground tabular-nums">{count}</span>
      </span>
      <ChevronRight className="size-3.5 shrink-0 text-muted-foreground/60 [@media(hover:hover)_and_(pointer:fine)]:group-hover:text-foreground" aria-hidden />
    </>
  );
}

/** A country: its flag, its name and how many races it has coming. */
export function CountryCard({ href, code, name, count }: { href: string; code: string; name: string; count: string }) {
  return (
    <Link href={href} className={TILE}>
      <span className={TILE_ICON}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={`/flags/${code.toLowerCase()}.svg`}
          alt=""
          width={28}
          height={21}
          className="h-[21px] w-7 rounded-[3px] object-cover outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10"
        />
      </span>
      <TileText name={name} count={count} />
    </Link>
  );
}

/** A discipline: the glyph the map's pins wear, on its colour. */
export function DisciplineTile({ href, family, name, count }: { href: string; family: string; name: string; count: string }) {
  const icon = DISCIPLINE_FAMILY_ICONS[family];
  const color = familyColor(family);
  return (
    <Link href={href} className={TILE}>
      <span aria-hidden className={TILE_ICON} style={{ backgroundColor: color }}>
        {icon ? (
          // The pin glyphs are black on transparent; inverted they read on the colour.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={icon} alt="" width={22} height={22} className="size-[22px] invert" />
        ) : null}
      </span>
      <TileText name={name} count={count} />
    </Link>
  );
}

/** A series: its icon, name, how many rounds, when the next one is. */
export function SeriesCard({ href, name, meta, iconUrl, size = "default" }: {
  href: string; name: string; meta: string; iconUrl?: string | null; size?: "default" | "compact";
}) {
  const compact = size === "compact";
  return (
    <Link
      href={href}
      className={cn(
        TILE,
        compact ? "gap-2.5 rounded-lg px-3 py-2" : "px-3.5 py-3",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "flex shrink-0 items-center justify-center overflow-hidden border border-border bg-background shadow-2xs",
          compact ? "size-8 rounded-lg" : "size-10 rounded-[10px]",
        )}
      >
        <SiteIcon
          src={iconUrl}
          size={compact ? 20 : 26}
          imgClassName={compact ? "max-h-5 max-w-5" : "max-h-6.5 max-w-6.5"}
          fallback={<Trophy className={cn("text-muted-foreground", compact ? "size-4" : "size-4.5")} aria-hidden />}
        />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className={cn("truncate font-semibold leading-tight", compact ? "text-sm" : "text-[15px]")}>{name}</span>
        <span className="truncate text-xs text-muted-foreground tabular-nums">{meta}</span>
      </span>
      <ChevronRight className="size-3.5 shrink-0 text-muted-foreground/60 [@media(hover:hover)_and_(pointer:fine)]:group-hover:text-foreground" aria-hidden />
    </Link>
  );
}

/*
 * Stand-ins while a browse page loads: the same bar, trail, measure and
 * shapes as the page itself, so nothing jumps when it arrives.
 */

export function BrowseHeaderSkeleton({ depth = 2 }: { depth?: number }) {
  return (
    <>
      {/* The bar exactly as the page will draw it, so nothing swaps on arrival: on a
          phone a page below the top shows the way back where the logo would be,
          the top shows the small mark. A full logo here flashed on every tap. */}
      <div className="flex h-12 shrink-0 items-center border-b bg-background/95 px-4">
        {depth > 1 ? (
          <span className="-ml-2 inline-flex min-h-11 items-center gap-0.5 pr-2 text-foreground sm:hidden" aria-hidden>
            <ChevronLeft className="size-[22px] shrink-0" strokeWidth={1.75} />
            <Skeleton className="h-4 w-20" />
          </span>
        ) : (
          <span className="flex sm:hidden"><BrandMark size="xs" mark="lr" /></span>
        )}
        <span className="hidden sm:flex"><BrandMark size="xs" /></span>
      </div>
      <div className="mx-auto flex w-full max-w-3xl items-center gap-2 px-4 pt-4 sm:px-6">
        {Array.from({ length: depth }).map((_, i) => (
          <Skeleton key={i} className="h-4 w-20" />
        ))}
      </div>
    </>
  );
}

export function PageIntroSkeleton({ button = true, branded = false }: { button?: boolean; branded?: boolean }) {
  const text = (
    <div className={cn(branded && "min-w-0 py-1")}>
      <Skeleton className="h-9 w-full max-w-md" />
      <Skeleton className="mt-3 h-4 w-full max-w-xl" />
      <Skeleton className="mt-2 h-4 w-2/3 max-w-sm" />
      {button ? <Skeleton className="mt-5 h-9 w-40 rounded-md" /> : null}
    </div>
  );
  if (!branded) return text;
  return (
    <div className="browse-intro">
      {text}
    </div>
  );
}

export function TileGridSkeleton({ count = 6, icon = true, className }: { count?: number; icon?: boolean; className?: string }) {
  return (
    <div className={cn("browse-grid grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3", className)}>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="browse-tile flex items-center gap-3 rounded-xl border bg-card p-4">
          {icon ? <Skeleton className="size-10 shrink-0 rounded-lg" /> : null}
          <div className="flex flex-1 flex-col gap-1.5">
            <Skeleton className="h-4 w-20" />
            <Skeleton className="h-3 w-14" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function RaceListSkeleton({ rows = 6, className }: { rows?: number; className?: string }) {
  return (
    <div className={className}>
      <Skeleton className="mb-2 h-4 w-24" />
      <div className="overflow-hidden rounded-xl border">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="flex items-center justify-between gap-4 border-b px-4 py-3 last:border-b-0">
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <Skeleton className="h-4 w-full max-w-xs" />
              <Skeleton className="h-3 w-32" />
            </div>
            <Skeleton className="h-4 w-20" />
          </div>
        ))}
      </div>
    </div>
  );
}
