import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ApiReference } from "@/components/docs/api-reference";
import { asLocale, locales, type Locale } from "@/lib/i18n/messages";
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

const META: Record<Locale, { title: string; description: string }> = {
  cs: {
    title: `${SITE_NAME} JSON API`,
    description:
      "Strukturovaný datový feed cyklistických závodů, sérií, kategorií, startovného a propozic napříč střední Evropou (CZ, SK, AT, DE, PL, CH, IT).",
  },
  en: {
    title: `${SITE_NAME} JSON API`,
    description:
      "Structured read-only JSON feed of cycling races, series, venues, categories and regulations across Central Europe (CZ, SK, AT, DE, PL, CH, IT).",
  },
  sk: {
    title: `${SITE_NAME} JSON API`,
    description:
      "Štruktúrovaný dátový feed cyklistických pretekov, sérií, kategórií a propozícií naprieč strednou Európou (CZ, SK, AT, DE, PL, CH, IT).",
  },
  pl: {
    title: `${SITE_NAME} JSON API`,
    description:
      "Ustrukturyzowany feed JSON wyścigów kolarskich, cyklów, kategorii i regulaminów w Europie Środkowej (CZ, SK, AT, DE, PL, CH, IT).",
  },
  de: {
    title: `${SITE_NAME} JSON API`,
    description:
      "Strukturierter JSON-Datenfeed für Radrennen, Rennserien, Kategorien und Ausschreibungen in Mitteleuropa (CZ, SK, AT, DE, PL, CH, IT).",
  },
};

export function generateStaticParams() {
  return locales.map((locale) => ({ locale }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = asLocale((await params).locale);
  const copy = META[locale];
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
  return <ApiReference locale={raw} />;
}
