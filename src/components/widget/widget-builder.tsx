"use client";

import { useState } from "react";
import { Award, Check, Code2, Copy } from "lucide-react";
import { toast } from "sonner";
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
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { countryDisplayName, PUBLIC_COUNTRY_CODES, sortCountryCodes } from "@/lib/geo/europe";
import { locales, type Locale } from "@/lib/i18n/messages";
import { disciplineLabel } from "@/lib/i18n/taxonomy";
import { cn } from "@/lib/utils";
import {
  buildEmbedQuery,
  buildEmbedSnippet,
  buildOrganizerBadgeHtml,
  normalizeOrganizerBadgeUrl,
  WIDGET_COPY,
  WIDGET_DISCIPLINES,
  widgetCopy,
  widgetHubUrl,
  widgetIframeHeight,
  type BadgeStyle,
  type EmbedQueryOptions,
  type WidgetDiscipline,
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

  // Calendar widget state
  const [lang, setLang] = useState<Locale>(locale);
  const [country, setCountry] = useState<string>("all");
  const [discipline, setDiscipline] = useState<string>("all");
  const [kids, setKids] = useState(false);
  const [limit, setLimit] = useState<number>(8);
  const [theme, setTheme] = useState<WidgetTheme>("light");

  // Organiser badge state
  const [badgeUrlInput, setBadgeUrlInput] = useState("");

  // Shared copy feedback
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const countryOptions = sortCountryCodes([...PUBLIC_COUNTRY_CODES], locale);

  const embedOptions: EmbedQueryOptions = {
    lang,
    country: country === "all" ? undefined : country,
    discipline: discipline === "all" ? undefined : (discipline as WidgetDiscipline),
    kids,
    limit,
    theme,
  };

  const embedQuery = buildEmbedQuery(embedOptions);
  const embedPreviewSrc = `/embed/races?${embedQuery}`;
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
      </TabsList>

      <TabsContent value="calendar" className="flex flex-col gap-6">
        <Card>
          <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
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
              <Label htmlFor="widget-country">{copy.countryLabel}</Label>
              <Select value={country} onValueChange={setCountry}>
                <SelectTrigger id="widget-country" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{copy.allCountries}</SelectItem>
                  {countryOptions.map((code) => (
                    <SelectItem key={code} value={code}>
                      {countryDisplayName(code, locale)} ({code})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor="widget-discipline">{copy.disciplineLabel}</Label>
              <Select value={discipline} onValueChange={setDiscipline}>
                <SelectTrigger id="widget-discipline" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{copy.allDisciplines}</SelectItem>
                  {WIDGET_DISCIPLINES.map((item) => (
                    <SelectItem key={item} value={item}>
                      {disciplineLabel(item, locale)}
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

            <div className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2 sm:self-end sm:h-9">
              <Label htmlFor="widget-kids" className="cursor-pointer font-normal">
                {copy.kidsOnlyLabel}
              </Label>
              <Switch id="widget-kids" checked={kids} onCheckedChange={setKids} />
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
