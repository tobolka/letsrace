import Image from "next/image";
import Link from "next/link";
import { ArrowDownRight, ArrowUpRight, Braces } from "lucide-react";
import { CodeExample } from "@/components/docs/code-example";
import { agentSiteUrl } from "@/lib/agent-discovery";
import {
  type ApiParameter, calendarParameters, eventDetailParameters, placeParameters,
  raceListParameters, seriesDetailParameters, seriesListParameters,
} from "@/lib/api/reference";
import {
  asJson, calendarPath, curl, dateErrorExample, eventExample, eventsPath,
  placeExample, quickstartPath, seriesExample, seriesPath,
} from "./api-examples";

const navigation = [
  { title: "Get started", links: [["quickstart", "Quickstart"], ["errors", "Errors and limits"]] },
  { title: "Events", links: [["list-events", "List events"], ["get-event", "Get an event"]] },
  { title: "Series", links: [["list-series", "List series"], ["get-series", "Get a series"]] },
  { title: "Places and calendars", links: [["geocode-place", "Resolve a place"], ["calendar-feed", "Subscribe to a calendar"]] },
] as const;

const inlineCode = "rounded bg-stone-100 px-1.5 py-0.5 font-mono text-[0.86em] text-stone-900";
const linkStyle = "font-medium text-stone-900 underline decoration-stone-400 underline-offset-4 hover:decoration-brand";

function Code({ children }: { children: React.ReactNode }) {
  return <code className={inlineCode}>{children}</code>;
}

function Parameters({ parameters }: { parameters: ApiParameter[] }) {
  const isPath = parameters[0]?.in === "path";
  return (
    <div>
      <h3 className="mb-2 text-base font-semibold text-stone-900">{isPath ? "Path parameters" : "Query parameters"}</h3>
      <dl className="divide-y divide-stone-200 border-y border-stone-200">
        {parameters.map(({ name, required, schema, description, example }) => {
          const values = schema.items?.enum ?? schema.enum;
          const type = schema.format ?? (schema.type === "array" ? "string[]" : schema.type);
          const sample = Array.isArray(example) ? example.map((value) => `${name}=${value}`).join("&") : example;
          return (
            <div key={name} className="space-y-2 py-4">
              <dt className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
                <code className="font-mono text-sm font-semibold text-stone-900">{name}</code>
                <span className="font-mono text-xs text-stone-600">{type}</span>
                {required && <span className="text-xs font-medium text-brand">Required</span>}
              </dt>
              <dd className="space-y-2 text-sm leading-6 text-stone-700">
                <p>{description}</p>
                {values && (
                  <ul aria-label={`Values for ${name}`} className="flex flex-wrap gap-1.5">
                    {values.map((value) => <li key={value} className="rounded border border-stone-200 bg-stone-50 px-1.5 font-mono text-xs leading-5 text-stone-700">{value}</li>)}
                  </ul>
                )}
                <p className="text-xs text-stone-600">
                  {schema.default && <>Default <Code>{schema.default}</Code><span className="mx-2" aria-hidden>·</span></>}
                  Example <Code><span className="break-all">{sample}</span></Code>
                </p>
              </dd>
            </div>
          );
        })}
      </dl>
    </div>
  );
}

function ResponseFields({ fields, title = "Response fields" }: { fields: [string, React.ReactNode][]; title?: string }) {
  return (
    <div>
      <h3 className="mb-2 text-base font-semibold text-stone-900">{title}</h3>
      <dl className="divide-y divide-stone-200 border-y border-stone-200">
        {fields.map(([name, description]) => (
          <div className="py-3" key={name}>
            <dt className="mb-1 font-mono text-sm font-medium text-stone-900">{name}</dt>
            <dd className="text-sm leading-6 text-stone-700">{description}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function Section({ id, title, path, intro, examples, children }: {
  id: string;
  title: string;
  path?: string;
  intro: React.ReactNode;
  examples: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-heading`} className="scroll-mt-24 border-t border-stone-200 py-10 md:py-12">
      <div className="grid min-w-0 items-start gap-6 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)] xl:gap-10">
        <div className="min-w-0 space-y-3">
          {path && (
            <div className="flex flex-wrap items-center gap-2 font-mono text-sm">
              <span className="rounded bg-red-50 px-2 py-0.5 text-xs font-semibold text-brand">GET</span>
              <code className="break-all text-stone-700">{path}</code>
            </div>
          )}
          <h2 id={`${id}-heading`} className="text-2xl font-semibold tracking-tight text-stone-900 sm:text-3xl">{title}</h2>
          <div className="space-y-3 text-sm leading-6 text-stone-700">{intro}</div>
        </div>
        <div className="min-w-0 space-y-3 xl:row-span-2">{examples}</div>
        {children && <div className="min-w-0 space-y-7">{children}</div>}
      </div>
    </section>
  );
}

function Request({ base, path, followRedirects }: { base: string; path: string; followRedirects?: boolean }) {
  return <CodeExample title="Request · cURL" snippets={[{ label: "cURL", code: curl(base, path, followRedirects) }]} />;
}

function JsonResponse({ value, sample = false }: { value: unknown; sample?: boolean }) {
  return <CodeExample title={sample ? "200 OK · selected JSON fields" : "200 OK · example JSON"} snippets={[{ label: "JSON", code: asJson(value) }]} />;
}

export function ApiReference() {
  const base = agentSiteUrl();
  const quickstartUrl = `${base}${quickstartPath}`;
  return (
    <article className="min-h-full bg-white text-stone-900">
      <a href="#api-reference" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-white focus:p-3">Skip to API reference</a>
      <header className="sticky top-0 z-30 border-b border-stone-200 bg-white">
        <div className="mx-auto flex h-15 max-w-360 items-center justify-between gap-3 px-4 sm:px-7">
          <div className="flex min-w-0 items-center gap-3 sm:gap-4">
            <Link href="/en" aria-label="Let's Race home" className="shrink-0">
              <Image src="/brand/lets-race.svg" width={104} height={16} alt="Let's Race" unoptimized />
            </Link>
            <span className="border-l border-stone-200 pl-3 text-sm font-medium text-stone-600 sm:pl-4">API reference</span>
          </div>
          <a href="/openapi.json" className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-stone-200 px-2.5 py-1.5 text-xs font-medium hover:bg-stone-50 sm:px-3 sm:text-sm">
            <Braces size={15} aria-hidden /> OpenAPI <ArrowUpRight size={13} aria-hidden />
          </a>
        </div>
      </header>
      <div className="mx-auto grid max-w-360 lg:grid-cols-[14rem_minmax(0,1fr)]">
        <nav aria-label="API reference sections" className="border-b border-stone-200 bg-stone-50/60 px-4 py-4 sm:px-7 lg:sticky lg:top-15 lg:max-h-[calc(100dvh-3.75rem)] lg:self-start lg:overflow-y-auto lg:border-r lg:border-b-0 lg:bg-white lg:py-9">
          <details className="lg:hidden">
            <summary className="cursor-pointer text-sm font-medium">On this page</summary>
            <div className="mt-4"><NavLinks /></div>
          </details>
          <div className="hidden lg:block"><NavLinks /></div>
        </nav>

        <div id="api-reference" className="min-w-0 px-4 sm:px-8 lg:px-10 xl:px-12">
          <div id="quickstart" className="grid scroll-mt-24 items-start gap-7 py-10 sm:py-14 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)] xl:gap-10">
            <div className="min-w-0 space-y-4">
              <h1 className="text-4xl font-semibold tracking-[-0.045em] sm:text-5xl">Let&apos;s Race API</h1>
              <p className="max-w-md text-base leading-7 text-stone-700">Find cycling races, explore series and bring filtered race calendars into your app.</p>
              <dl className="grid gap-3 border-y border-stone-200 py-4 text-sm sm:grid-cols-2">
                <div><dt className="mb-1.5 text-xs font-medium text-stone-600">Base URL</dt><dd><Code>{base}</Code></dd></div>
                <div><dt className="mb-1.5 text-xs font-medium text-stone-600">Authentication</dt><dd>API key for <Code>/api/v1/*</Code></dd></div>
              </dl>
              <p className="text-sm leading-6 text-stone-700">Send your paid key as <Code>X-API-Key</Code> or <Code>Authorization: Bearer &lt;key&gt;</Code> from your server. Places and calendar feeds are free to use without a key.</p>
              <p className="text-sm leading-6 text-stone-700">Set <Code>LETS_RACE_API_KEY</Code> in your environment to run the examples.</p>
              <div className="flex flex-wrap items-center gap-4">
                <a className="rounded-lg bg-brand px-3 py-2 text-sm font-medium text-white hover:bg-red-800" href="mailto:info@letsrace.cz?subject=Let%27s%20Race%20API%20key">Request API key</a>
                <a className="inline-flex items-center gap-1.5 text-sm font-medium text-brand hover:underline" href="#list-events">
                  Explore endpoints <ArrowDownRight size={15} aria-hidden />
                </a>
              </div>
            </div>
            <div className="min-w-0 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-sm font-semibold">Find MTB races in Czechia</h2>
              </div>
              <CodeExample title="Quickstart request" snippets={[
                { label: "cURL", code: curl(base, quickstartPath) },
                { label: "JavaScript", code: `const response = await fetch(\n  "${quickstartUrl}",\n  { headers: { "X-API-Key": process.env.LETS_RACE_API_KEY } }\n);\nif (!response.ok) throw new Error(\`HTTP \${response.status}\`);\nconst events = await response.json();` },
                { label: "Python", code: `import json\nimport os\nfrom urllib.request import Request, urlopen\n\nrequest = Request(\n    "${quickstartUrl}",\n    headers={"X-API-Key": os.environ["LETS_RACE_API_KEY"]},\n)\nwith urlopen(request, timeout=15) as response:\n    events = json.load(response)` },
              ]} />
            </div>
          </div>

          <Section id="list-events" title="List events" path="/api/v1/events"
            intro={<>
              <p>Find public races by date, discipline, age group or location. The response is a JSON array ordered by start date, then ID. An empty result returns <Code>[]</Code>.</p>
              <p>Repeat a query key to match any of its values. Different filters are combined, so <Code>country=CZ&amp;country=SK&amp;disciplines=xco</Code> finds XCO in either country. Use date windows to control response size. This endpoint has no page or cursor parameters.</p>
            </>}
            examples={<>
              <Request base={base} path={eventsPath} />
              <JsonResponse sample value={[eventExample]} />
              <CodeExample title="Map viewport · cURL" snippets={[{ label: "cURL", code: curl(base, "/api/v1/events?west=14.2&south=49.9&east=14.7&north=50.2") }]} />
              <CodeExample title="Polygon search · cURL" snippets={[{ label: "cURL", code: [
                "curl --fail-with-body --get \\",
                '  -H "X-API-Key: $LETS_RACE_API_KEY" \\',
                `  '${base}/api/v1/events' \\`,
                "  --data-urlencode 'polygon=[[14.2,49.9],[14.7,49.9],[14.7,50.2],[14.2,50.2]]'",
              ].join("\n") }]} />
            </>}>
            <Parameters parameters={raceListParameters} />
            <ResponseFields fields={[
              ["id, slug", <>Use <Code>id</Code> as the record key and <Code>slug</Code> to request the event detail.</>],
              ["startDate, endDate", <>Calendar dates in <Code>YYYY-MM-DD</Code>. A missing end date is <Code>null</Code>. Date filters use the start date.</>],
              ["status", <>List statuses include <Code>scheduled</Code>, <Code>registration_open</Code>, <Code>postponed</Code> and <Code>completed</Code>. Cancelled races can still appear on the detail endpoint.</>],
              ["ageCategories, ageConfidence", <>Category IDs and their origin. <Code>explicit</Code> means the source stated them, <Code>previous</Code> means carried over from a past edition, and <Code>default</Code> means inferred or taken from the series. <Code>null</Code> indicates unknown confidence.</>],
              ["ageMatch, ageRank", <>Returned with a category filter. <Code>match</Code> means the stated categories match. <Code>possible</Code> means eligibility needs checking. Smaller <Code>ageRank</Code> values indicate stronger evidence. The API still orders by date.</>],
              ["location, series", <>Nested objects when available. The location includes decimal-degree <Code>lat</Code> and <Code>lng</Code>, which can be <Code>null</Code>.</>],
              ["websiteUrl, registrationUrl, regulationsUrl, resultsUrl", <>Public links as available. Handle <Code>null</Code> when a link is missing.</>],
            ]} />
          </Section>

          <Section id="get-event" title="Get an event" path="/api/v1/events/{slug}"
            intro={<p>Fetch a single public race. Use a slug returned by <a className={linkStyle} href="#list-events">List events</a> in place of the sample slug. An unknown or unavailable race returns <Code>404</Code>.</p>}
            examples={<>
              <Request base={base} path="/api/v1/events/example-xco-2027" />
              <JsonResponse sample value={{
                slug: eventExample.slug, name: eventExample.name, startDate: eventExample.startDate,
                categories: [{ id: "00000000-0000-4000-8000-000000000001", name: "U9", ageMin: 7, ageMax: 8, distanceKm: 2, audience: "kids" }],
                practicalDetails: {
                  schedule: {
                    sourceUrl: "https://example.org/race-guide",
                    quote: "U9 starts at 09:30.",
                    checkedAt: "2027-04-12T10:00:00Z",
                    editionYear: 2027, status: "current",
                    value: [{ label: "U9 start", date: eventExample.startDate, time: "09:30", timeZone: "Europe/Prague" }],
                  },
                },
              }} />
            </>}>
            <Parameters parameters={eventDetailParameters} />
            <ResponseFields fields={[
              ["categories", "Individual categories with age range and distance in kilometres, where published. The array can be empty, and age or distance values can be null."],
              ["practicalDetails", <>Optional venue, organiser, parking, documents, categories, schedule, fees and routes. Each available group holds a <Code>value</Code> and source details such as <Code>sourceUrl</Code>, <Code>checkedAt</Code>, <Code>editionYear</Code> and <Code>status</Code>. Check the supplied time zone when interpreting schedule times.</>],
              ["sources, publicRevision", "Source URLs and their kinds, when available, and the published revision identifier, which can be null."],
              ["organizerVerified", "Indicates that an organiser manages the race or its series. Verify race facts against the linked sources."],
            ]} />
          </Section>

          <Section id="list-series" title="List series" path="/api/v1/series"
            intro={<p>Find public series with at least two rounds matching the request. Date, discipline, level and category filters apply to the rounds. The JSON array is ordered by matching round count, highest first, then by name.</p>}
            examples={<><Request base={base} path={seriesPath} /><JsonResponse sample value={[seriesExample]} /></>}>
            <Parameters parameters={seriesListParameters} />
            <ResponseFields fields={[
              ["slug, eventCount", <>Use the slug to fetch <a className={linkStyle} href="#get-series">series details</a>. <Code>eventCount</Code> counts matching rounds in this response.</>],
              ["disciplines, ageCategories, ageCategoriesConfirmed", "Series-level classifications. The confirmation flag indicates that the organiser stated the series age categories."],
              ["countryCode, season", "The series country and stored season label. Either field can be null."],
            ]} />
          </Section>

          <Section id="get-series" title="Get a series" path="/api/v1/series/{slug}"
            intro={<p>Get a public series and its public rounds in date order. Use the slug from the series list or an event&apos;s series object. Unknown or unavailable series return <Code>404</Code>.</p>}
            examples={<>
              <Request base={base} path="/api/v1/series/kolo-pro-zivot" />
              <JsonResponse sample value={{
                series: seriesExample,
                events: [
                  { slug: eventExample.slug, name: eventExample.name, startDate: eventExample.startDate },
                  { slug: "example-xcm-2027", name: "Example XCM", startDate: "2027-06-05" },
                ],
              }} />
            </>}>
            <Parameters parameters={seriesDetailParameters} />
            <ResponseFields fields={[
              ["series", "The series object. Its eventCount reflects the returned rounds."],
              ["events", <>An array of rounds in the same shape as <a className={linkStyle} href="#list-events">List events</a>. To filter rounds, call <Code>/api/v1/events?series=SLUG</Code> with the filters you need.</>],
            ]} />
          </Section>

          <Section id="geocode-place" title="Resolve a place" path="/api/places"
            intro={<p>Resolve a town, region or country to one location. Pass its bounds to <a className={linkStyle} href="#list-events">List events</a> to find races inside the returned viewport. If no place with bounds is found, the endpoint returns <Code>404</Code>.</p>}
            examples={<><Request base={base} path="/api/places?q=Prague" /><JsonResponse value={placeExample} /></>}>
            <Parameters parameters={placeParameters} />
            <ResponseFields fields={[
              ["lat, lng", "Centre point in decimal degrees."],
              ["bounds", <>Viewport with <Code>west</Code> and <Code>east</Code> longitudes and <Code>south</Code> and <Code>north</Code> latitudes. Bounds can be approximate.</>],
              ["displayName, countryCode", <>Display label and uppercase country code, or <Code>null</Code> when the country is unavailable.</>],
            ]} />
          </Section>

          <Section id="calendar-feed" title="Subscribe to a race calendar" path="/api/races.ics"
            intro={<>
              <p>Subscribe using the feed URL in a calendar app. The feed covers event start dates from 31 days ago to 366 days ahead and returns <Code>text/calendar</Code>.</p>
              <p>Separate multiple filter values with commas or repeat the key. Clients should follow <Code>308</Code> redirects to the canonical feed URL.</p>
            </>}
            examples={<>
              <Request base={base} path={calendarPath} followRedirects />
              <CodeExample title="200 OK · iCalendar excerpt" snippets={[{ label: "iCalendar", code: [
                "BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT",
                "UID:00000000-0000-4000-8000-000000000001@letsrace.cz",
                "DTSTART;VALUE=DATE:20270515", "SUMMARY:Example XCO", "END:VEVENT", "END:VCALENDAR",
              ].join("\n") }]} />
            </>}>
            <Parameters parameters={calendarParameters} />
          </Section>

          <Section id="errors" title="Errors and limits"
            intro={<p>Check the HTTP status before parsing a response. Validation errors include an <Code>issues</Code> array. Each issue has a <Code>path</Code> and <Code>message</Code>. An empty path means a rule applies to multiple inputs, such as a partial bounding box.</p>}
            examples={<CodeExample title="400 Bad Request · JSON" snippets={[{ label: "JSON", code: asJson(dateErrorExample) }]} />}>
            <ResponseFields title="Handling responses" fields={[
              ["400 Bad Request", "Correct the invalid query value and retry."],
              ["401 Unauthorized", "Provide a valid paid API key for the versioned JSON endpoints."],
              ["404 Not Found", "Check the slug, or try a more specific place name."],
              ["429 Too Many Requests", "Place lookup allows 30 requests per minute per IP. Back off and retry later. The site can also limit high request rates."],
              ["5xx Server Error", "Retry transient failures with backoff. Check the content type before assuming the body is JSON."],
              ["Caching", <>Paid responses use <Code>Cache-Control: private, no-store</Code>. Public place and calendar responses have their own cache headers.</>],
            ]} />
          </Section>

          <footer className="flex flex-wrap gap-x-5 gap-y-3 border-t border-stone-200 py-7 text-sm text-stone-700">
            <a className={linkStyle} href="/openapi.json">OpenAPI JSON</a>
            <Link prefetch={false} className={linkStyle} href="/.well-known/api-catalog">API catalog</Link>
            <a className={linkStyle} href="/.well-known/ai-catalog.json">AI catalog</a>
            <a className={linkStyle} href="/auth.md">Authentication</a>
            <Link className={linkStyle} href="/en/widget">Free website widget</Link>
          </footer>
        </div>
      </div>
    </article>
  );
}

function NavLinks() {
  return (
    <div className="space-y-5">
      {navigation.map(({ title, links }) => (
        <div key={title}>
          <p className="mb-1.5 text-xs font-semibold text-stone-900">{title}</p>
          <ul className="space-y-0.5 border-l border-stone-200">
            {links.map(([id, label]) => (
              <li key={id}><a href={`#${id}`} className="block rounded-r-md px-3 py-1.5 text-sm text-stone-600 hover:bg-stone-100 hover:text-stone-900">{label}</a></li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
