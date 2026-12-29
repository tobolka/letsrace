"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { MapPin, Users, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { EventListItem } from "@/lib/events";
import { asLocale, type Locale } from "@/lib/i18n/messages";
import { disciplineColor } from "@/lib/map-visuals";
import { ageCategoryMatch, matchesDisciplineFilter } from "@/lib/taxonomy";
import { markWelcomeSeen, readWelcomeSeen, subscribeWelcome } from "@/lib/welcome";
import { cn } from "@/lib/utils";

export type WelcomeFilterSelection = {
  disciplines: string[];
  levels: string[];
  categories: string[];
};

type LevelChoiceId = "amateur" | "kids_youth" | "elite";

const DISCIPLINE_OPTIONS = [
  { id: "road", color: disciplineColor(["road"]) },
  { id: "mtb", color: disciplineColor(["mtb"]) },
  { id: "gravel", color: disciplineColor(["gravel"]) },
  { id: "cyclocross", color: disciplineColor(["cyclocross"]) },
] as const;

const COPY: Record<
  Locale,
  {
    filterHint: string;
    showFiltered: (n: number) => string;
    disciplines: Record<(typeof DISCIPLINE_OPTIONS)[number]["id"], string>;
    levels: Record<LevelChoiceId, string>;
  }
> = {
  cs: {
    filterHint: "Chceš si mapu rovnou vyfiltrovat?",
    showFiltered: (n) => `Ukázat závody (${n})`,
    disciplines: { road: "Silnice", mtb: "MTB", gravel: "Gravel", cyclocross: "Cyklokros" },
    levels: { amateur: "Hobby & amatér", kids_youth: "Děti a mládež", elite: "Elite" },
  },
  en: {
    filterHint: "Filter the map right away:",
    showFiltered: (n) => `Show races (${n})`,
    disciplines: { road: "Road", mtb: "MTB", gravel: "Gravel", cyclocross: "Cyclocross" },
    levels: { amateur: "Amateur", kids_youth: "Kids & youth", elite: "Elite" },
  },
  sk: {
    filterHint: "Chceš si mapu rovno vyfiltrovať?",
    showFiltered: (n) => `Ukázať preteky (${n})`,
    disciplines: { road: "Cesta", mtb: "MTB", gravel: "Gravel", cyclocross: "Cyklokros" },
    levels: { amateur: "Hobby & amatér", kids_youth: "Deti a mládež", elite: "Elite" },
  },
  pl: {
    filterHint: "Odfiltruj mapę od razu:",
    showFiltered: (n) => `Pokaż wyścigi (${n})`,
    disciplines: { road: "Szosa", mtb: "MTB", gravel: "Gravel", cyclocross: "Przełaje" },
    levels: { amateur: "Amatorzy", kids_youth: "Dzieci i młodzież", elite: "Elita" },
  },
  de: {
    filterHint: "Karte direkt filtern:",
    showFiltered: (n) => `Rennen zeigen (${n})`,
    disciplines: { road: "Straße", mtb: "MTB", gravel: "Gravel", cyclocross: "Cyclocross" },
    levels: { amateur: "Hobby & Amateur", kids_youth: "Kinder & Jugend", elite: "Elite" },
  },
};

function toggleIn<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((x) => x !== value) : [...list, value];
}

/**
 * Compact, native Let's Race welcome card shown once on first visit:
 * editorial photo + short intro + optional 1-click discipline/level filter chips.
 *
 * Non-blocking and hidden on returning visits via `WELCOME_SEEN_BOOT_SCRIPT`
 * before React hydrates.
 */
export function WelcomeCard({
  messages,
  locale: rawLocale,
  events,
  onSignIn,
  onApplyFilters,
}: {
  messages: {
    introTitle: string;
    introImageAlt: string;
    introBody: string;
    introCta: string;
    introDismiss: string;
  };
  locale: string;
  events: EventListItem[];
  onSignIn: () => void;
  onApplyFilters: (selection: WelcomeFilterSelection) => void;
}) {
  const locale = asLocale(rawLocale);
  const c = COPY[locale];
  const seen = useSyncExternalStore(subscribeWelcome, readWelcomeSeen, () => false);

  const [disciplines, setDisciplines] = useState<string[]>([]);
  const [levelChoices, setLevelChoices] = useState<LevelChoiceId[]>([]);

  useEffect(() => {
    if (seen) document.documentElement.dataset.welcomeSeen = "1";
  }, [seen]);

  const selection = useMemo<WelcomeFilterSelection>(() => {
    const levels: string[] = [];
    const categories: string[] = [];
    for (const ch of levelChoices) {
      if (ch === "kids_youth") categories.push("kids", "youth");
      else levels.push(ch);
    }
    return { disciplines, levels, categories };
  }, [disciplines, levelChoices]);

  const hasFilters =
    selection.disciplines.length > 0 ||
    selection.levels.length > 0 ||
    selection.categories.length > 0;

  const matchCount = useMemo(() => {
    if (!hasFilters) return events.length;
    return events.filter((ev) => {
      if (selection.disciplines.length > 0 && !matchesDisciplineFilter(ev.disciplines, selection.disciplines)) {
        return false;
      }
      if (selection.levels.length > 0 || selection.categories.length > 0) {
        const levelHit =
          selection.levels.length > 0 &&
          (selection.levels.includes(ev.level) ||
            (selection.levels.includes("amateur") &&
              (ev.competitionType === "amateur" || ageCategoryMatch(ev, ["amateur"]) === "match")));
        const catHit =
          selection.categories.length > 0 &&
          ageCategoryMatch(ev, selection.categories) === "match";
        if (!levelHit && !catHit) return false;
      }
      return true;
    }).length;
  }, [events, hasFilters, selection]);

  if (seen) return null;

  function dismiss() {
    markWelcomeSeen();
  }

  function applyAndDismiss() {
    if (hasFilters) onApplyFilters(selection);
    markWelcomeSeen();
  }

  return (
    <aside
      id="letsrace-welcome"
      aria-labelledby="letsrace-welcome-title"
      className="pointer-events-auto fixed z-40 hidden overflow-hidden rounded-xl border bg-background/95 shadow-xl backdrop-blur md:bottom-6 md:right-6 md:block md:w-[22.5rem]"
    >
      <picture>
        <source type="image/avif" srcSet="/intro-race-v2.avif 1x, /intro-race-v2@2x.avif 2x" />
        <img
          src="/intro-race-v2.webp"
          srcSet="/intro-race-v2.webp 1x, /intro-race-v2@2x.webp 2x"
          alt={messages.introImageAlt}
          width={360}
          height={96}
          fetchPriority="high"
          decoding="async"
          className="h-24 w-full object-cover outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10"
        />
      </picture>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={messages.introDismiss}
        onClick={dismiss}
        className="absolute right-2 top-2 rounded-full bg-black/35 text-white [@media(hover:hover)_and_(pointer:fine)]:hover:bg-black/55 [@media(hover:hover)_and_(pointer:fine)]:hover:text-white"
      >
        <X />
      </Button>

      <div className="p-4">
        <p id="letsrace-welcome-title" className="text-sm font-semibold leading-snug text-balance">
          {messages.introTitle}
        </p>
        <p className="mt-1 text-xs leading-relaxed text-pretty text-muted-foreground">
          {messages.introBody}
        </p>

        <div className="mt-3 border-t pt-3">
          <p className="text-[11px] font-medium text-muted-foreground">{c.filterHint}</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {DISCIPLINE_OPTIONS.map((opt) => {
              const active = disciplines.includes(opt.id);
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setDisciplines((prev) => toggleIn(prev, opt.id))}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
                    active
                      ? "border-foreground bg-foreground text-background"
                      : "border-border bg-card text-foreground/85 hover:border-foreground/40",
                  )}
                >
                  <span
                    aria-hidden="true"
                    className="size-2 rounded-full"
                    style={{ backgroundColor: active ? "currentColor" : opt.color }}
                  />
                  {c.disciplines[opt.id]}
                </button>
              );
            })}
          </div>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {(["amateur", "kids_youth", "elite"] as const).map((id) => {
              const active = levelChoices.includes(id);
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setLevelChoices((prev) => toggleIn(prev, id))}
                  className={cn(
                    "rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
                    active
                      ? "border-foreground bg-foreground text-background"
                      : "border-border bg-card text-foreground/85 hover:border-foreground/40",
                  )}
                >
                  {c.levels[id]}
                </button>
              );
            })}
          </div>
        </div>

        <div className="mt-3.5 flex flex-wrap items-center gap-2">
          {hasFilters ? (
            <Button type="button" size="sm" onClick={applyAndDismiss}>
              <MapPin /> {c.showFiltered(matchCount)}
            </Button>
          ) : (
            <Button type="button" size="sm" onClick={dismiss}>
              <MapPin /> {messages.introDismiss}
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => {
              dismiss();
              onSignIn();
            }}
          >
            <Users /> {messages.introCta}
          </Button>
        </div>
      </div>
    </aside>
  );
}
