import { AUDIENCES } from "@/lib/domain";
import { PUBLIC_COUNTRY_CODES } from "@/lib/geo/europe";
import { locales } from "@/lib/i18n/messages";
import { AGE_CATEGORIES, AGE_CATEGORY_FILTERS, DISCIPLINES, EVENT_TYPES, RACE_LEVELS } from "@/lib/taxonomy";

type ValueSchema = {
  type: "string" | "number" | "array";
  enum?: readonly string[];
  items?: { type: "string"; enum: readonly string[] };
  format?: string;
  default?: string;
  minLength?: number;
  maxLength?: number;
};

export type ApiParameter = {
  name: string;
  in: "query" | "path";
  description: string;
  schema: ValueSchema;
  example: string | number | string[];
  required?: true;
  style?: "form";
  explode?: true;
};

function query(name: string, description: string, example: string | number, schema: ValueSchema = { type: "string" }): ApiParameter {
  return { name, in: "query", description, schema, example };
}

function repeated(name: string, description: string, values: readonly string[], example: string[]): ApiParameter {
  return {
    name, in: "query", description, example, style: "form", explode: true,
    schema: { type: "array", items: { type: "string", enum: values } },
  };
}

const day = { type: "string", format: "date" } as const;
const dateTo = query("dateTo", "Latest event start date, inclusive. Omit for no upper bound.", "2027-06-30", day);
const disciplines = repeated("disciplines", "Match any selected discipline. The mtb and road families include their formats. Gravel is its own family.", DISCIPLINES, ["xco", "gravel"]);
const levels = repeated("levels", "Match any selected level exactly. For example, national does not also select international.", RACE_LEVELS, ["regional", "national"]);
const country = repeated("country", "Match any of these uppercase country codes. The events endpoint also accepts comma-separated codes, for example country=CZ,SK.", PUBLIC_COUNTRY_CODES, ["CZ", "SK"]);
const series = query("series", "Series slug from the series list or event response.", "kolo-pro-zivot");
const slug = (description: string, example: string): ApiParameter => ({
  name: "slug", in: "path", required: true, description, example, schema: { type: "string" },
});
const coordinates = { type: "number" } as const;

export const raceListParameters: ApiParameter[] = [
  query("q", "Search race and series names. Matching ignores diacritics and word order and can recover from typos when there are no direct matches. Search considers up to 500 candidates before the remaining filters.", "prazsky pohar"),
  query("dateFrom", "Earliest event start date, inclusive. Defaults to today in UTC, or January 1 of the current UTC year when series is set.", "2027-04-01", day),
  dateTo,
  query("anyDate", "Use 1 to look back to 1900-01-01 when dateFrom is omitted. An explicit dateFrom takes precedence.", "1", { type: "string", enum: ["1"] }),
  country,
  disciplines,
  repeated("categories", "Match age bands across audiences. kids includes U7, U9 and U11. youth includes U13, U15 and U17. Results can include possible matches when categories are unconfirmed.", AGE_CATEGORIES, ["u9", "u11"]),
  repeated("audience", "Match the event's audience classification. Use categories to find children's starts at mixed-audience events.", AUDIENCES, ["kids", "mixed"]),
  levels,
  series,
  query("season", "Exact match on the stored season label. Use dateFrom and dateTo to filter by calendar year regardless of the label.", "2027"),
  repeated("eventType", "Match any selected event type. Omit to exclude recreational rides. Use ride to request them.", EVENT_TYPES, ["race", "championship"]),
  query("west", "Minimum longitude, inclusive. Supply all four bounding-box coordinates together.", 14.2, coordinates),
  query("south", "Minimum latitude, inclusive. Supply all four bounding-box coordinates together.", 49.9, coordinates),
  query("east", "Maximum longitude, inclusive. Supply all four bounding-box coordinates together.", 14.7, coordinates),
  query("north", "Maximum latitude, inclusive. Supply all four bounding-box coordinates together.", 50.2, coordinates),
  query("polygon", "URL-encoded JSON ring of 3 to 500 [longitude, latitude] pairs. Longitude must be within ±180 and latitude within ±90. The ring closes automatically. With a bounding box, events must be inside both shapes.", "[[14.2,49.9],[14.7,49.9],[14.7,50.2],[14.2,50.2]]"),
  query("catalogue", "Use 1 for the cached upcoming catalogue feed. This mode ignores all other parameters, including date and location filters.", "1", { type: "string", enum: ["1"] }),
];

export const seriesListParameters = [
  query("dateFrom", "Earliest round start date, inclusive. Omit for no lower bound.", "2027-04-01", day),
  dateTo,
  disciplines,
  levels,
  repeated("categories", "Count rounds matching any selected category. Broad kids and youth filters also use the round's audience.", AGE_CATEGORIES, ["kids"]),
];

export const eventDetailParameters = [slug("Event slug from the events list. URL-encode it when building the path.", "example-xco-2027")];
export const seriesDetailParameters = [slug("Series slug from the series list or an event's series object.", "kolo-pro-zivot")];
export const placeParameters: ApiParameter[] = [
  { ...query("q", "Place name with 3 to 80 characters after trimming. Include a country to help disambiguate a town.", "Prague", { type: "string", minLength: 3, maxLength: 80 }), required: true },
];
export const calendarParameters = [
  query("lang", "Language for the calendar title and country labels. Race names come from the catalogue.", "en", { type: "string", enum: locales, default: "cs" }),
  { ...country, description: "Match any listed country. Both repeated keys and comma-separated values work." },
  disciplines,
  levels,
  repeated("categories", "Match any listed age group. Use the group IDs for this feed.", AGE_CATEGORY_FILTERS.map(({ id }) => id), ["kids"]),
  { ...series, description: "Series slug of up to 80 lowercase letters, digits or hyphens." },
];

export const placeExample = {
  lat: 50.0755,
  lng: 14.4378,
  countryCode: "CZ",
  displayName: "Prague",
  bounds: { west: 14.2, south: 49.9, east: 14.7, north: 50.2 },
};

export const dateErrorExample = {
  error: "dateFrom must be YYYY-MM-DD",
  issues: [{ path: "dateFrom", message: "dateFrom must be YYYY-MM-DD" }],
};
