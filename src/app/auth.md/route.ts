import { NextResponse } from "next/server";
import { agentSiteUrl } from "@/lib/agent-discovery";

export function GET() {
  const base = agentSiteUrl();
  const body = `# auth.md — Let's Race API access

## Access policy

The structured JSON API (\`/api/v1/*\`) is a paid service that requires an API key.
No self-service OAuth authorization server or anonymous agent credential issuance is provided.
To request an API key, contact [info@letsrace.cz](mailto:info@letsrace.cz).

## Authentication

Pass your paid API key in either header:

- \`X-API-Key: <your-key>\`
- \`Authorization: Bearer <your-key>\`

Send \`Accept: application/json\`. Requests without a valid API key return HTTP \`401\`.

## Paid JSON endpoints

- \`GET ${base}/api/v1/events\` — search cycling events by date, location, and discipline.
- \`GET ${base}/api/v1/events/{slug}\` — full event details, timetable, fees, and categories.
- \`GET ${base}/api/v1/series\` — list race series.
- \`GET ${base}/api/v1/series/{slug}\` — series details and linked races.

See [the API documentation](${base}/docs/api) and [OpenAPI schema](${base}/openapi.json) for parameters.

## Free public options

- [Embeddable calendar widget](${base}/en/widget) ([Czech](${base}/cs/widget)) — free HTML snippet and organiser badge.
- [Public iCal feed](${base}/api/races.ics) — free \`.ics\` calendar subscription.
- \`GET ${base}/api/places?q=\` — geocode a place name (at least three characters).

## Personal accounts

Human users can sign in through the website to manage a personal plan.
That browser session is separate from the paid JSON API. Account, admin, and other write operations are outside the API documented here.

## Agent skills

See [/.well-known/agent-skills/index.json](${base}/.well-known/agent-skills/index.json) for machine-readable discovery metadata.
`;

  return new NextResponse(body, {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Cache-Control": "public, max-age=3600, stale-while-revalidate=86400",
    },
  });
}
