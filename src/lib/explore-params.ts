import { parseAsArrayOf, parseAsString } from "nuqs";
import { todayIso } from "@/lib/date-presets";

/**
 * Every race from today on. The default used to be this weekend, and a parent
 * planning a season read "2 races" as a nearly empty calendar.
 */
const UPCOMING_FROM = todayIso();

/**
 * The filters every view of the race catalogue shares.
 *
 * The map, the list and the schedule are three ways of looking at one query, so
 * the query lives in the URL under one set of names. Moving between the views
 * carries it along (see `carryFilterQuery`), and a link to any of them can be
 * pasted to somebody else and mean the same thing.
 */
export const filterSearchParams = {
  q: parseAsString.withDefault(""),
  categories: parseAsArrayOf(parseAsString).withDefault([]),
  disciplines: parseAsArrayOf(parseAsString).withDefault([]),
  levels: parseAsArrayOf(parseAsString).withDefault([]),
  series: parseAsString.withDefault(""),
  /** One or more ISO codes, comma-separated (`CZ,SK`); a lone code still parses. */
  country: parseAsArrayOf(parseAsString).withDefault([]),
  dateFrom: parseAsString.withDefault(UPCOMING_FROM),
  dateTo: parseAsString.withDefault(""),
  sort: parseAsString.withDefault(""),
  /** With a category filter on: hide races whose categories are unconfirmed. */
};

/** Filters plus what only the map cares about: the open race and the camera. */
export const exploreSearchParams = {
  ...filterSearchParams,
  e: parseAsString.withDefault(""),
  view: parseAsString.withDefault(""),
  west: parseAsString,
  south: parseAsString,
  east: parseAsString,
  north: parseAsString,
};

export { carryFilterQuery, RADIUS_OPTIONS, RADIUS_PARAM } from "@/lib/carry-filter-query";
