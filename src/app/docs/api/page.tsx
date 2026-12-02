import Link from "next/link";
import { ArrowLeft, Calendar, Code2, KeyRound, Mail, Terminal } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { agentSiteUrl } from "@/lib/agent-discovery";
import { SITE_NAME } from "@/lib/seo";

const ENDPOINTS = [
  {
    method: "GET",
    path: "/api/v1/events",
    summary: "List upcoming and historical races with full filtering.",
    params: [
      "q",
      "dateFrom",
      "dateTo",
      "anyDate",
      "country",
      "disciplines",
      "levels",
      "categories",
      "audience",
      "series",
      "season",
      "eventType",
      "west / south / east / north",
      "polygon",
    ],
  },
  {
    method: "GET",
    path: "/api/v1/events/{slug}",
    summary: "Full structured detail for a single race including venue, categories, fees and links.",
    params: [],
  },
  {
    method: "GET",
    path: "/api/v1/series",
    summary: "List cycling race series and cups across Central Europe.",
    params: [],
  },
  {
    method: "GET",
    path: "/api/v1/series/{slug}",
    summary: "Series overview and all linked rounds.",
    params: [],
  },
] as const;

export default function ApiDocsPage() {
  const base = agentSiteUrl();
  const curlExample = `curl -H "X-API-Key: YOUR_API_KEY" \\
  "${base}/api/v1/events?country=CZ&disciplines=mtb"

# Or using Bearer authentication:
curl -H "Authorization: Bearer YOUR_API_KEY" \\
  "${base}/api/v1/series"`;

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="sticky top-0 z-20 border-b bg-background/95 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-4xl items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <Link
              href="/cs"
              className="text-base font-extrabold tracking-tight text-brand transition-opacity hover:opacity-85"
            >
              {SITE_NAME}
            </Link>
            <span className="text-muted-foreground/50">/</span>
            <span className="text-sm font-medium text-muted-foreground">API</span>
          </div>
          <nav className="flex items-center gap-2">
            <Button asChild variant="ghost" size="sm">
              <Link href="/cs">
                <ArrowLeft className="size-3.5" aria-hidden />
                Mapa
              </Link>
            </Button>
            <Button asChild variant="ghost" size="sm">
              <Link href="/cs/widget">Widget</Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href="/openapi.json">OpenAPI</Link>
            </Button>
          </nav>
        </div>
      </header>

      <main className="mx-auto flex max-w-4xl flex-col gap-6 px-4 py-8 sm:px-6 sm:py-10">
        <section className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="space-y-2">
            <Badge variant="secondary" className="gap-1.5">
              <KeyRound className="size-3" aria-hidden />
              Paid JSON API · v1
            </Badge>
            <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{SITE_NAME} JSON API</h1>
            <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
              Structured read-only JSON feed of cycling races, series, venues, categories and
              regulations across Central Europe (CZ, SK, AT, DE, PL, CH, IT).
            </p>
          </div>
          <Button asChild className="shrink-0">
            <a href="mailto:info@letsrace.cz?subject=Let's%20Race%20API%20key">
              <Mail className="size-4" aria-hidden />
              Request API key
            </a>
          </Button>
        </section>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Terminal className="size-4 text-brand" aria-hidden />
              Authentication
            </CardTitle>
            <CardDescription>
              All <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">/api/v1/*</code>{" "}
              endpoints require a paid API key in either{" "}
              <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">X-API-Key</code> or{" "}
              <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">
                Authorization: Bearer
              </code>
              . Write to{" "}
              <a href="mailto:info@letsrace.cz" className="font-medium text-brand hover:underline">
                info@letsrace.cz
              </a>{" "}
              for pricing and access.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <pre className="overflow-x-auto rounded-lg border bg-stone-950 p-4 font-mono text-xs leading-relaxed text-stone-100">
              <code>{curlExample}</code>
            </pre>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Endpoints</CardTitle>
            <CardDescription>
              Base URL:{" "}
              <a href={base} className="font-mono text-xs text-foreground underline underline-offset-2">
                {base}
              </a>
            </CardDescription>
          </CardHeader>
          <CardContent className="divide-y">
            {ENDPOINTS.map((ep) => (
              <div key={ep.path} className="py-4 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline" className="font-mono text-[11px] font-semibold text-brand">
                    {ep.method}
                  </Badge>
                  <code className="font-mono text-sm font-semibold text-foreground">{ep.path}</code>
                </div>
                <p className="mt-1.5 text-sm text-muted-foreground">{ep.summary}</p>
                {ep.params.length > 0 ? (
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {ep.params.map((param) => (
                      <code
                        key={param}
                        className="rounded-md border bg-muted/50 px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground"
                      >
                        {param}
                      </code>
                    ))}
                  </div>
                ) : null}
              </div>
            ))}
          </CardContent>
        </Card>

        <div className="grid gap-4 sm:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Code2 className="size-4 text-brand" aria-hidden />
                Free website widget
              </CardTitle>
              <CardDescription>
                Embed an always-updated list of upcoming races or an organiser badge on your club or
                race website — free, no API key needed.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-2">
              <Button asChild variant="outline" size="sm">
                <Link href="/cs/widget">Konfigurátor (CZ)</Link>
              </Button>
              <Button asChild variant="outline" size="sm">
                <Link href="/en/widget">Widget builder (EN)</Link>
              </Button>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Calendar className="size-4 text-brand" aria-hidden />
                Free iCal feed &amp; specs
              </CardTitle>
              <CardDescription>
                Subscribe to upcoming races in Apple or Google Calendar, or inspect machine-readable
                API metadata.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-2 text-xs">
              <Button asChild variant="outline" size="sm">
                <a href={`${base}/api/races.ics`}>/api/races.ics</a>
              </Button>
              <Button asChild variant="outline" size="sm">
                <Link href="/openapi.json">/openapi.json</Link>
              </Button>
              <Button asChild variant="outline" size="sm">
                <Link href="/auth.md">/auth.md</Link>
              </Button>
            </CardContent>
          </Card>
        </div>
      </main>
    </div>
  );
}
