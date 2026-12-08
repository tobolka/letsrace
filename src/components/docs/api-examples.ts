import { dateErrorExample, placeExample } from "@/lib/api/reference";

export const quickstartPath = "/api/v1/events?country=CZ&disciplines=mtb";
export const eventsPath = "/api/v1/events?country=CZ&country=SK&disciplines=xco&disciplines=gravel&categories=u9&dateFrom=2027-04-01&dateTo=2027-06-30";
export const seriesPath = "/api/v1/series?disciplines=mtb&categories=kids&dateFrom=2027-01-01&dateTo=2027-12-31";
export const calendarPath = "/api/races.ics?lang=en&country=CZ&disciplines=mtb&categories=kids";

export const eventExample = {
  slug: "example-xco-2027",
  name: "Example XCO",
  startDate: "2027-05-15",
  endDate: null,
  status: "scheduled",
  disciplines: ["xco"],
  formats: ["xco"],
  audience: "mixed",
  ageCategories: ["u9", "u11"],
  ageConfidence: "explicit",
  ageMatch: "match",
  ageRank: 0,
  registrationUrl: null,
  location: { name: "Prague", countryCode: "CZ", lat: 50.0755, lng: 14.4378 },
  series: null,
};

export const seriesExample = {
  slug: "example-mtb-cup",
  name: "Example MTB Cup",
  countryCode: "CZ",
  disciplines: ["mtb"],
  ageCategories: ["kids"],
  ageCategoriesConfirmed: true,
  seriesType: "cup",
  eventCount: 2,
};

export function curl(base: string, path: string, followRedirects = false) {
  const request = ["curl --fail-with-body --silent --show-error" + (followRedirects ? " --location" : "")];
  if (path.startsWith("/api/v1/")) request.push('  -H "X-API-Key: $LETS_RACE_API_KEY"');
  request.push(`  '${base}${path}'`);
  return request.join(" \\\n");
}

export function asJson(value: unknown) {
  return JSON.stringify(value, null, 2);
}

export { dateErrorExample, placeExample };
