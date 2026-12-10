import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BrowseHeader, BrowseIntro } from "@/components/browse/browse-ui";
import { WidgetBuilder } from "@/components/widget/widget-builder";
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
import { widgetCopy } from "@/lib/widget";

export const revalidate = 604800;

type Props = { params: Promise<{ locale: string }> };

export function generateStaticParams() {
  return locales.map((locale) => ({ locale }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = asLocale((await params).locale);
  const copy = widgetCopy(locale);
  const url = absoluteUrl(localePath(locale, "widget"));

  return {
    title: brandedTitle(copy.metaTitle),
    description: copy.metaDescription,
    alternates: {
      canonical: url,
      languages: localeAlternates("widget"),
    },
    ...socialCard({
      title: copy.metaTitle,
      ogTitle: `${copy.metaTitle} · ${SITE_NAME}`,
      description: copy.metaDescription,
      url,
      localeKey: locale,
      imagePath: localeOgImagePath(locale),
      imageAlt: copy.metaTitle,
    }),
  };
}

export default async function WidgetPage({ params }: Props) {
  const { locale: raw } = await params;
  if (!locales.includes(raw as Locale)) notFound();
  const locale = raw as Locale;
  const copy = widgetCopy(locale);

  return (
    <article className="min-h-full bg-background">
      <BrowseHeader locale={locale} crumbBandClassName="bg-surface" crumbs={[{ label: copy.crumb }]} maxWidthClass="max-w-5xl" />
      <div className="bg-surface">
        <div className="mx-auto max-w-5xl px-4 pb-8 pt-4 sm:px-6">
          <BrowseIntro title={copy.pageTitle} description={copy.pageDescription} />
        </div>
      </div>
      <div className="mx-auto max-w-5xl px-4 pb-12 pt-2 sm:px-6">
        <WidgetBuilder locale={locale} />
      </div>
    </article>
  );
}
