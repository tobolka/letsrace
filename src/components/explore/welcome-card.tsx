"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { EventListItem } from "@/lib/events";
import { asLocale, type Locale } from "@/lib/i18n/messages";
import { disciplineColor } from "@/lib/map-visuals";
import { ageCategoryMatch, matchesDisciplineFilter } from "@/lib/taxonomy";
import { markWelcomeSeen, readWelcomeSeen, subscribeWelcome } from "@/lib/welcome";
import { cn } from "@/lib/utils";

export type WelcomeFilterSelection = {
  disciplines: string[];
  categories: string[];
};

type AudienceChoiceId = "amateur" | "kids_youth" | "elite";

const DISCIPLINE_OPTIONS = [
  { id: "road", color: disciplineColor(["road"]) },
  { id: "mtb", color: disciplineColor(["mtb"]) },
  { id: "gravel", color: disciplineColor(["gravel"]) },
  { id: "cyclocross", color: disciplineColor(["cyclocross"]) },
] as const;

const COPY: Record<
  Locale,
  {
    showFiltered: (n: number) => string;
    disciplines: Record<(typeof DISCIPLINE_OPTIONS)[number]["id"], string>;
    levels: Record<AudienceChoiceId, string>;
  }
> = {
  cs: {
    showFiltered: (n) => `Ukázat závody (${n})`,
    disciplines: { road: "Silnice", mtb: "MTB", gravel: "Gravel", cyclocross: "Cyklokros" },
    levels: { amateur: "Hobby & amatér", kids_youth: "Děti a mládež", elite: "Elite" },
  },
  en: {
    showFiltered: (n) => `Show races (${n})`,
    disciplines: { road: "Road", mtb: "MTB", gravel: "Gravel", cyclocross: "Cyclocross" },
    levels: { amateur: "Amateur", kids_youth: "Kids & youth", elite: "Elite" },
  },
  sk: {
    showFiltered: (n) => `Ukázať preteky (${n})`,
    disciplines: { road: "Cesta", mtb: "MTB", gravel: "Gravel", cyclocross: "Cyklokros" },
    levels: { amateur: "Hobby & amatér", kids_youth: "Deti a mládež", elite: "Elite" },
  },
  pl: {
    showFiltered: (n) => `Pokaż wyścigi (${n})`,
    disciplines: { road: "Szosa", mtb: "MTB", gravel: "Gravel", cyclocross: "Przełaje" },
    levels: { amateur: "Amatorzy", kids_youth: "Dzieci i młodzież", elite: "Elita" },
  },
  de: {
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
 * editorial photo + short intro + optional 1-click discipline/age filter chips.
 *
 * Non-blocking and hidden on returning visits via `WELCOME_SEEN_BOOT_SCRIPT`
 * before React hydrates.
 */
export function WelcomeCard({
  messages,
  locale: rawLocale,
  loading,
  events,
  onApplyFilters,
}: {
  messages: {
    disciplines: string;
    audience: string;
    close: string;
    introTitle: string;
    introImageAlt: string;
    introBody: string;
    introDismiss: string;
  };
  locale: string;
  loading: boolean;
  events: EventListItem[];
  onApplyFilters: (selection: WelcomeFilterSelection) => void;
}) {
  const locale = asLocale(rawLocale);
  const c = COPY[locale];
  const seen = useSyncExternalStore(subscribeWelcome, readWelcomeSeen, () => false);

  const [disciplines, setDisciplines] = useState<string[]>([]);
  const [audienceChoices, setAudienceChoices] = useState<AudienceChoiceId[]>([]);

  useEffect(() => {
    if (seen) document.documentElement.dataset.welcomeSeen = "1";
  }, [seen]);

  const selection = useMemo<WelcomeFilterSelection>(() => {
    const categories: string[] = [];
    for (const ch of audienceChoices) {
      if (ch === "kids_youth") categories.push("kids", "youth");
      else if (ch === "elite") categories.push("elite", "u23");
      else categories.push("amateur");
    }
    return { disciplines, categories };
  }, [disciplines, audienceChoices]);

  const hasFilters =
    selection.disciplines.length > 0 ||
    selection.categories.length > 0;

  const matchCount = useMemo(() => {
    if (!hasFilters) return events.length;
    return events.filter((ev) => {
      if (selection.disciplines.length > 0 && !matchesDisciplineFilter(ev.disciplines, selection.disciplines)) {
        return false;
      }
      if (selection.categories.length > 0 && !ageCategoryMatch(ev, selection.categories)) {
        return false;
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
      className="pointer-events-auto fixed z-40 hidden max-h-[calc(100dvh-3rem)] overflow-y-auto overscroll-contain rounded-xl border bg-background shadow-lg md:right-6 md:bottom-6 md:block md:w-[23rem]"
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
          className="h-28 w-full object-cover outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10"
        />
      </picture>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={messages.close}
        onClick={dismiss}
        className="absolute right-2 top-2 rounded-full bg-black/35 text-white [@media(hover:hover)_and_(pointer:fine)]:hover:bg-black/55 [@media(hover:hover)_and_(pointer:fine)]:hover:text-white"
      >
        <X />
      </Button>

      <div className="p-5">
        <p id="letsrace-welcome-title" className="text-xl leading-tight font-semibold tracking-tight text-balance">
          {messages.introTitle}
        </p>
        <p className="mt-1.5 text-sm leading-snug text-pretty text-muted-foreground">
          {messages.introBody}
        </p>

        <fieldset className="mt-5">
          <legend className="text-xs font-medium">{messages.disciplines}</legend>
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
                    "inline-flex items-center gap-1.5 min-h-8 rounded-lg border px-2 py-1 text-xs font-medium transition-colors",
                    active
                      ? "border-foreground bg-foreground text-background"
                      : "border-border bg-card text-foreground/85 hover:border-foreground/40",
                  )}
                >
                  <span
                    aria-hidden="true"
                    className="size-2 rounded-full"
                    style={{ backgroundColor: opt.color }}
                  />
                  {c.disciplines[opt.id]}
                </button>
              );
            })}
          </div>
        </fieldset>
        <fieldset className="mt-3.5">
          <legend className="text-xs font-medium">{messages.audience}</legend>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {(["amateur", "kids_youth", "elite"] as const).map((id) => {
              const active = audienceChoices.includes(id);
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setAudienceChoices((prev) => toggleIn(prev, id))}
                  className={cn(
                    "min-h-8 rounded-lg border px-2 py-1 text-xs font-medium transition-colors",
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
        </fieldset>

        <Button type="button" className="mt-5 w-full" onClick={applyAndDismiss}>
          {hasFilters && !loading ? c.showFiltered(matchCount) : messages.introDismiss}
        </Button>
      </div>
    </aside>
  );
}
