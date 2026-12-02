import { isListedCountry } from "@/lib/geo/europe";
import { asLocale, locales, type Locale } from "@/lib/i18n/messages";
import { collectionPath, hubPath, localePath } from "@/lib/localized-paths";
import { absoluteUrl } from "@/lib/seo";
import { AGE_CATEGORIES, DISCIPLINES, RACE_LEVELS, type Discipline } from "@/lib/taxonomy";

const HUB_DISCIPLINES = new Set<string>(["mtb", "road", "gravel", "cx", "bmx", "track"]);
function isHubDiscipline(value: string): boolean {
  return HUB_DISCIPLINES.has(value);
}

export type WidgetTheme = "light" | "dark";
export type BadgeStyle = "dark" | "light";

export type EmbedQueryOptions = {
  lang: Locale;
  countries: string[];
  disciplines: Discipline[];
  categories: string[];
  levels: string[];
  series?: string;
  q?: string;
  limit: number;
  theme: WidgetTheme;
};

const DISCIPLINE_SET = new Set<string>(DISCIPLINES);
const CATEGORY_SET = new Set<string>(AGE_CATEGORIES);
const LEVEL_SET = new Set<string>(RACE_LEVELS);

function firstParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function splitParams(...values: (string | string[] | undefined)[]): string[] {
  const out: string[] = [];
  for (const val of values) {
    if (val == null) continue;
    const items = Array.isArray(val) ? val : [val];
    for (const item of items) {
      for (const part of item.split(",")) {
        const trimmed = part.trim();
        if (trimmed) out.push(trimmed);
      }
    }
  }
  return out;
}

function uniqueValid<T extends string>(items: string[], normalize: (s: string) => T | null): T[] {
  const seen = new Set<T>();
  const out: T[] = [];
  for (const item of items) {
    const val = normalize(item);
    if (val && !seen.has(val)) {
      seen.add(val);
      out.push(val);
    }
  }
  return out;
}

/** Parse and clamp search parameters for `/embed/races`. */
export function parseEmbedParams(
  raw: Record<string, string | string[] | undefined>,
): EmbedQueryOptions {
  const rawLang = firstParam(raw.lang)?.toLowerCase() ?? "cs";
  const lang: Locale = (locales as readonly string[]).includes(rawLang) ? (rawLang as Locale) : "cs";

  const countries = uniqueValid(splitParams(raw.countries, raw.country), (s) => {
    const code = s.toUpperCase();
    return isListedCountry(code) ? code : null;
  });

  const disciplines = uniqueValid(splitParams(raw.disciplines, raw.discipline), (s) => {
    const d = s.toLowerCase();
    return DISCIPLINE_SET.has(d) ? (d as Discipline) : null;
  });

  const categories = uniqueValid(
    [...splitParams(raw.categories), ...(firstParam(raw.kids) === "1" ? ["kids"] : [])],
    (s) => {
      const c = s.toLowerCase();
      return CATEGORY_SET.has(c) ? c : null;
    },
  );

  const levels = uniqueValid(splitParams(raw.levels), (s) => {
    const l = s.toLowerCase();
    return LEVEL_SET.has(l) ? l : null;
  });

  const rawSeries = firstParam(raw.series)?.trim().toLowerCase();
  const series = rawSeries && /^[a-z0-9][a-z0-9._-]*$/.test(rawSeries) ? rawSeries : undefined;

  const rawQ = firstParam(raw.q)?.trim();
  const q = rawQ ? rawQ.slice(0, 80) : undefined;

  const rawLimit = firstParam(raw.limit);
  const parsedLimit = rawLimit != null && rawLimit !== "" ? Number(rawLimit) : 8;
  const limit = Number.isFinite(parsedLimit) ? Math.min(20, Math.max(3, Math.trunc(parsedLimit))) : 8;

  const theme: WidgetTheme = firstParam(raw.theme) === "dark" ? "dark" : "light";

  return { lang, countries, disciplines, categories, levels, series, q, limit, theme };
}

/** Canonical query string for `/embed/races`. */
export function buildEmbedQuery(opts: EmbedQueryOptions): string {
  const params = new URLSearchParams();
  params.set("lang", opts.lang);
  if (opts.countries.length) params.set("country", opts.countries.join(","));
  if (opts.disciplines.length) params.set("disciplines", opts.disciplines.join(","));
  if (opts.categories.length) params.set("categories", opts.categories.join(","));
  if (opts.levels.length) params.set("levels", opts.levels.join(","));
  if (opts.series) params.set("series", opts.series);
  const trimmedQ = opts.q?.trim().slice(0, 80);
  if (trimmedQ) params.set("q", trimmedQ);
  params.set("limit", String(opts.limit));
  params.set("theme", opts.theme);
  return params.toString();
}

/** Matching public hub or collection URL on letsrace.cz for the given filters. */
export function widgetHubUrl(
  opts: Pick<EmbedQueryOptions, "lang" | "countries" | "disciplines" | "categories" | "series">,
): string {
  const { lang, countries, disciplines, categories, series } = opts;
  if (series) {
    return absoluteUrl(localePath(lang, `series/${series}`));
  }
  if (categories.length === 1 && categories[0] === "kids" && countries.length <= 1) {
    return absoluteUrl(`/${lang}/${collectionPath(lang, "kids", countries[0])}`);
  }
  if (countries.length === 1 && disciplines.length === 1 && isHubDiscipline(disciplines[0]!)) {
    return absoluteUrl(`/${lang}/${hubPath(lang, countries[0], disciplines[0])}`);
  }
  if (countries.length === 1) {
    return absoluteUrl(`/${lang}/${hubPath(lang, countries[0])}`);
  }
  return absoluteUrl(`/${lang}/${hubPath(lang)}`);
}

export function widgetIframeHeight(limit: number): number {
  return Math.min(1180, Math.max(300, 96 + limit * 56));
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/** Build the full copyable HTML snippet (iframe + direct attribution link). */
export function buildEmbedSnippet(opts: EmbedQueryOptions): string {
  const qs = buildEmbedQuery(opts);
  const src = absoluteUrl(`/embed/races?${qs}`);
  const hubUrl = widgetHubUrl(opts);
  const height = widgetIframeHeight(opts.limit);
  const copy = WIDGET_COPY[opts.lang];
  const border = opts.theme === "dark" ? "#292524" : "#e7e5e4";

  return [
    `<iframe src="${escapeHtmlAttr(src)}" width="100%" height="${height}" frameborder="0" loading="lazy" title="${escapeHtmlAttr(copy.embedHeading)}" style="border:1px solid ${border};border-radius:12px;overflow:hidden;display:block;max-width:100%"></iframe>`,
    `<p style="margin:6px 0 0;font-size:12px;font-family:system-ui,sans-serif;color:#57534e">${copy.attributionPrefix}: <a href="${escapeHtmlAttr(hubUrl)}" target="_blank" rel="noopener" style="color:#c81d25;text-decoration:underline">Let's Race</a></p>`,
  ].join("\n");
}

/** Validate an optional custom race/series URL on letsrace.cz. */
export function normalizeOrganizerBadgeUrl(
  input: string,
  fallbackLocale: Locale,
): { url: string; valid: boolean; isCustom: boolean } {
  const trimmed = input.trim();
  const fallback = absoluteUrl(`/${fallbackLocale}`);
  if (!trimmed) return { url: fallback, valid: true, isCustom: false };
  if (trimmed.startsWith("https://letsrace.cz/")) {
    return { url: trimmed, valid: true, isCustom: true };
  }
  return { url: fallback, valid: false, isCustom: false };
}

/** Pure HTML organizer badge with inline styles (no external images or JS). */
export function buildOrganizerBadgeHtml(style: BadgeStyle, href: string, locale: Locale): string {
  const copy = WIDGET_COPY[locale];
  const safeHref = escapeHtmlAttr(href);
  if (style === "dark") {
    return `<a href="${safeHref}" target="_blank" rel="noopener" style="display:inline-flex;align-items:center;gap:8px;padding:8px 14px;border-radius:9999px;background:#1c1917;color:#fafaf9;font-family:system-ui,-apple-system,sans-serif;font-size:13px;font-weight:600;line-height:1;text-decoration:none;border:1px solid #292524"><span style="display:inline-block;width:8px;height:8px;border-radius:9999px;background:#c81d25;flex-shrink:0"></span><span>${copy.badgePrefix} <strong style="font-weight:700;color:#ffffff">Let's Race</strong></span></a>`;
  }
  return `<a href="${safeHref}" target="_blank" rel="noopener" style="display:inline-flex;align-items:center;gap:8px;padding:8px 14px;border-radius:10px;background:#ffffff;color:#1c1917;font-family:system-ui,-apple-system,sans-serif;font-size:13px;font-weight:600;line-height:1;text-decoration:none;border:1px solid #d6d3d1"><span style="display:inline-block;width:8px;height:8px;border-radius:9999px;background:#c81d25;flex-shrink:0"></span><span>${copy.badgePrefix} <strong style="font-weight:700;color:#c81d25">Let's Race</strong></span></a>`;
}

export type WidgetLocaleCopy = {
  metaTitle: string;
  metaDescription: string;
  crumb: string;
  pageTitle: string;
  pageDescription: string;
  tabCalendar: string;
  tabBadge: string;
  languageLabel: string;
  countryLabel: string;
  allCountries: string;
  disciplineLabel: string;
  allDisciplines: string;
  kidsOnlyLabel: string;
  countLabel: string;
  themeLabel: string;
  themeLight: string;
  themeDark: string;
  previewLabel: string;
  codeLabel: string;
  copyCode: string;
  copied: string;
  copyHint: string;
  badgeIntro: string;
  badgeUrlLabel: string;
  badgeUrlPlaceholder: string;
  badgeUrlHint: string;
  badgeUrlError: string;
  badgeDarkTitle: string;
  badgeLightTitle: string;
  badgePrefix: string;
  embedHeading: string;
  embedEmpty: string;
  embedFooterLink: string;
  attributionPrefix: string;
  kidsTag: string;
  aboutSectionTitle: string;
  aboutSectionBody: string;
  aboutSectionCta: string;
  subscribeLink: string;
};

export const WIDGET_COPY: Record<Locale, WidgetLocaleCopy> = {
  cs: {
    metaTitle: "Kalendář závodů na váš web",
    metaDescription:
      "Vložte si aktuální přehled cyklistických závodů na web oddílu, týmu nebo pořadatele. Filtrujte podle země, disciplíny i dětských kategorií.",
    crumb: "Kalendář na web",
    pageTitle: "Kalendář závodů na váš web",
    pageDescription:
      "Vložte si aktuální seznam nadcházejících cyklistických závodů přímo na stránky klubu, týmu nebo seriálu — nebo si přidejte odznak pořadatele.",
    tabCalendar: "Kalendář na web",
    tabBadge: "Odznak pro pořadatele",
    languageLabel: "Jazyk přehledu",
    countryLabel: "Země",
    allCountries: "Všechny země",
    disciplineLabel: "Disciplína",
    allDisciplines: "Všechny disciplíny",
    kidsOnlyLabel: "Jen dětské závody",
    countLabel: "Počet závodů",
    themeLabel: "Vzhled",
    themeLight: "Světlý",
    themeDark: "Tmavý",
    previewLabel: "Živý náhled",
    codeLabel: "HTML kód ke vložení",
    copyCode: "Zkopírovat HTML",
    copied: "Zkopírováno",
    copyHint: "Stačí vložit do HTML editoru vašeho webu (WordPress, Webnode, Shoptet, vlastní web).",
    badgeIntro:
      "Pořádáte závod nebo seriál uvedený na Let's Race? Přidejte si na web odznak s přímým odkazem na stránku vašeho závodu.",
    badgeUrlLabel: "Odkaz na váš závod nebo seriál na letsrace.cz (volitelné)",
    badgeUrlPlaceholder: "https://letsrace.cz/cs/zavod/...",
    badgeUrlHint: "Pokud pole necháte prázdné, odznak povede na hlavní stránku Let's Race.",
    badgeUrlError: "Zadejte prosím platnou adresu začínající na https://letsrace.cz/",
    badgeDarkTitle: "Tmavý odznak (pilulka)",
    badgeLightTitle: "Světlý rámovaný odznak",
    badgePrefix: "Závod najdete na",
    embedHeading: "Nadcházející cyklistické závody",
    embedEmpty: "Žádné nadcházející závody neodpovídají zvoleným filtrům.",
    embedFooterLink: "Všechny závody na Let's Race →",
    attributionPrefix: "Kalendář závodů",
    kidsTag: "Děti",
    aboutSectionTitle: "Pro oddíly a pořadatele",
    aboutSectionBody:
      "Chcete ukázat nadcházející závody na webu svého oddílu nebo odkázat z propozic na Let's Race? Připravili jsme jednoduché vložení kalendáře i odznak.",
    aboutSectionCta: "Vytvořit kalendář na web",
    subscribeLink: "Vložit na vlastní web",
  },
  en: {
    metaTitle: "Embeddable race calendar & organiser badge",
    metaDescription:
      "Add an up-to-date list of upcoming cycling races or an organiser badge to your club, team or race website.",
    crumb: "Embed widget",
    pageTitle: "Race calendar for your website",
    pageDescription:
      "Embed a live list of upcoming cycling races on your club, team or series site — or add an organiser badge linking to your race.",
    tabCalendar: "Calendar widget",
    tabBadge: "Organiser badge",
    languageLabel: "Widget language",
    countryLabel: "Country",
    allCountries: "All countries",
    disciplineLabel: "Discipline",
    allDisciplines: "All disciplines",
    kidsOnlyLabel: "Kids' races only",
    countLabel: "Number of races",
    themeLabel: "Theme",
    themeLight: "Light",
    themeDark: "Dark",
    previewLabel: "Live preview",
    codeLabel: "HTML embed code",
    copyCode: "Copy HTML",
    copied: "Copied",
    copyHint: "Paste the snippet into any HTML block on your website.",
    badgeIntro:
      "Organising a race or series listed on Let's Race? Add a clean badge linking straight to your race page.",
    badgeUrlLabel: "Your race or series URL on letsrace.cz (optional)",
    badgeUrlPlaceholder: "https://letsrace.cz/en/race/...",
    badgeUrlHint: "Leave empty to link to the Let's Race homepage.",
    badgeUrlError: "Please enter a valid URL starting with https://letsrace.cz/",
    badgeDarkTitle: "Compact dark badge",
    badgeLightTitle: "Light bordered badge",
    badgePrefix: "Listed on",
    embedHeading: "Upcoming cycling races",
    embedEmpty: "No upcoming races match the selected filters.",
    embedFooterLink: "All races on Let's Race →",
    attributionPrefix: "Race calendar",
    kidsTag: "Kids",
    aboutSectionTitle: "For clubs and organisers",
    aboutSectionBody:
      "Want to display upcoming cycling races on your club website or link to your race page? Create an embeddable calendar or organiser badge in a few clicks.",
    aboutSectionCta: "Create website widget",
    subscribeLink: "Embed on your site",
  },
  sk: {
    metaTitle: "Kalendár pretekov na váš web",
    metaDescription:
      "Vložte si aktuálny prehľad cyklistických pretekov na web klubu, tímu alebo organizátora. Filtrujte podľa krajiny, disciplíny aj detských kategórií.",
    crumb: "Kalendár na web",
    pageTitle: "Kalendár pretekov na váš web",
    pageDescription:
      "Vložte si aktuálny zoznam nadchádzajúcich cyklistických pretekov priamo na stránky klubu, tímu alebo seriálu — alebo si pridajte odznak organizátora.",
    tabCalendar: "Kalendár na web",
    tabBadge: "Odznak pre organizátorov",
    languageLabel: "Jazyk prehľadu",
    countryLabel: "Krajina",
    allCountries: "Všetky krajiny",
    disciplineLabel: "Disciplína",
    allDisciplines: "Všetky disciplíny",
    kidsOnlyLabel: "Len detské preteky",
    countLabel: "Počet pretekov",
    themeLabel: "Vzhľad",
    themeLight: "Svetlý",
    themeDark: "Tmavý",
    previewLabel: "Živý náhľad",
    codeLabel: "HTML kód na vloženie",
    copyCode: "Skopírovať HTML",
    copied: "Skopírované",
    copyHint: "Stačí vložiť do HTML editora vášho webu.",
    badgeIntro:
      "Organizujete preteky alebo seriál uvedený na Let's Race? Pridajte si na web odznak s priamym odkazom na stránku vašich pretekov.",
    badgeUrlLabel: "Odkaz na vaše preteky alebo sériu na letsrace.cz (voliteľné)",
    badgeUrlPlaceholder: "https://letsrace.cz/sk/pretek/...",
    badgeUrlHint: "Ak pole necháte prázdne, odznak povedie na hlavnú stránku Let's Race.",
    badgeUrlError: "Zadajte prosím platnú adresu začínajúcu na https://letsrace.cz/",
    badgeDarkTitle: "Tmavý odznak",
    badgeLightTitle: "Svetlý rámovaný odznak",
    badgePrefix: "Preteky nájdete na",
    embedHeading: "Nadchádzajúce cyklistické preteky",
    embedEmpty: "Žiadne nadchádzajúce preteky nezodpovedajú zvoleným filtrom.",
    embedFooterLink: "Všetky preteky na Let's Race →",
    attributionPrefix: "Kalendár pretekov",
    kidsTag: "Deti",
    aboutSectionTitle: "Pre kluby a organizátorov",
    aboutSectionBody:
      "Chcete zobraziť nadchádzajúce preteky na webe svojho klubu alebo odkázať na svoju stránku pretekov? Pripravili sme kalendár na vloženie aj odznak.",
    aboutSectionCta: "Vytvoriť kalendár na web",
    subscribeLink: "Vložiť na vlastný web",
  },
  pl: {
    metaTitle: "Kalendarz wyścigów na Twoją stronę",
    metaDescription:
      "Umieść aktualną listę nadchodzących wyścigów kolarskich lub odznakę organizatora na stronie klubu, drużyny lub cyklu.",
    crumb: "Widżet na stronę",
    pageTitle: "Kalendarz wyścigów na Twoją stronę",
    pageDescription:
      "Osadź aktualną listę nadchodzących wyścigów kolarskich na stronie klubu, drużyny lub cyklu — albo dodaj odznakę organizatora.",
    tabCalendar: "Kalendarz na stronę",
    tabBadge: "Odznaka organizatora",
    languageLabel: "Język widżetu",
    countryLabel: "Kraj",
    allCountries: "Wszystkie kraje",
    disciplineLabel: "Dyscyplina",
    allDisciplines: "Wszystkie dyscypliny",
    kidsOnlyLabel: "Tylko wyścigi dla dzieci",
    countLabel: "Liczba wyścigów",
    themeLabel: "Motyw",
    themeLight: "Jasny",
    themeDark: "Ciemny",
    previewLabel: "Podgląd na żywo",
    codeLabel: "Kod HTML do osadzenia",
    copyCode: "Kopiuj HTML",
    copied: "Skopiowano",
    copyHint: "Wklej kod w dowolny blok HTML na swojej stronie.",
    badgeIntro:
      "Organizujesz wyścig lub cykl obecny na Let's Race? Dodaj na swoją stronę odznakę z bezpośrednim linkiem do strony wyścigu.",
    badgeUrlLabel: "Adres Twojego wyścigu lub cyklu na letsrace.cz (opcjonalnie)",
    badgeUrlPlaceholder: "https://letsrace.cz/pl/wyscig/...",
    badgeUrlHint: "Jeśli zostawisz puste pole, odznaka wskaże stronę główną Let's Race.",
    badgeUrlError: "Podaj prawidłowy adres zaczynający się od https://letsrace.cz/",
    badgeDarkTitle: "Ciemna odznaka",
    badgeLightTitle: "Jasna odznaka z obramowaniem",
    badgePrefix: "Wyścig znajdziesz na",
    embedHeading: "Nadchodzące wyścigi kolarskie",
    embedEmpty: "Brak nadchodzących wyścigów pasujących do wybranych filtrów.",
    embedFooterLink: "Wszystkie wyścigi na Let's Race →",
    attributionPrefix: "Kalendarz wyścigów",
    kidsTag: "Dzieci",
    aboutSectionTitle: "Dla klubów i organizatorów",
    aboutSectionBody:
      "Chcesz pokazać nadchodzące wyścigi na stronie swojego klubu lub dodać link do swojego wyścigu? Przygotowaliśmy widżet kalendarza i odznakę.",
    aboutSectionCta: "Utwórz widżet na stronę",
    subscribeLink: "Osadź na swojej stronie",
  },
  de: {
    metaTitle: "Rennkalender für deine Website",
    metaDescription:
      "Binde eine aktuelle Übersicht kommender Radrennen oder ein Veranstalter-Badge auf der Website deines Vereins, Teams oder deiner Rennserie ein.",
    crumb: "Website-Widget",
    pageTitle: "Rennkalender für deine Website",
    pageDescription:
      "Binde eine aktuelle Liste kommender Radrennen auf der Website deines Vereins, Teams oder deiner Serie ein — oder nutze ein Veranstalter-Badge.",
    tabCalendar: "Kalender-Widget",
    tabBadge: "Veranstalter-Badge",
    languageLabel: "Sprache des Widgets",
    countryLabel: "Land",
    allCountries: "Alle Länder",
    disciplineLabel: "Disziplin",
    allDisciplines: "Alle Disziplinen",
    kidsOnlyLabel: "Nur Kinderrennen",
    countLabel: "Anzahl der Rennen",
    themeLabel: "Design",
    themeLight: "Hell",
    themeDark: "Dunkel",
    previewLabel: "Live-Vorschau",
    codeLabel: "HTML-Code zum Einbinden",
    copyCode: "HTML kopieren",
    copied: "Kopiert",
    copyHint: "Füge den Code einfach in einen HTML-Block deiner Website ein.",
    badgeIntro:
      "Du organisierst ein Rennen oder eine Serie auf Let's Race? Binde ein kompaktes Badge mit direktem Link zu deiner Rennseite ein.",
    badgeUrlLabel: "Link zu deinem Rennen oder deiner Serie auf letsrace.cz (optional)",
    badgeUrlPlaceholder: "https://letsrace.cz/de/rennen/...",
    badgeUrlHint: "Wenn das Feld leer bleibt, verlinkt das Badge auf die Startseite von Let's Race.",
    badgeUrlError: "Bitte gib eine gültige Adresse ein, die mit https://letsrace.cz/ beginnt.",
    badgeDarkTitle: "Dunkles Badge",
    badgeLightTitle: "Helles Badge mit Rahmen",
    badgePrefix: "Gelistet auf",
    embedHeading: "Kommende Radrennen",
    embedEmpty: "Keine kommenden Rennen entsprechen den gewählten Filtern.",
    embedFooterLink: "Alle Rennen auf Let's Race →",
    attributionPrefix: "Rennkalender",
    kidsTag: "Kinder",
    aboutSectionTitle: "Für Vereine und Veranstalter",
    aboutSectionBody:
      "Möchtest du kommende Radrennen auf deiner Vereinswebsite zeigen oder direkt auf dein Rennen verlinken? Erstelle in wenigen Klicks ein Kalender-Widget oder Badge.",
    aboutSectionCta: "Widget erstellen",
    subscribeLink: "Auf Website einbinden",
  },
};

export function widgetCopy(locale: string): WidgetLocaleCopy {
  return WIDGET_COPY[asLocale(locale)];
}
