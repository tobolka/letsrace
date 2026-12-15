/**
 * URL filter keys shared by the map, list and schedule views.
 *
 * Kept separate from `explore-params.ts` so pages that only carry filters on
 * navigation links (the shell rail, race detail actions) do not pull `nuqs`
 * into their client bundle.
 */
export const RADIUS_PARAM = "radius";
export const RADIUS_OPTIONS = [10, 25, 50, 100, 200] as const;

const FILTER_KEYS = [
  "q",
  "categories",
  "disciplines",
  "levels",
  "series",
  "country",
  "dateFrom",
  "dateTo",
  "sort",
  RADIUS_PARAM,
] as const;

/**
 * The query string to put on a link to another view.
 *
 * Only the filters travel. The camera box and the open race belong to the map,
 * and a list that inherited a viewport would quietly show a corner of Europe.
 */
export function carryFilterQuery(search: URLSearchParams | null | undefined): string {
  if (!search) return "";
  const out = new URLSearchParams();
  for (const key of FILTER_KEYS) {
    for (const value of search.getAll(key)) out.append(key, value);
  }
  const qs = out.toString();
  return qs ? `?${qs}` : "";
}
