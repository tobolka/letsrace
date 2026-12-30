import Link from "next/link";
import { ArrowUpRight, ChevronDown } from "lucide-react";
import { asLocale, type Locale } from "@/lib/i18n/messages";
import { collectionPath, hubPath } from "@/lib/localized-paths";
import { cn } from "@/lib/utils";

type HubLink = {
  href: string;
  label: string;
};

const HOME_COUNTRY: Record<Locale, string> = {
  cs: "CZ",
  sk: "SK",
  pl: "PL",
  de: "DE",
  en: "CZ",
};

const COPY: Record<
  Locale,
  {
    trigger: string;
    country: string;
    mtb: string;
    road: string;
    gravel: string;
    cx: string;
    kids: string;
    weekend: string;
    all: string;
  }
> = {
  cs: {
    trigger: "Kalendáře a přehledy",
    country: "Závody v Česku",
    mtb: "MTB závody v ČR",
    road: "Silniční závody v ČR",
    gravel: "Gravel závody v ČR",
    cx: "Cyklokros v ČR",
    kids: "Dětské závody 2027",
    weekend: "Závody tento víkend",
    all: "Všechny přehledy",
  },
  sk: {
    trigger: "Kalendáre a prehľady",
    country: "Preteky na Slovensku",
    mtb: "MTB preteky SK",
    road: "Cestné preteky SK",
    gravel: "Gravel preteky SK",
    cx: "Cyklokros SK",
    kids: "Detské preteky 2027",
    weekend: "Preteky tento víkend",
    all: "Všetky prehľady",
  },
  pl: {
    trigger: "Kalendarze i przeglądy",
    country: "Wyścigi w Polsce",
    mtb: "Wyścigi MTB w Polsce",
    road: "Wyścigi szosowe PL",
    gravel: "Wyścigi gravel PL",
    cx: "Przełaje w Polsce",
    kids: "Wyścigi dla dzieci 2027",
    weekend: "Wyścigi w ten weekend",
    all: "Wszystkie katalogi",
  },
  de: {
    trigger: "Kalender & Übersichten",
    country: "Radrennen Deutschland",
    mtb: "MTB-Rennen DE",
    road: "Straßenrennen DE",
    gravel: "Gravel-Rennen DE",
    cx: "Cyclocross DE",
    kids: "Kinderrennen 2027",
    weekend: "Rennen am Wochenende",
    all: "Alle Übersichten",
  },
  en: {
    trigger: "Race calendars & hubs",
    country: "Races in Czechia",
    mtb: "MTB races in Czechia",
    road: "Road races in Czechia",
    gravel: "Gravel races in Czechia",
    cx: "Cyclocross in Czechia",
    kids: "Kids' races 2027",
    weekend: "Races this weekend",
    all: "All race hubs",
  },
};

function buildLinks(locale: Locale): HubLink[] {
  const c = COPY[locale];
  const country = HOME_COUNTRY[locale];
  const base: HubLink[] = [
    { href: `/${locale}/${hubPath(locale, country)}`, label: c.country },
    { href: `/${locale}/${hubPath(locale, country, "mtb")}`, label: c.mtb },
    { href: `/${locale}/${hubPath(locale, country, "road")}`, label: c.road },
    { href: `/${locale}/${hubPath(locale, country, "gravel")}`, label: c.gravel },
    { href: `/${locale}/${hubPath(locale, country, "cx")}`, label: c.cx },
    { href: `/${locale}/${collectionPath(locale, "kids-2027")}`, label: c.kids },
    { href: `/${locale}/${collectionPath(locale, "weekend")}`, label: c.weekend },
  ];
  if (locale === "cs") {
    base.push(
      { href: `/${locale}/${hubPath(locale, "CZ", "stredocesky-kraj")}`, label: "Středočeský kraj" },
      { href: `/${locale}/${hubPath(locale, "CZ", "jihomoravsky-kraj")}`, label: "Jihomoravský kraj" },
    );
  }
  base.push({ href: `/${locale}/${hubPath(locale)}`, label: c.all });
  return base;
}

/**
 * Quiet footer-style `<details>` directory of core race hub pages.
 * Uses plain editorial text links (not filter pills) so riders never confuse
 * navigation links with map filter toggles, while keeping every `<Link>` in
 * the SSR HTML DOM for mobile-first indexing.
 */
export function QuickHubsMenu({
  locale: rawLocale,
  placement,
}: {
  locale: string;
  placement: "desktop-footer" | "mobile-strip";
}) {
  const locale = asLocale(rawLocale);
  const c = COPY[locale];
  const links = buildLinks(locale);
  const isFooter = placement === "desktop-footer";

  return (
    <nav
      aria-label={c.trigger}
      className={cn(
        "shrink-0 bg-surface/60",
        isFooter ? "border-t border-border/70" : "border-b border-border/60",
      )}
    >
      <details className="group">
        <summary
          className={cn(
            "flex cursor-pointer list-none items-center justify-between gap-2 text-xs text-muted-foreground select-none transition-colors hover:text-foreground [&::-webkit-details-marker]:hidden",
            isFooter ? "px-4 py-2.5" : "px-4 py-2",
          )}
        >
          <span className="font-medium">{c.trigger}</span>
          <ChevronDown
            className={cn(
              "size-3.5 shrink-0 transition-transform duration-150",
              isFooter ? "rotate-180 group-open:rotate-0" : "group-open:rotate-180",
            )}
            strokeWidth={1.75}
          />
        </summary>
        <ul className="grid grid-cols-2 gap-x-4 gap-y-1.5 px-4 pt-0.5 pb-3.5">
          {links.map((item, idx) => {
            const isAll = idx === links.length - 1;
            return (
              <li key={item.href} className="min-w-0">
                <Link
                  href={item.href}
                  prefetch={false}
                  className={cn(
                    "group/link inline-flex max-w-full items-center gap-0.5 text-xs leading-snug underline-offset-2 transition-colors hover:underline",
                    isAll
                      ? "font-medium text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <span className="truncate">{item.label}</span>
                  {isAll ? (
                    <ArrowUpRight className="size-3 shrink-0 text-muted-foreground transition-transform group-hover/link:translate-x-0.5 group-hover/link:-translate-y-0.5" />
                  ) : null}
                </Link>
              </li>
            );
          })}
        </ul>
      </details>
    </nav>
  );
}
