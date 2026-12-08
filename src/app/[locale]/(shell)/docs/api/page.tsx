import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Calendar, Code2, KeyRound, Mail, Terminal } from "lucide-react";
import { ApiReference } from "@/components/docs/api-reference";
import { BrowseHeader, BrowseIntro } from "@/components/browse/browse-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { agentSiteUrl } from "@/lib/agent-discovery";
import { asLocale, locales, type Locale } from "@/lib/i18n/messages";
import { localePath } from "@/lib/localized-paths";
import {
  absoluteUrl,
  brandedTitle,
  localeAlternates,
  localeOgImagePath,
  SITE_NAME,
  socialCard,
} from "@/lib/seo";

export const revalidate = 604800;

type Props = { params: Promise<{ locale: string }> };

type ApiDocCopy = {
  crumb: string;
  title: string;
  description: string;
  badge: string;
  requestKey: string;
  authTitle: string;
  authDescription: string;
  endpointsTitle: string;
  baseUrlLabel: string;
  freeWidgetTitle: string;
  freeWidgetDescription: string;
  openWidget: string;
  freeFeedTitle: string;
  freeFeedDescription: string;
};

const COPY: Record<Locale, ApiDocCopy> = {
  cs: {
    crumb: "JSON API",
    title: `${SITE_NAME} JSON API`,
    description:
      "Strukturovaný datový feed cyklistických závodů, sérií, kategorií, startovného a propozic napříč střední Evropou (CZ, SK, AT, DE, PL, CH, IT).",
    badge: "Placené JSON API · v1",
    requestKey: "Požádat o API klíč",
    authTitle: "Autentizace",
    authDescription:
      "Všechny endpointy /api/v1/* vyžadují placený API klíč v hlavičce X-API-Key nebo Authorization: Bearer. O přístup a cenovou nabídku si napiš na info@letsrace.cz.",
    endpointsTitle: "Endpointy",
    baseUrlLabel: "Základní URL",
    freeWidgetTitle: "Zdarma: kalendář na web",
    freeWidgetDescription:
      "Pokud nepotřebuješ surový JSON, můžeš na web oddílu nebo závodu zdarma vložit náš živý widget nebo odznak pořadatele bez API klíče.",
    openWidget: "Otevřít konfigurátor widgetu",
    freeFeedTitle: "Zdarma: iCal feed a specifikace",
    freeFeedDescription:
      "Odebírej nadcházející závody v Apple nebo Google Kalendáři, nebo si prohlédni strojovou OpenAPI specifikaci.",
  },
  en: {
    crumb: "JSON API",
    title: `${SITE_NAME} JSON API`,
    description:
      "Structured read-only JSON feed of cycling races, series, venues, categories and regulations across Central Europe (CZ, SK, AT, DE, PL, CH, IT).",
    badge: "Paid JSON API · v1",
    requestKey: "Request API key",
    authTitle: "Authentication",
    authDescription:
      "All /api/v1/* endpoints require a paid API key in either X-API-Key or Authorization: Bearer. Write to info@letsrace.cz for pricing and access.",
    endpointsTitle: "Endpoints",
    baseUrlLabel: "Base URL",
    freeWidgetTitle: "Free website widget",
    freeWidgetDescription:
      "If you do not need raw JSON access, embed an always-updated list of upcoming races or an organiser badge on your club or race website for free.",
    openWidget: "Open widget builder",
    freeFeedTitle: "Free iCal feed & specs",
    freeFeedDescription:
      "Subscribe to upcoming races in Apple or Google Calendar, or inspect the machine-readable OpenAPI specification.",
  },
  sk: {
    crumb: "JSON API",
    title: `${SITE_NAME} JSON API`,
    description:
      "Štruktúrovaný dátový feed cyklistických pretekov, sérií, kategórií a propozícií naprieč strednou Európou (CZ, SK, AT, DE, PL, CH, IT).",
    badge: "Platené JSON API · v1",
    requestKey: "Požiadať o API kľúč",
    authTitle: "Autentifikácia",
    authDescription:
      "Všetky endpointy /api/v1/* vyžadujú platený API kľúč v hlavičke X-API-Key alebo Authorization: Bearer. O prístup si napíš na info@letsrace.cz.",
    endpointsTitle: "Endpointy",
    baseUrlLabel: "Základná URL",
    freeWidgetTitle: "Zadarmo: kalendár na web",
    freeWidgetDescription:
      "Ak nepotrebuješ surový JSON, môžeš na web klubu alebo pretekov zadarmo vložiť náš živý widget alebo odznak organizátora bez API kľúča.",
    openWidget: "Otvoriť konfigurátor widgetu",
    freeFeedTitle: "Zadarmo: iCal feed a špecifikácia",
    freeFeedDescription:
      "Odoberaj nadchádzajúce preteky v Apple alebo Google Kalendári, alebo si pozri strojovú OpenAPI špecifikáciu.",
  },
  pl: {
    crumb: "JSON API",
    title: `${SITE_NAME} JSON API`,
    description:
      "Ustrukturyzowany feed JSON wyścigów kolarskich, cyklów, kategorii i regulaminów w Europie Środkowej (CZ, SK, AT, DE, PL, CH, IT).",
    badge: "Płatne JSON API · v1",
    requestKey: "Poproś o klucz API",
    authTitle: "Uwierzytelnianie",
    authDescription:
      "Wszystkie endpointy /api/v1/* wymagają płatnego klucza API w nagłówku X-API-Key lub Authorization: Bearer. Napisz na info@letsrace.cz po dostęp.",
    endpointsTitle: "Endpointy",
    baseUrlLabel: "Bazowy URL",
    freeWidgetTitle: "Darmowy widżet na stronę",
    freeWidgetDescription:
      "Jeśli nie potrzebujesz surowego JSON-a, osadź na stronie klubu lub wyścigu nasz darmowy widżet kalendarza albo odznakę organizatora.",
    openWidget: "Otwórz konfigurator widżetu",
    freeFeedTitle: "Darmowy feed iCal i specyfikacja",
    freeFeedDescription:
      "Subskrybuj nadchodzące wyścigi w Kalendarzu Apple lub Google albo sprawdź specyfikację OpenAPI.",
  },
  de: {
    crumb: "JSON API",
    title: `${SITE_NAME} JSON API`,
    description:
      "Strukturierter JSON-Feed für Radrennen, Serien, Austragungsorte, Kategorien und Ausschreibungen in Mitteleuropa (CZ, SK, AT, DE, PL, CH, IT).",
    badge: "Kostenpflichtige JSON-API · v1",
    requestKey: "API-Schlüssel anfragen",
    authTitle: "Authentifizierung",
    authDescription:
      "Alle /api/v1/*-Endpunkte erfordern einen kostenpflichtigen API-Schlüssel über X-API-Key oder Authorization: Bearer. Schreib an info@letsrace.cz für Zugang.",
    endpointsTitle: "Endpunkte",
    baseUrlLabel: "Basis-URL",
    freeWidgetTitle: "Kostenloses Website-Widget",
    freeWidgetDescription:
      "Wenn du keinen rohen JSON-Zugriff brauchst, binde kostenlos unser aktuelles Kalender-Widget oder ein Veranstalter-Badge ein.",
    openWidget: "Widget-Konfigurator öffnen",
    freeFeedTitle: "Kostenloser iCal-Feed & Spezifikation",
    freeFeedDescription:
      "Abonniere kommende Rennen im Apple- oder Google-Kalender oder sieh dir die OpenAPI-Spezifikation an.",
  },
};

const ENDPOINTS = [
  {
    method: "GET",
    path: "/api/v1/events",
    summary: {
      cs: "Seznam nadcházejících i historických závodů s kompletním filtrováním.",
      en: "List upcoming and historical races with full filtering.",
    },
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
    summary: {
      cs: "Kompletní detail jednoho závodu včetně místa, kategorií, startovného a odkazů.",
      en: "Full structured detail for a single race including venue, categories, fees and links.",
    },
    params: [],
  },
  {
    method: "GET",
    path: "/api/v1/series",
    summary: {
      cs: "Seznam cyklistických seriálů a pohárů ve střední Evropě.",
      en: "List cycling race series and cups across Central Europe.",
    },
    params: [],
  },
  {
    method: "GET",
    path: "/api/v1/series/{slug}",
    summary: {
      cs: "Detail seriálu včetně všech napojených závodů.",
      en: "Series overview and all linked rounds.",
    },
    params: [],
  },
] as const;

export function generateStaticParams() {
  return locales.map((locale) => ({ locale }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = asLocale((await params).locale);
  const copy = COPY[locale];
  const url = absoluteUrl(`/${locale}/docs/api`);

  return {
    title: brandedTitle(copy.title),
    description: copy.description,
    alternates: {
      canonical: url,
      languages: localeAlternates("docs/api"),
    },
    ...socialCard({
      title: copy.title,
      ogTitle: `${copy.title} · ${SITE_NAME}`,
      description: copy.description,
      url,
      localeKey: locale,
      imagePath: localeOgImagePath(locale),
      imageAlt: copy.title,
    }),
  };
}

export default async function LocalizedApiDocsPage({ params }: Props) {
  const { locale: raw } = await params;
  if (!locales.includes(raw as Locale)) notFound();
  const locale = raw as Locale;
  if (locale === "en") return <ApiReference />;

  const copy = COPY[locale];
  const base = agentSiteUrl();
  const isCs = locale === "cs" || locale === "sk";

  const curlExample = `curl -H "X-API-Key: YOUR_API_KEY" \\
  "${base}/api/v1/events?country=CZ&disciplines=mtb"

# Or using Bearer authentication:
curl -H "Authorization: Bearer YOUR_API_KEY" \\
  "${base}/api/v1/series"`;

  return (
    <article className="min-h-full bg-background">
      <BrowseHeader locale={locale} crumbs={[{ label: copy.crumb }]} maxWidthClass="max-w-4xl" />
      <div className="mx-auto flex max-w-4xl flex-col gap-6 px-4 pt-4 pb-12 sm:px-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <Badge variant="secondary" className="mb-3 gap-1.5">
              <KeyRound className="size-3" aria-hidden />
              {copy.badge}
            </Badge>
            <BrowseIntro title={copy.title} description={copy.description} />
          </div>
          <Button asChild className="shrink-0">
            <a href="mailto:info@letsrace.cz?subject=Let's%20Race%20API%20key">
              <Mail className="size-4" aria-hidden />
              {copy.requestKey}
            </a>
          </Button>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Terminal className="size-4 text-brand" aria-hidden />
              {copy.authTitle}
            </CardTitle>
            <CardDescription>{copy.authDescription}</CardDescription>
          </CardHeader>
          <CardContent>
            <pre className="overflow-x-auto rounded-lg border bg-stone-950 p-4 font-mono text-xs leading-relaxed text-stone-100">
              <code>{curlExample}</code>
            </pre>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="text-base">{copy.endpointsTitle}</CardTitle>
              <Link href="/en/docs/api" hrefLang="en" className="text-sm font-medium underline underline-offset-4">API reference (English)</Link>
            </div>
            <CardDescription>
              {copy.baseUrlLabel}:{" "}
              <a
                href={base}
                className="font-mono text-xs text-foreground underline underline-offset-2"
              >
                {base}
              </a>
            </CardDescription>
          </CardHeader>
          <CardContent className="divide-y">
            {ENDPOINTS.map((ep) => (
              <div key={ep.path} className="py-4 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge
                    variant="outline"
                    className="font-mono text-[11px] font-semibold text-brand"
                  >
                    {ep.method}
                  </Badge>
                  <code className="font-mono text-sm font-semibold text-foreground">{ep.path}</code>
                </div>
                <p className="mt-1.5 text-sm text-muted-foreground">
                  {isCs ? ep.summary.cs : ep.summary.en}
                </p>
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
                {copy.freeWidgetTitle}
              </CardTitle>
              <CardDescription>{copy.freeWidgetDescription}</CardDescription>
            </CardHeader>
            <CardContent>
              <Button asChild variant="outline" size="sm">
                <Link href={localePath(locale, "widget")}>{copy.openWidget}</Link>
              </Button>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Calendar className="size-4 text-brand" aria-hidden />
                {copy.freeFeedTitle}
              </CardTitle>
              <CardDescription>{copy.freeFeedDescription}</CardDescription>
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
      </div>
    </article>
  );
}
