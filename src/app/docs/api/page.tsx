import Link from "next/link";
import { agentSiteUrl } from "@/lib/agent-discovery";
import { SITE_NAME } from "@/lib/seo";

export default function ApiDocsPage() {
  const base = agentSiteUrl();

  return (
    <main className="mx-auto max-w-2xl px-4 py-12 prose prose-stone">
      <h1>{SITE_NAME} API</h1>
      <p>
        Structured read-only JSON API for cycling race discovery across Central Europe. OpenAPI
        spec at <Link href="/openapi.json">/openapi.json</Link>.
      </p>

      <h2>Paid API access</h2>
      <p>
        The <code>/api/v1/*</code> JSON endpoints require a paid API key. Pass your key in either the{" "}
        <code>X-API-Key</code> header or as a Bearer token in the <code>Authorization</code>{" "}
        header.
      </p>
      <p>
        To request an API key, contact{" "}
        <a href="mailto:info@letsrace.cz">info@letsrace.cz</a>.
      </p>

      <pre>
        <code>{`curl -H "X-API-Key: YOUR_API_KEY" \\
  "${base}/api/v1/events?country=CZ&disciplines=mtb"

# Or using Bearer authentication:
curl -H "Authorization: Bearer YOUR_API_KEY" \\
  "${base}/api/v1/series"`}</code>
      </pre>

      <h2>Endpoints</h2>
      <ul>
        <li>
          <code>GET /api/v1/events</code> — list events (filters: <code>q</code>,{" "}
          <code>dateFrom</code>, <code>dateTo</code>, <code>anyDate</code>,{" "}
          <code>west</code>/<code>south</code>/<code>east</code>/<code>north</code>,{" "}
          <code>polygon</code>, <code>disciplines</code>, <code>levels</code>,{" "}
          <code>categories</code>, <code>audience</code>, <code>series</code>,{" "}
          <code>country</code>, <code>season</code>, <code>eventType</code>)
        </li>
        <li>
          <code>GET /api/v1/events/&#123;slug&#125;</code> — get full details for a single race
        </li>
        <li>
          <code>GET /api/v1/series</code> — list race series
        </li>
        <li>
          <code>GET /api/v1/series/&#123;slug&#125;</code> — get series details and its races
        </li>
      </ul>

      <h2>Free calendar tools</h2>
      <p>
        If you do not need raw JSON access, our website widget and iCal feed are free to use without
        an API key:
      </p>
      <ul>
        <li>
          Embeddable race calendar &amp; organiser badges:{" "}
          <Link href="/en/widget">/en/widget</Link> · <Link href="/cs/widget">/cs/widget</Link>
        </li>
        <li>
          Free iCal feed (<code>.ics</code>):{" "}
          <a href={`${base}/api/races.ics`}>/api/races.ics</a>
        </li>
        <li>
          Place geocoder: <code>GET /api/places?q=</code> (min 3 characters)
        </li>
      </ul>

      <h2>Discovery</h2>
      <ul>
        <li>
          <Link href="/.well-known/api-catalog">API catalog</Link> (RFC 9727)
        </li>
        <li>
          <Link href="/.well-known/ai-catalog.json">AI catalog</Link> (ARD)
        </li>
        <li>
          <Link href="/auth.md">auth.md</Link>
        </li>
      </ul>

      <p>
        Base URL: <a href={base}>{base}</a>
      </p>
    </main>
  );
}
