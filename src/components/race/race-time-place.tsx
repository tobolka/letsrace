import { Calendar, MapPin } from "lucide-react";

/** Shared by the preview and the full race page. */
export function RaceTimePlace({
  startDate, dateLabel, countdown, placeLabel, placeUrl, onPlace, discChips, formatLabel,
}: {
  startDate: string;
  dateLabel: string;
  countdown?: string | null;
  placeLabel: string;
  placeUrl?: string | null;
  onPlace?: () => void;
  discChips: string[];
  formatLabel: string;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <p className="flex items-center gap-2 text-sm font-semibold">
        <Calendar className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0">
          <time className="tabular-nums first-letter:uppercase" dateTime={startDate}>
            {dateLabel}
          </time>
          {countdown ? (
            <span className="font-normal text-brand" suppressHydrationWarning>
              <span aria-hidden> · </span>
              {countdown}
            </span>
          ) : null}
        </span>
      </p>
      <p className="flex items-start gap-2 text-sm">
        <MapPin className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0 flex-1 break-words">
          {placeUrl && placeLabel ? (
            <a
              href={placeUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="underline-offset-4 [@media(hover:hover)_and_(pointer:fine)]:hover:underline"
              onClick={onPlace}
            >
              {placeLabel}
            </a>
          ) : (
            <span>{placeLabel || "—"}</span>
          )}
          {discChips.length > 0 ? (
            <span className="text-muted-foreground">
              <span aria-hidden> · </span>
              <span className="sr-only">{formatLabel}: </span>
              {discChips.join(", ")}
            </span>
          ) : null}
        </span>
      </p>
    </div>
  );
}
