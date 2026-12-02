"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Award, Check, Code2, Copy, KeyRound, Mail, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { MapFilterBar } from "@/components/explore/map-filter-bar";
import { ActiveFilterChips } from "@/components/shell/active-filters";
import { useSeriesList } from "@/components/shell/use-series-list";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { countryChange, toggleIn } from "@/lib/explore-filters";
import { locales, messagesFor, type Locale } from "@/lib/i18n/messages";
import type { Discipline } from "@/lib/taxonomy";
import { cn } from "@/lib/utils";
import {
  buildEmbedQuery,
  buildEmbedSnippet,
  buildOrganizerBadgeHtml,
  normalizeOrganizerBadgeUrl,
  WIDGET_COPY,
  widgetCopy,
  widgetHubUrl,
  widgetIframeHeight,
  type BadgeStyle,
  type EmbedQueryOptions,
  type WidgetTheme,
} from "@/lib/widget";

const LANGUAGE_LABELS: Record<Locale, string> = {
  cs: "Čeština (CS)",
  en: "English (EN)",
  sk: "Slovenčina (SK)",
  pl: "Polski (PL)",
  de: "Deutsch (DE)",
};

const COUNT_OPTIONS = [5, 8, 12, 15] as const;

export function WidgetBuilder({ locale }: { locale: Locale }) {
  const copy = widgetCopy(locale);
  const messages = messagesFor(locale);
  const seriesList = useSeriesList();

  // Calendar widget filters & display state
  const [lang, setLang] = useState<Locale>(locale);
  const [countries, setCountries] = useState<string[]>([]);
  const [disciplines, setDisciplines] = useState<Discipline[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [levels, setLevels] = useState<string[]>([]);
  const [series, setSeries] = useState("");
  const [q, setQ] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  const [limit, setLimit] = useState<number>(8);
  const [theme, setTheme] = useState<WidgetTheme>("light");

  // Organiser badge state
  const [badgeUrlInput, setBadgeUrlInput] = useState("");

  // Shared copy feedback
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    const trimmed = q.trim();
    const timer = window.setTimeout(() => setDebouncedQ(trimmed), trimmed ? 250 : 0);
    return () => window.clearTimeout(timer);
  }, [q]);

  const hasActiveFilters =
    countries.length > 0 ||
    disciplines.length > 0 ||
    categories.length > 0 ||
    levels.length > 0 ||
    Boolean(series) ||
    q.trim().length > 0;

  function resetFilters() {
    setCountries([]);
    setDisciplines([]);
    setCategories([]);
    setLevels([]);
    setSeries("");
    setQ("");
    setDebouncedQ("");
  }

  const embedOptions: EmbedQueryOptions = {
    lang,
    countries,
    disciplines,
    categories,
    levels,
    series: series || undefined,
    q: q.trim() ? q.trim().slice(0, 80) : undefined,
    limit,
    theme,
  };

  const previewOptions: EmbedQueryOptions = {
    ...embedOptions,
    q: debouncedQ ? debouncedQ.slice(0, 80) : undefined,
  };

  const embedPreviewSrc = `/embed/races?${buildEmbedQuery(previewOptions)}`;
  const embedSnippet = buildEmbedSnippet(embedOptions);
  const attributionCopy = WIDGET_COPY[lang];
  const hubUrl = widgetHubUrl(embedOptions);
  const iframeHeight = widgetIframeHeight(limit);

  const normalizedBadge = normalizeOrganizerBadgeUrl(badgeUrlInput, locale);
  const darkBadgeHtml = buildOrganizerBadgeHtml("dark", normalizedBadge.url, locale);
  const lightBadgeHtml = buildOrganizerBadgeHtml("light", normalizedBadge.url, locale);

  async function handleCopy(text: string, id: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      toast.success(copy.copied);
      window.setTimeout(() => {
        setCopiedId((current) => (current === id ? null : current));
      }, 2000);
    } catch {
      toast.error(copy.copyCode);
    }
  }

  return (
    <Tabs defaultValue="calendar" className="mt-6 gap-6">
      <TabsList className="w-full sm:w-auto">
        <TabsTrigger value="calendar" className="gap-1.5 px-3">
          <Code2 className="size-4" aria-hidden />
          {copy.tabCalendar}
        </TabsTrigger>
        <TabsTrigger value="badge" className="gap-1.5 px-3">
          <Award className="size-4" aria-hidden />
          {copy.tabBadge}
        </TabsTrigger>
        <TabsTrigger value="api" className="gap-1.5 px-3">
          <KeyRound className="size-4" aria-hidden />
          JSON API
        </TabsTrigger>
      </TabsList>

      <TabsContent value="calendar" className="flex flex-col gap-6">
        <Card>
          <CardContent className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <MapFilterBar
                messages={messages}
                locale={locale}
                dateFrom=""
                dateTo=""
                categories={categories}
                disciplines={disciplines}
                levels={levels}
                series={series}
                country={countries}
                seriesList={seriesList}
                hideDate
                wide
                q={q}
                onPreset={() => {}}
                onCategory={(v) => setCategories((prev) => toggleIn(prev, v))}
                onDiscipline={(v) => setDisciplines((prev) => toggleIn(prev, v) as Discipline[])}
                onLevel={(v) => setLevels((prev) => toggleIn(prev, v))}
                onClearDisciplines={() => setDisciplines([])}
                onClearLevels={() => setLevels([])}
                onClearCategories={() => setCategories([])}
                onRiderFilter={(cats, discs) => {
                  setCategories(cats);
                  setDisciplines(discs as Discipline[]);
                }}
                onSeries={(slug) => setSeries((prev) => (prev === slug ? "" : slug))}
                onCountry={(code) => {
                  const next = toggleIn(countries, code);
                  const { country, dropSeries } = countryChange({ series }, next, seriesList);
                  setCountries(country);
                  if (dropSeries) setSeries("");
                }}
                onClearCountries={() => setCountries([])}
                onQ={setQ}
                onSearchSubmit={() => setDebouncedQ(q.trim())}
              />

              {hasActiveFilters ? (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <ActiveFilterChips
                    locale={locale}
                    filters={{
                      disciplines,
                      categories,
                      levels,
                      country: countries,
                      series,
                      q,
                      radius: null,
                    }}
                    seriesList={seriesList}
                    onOpenFilters={() => {}}
                    className="flex-1 px-0 py-0"
                    onClearDisciplines={() => setDisciplines([])}
                    onClearCategories={() => setCategories([])}
                    onClearLevels={() => setLevels([])}
                    onClearCountries={() => setCountries([])}
                    onClearSeries={() => setSeries("")}
                    onClearRadius={() => {}}
                    onClearQ={() => {
                      setQ("");
                      setDebouncedQ("");
                    }}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={resetFilters}
                    className="shrink-0 gap-1.5 text-muted-foreground"
                  >
                    <RotateCcw className="size-3.5" aria-hidden />
                    {messages.clearFilters}
                  </Button>
                </div>
              ) : null}
            </div>

            <div className="grid gap-4 border-t pt-4 sm:grid-cols-3">
              <div className="flex flex-col gap-2">
                <Label htmlFor="widget-lang">{copy.languageLabel}</Label>
                <Select value={lang} onValueChange={(v) => setLang(v as Locale)}>
                  <SelectTrigger id="widget-lang" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {locales.map((code) => (
                      <SelectItem key={code} value={code}>
                        {LANGUAGE_LABELS[code]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="flex flex-col gap-2">
                <Label htmlFor="widget-limit">{copy.countLabel}</Label>
                <Select value={String(limit)} onValueChange={(v) => setLimit(Number(v))}>
                  <SelectTrigger id="widget-limit" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {COUNT_OPTIONS.map((count) => (
                      <SelectItem key={count} value={String(count)}>
                        {count}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="flex flex-col gap-2">
                <Label htmlFor="widget-theme">{copy.themeLabel}</Label>
                <Select value={theme} onValueChange={(v) => setTheme(v as WidgetTheme)}>
                  <SelectTrigger id="widget-theme" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="light">{copy.themeLight}</SelectItem>
                    <SelectItem value="dark">{copy.themeDark}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </CardContent>
        </Card>

        <section className="flex flex-col gap-3">
          <h2 className="text-sm font-semibold text-foreground">{copy.previewLabel}</h2>
          <div className="rounded-2xl border bg-muted/30 p-3 sm:p-4">
            <iframe
              key={embedPreviewSrc}
              src={embedPreviewSrc}
              title={attributionCopy.embedHeading}
              width="100%"
              height={iframeHeight}
              className={cn(
                "block w-full rounded-xl border",
                theme === "dark" ? "border-stone-800 bg-stone-950" : "border-stone-200 bg-white",
              )}
            />
            <p className="mt-1.5 text-xs text-muted-foreground">
              {attributionCopy.attributionPrefix}:{" "}
              <a
                href={hubUrl}
                target="_blank"
                rel="noopener"
                className="text-brand underline underline-offset-2"
              >
                Let&apos;s Race
              </a>
            </p>
          </div>
        </section>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-3">
            <div>
              <CardTitle className="text-base">{copy.codeLabel}</CardTitle>
              <CardDescription className="mt-1">{copy.copyHint}</CardDescription>
            </div>
            <Button
              type="button"
              size="sm"
              onClick={() => void handleCopy(embedSnippet, "calendar")}
              className="shrink-0"
            >
              {copiedId === "calendar" ? <Check className="size-4" /> : <Copy className="size-4" />}
              {copiedId === "calendar" ? copy.copied : copy.copyCode}
            </Button>
          </CardHeader>
          <CardContent>
            <pre className="overflow-x-auto rounded-lg border bg-muted/50 p-3 font-mono text-xs leading-relaxed text-foreground">
              <code>{embedSnippet}</code>
            </pre>
          </CardContent>
        </Card>
      </TabsContent>

      <TabsContent value="badge" className="flex flex-col gap-6">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{copy.tabBadge}</CardTitle>
            <CardDescription>{copy.badgeIntro}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            <Label htmlFor="organizer-race-url">{copy.badgeUrlLabel}</Label>
            <Input
              id="organizer-race-url"
              type="url"
              value={badgeUrlInput}
              onChange={(e) => setBadgeUrlInput(e.target.value)}
              placeholder={copy.badgeUrlPlaceholder}
              aria-invalid={!normalizedBadge.valid}
            />
            {!normalizedBadge.valid ? (
              <p className="text-xs text-destructive">{copy.badgeUrlError}</p>
            ) : (
              <p className="text-xs text-muted-foreground">{copy.badgeUrlHint}</p>
            )}
          </CardContent>
        </Card>

        <div className="grid gap-4 md:grid-cols-2">
          <BadgeOptionCard
            style="dark"
            title={copy.badgeDarkTitle}
            href={normalizedBadge.url}
            prefix={copy.badgePrefix}
            html={darkBadgeHtml}
            copied={copiedId === "badge-dark"}
            copyLabel={copy.copyCode}
            copiedLabel={copy.copied}
            onCopy={() => void handleCopy(darkBadgeHtml, "badge-dark")}
          />
          <BadgeOptionCard
            style="light"
            title={copy.badgeLightTitle}
            href={normalizedBadge.url}
            prefix={copy.badgePrefix}
            html={lightBadgeHtml}
            copied={copiedId === "badge-light"}
            copyLabel={copy.copyCode}
            copiedLabel={copy.copied}
            onCopy={() => void handleCopy(lightBadgeHtml, "badge-light")}
          />
        </div>
      </TabsContent>

      <TabsContent value="api" className="flex flex-col gap-6">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              {locale === "cs"
                ? "Placené JSON API (/api/v1/*)"
                : locale === "sk"
                  ? "Platené JSON API (/api/v1/*)"
                  : locale === "de"
                    ? "Kostenpflichtige JSON-API (/api/v1/*)"
                    : locale === "pl"
                      ? "Płatne JSON API (/api/v1/*)"
                      : "Paid JSON API (/api/v1/*)"}
            </CardTitle>
            <CardDescription>
              {locale === "cs"
                ? "Potřebujete strukturovaná data o závodech, sériích, kategoriích a propozicích pro vlastní portál nebo aplikaci? Přístup k /api/v1/* poskytujeme na placený API klíč."
                : locale === "sk"
                  ? "Potrebujete štruktúrované dáta o pretekoch, sériách a kategóriách pre vlastný portál alebo aplikáciu? Prístup k /api/v1/* poskytujeme na platený API kľúč."
                  : locale === "de"
                    ? "Benötigst du strukturierte Daten zu Rennen, Serien und Kategorien für dein eigenes Portal oder deine App? Der Zugriff auf /api/v1/* erfolgt über einen kostenpflichtigen API-Schlüssel."
                    : locale === "pl"
                      ? "Potrzebujesz ustrukturyzowanych danych o wyścigach, cyklach i kategoriach do własnego portalu lub aplikacji? Dostęp do /api/v1/* wymaga płatnego klucza API."
                      : "Need structured race, series, category and regulation data for your own portal or app? Access to /api/v1/* is available via a paid API key."}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <pre className="overflow-x-auto rounded-lg border bg-stone-950 p-4 font-mono text-xs leading-relaxed text-stone-100">
              <code>{`curl -H "X-API-Key: YOUR_API_KEY" \\\n  "https://letsrace.cz/api/v1/events?country=CZ&disciplines=mtb"`}</code>
            </pre>
            <div className="flex flex-wrap gap-2">
              <Button asChild size="sm">
                <a href="mailto:info@letsrace.cz?subject=Let's%20Race%20API%20key">
                  <Mail className="size-4" aria-hidden />
                  {locale === "cs"
                    ? "Požádat o API klíč (info@letsrace.cz)"
                    : locale === "sk"
                      ? "Požiadať o API kľúč (info@letsrace.cz)"
                      : locale === "de"
                        ? "API-Schlüssel anfragen (info@letsrace.cz)"
                        : locale === "pl"
                          ? "Poproś o klucz API (info@letsrace.cz)"
                          : "Request API key (info@letsrace.cz)"}
                </a>
              </Button>
              <Button asChild size="sm" variant="outline">
                <Link href="/docs/api">
                  {locale === "cs"
                    ? "Dokumentace API (/docs/api)"
                    : locale === "sk"
                      ? "Dokumentácia API (/docs/api)"
                      : locale === "de"
                        ? "API-Dokumentation (/docs/api)"
                        : locale === "pl"
                          ? "Dokumentacja API (/docs/api)"
                          : "API documentation (/docs/api)"}
                </Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      </TabsContent>
    </Tabs>
  );
}

function BadgeOptionCard({
  style,
  title,
  href,
  prefix,
  html,
  copied,
  copyLabel,
  copiedLabel,
  onCopy,
}: {
  style: BadgeStyle;
  title: string;
  href: string;
  prefix: string;
  html: string;
  copied: boolean;
  copyLabel: string;
  copiedLabel: string;
  onCopy: () => void;
}) {
  const isDark = style === "dark";
  return (
    <Card className="justify-between">
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle className="text-base">{title}</CardTitle>
        <Button type="button" size="sm" variant="outline" onClick={onCopy} className="shrink-0">
          {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
          {copied ? copiedLabel : copyLabel}
        </Button>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="flex min-h-20 items-center justify-center rounded-lg border bg-stone-50 p-4">
          <a
            href={href}
            target="_blank"
            rel="noopener"
            className={cn(
              "inline-flex items-center gap-2 text-[13px] leading-none font-semibold no-underline transition-opacity hover:opacity-90",
              isDark
                ? "rounded-full border border-stone-800 bg-stone-900 px-3.5 py-2 text-stone-50"
                : "rounded-[10px] border border-stone-300 bg-white px-3.5 py-2 text-stone-900",
            )}
          >
            <span aria-hidden className="size-2 shrink-0 rounded-full bg-[#c81d25]" />
            <span>
              {prefix}{" "}
              <strong className={cn("font-bold", isDark ? "text-white" : "text-[#c81d25]")}>
                Let&apos;s Race
              </strong>
            </span>
          </a>
        </div>
        <pre className="overflow-x-auto rounded-lg border bg-muted/50 p-3 font-mono text-[11px] leading-relaxed text-foreground">
          <code>{html}</code>
        </pre>
      </CardContent>
    </Card>
  );
}
