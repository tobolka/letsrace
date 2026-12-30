import { BrandMark } from "@/components/brand-mark";
import { ListSkeleton } from "@/components/explore/list-skeleton";
import { QuickHubsMenu } from "@/components/explore/quick-hubs-menu";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * The shell, sent before the races are known.
 *
 * The page awaits a list that takes about a second, and until this existed the
 * server sent nothing at all until it had one — a second and a half of white
 * window after you pressed enter. This is what Next streams first, so the app
 * is on screen immediately and the races drop into it when they arrive.
 *
 * Every measurement here is copied from the component it stands in for, not
 * approximated: the same h-12 header, the same md wordmark, the same 360px
 * panel against the same edge, the same 90px list rows. A skeleton that is nearly
 * right is worse than none — the swap becomes a flinch.
 */
export default function Loading({ locale }: { locale?: string } = {}) {
  return (
    <div data-edge-to-edge-top className="absolute inset-0 overflow-hidden bg-background">
      <Skeleton className="absolute inset-0 rounded-none bg-muted" aria-hidden />

      <div className="pointer-events-none absolute inset-x-0 top-0 z-30 flex justify-end p-3 pt-[calc(0.75rem+env(safe-area-inset-top))] md:hidden">
        <Skeleton className="size-9 rounded-full" />
      </div>

      {/* Desktop: the panel Card, mirroring ExploreShell's own chrome. */}
      <div className="pointer-events-none absolute inset-y-0 left-0 z-20 hidden md:flex">
        <div className="flex h-full w-[360px] flex-col overflow-hidden border-r bg-card">
          <div className="flex h-12 shrink-0 items-center border-b px-4">
            <BrandMark size="xs" />
          </div>
          <div className="relative flex min-h-12 shrink-0 items-center gap-2 px-3 py-2">
            <Skeleton className="h-8 w-28 rounded-md" />
            <Skeleton className="h-8 w-20 rounded-md" />
            <Skeleton className="ml-auto h-8 w-8 rounded-md" />
          </div>
          <div className="flex h-10 shrink-0 items-center justify-between border-y px-3">
            <Skeleton className="h-3.5 w-16" />
            <Skeleton className="h-7 w-32 rounded-md" />
          </div>
          <div className="flex flex-1 flex-col overflow-hidden">
            <ListSkeleton rows={8} />
          </div>
          {locale ? <QuickHubsMenu locale={locale} placement="desktop-footer" /> : null}
        </div>
      </div>

      {/* Phone: the chrome lives in a bottom sheet, so the shell does too. */}
      <div className="absolute inset-x-0 bottom-0 z-20 md:hidden">
        <div className="rounded-t-2xl bg-card pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-8px_32px_rgba(28,25,23,.12)]">
          <div className="mx-auto mt-2 mb-3 h-1 w-10 rounded-full bg-muted" aria-hidden />
          <div className="flex items-center gap-2 px-3 pb-2">
            <BrandMark mark="lr" size="sm" className="shrink-0 px-0.5" />
            <Skeleton className="h-8 w-28 shrink-0 rounded-md" />
            <Skeleton className="h-8 w-20 shrink-0 rounded-md" />
            <Skeleton className="ml-auto size-8 shrink-0 rounded-md" />
          </div>
          {locale ? <QuickHubsMenu locale={locale} placement="mobile-strip" /> : null}
          <ListSkeleton rows={3} />
        </div>
      </div>
    </div>
  );
}
