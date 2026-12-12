import { format, parseISO } from "date-fns";
import { cs } from "date-fns/locale/cs";
import { enUS } from "date-fns/locale/en-US";
import { pl } from "date-fns/locale/pl";
import { sk } from "date-fns/locale/sk";
import { de } from "date-fns/locale/de";
import { asLocale, type Locale } from "@/lib/i18n/messages";

export const DATE_FNS_LOCALES = { en: enUS, cs, pl, sk, de } as const;

export function dateFnsLocale(locale: string) {
  return DATE_FNS_LOCALES[asLocale(locale)];
}

export type DateFnsLocale = (typeof DATE_FNS_LOCALES)[Locale];

export function planRaceDates(
  { startDate, endDate }: { startDate: string; endDate: string | null },
  locale: string,
  width: "short" | "long",
) {
  const formatter = new Intl.DateTimeFormat(asLocale(locale), {
    weekday: width, day: "numeric", month: width,
  });
  const start = parseISO(startDate);
  return endDate && endDate > startDate
    ? formatter.formatRange(start, parseISO(endDate))
    : formatter.format(start);
}

/** Czech, Slovak and German write ordinal days with a dot ("3. dubna"); English and Polish do not ("3 April"). */
export function usesDottedDay(locale: string): boolean {
  const l = asLocale(locale);
  return l === "cs" || l === "sk" || l === "de";
}

/**
 * Long race date for detail cards: "Fri 8 January 2027 – 10 January" in English,
 * "pá 8. ledna 2027 – 10. ledna" in Czech.
 */
export function formatRaceDateLong(startDate: string, endDate: string | null | undefined, locale: string): string {
  const df = dateFnsLocale(locale);
  const dotted = usesDottedDay(locale);
  const start = parseISO(startDate);
  const full = dotted ? "EEE d. MMMM yyyy" : "EEE d MMMM yyyy";
  if (!endDate || endDate === startDate) return format(start, full, { locale: df });
  const end = parseISO(endDate);
  // The year once, at the end, where it belongs to both days:
  // "Sat 12 – 13 December 2026", not "Sat 12 December 2026 – 13 December".
  const sameYear = start.getFullYear() === end.getFullYear();
  const sameMonth = sameYear && start.getMonth() === end.getMonth();
  const from = sameMonth
    ? (dotted ? "EEE d." : "EEE d")
    : sameYear ? (dotted ? "EEE d. MMMM" : "EEE d MMMM") : full;
  return `${format(start, from, { locale: df })} – ${format(end, dotted ? "d. MMMM yyyy" : "d MMMM yyyy", { locale: df })}`;
}

/** Day heading in calendars and pickers: "Friday 8 January" (en) / "pátek 8. ledna" (cs). */
export function formatDayHeading(isoDate: string, locale: string): string {
  const fmt = usesDottedDay(locale) ? "EEEE d. MMMM" : "EEEE d MMMM";
  return format(parseISO(isoDate), fmt, { locale: dateFnsLocale(locale) });
}

/**
 * "18 May" / "18. kvě", or with year for a race outside the current year —
 * without the year, a race from last spring in an any-date list read as one still to come.
 */
export function compactRaceDates(
  event: { startDate: string; endDate?: string | null },
  locale: string,
  now = new Date(),
) {
  const fmt = usesDottedDay(locale) ? "d. MMM" : "d MMM";
  const date = (value: string) => format(parseISO(value), fmt, { locale: dateFnsLocale(locale) });
  const last = event.endDate && event.endDate !== event.startDate ? event.endDate : event.startDate;
  const range = date(event.startDate) + (last !== event.startDate ? `–${date(last)}` : "");
  return otherYear(last, now) ? `${range} ${last.slice(0, 4)}` : range;
}

/** Whether a date falls outside the current calendar year. */
export function otherYear(isoDate: string, now = new Date()): boolean {
  return Number(isoDate.slice(0, 4)) !== now.getFullYear();
}

/** A race whose last day is before today. */
export function raceIsPast(event: { startDate: string; endDate?: string | null }, now = new Date()): boolean {
  const last = event.endDate && event.endDate > event.startDate ? event.endDate : event.startDate;
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  return last < today;
}
