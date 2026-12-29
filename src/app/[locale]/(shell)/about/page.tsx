import type { Metadata } from "next";
import { unstable_cache } from "next/cache";
import Link from "next/link";
import { notFound } from "next/navigation";
import { DOC_WIDTH } from "@/components/account/panel";
import { LegalLinks } from "@/components/legal/legal-doc";
import { PUBLIC_CATALOGUE_TAG } from "@/lib/catalogue-cache";
import { asLocale, locales, type Locale } from "@/lib/i18n/messages";
import { localePath } from "@/lib/localized-paths";
import { RELEASE_NOTES, releaseNoteHeadings, releaseNoteItems, type ReleaseNote } from "@/lib/release-notes";
import { absoluteUrl, getSiteUrl, localeAlternates, localeOgImagePath, SITE_AUTHOR, SITE_NAME, SITE_PROFILES, socialCard } from "@/lib/seo";
import { createServerSupabase } from "@/lib/supabase/server";
import { widgetCopy } from "@/lib/widget";

const CONTACT = "info@letsrace.cz";
const UPDATED = RELEASE_NOTES[0]!.date;
const SEASON_FALLBACK = { sites: 276, races2027: 3514, races2026: 4854, asOf: UPDATED } as const;

const getLiveSeasonStats = unstable_cache(
  async () => {
    try {
      const sb = createServerSupabase();
      const [r2027, r2026, urls] = await Promise.all([
        sb
          .from("events")
          .select("id", { count: "exact", head: true })
          .eq("visibility", "public")
          .is("merged_into_id", null)
          .gte("start_date", "2027-01-01")
          .lte("start_date", "2027-12-31"),
        sb
          .from("events")
          .select("id", { count: "exact", head: true })
          .eq("visibility", "public")
          .is("merged_into_id", null)
          .gte("start_date", "2026-01-01")
          .lte("start_date", "2026-12-31"),
        sb.from("watched_urls").select("url").not("last_fetched_at", "is", null).limit(5000),
      ]);
      const hosts = new Set<string>();
      for (const row of urls.data ?? []) {
        try {
          hosts.add(new URL(row.url).hostname.replace(/^www\./, ""));
        } catch {
          // ignore malformed url
        }
      }
      return {
        sites: hosts.size || SEASON_FALLBACK.sites,
        races2027: r2027.count ?? SEASON_FALLBACK.races2027,
        races2026: r2026.count ?? SEASON_FALLBACK.races2026,
        asOf: new Date().toISOString().slice(0, 10),
      };
    } catch {
      return SEASON_FALLBACK;
    }
  },
  ["about-season-stats-v1"],
  { revalidate: 60 * 60 * 6, tags: [PUBLIC_CATALOGUE_TAG] },
);

type Doc = {
  title: string;
  intro: string;
  updated: string;
  season: string;
  sites: string;
  races: string;
  nextRaces: string;
  browse: string;
  sections: { h: string; p: string[] }[];
  api: { h: string; pPrefix: string; pMiddle: string; pSuffix: string; widgetLabel: string; andWord: string; icalLabel: string; cta: string };
};

/**
 * Who makes the site and where its races come from. A search engine — and a
 * parent deciding whether to drive two hours on the strength of a listing —
 * wants to know both, and the site said neither anywhere.
 */
const DOCS: Record<Locale, Doc> = {
  cs: {
    title: "O projektu",
    intro: "Cyklistické závody z různých zdrojů na jedné mapě. Vzniklo to z docela obyčejné otázky: kam pojedeme o víkendu závodit?",
    updated: "Poslední změna",
    season: "Sezóna 2027 · aktualizováno {date}",
    sites: "sledovaných webů",
    races: "závodů na sezónu 2027",
    nextRaces: "V archivu sezóny 2026 máme {n} závodů. Kalendáře na rok 2027 průběžně doplňujeme každý den.",
    browse: "Prohlédnout mapu závodů",
    sections: [
      {
        h: "Proč to vzniklo",
        p: [
          `Jmenuju se ${SITE_AUTHOR.name} a ${SITE_NAME} jsem postavil pro sebe a svou rodinu. Chtěl jsem rychle zjistit, kam můžeme vyrazit s dětmi o víkendu nebo na výletě. Při hledání na různých webech nám navíc utíkaly závody hned za hranicemi.`,
        ],
      },
      {
        h: "Jak to funguje",
        p: [
          "Sledujeme kalendáře svazů i weby pořadatelů a seriálů. Z nalezených závodů skládáme přehled termínů, míst, disciplín, kategorií a odkazů na přihlášky. Na mapě a v kalendáři si pak můžeš vybrat bez přeskakování mezi zdroji.",
        ],
      },
      {
        h: "Odkud jsou údaje",
        p: [
          "U závodu najdeš odkaz na pořadatele, propozice nebo kalendář svazu a údaj o tom, kdy jsme ho naposledy našli. Zdroje průběžně kontrolujeme; rozhodující informace si před startem vždy ověř u pořadatele.",
        ],
      },
      {
        h: "Když něco nesedí",
        p: [
          `Našel jsi chybu nebo tu některý závod chybí? Napiš mi na ${CONTACT}. Odkaz na původní zdroj mi pomůže údaj rychle ověřit.`,
        ],
      },
    ],
    api: {
      h: "Data a API",
      pPrefix: "Strukturované JSON API nabízíme jako placenou službu s API klíčem na vyžádání na ",
      pMiddle: ". ",
      pSuffix: " zůstávají pro oddíly a jezdce zdarma.",
      widgetLabel: "Kalendář na web (widget)",
      andWord: " a ",
      icalLabel: "iCal kanál",
      cta: "Dokumentace API",
    },
  },
  en: {
    title: "About",
    intro: `${SITE_NAME} puts the bike races of Central Europe in one place, on a map and in a calendar.`,
    updated: "Last updated",
    season: "2027 season · updated {date}",
    sites: "websites watched",
    races: "races for the 2027 season",
    nextRaces: "The 2026 archive holds {n} races. New 2027 calendars are added every day.",
    browse: "Explore the race map",
    sections: [
      {
        h: "Why it exists",
        p: [
          `I'm ${SITE_AUTHOR.name}. I built ${SITE_NAME} to find races for weekends and trips with my family, including those just across the border that we would otherwise miss.`,
        ],
      },
      {
        h: "How it works",
        p: [
          "The site reads thousands of pages from federations, organisers and race series. It takes what matters from each race: the date, the place, the discipline, the categories and the entry link. Then it puts all of it on one map and in one calendar, across countries.",
        ],
      },
      {
        h: "Where the information comes from",
        p: [
          "Every race links to its source: the organiser's site, the regulations or a federation calendar. The catalogue is refreshed every day, and each race shows when we last found it at its source.",
        ],
      },
      {
        h: "When something is wrong",
        p: [
          `We take our information from organisers and sometimes get it wrong. Always check the date and conditions in the regulations before you go. Tell us about a mistake, or a race that is missing, at ${CONTACT}.`,
        ],
      },
    ],
    api: {
      h: "Data & API",
      pPrefix: "Our structured JSON API is available as a paid service with an API key upon request at ",
      pMiddle: ". The ",
      pSuffix: " remain free to use.",
      widgetLabel: "website widget",
      andWord: " and ",
      icalLabel: "iCal feed",
      cta: "API documentation",
    },
  },
  pl: {
    title: "O projekcie",
    intro: `${SITE_NAME} zbiera wyścigi rowerowe z Europy Środkowej w jednym miejscu, na mapie i w kalendarzu.`,
    updated: "Ostatnia zmiana",
    season: "Sezon 2027 · aktualizacja {date}",
    sites: "śledzonych serwisów",
    races: "wyścigów na sezon 2027",
    nextRaces: "W archiwum sezonu 2026 jest {n} wyścigów. Kalendarze na 2027 rok uzupełniamy codziennie.",
    browse: "Zobacz mapę wyścigów",
    sections: [
      {
        h: "Skąd ten pomysł",
        p: [
          `Nazywam się ${SITE_AUTHOR.name}. Stworzyłem ${SITE_NAME}, żeby łatwiej znajdować wyścigi na weekendy i wyjazdy z rodziną, także te tuż za granicą, o których wcześniej nie wiedzieliśmy.`,
        ],
      },
      {
        h: "Jak to działa",
        p: [
          "Strona przegląda tysiące stron związków, organizatorów i cykli. Z każdego wyścigu wyciąga to, co ważne: termin, miejsce, dyscyplinę, kategorie i link do zapisów. Wszystko trafia na jedną mapę i do jednego kalendarza, ponad granicami.",
        ],
      },
      {
        h: "Skąd są dane",
        p: [
          "Każdy wyścig ma link do źródła: strony organizatora, regulaminu lub kalendarza związku. Katalog odświeżamy codziennie, a przy wyścigu widać, kiedy ostatnio znaleźliśmy go w źródle.",
        ],
      },
      {
        h: "Gdy coś się nie zgadza",
        p: [
          `Dane bierzemy od organizatorów i czasem się mylimy. Przed startem zawsze sprawdź termin i warunki w regulaminie. Błąd albo brakujący wyścig zgłoś na ${CONTACT}.`,
        ],
      },
    ],
    api: {
      h: "Dane i API",
      pPrefix: "Ustrukturyzowane JSON API jest dostępne jako płatna usługa z kluczem API na zapytanie pod adresem ",
      pMiddle: ". ",
      pSuffix: " pozostają darmowe.",
      widgetLabel: "Widżet na stronę",
      andWord: " oraz ",
      icalLabel: "kanał iCal",
      cta: "Dokumentacja API",
    },
  },
  sk: {
    title: "O projekte",
    intro: `${SITE_NAME} dáva cyklistické preteky zo strednej Európy na jedno miesto, na mapu a do kalendára.`,
    updated: "Posledná zmena",
    season: "Sezóna 2027 · aktualizované {date}",
    sites: "sledovaných webov",
    races: "pretekov na sezónu 2027",
    nextRaces: "V archíve sezóny 2026 máme {n} pretekov. Kalendáre na rok 2027 dopĺňame každý deň.",
    browse: "Pozrieť mapu pretekov",
    sections: [
      {
        h: "Prečo to vzniklo",
        p: [
          `Volám sa ${SITE_AUTHOR.name}. ${SITE_NAME} som vytvoril, aby som ľahšie našiel preteky na víkendy a výlety s rodinou, aj tie kúsok za hranicami, o ktorých sme predtým nevedeli.`,
        ],
      },
      {
        h: "Ako to funguje",
        p: [
          "Web prechádza tisíce stránok zväzov, organizátorov a seriálov. Pri každých pretekoch vytiahne to podstatné: termín, miesto, disciplínu, kategórie a odkaz na prihlášky. Všetko je potom na jednej mape a v jednom kalendári, naprieč krajinami.",
        ],
      },
      {
        h: "Odkiaľ sú údaje",
        p: [
          "Každé preteky odkazujú na svoj zdroj: web organizátora, propozície alebo kalendár zväzu. Katalóg sa obnovuje každý deň a pri pretekoch vidíš, kedy sme ich naposledy našli v zdroji.",
        ],
      },
      {
        h: "Keď niečo nesedí",
        p: [
          `Údaje preberáme od organizátorov a niekedy sa pomýlime. Pred štartom si termín a podmienky vždy over v propozíciách. Chybu alebo chýbajúce preteky nám napíš na ${CONTACT}.`,
        ],
      },
    ],
    api: {
      h: "Dáta a API",
      pPrefix: "Štruktúrované JSON API ponúkame ako platenú službu s API kľúčom na vyžiadanie na ",
      pMiddle: ". ",
      pSuffix: " zostávajú zadarmo.",
      widgetLabel: "Kalendár na web (widget)",
      andWord: " a ",
      icalLabel: "iCal kanál",
      cta: "Dokumentácia API",
    },
  },
  de: {
    title: "Über das Projekt",
    intro: `${SITE_NAME} bringt die Radrennen Mitteleuropas an einen Ort, auf eine Karte und in einen Kalender.`,
    updated: "Zuletzt geändert",
    season: "Saison 2027 · Stand {date}",
    sites: "beobachtete Websites",
    races: "Rennen für die Saison 2027",
    nextRaces: "Im Archiv der Saison 2026 stehen {n} Rennen. Neue Kalender für 2027 kommen täglich hinzu.",
    browse: "Rennkarte ansehen",
    sections: [
      {
        h: "Warum es das gibt",
        p: [
          `Ich bin ${SITE_AUTHOR.name}. Ich habe ${SITE_NAME} gebaut, um Rennen für Wochenenden und Ausflüge mit meiner Familie zu finden, auch direkt hinter der Grenze, wo wir früher oft nichts mitbekamen.`,
        ],
      },
      {
        h: "Wie es funktioniert",
        p: [
          "Die Seite liest Tausende Seiten von Verbänden, Veranstaltern und Rennserien. Sie nimmt aus jedem Rennen das Wesentliche: Termin, Ort, Disziplin, Klassen und den Link zur Anmeldung. Alles landet auf einer Karte und in einem Kalender, über Ländergrenzen hinweg.",
        ],
      },
      {
        h: "Woher die Angaben stammen",
        p: [
          "Jedes Rennen verlinkt auf seine Quelle: die Website des Veranstalters, die Ausschreibung oder einen Verbandskalender. Der Katalog wird täglich aktualisiert, und bei jedem Rennen steht, wann wir es zuletzt in der Quelle gefunden haben.",
        ],
      },
      {
        h: "Wenn etwas nicht stimmt",
        p: [
          `Wir übernehmen die Angaben von den Veranstaltern und irren uns manchmal. Prüfe Termin und Bedingungen vor dem Start immer in der Ausschreibung. Fehler oder fehlende Rennen gerne an ${CONTACT}.`,
        ],
      },
    ],
    api: {
      h: "Daten & API",
      pPrefix: "Unsere strukturierte JSON-API steht als kostenpflichtiger Dienst mit API-Schlüssel auf Anfrage unter ",
      pMiddle: " zur Verfügung. Das ",
      pSuffix: " bleiben kostenlos.",
      widgetLabel: "Website-Widget",
      andWord: " und der ",
      icalLabel: "iCal-Feed",
      cta: "API-Dokumentation",
    },
  },
};

type Props = { params: Promise<{ locale: string }> };

/** How many of the newest days are open; the rest wait behind “earlier”. */
const OPEN_NOTES = 5;

function NoteGroup({ note, locale }: { note: ReleaseNote; locale: Locale }) {
  const date = new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${note.date}T00:00:00Z`),
  );
  return (
    <div className="grid gap-x-8 gap-y-2 md:grid-cols-[10rem_1fr]">
      <h3 className="text-sm font-semibold tabular-nums text-muted-foreground md:pt-0.5">
        <time dateTime={note.date}>{date}</time>
      </h3>
      <ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm leading-relaxed text-pretty marker:text-muted-foreground/60">
        {releaseNoteItems(note, locale).map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

export function generateStaticParams() {
  return locales.map((locale) => ({ locale }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = asLocale((await params).locale);
  const doc = DOCS[locale];
  const url = absoluteUrl(`/${locale}/about`);
  return {
    title: { absolute: `${doc.title} · ${SITE_NAME}` },
    description: doc.intro,
    alternates: { canonical: url, languages: localeAlternates("about") },
    ...socialCard({
      title: doc.title,
      ogTitle: `${doc.title} · ${SITE_NAME}`,
      description: doc.intro,
      url,
      localeKey: locale,
      imagePath: localeOgImagePath(locale),
    }),
  };
}

export default async function AboutPage({ params }: Props) {
  const raw = (await params).locale;
  if (!locales.includes(raw as Locale)) notFound();
  const locale = raw as Locale;
  const doc = DOCS[locale];
  const stats = await getLiveSeasonStats();
  const statsDate = new Intl.DateTimeFormat(locale, { day: "numeric", month: "numeric", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${stats.asOf}T12:00:00Z`),
  );
  const seasonLabel = doc.season.replace("{date}", statsDate);
  const widget = widgetCopy(locale);
  const notesHeading = releaseNoteHeadings(locale);
  const site = getSiteUrl();
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "AboutPage",
    name: doc.title,
    url: absoluteUrl(`/${locale}/about`),
    inLanguage: locale,
    dateModified: UPDATED,
    about: { "@id": `${site}/#organization` },
    mainEntity: {
      "@type": "Organization",
      "@id": `${site}/#organization`,
      name: SITE_NAME,
      url: site,
      email: CONTACT,
      sameAs: SITE_PROFILES.map(profile => profile.url),
      founder: { "@type": "Person", name: SITE_AUTHOR.name, url: SITE_AUTHOR.url },
    },
  };
  return (
    <article className="p-4 md:p-8">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }}
      />
      <article className={DOC_WIDTH}>
        <header className="border-b pb-7 md:pb-9">
          <p className="mb-3 text-xs font-semibold uppercase tracking-[0.18em] text-primary">{doc.title}</p>
          <h1 className="max-w-2xl text-3xl font-semibold leading-tight tracking-tight text-balance md:text-4xl">{doc.intro}</h1>
          <a href={`/${locale}`} className="mt-6 inline-flex min-h-11 items-center rounded-full bg-primary px-5 text-sm font-medium text-primary-foreground hover:bg-primary/90">
            {doc.browse} <span aria-hidden="true" className="ml-2">↗</span>
          </a>
        </header>
        <section aria-label={seasonLabel} className="border-b pb-7 md:pb-9">
          <p className="mb-4 text-xs text-muted-foreground">{seasonLabel}</p>
          <div className="grid grid-cols-2 gap-5">
            <div>
              <p className="text-4xl font-semibold tabular-nums tracking-tight md:text-5xl">{new Intl.NumberFormat(locale).format(stats.sites)}</p>
              <p className="mt-1 text-sm text-muted-foreground">{doc.sites}</p>
            </div>
            <div>
              <p className="text-4xl font-semibold tabular-nums tracking-tight md:text-5xl">{new Intl.NumberFormat(locale).format(stats.races2027)}</p>
              <p className="mt-1 text-sm text-muted-foreground">{doc.races}</p>
            </div>
          </div>
          <p className="mt-5 text-sm text-muted-foreground">
            {doc.nextRaces.replace("{n}", new Intl.NumberFormat(locale).format(stats.races2026))}
          </p>
        </section>
        <div className="grid gap-x-10 gap-y-8 md:grid-cols-2">
          {doc.sections.map((s) => (
            <section key={s.h} className="flex flex-col gap-2">
              <h2 className="text-base font-semibold">{s.h}</h2>
              {s.p.map((p) => (
                <p key={p} className="text-sm leading-relaxed text-pretty text-muted-foreground">
                  {p}
                </p>
              ))}
            </section>
          ))}
        </div>
        <section className="flex flex-col gap-3 rounded-xl bg-muted p-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-col gap-1">
            <h2 className="text-base font-semibold">{widget.aboutSectionTitle}</h2>
            <p className="text-sm leading-relaxed text-pretty text-muted-foreground">{widget.aboutSectionBody}</p>
          </div>
          <Link
            href={localePath(locale, "widget")}
            className="inline-flex min-h-10 shrink-0 items-center justify-center rounded-lg border bg-background px-4 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            {widget.aboutSectionCta}
          </Link>
        </section>
        <section className="flex flex-col gap-3 rounded-xl bg-muted p-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-col gap-1">
            <h2 className="text-base font-semibold">{doc.api.h}</h2>
            <p className="text-sm leading-relaxed text-pretty text-muted-foreground">
              {doc.api.pPrefix}
              <a href={`mailto:${CONTACT}`} className="underline underline-offset-2">{CONTACT}</a>
              {doc.api.pMiddle}
              <Link href={localePath(locale, "widget")} className="underline underline-offset-2">{doc.api.widgetLabel}</Link>
              {doc.api.andWord}
              <a href="/api/races.ics" className="underline underline-offset-2">{doc.api.icalLabel}</a>
              {doc.api.pSuffix}
            </p>
          </div>
          <Link
            href={`/${locale}/docs/api`}
            className="inline-flex min-h-10 shrink-0 items-center justify-center rounded-lg border bg-background px-4 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            {doc.api.cta}
          </Link>
        </section>
        <section id="whats-new" aria-labelledby="whats-new-h" className="flex flex-col gap-6 border-t pt-7 md:pt-9">
          <h2 id="whats-new-h" className="text-2xl font-semibold tracking-tight">{notesHeading.title}</h2>
          <div className="flex flex-col gap-6">
            {RELEASE_NOTES.slice(0, OPEN_NOTES).map((note) => (
              <NoteGroup key={note.date} note={note} locale={locale} />
            ))}
          </div>
          <details className="group">
            <summary className="cursor-pointer text-sm font-medium text-muted-foreground hover:text-foreground">
              {notesHeading.earlier}
            </summary>
            <div className="mt-6 flex flex-col gap-6">
              {RELEASE_NOTES.slice(OPEN_NOTES).map((note) => (
                <NoteGroup key={note.date} note={note} locale={locale} />
              ))}
            </div>
          </details>
        </section>
        <p className="border-t pt-5 text-xs text-muted-foreground">
          {doc.updated}: {UPDATED} · <a href={`mailto:${CONTACT}`} className="underline underline-offset-2">{CONTACT}</a> ·{" "}
          <a href={SITE_AUTHOR.url} className="underline underline-offset-2">{SITE_AUTHOR.url.replace(/^https?:\/\//, "")}</a>
          {SITE_PROFILES.map(profile => (
            <span key={profile.url}> · <a href={profile.url} rel="me" className="underline underline-offset-2">{profile.name}</a></span>
          ))}
          {" · "}
          <LegalLinks locale={locale} />
        </p>
      </article>
    </article>
  );
}
