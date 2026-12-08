import { z } from "zod";
import { agentSiteUrl } from "@/lib/agent-discovery";
import {
  calendarParameters, dateErrorExample, eventDetailParameters, placeExample, placeParameters,
  raceListParameters, seriesDetailParameters, seriesListParameters,
} from "@/lib/api/reference";
import { PUBLIC_EVENT_STATUSES } from "@/lib/event-visibility";
import { practicalDetailsSchema } from "@/lib/practical-details";

type Schema = Record<string, unknown>;
const string = { type: "string" };
const number = { type: "number" };
const integer = { type: "integer" };
const boolean = { type: "boolean" };
const date = { type: "string", format: "date" };
const timestamp = { type: "string", format: "date-time" };
const url = { type: "string", format: "uri" };
const nullable = (schema: Schema) => ({ anyOf: [schema, { type: "null" }] });
const array = (items: Schema) => ({ type: "array", items });
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const object = (required: Record<string, Schema>, optional: Record<string, Schema> = {}) => ({
  type: "object", properties: { ...required, ...optional }, required: Object.keys(required),
});
const json = (description: string, schema: Schema, example?: unknown) => ({
  description, content: { "application/json": { schema, ...(example === undefined ? {} : { example }) } },
});
const badDate = json("Invalid date.", ref("ValidationError"), dateErrorExample);
const unauthorized = json("Missing or invalid API key.", ref("ApiKeyError"));
const missing = json("Resource not found.", ref("Error"), { error: "Not found" });

export function buildOpenApiSpec() {
  const practicalDetails = z.toJSONSchema(practicalDetailsSchema, { target: "draft-2020-12" });
  delete practicalDetails.$schema;
  return {
    openapi: "3.1.0",
    info: {
      title: "Let's Race API",
      version: "1.0.0",
      description: "Read-only access to the cycling race catalogue. Versioned JSON endpoints require a paid API key. Place lookups and iCalendar feeds are free.",
      contact: { email: "info@letsrace.cz", url: `${agentSiteUrl()}/en/docs/api` },
    },
    servers: [{ url: agentSiteUrl() }],
    externalDocs: { url: `${agentSiteUrl()}/en/docs/api` },
    security: [{ ApiKeyHeader: [] }, { BearerAuth: [] }],
    paths: {
      "/api/v1/events": {
        get: {
          operationId: "listEvents",
          summary: "List events",
          description: "Events are sorted by start date, then ID. Filter groups are combined with AND. Use repeated query keys to match any value within a group. No public cursor or page parameters.",
          parameters: raceListParameters,
          responses: {
            "200": json("Matching events. An empty result is [].", array(ref("Event"))),
            "400": { ...badDate, description: "Invalid date, partial bounding box, or invalid polygon." },
            "401": unauthorized,
          },
        },
      },
      "/api/v1/events/{slug}": {
        get: {
          operationId: "getEvent",
          summary: "Get an event",
          parameters: eventDetailParameters,
          responses: { "200": json("Event with available categories, sources and practical details.", ref("Event")), "401": unauthorized, "404": missing },
        },
      },
      "/api/v1/series": {
        get: {
          operationId: "listSeries",
          summary: "List series",
          description: "Returns series with at least two matching rounds, ordered by matching round count, descending.",
          parameters: seriesListParameters,
          responses: { "200": json("Matching series.", array(ref("Series"))), "400": badDate, "401": unauthorized },
        },
      },
      "/api/v1/series/{slug}": {
        get: {
          operationId: "getSeries",
          summary: "Get a series and its rounds",
          parameters: seriesDetailParameters,
          responses: {
            "200": json("Series and its public rounds in start-date order.", object({ series: ref("Series"), events: array(ref("Event")) })),
            "401": unauthorized,
            "404": missing,
          },
        },
      },
      "/api/places": {
        get: {
          operationId: "geocodePlace",
          security: [],
          summary: "Resolve a place",
          description: "Returns a single match. Rate limit of 30 requests per minute per IP.",
          parameters: placeParameters,
          responses: {
            "200": json("Place and viewport bounds.", ref("Place"), placeExample),
            "400": json("Missing query or query outside the 3–80 character range.", ref("ValidationError")),
            "404": json("No place with bounds was found.", ref("Error"), { error: "not found" }),
            "429": json("Place lookup limit exceeded.", ref("Error"), { error: "Too many requests" }),
          },
        },
      },
      "/api/races.ics": {
        get: {
          operationId: "subscribeCalendar",
          security: [],
          summary: "Subscribe to a race calendar",
          description: "Calendar data from 31 days ago to 366 days ahead. Multivalue filters accept repeated keys or comma-separated values. The response may redirect to a canonical filter URL.",
          parameters: calendarParameters,
          responses: {
            "200": { description: "iCalendar feed.", content: { "text/calendar": { schema: string } } },
            "308": { description: "Canonical calendar URL.", headers: { Location: { schema: { type: "string", format: "uri-reference" } } } },
          },
        },
      },
    },
    components: {
      securitySchemes: {
        ApiKeyHeader: { type: "apiKey", in: "header", name: "X-API-Key", description: "Paid API key requested via info@letsrace.cz." },
        BearerAuth: { type: "http", scheme: "bearer", description: "The same paid API key in the Authorization header." },
      },
      schemas: {
        Error: object({ error: string }),
        ApiKeyError: object({ error: string, message: string, docs: url, contact: url }),
        ValidationError: object({ error: string, issues: array(object({ path: string, message: string })) }),
        Bounds: object({ west: number, south: number, east: number, north: number }),
        Place: object({ lat: number, lng: number, displayName: string, countryCode: nullable(string), bounds: ref("Bounds") }),
        SeriesSummary: object({ id: string, slug: string, name: string }),
        Series: object({
          id: string, slug: string, name: string, shortName: nullable(string), description: nullable(string),
          websiteUrl: nullable(url), countryCode: nullable(string), disciplines: array(string), ageCategories: array(string),
          seriesType: string, level: string, competitionType: string, season: nullable(string), eventCount: integer,
          organizerVerified: boolean, ageCategoriesConfirmed: boolean, audience: nullable(string),
          sourceUrl: nullable(url), sourceKind: nullable(string), lastSeenAt: nullable(timestamp),
        }, { facebookUrl: nullable(url) }),
        EventLocation: object({
          id: string, name: string, municipality: nullable(string), countryCode: string,
          lat: nullable(number), lng: nullable(number),
        }, { venue: string, regionCode: string }),
        EventCategory: object({
          id: string, name: string, ageMin: nullable(number), ageMax: nullable(number), distanceKm: nullable(number),
        }, { audience: nullable(string) }),
        Event: object({
          id: string, slug: string, name: string, startDate: date, endDate: nullable(date),
          disciplines: array(string), formats: array(string), audience: string, ageCategories: array(string),
          ageConfidence: nullable({ type: "string", enum: ["explicit", "previous", "default"] }),
          status: { type: "string", enum: PUBLIC_EVENT_STATUSES }, visibility: { const: "public" },
          eventType: string, competitionType: string, season: nullable(string), sourceKind: string, level: string,
          websiteUrl: nullable(url), registrationUrl: nullable(url), regulationsUrl: nullable(url),
          resultsUrl: nullable(url), listingUrl: nullable(url), classLabel: nullable(string), uciClass: nullable(string),
          lastSeenAt: nullable(timestamp), location: nullable(ref("EventLocation")), series: nullable(ref("SeriesSummary")),
        }, {
          ageMatch: { type: "string", enum: ["match", "possible"] },
          ageRank: { type: "integer", minimum: 0, maximum: 4 },
          categories: array(ref("EventCategory")), sources: array(object({ url, kind: string })),
          description: nullable(string), publicRevision: nullable(string), organizerVerified: boolean,
          facebookUrl: nullable(url), registrationClosesAt: nullable(timestamp),
          createdAt: nullable(timestamp), updatedAt: nullable(timestamp), practicalDetails: ref("PracticalDetails"),
        }),
        PracticalDetails: practicalDetails,
      },
    },
  };
}
