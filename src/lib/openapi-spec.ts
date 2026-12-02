import { agentSiteUrl } from "@/lib/agent-discovery";

const apiKeyResponses = {
  "401": {
    description: "API key required",
    content: {
      "application/json": {
        schema: {
          type: "object",
          properties: {
            error: { type: "string" },
            message: { type: "string" },
            docs: { type: "string", format: "uri" },
            contact: { type: "string", format: "uri" },
          },
        },
      },
    },
  },
} as const;

export function buildOpenApiSpec() {
  const base = agentSiteUrl();
  return {
    openapi: "3.1.0",
    info: {
      title: "Let's Race API",
      version: "1.0.0",
      description:
        "Paid read-only JSON API for cycling race discovery across Central Europe. Pass a paid API key via X-API-Key or Authorization: Bearer. Contact info@letsrace.cz for access.",
      contact: {
        email: "info@letsrace.cz",
        url: `${base}/docs/api`,
      },
    },
    servers: [{ url: base }],
    components: {
      securitySchemes: {
        ApiKeyHeader: {
          type: "apiKey",
          in: "header",
          name: "X-API-Key",
          description: "Paid API key requested via info@letsrace.cz.",
        },
        BearerAuth: {
          type: "http",
          scheme: "bearer",
          description: "Paid API key passed as Authorization: Bearer <key>.",
        },
      },
    },
    security: [{ ApiKeyHeader: [] }, { BearerAuth: [] }],
    paths: {
      "/api/v1/events": {
        get: {
          summary: "List cycling race events",
          parameters: [
            { name: "q", in: "query", schema: { type: "string" } },
            { name: "dateFrom", in: "query", schema: { type: "string", format: "date" } },
            { name: "dateTo", in: "query", schema: { type: "string", format: "date" } },
            { name: "anyDate", in: "query", schema: { type: "string", enum: ["0", "1"] } },
            { name: "west", in: "query", schema: { type: "number" } },
            { name: "south", in: "query", schema: { type: "number" } },
            { name: "east", in: "query", schema: { type: "number" } },
            { name: "north", in: "query", schema: { type: "number" } },
            { name: "polygon", in: "query", schema: { type: "string" } },
            { name: "disciplines", in: "query", schema: { type: "array", items: { type: "string" } } },
            { name: "levels", in: "query", schema: { type: "array", items: { type: "string" } } },
            { name: "categories", in: "query", schema: { type: "array", items: { type: "string" } } },
            { name: "audience", in: "query", schema: { type: "array", items: { type: "string" } } },
            { name: "series", in: "query", schema: { type: "string" } },
            { name: "country", in: "query", schema: { type: "array", items: { type: "string" } } },
            { name: "season", in: "query", schema: { type: "string" } },
            { name: "eventType", in: "query", schema: { type: "array", items: { type: "string" } } },
            { name: "catalogue", in: "query", schema: { type: "string", enum: ["1"] } },
          ],
          responses: {
            "200": {
              description: "Matching events",
              content: { "application/json": { schema: { type: "array", items: { type: "object" } } } },
            },
            ...apiKeyResponses,
          },
        },
      },
      "/api/v1/events/{slug}": {
        get: {
          summary: "Get full event details by slug",
          parameters: [{ name: "slug", in: "path", required: true, schema: { type: "string" } }],
          responses: {
            "200": {
              description: "Event details",
              content: { "application/json": { schema: { type: "object" } } },
            },
            ...apiKeyResponses,
            "404": { description: "Event not found" },
          },
        },
      },
      "/api/v1/series": {
        get: {
          summary: "List race series",
          parameters: [
            { name: "dateFrom", in: "query", schema: { type: "string", format: "date" } },
            { name: "dateTo", in: "query", schema: { type: "string", format: "date" } },
            { name: "disciplines", in: "query", schema: { type: "array", items: { type: "string" } } },
            { name: "levels", in: "query", schema: { type: "array", items: { type: "string" } } },
            { name: "categories", in: "query", schema: { type: "array", items: { type: "string" } } },
          ],
          responses: {
            "200": {
              description: "Series list",
              content: { "application/json": { schema: { type: "array", items: { type: "object" } } } },
            },
            ...apiKeyResponses,
          },
        },
      },
      "/api/v1/series/{slug}": {
        get: {
          summary: "Get race series and its events by slug",
          parameters: [{ name: "slug", in: "path", required: true, schema: { type: "string" } }],
          responses: {
            "200": {
              description: "Series details",
              content: { "application/json": { schema: { type: "object" } } },
            },
            ...apiKeyResponses,
            "404": { description: "Series not found" },
          },
        },
      },
      "/api/races.ics": {
        get: {
          summary: "Free public iCalendar feed",
          security: [],
          responses: {
            "200": {
              description: "iCalendar feed",
              content: { "text/calendar": { schema: { type: "string" } } },
            },
          },
        },
      },
      "/api/places": {
        get: {
          summary: "Geocode a place name for map navigation",
          security: [],
          parameters: [{ name: "q", in: "query", required: true, schema: { type: "string", minLength: 3 } }],
          responses: {
            "200": { description: "Geocoded place with bounds" },
            "404": { description: "Place not found" },
          },
        },
      },
    },
  };
}
