"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { ArrowLeft, ArrowRight, Flag, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { EventListItem } from "@/lib/events";
import { countryDisplayName, PUBLIC_COUNTRY_CODES, sortCountryCodes } from "@/lib/geo/europe";
import { asLocale, type Locale } from "@/lib/i18n/messages";
import { disciplineColor } from "@/lib/map-visuals";
import { ageCategoryMatch, matchesDisciplineFilter } from "@/lib/taxonomy";
import { markWelcomeSeen, readWelcomeSeen, subscribeWelcome } from "@/lib/welcome";
import { cn } from "@/lib/utils";

export type WelcomeFilterSelection = {
  disciplines: string[];
  country: string[];
  levels: string[];
  categories: string[];
};

type Step = 0 | 1 | 2;

type LevelChoiceId = "amateur" | "kids_youth" | "elite" | "pro";

const DISCIPLINE_OPTIONS = [
  { id: "road", color: disciplineColor(["road"]) },
  { id: "mtb", color: disciplineColor(["mtb"]) },
  { id: "gravel", color: disciplineColor(["gravel"]) },
  { id: "cyclocross", color: disciplineColor(["cyclocross"]) },
] as const;

const COPY: Record<
  Locale,
  {
    skip: string;
    back: string;
    multiHint: string;
    step1Title: string;
    step1Next: string;
    step2Title: string;
    step2Hint: string;
    step2Next: string;
    step3Title: string;
    step3Note: string;
    showRaces: string;
    racesForYou: (n: number) => string;
    disciplines: Record<(typeof DISCIPLINE_OPTIONS)[number]["id"], { label: string; desc: string }>;
    levels: Record<LevelChoiceId, { label: string; desc: string }>;
  }
> = {
  cs: {
    skip: "Přeskočit",
    back: "Zpět",
    multiHint: "Můžeš vybrat i víc možností.",
    step1Title: "Co jezdíš?",
    step1Next: "Kde závodíš?",
    step2Title: "Kde závodíš?",
    step2Hint: "Vyber země, nebo nech prázdné pro celou Evropu.",
    step2Next: "Na jaké úrovni?",
    step3Title: "Na jaké úrovni jezdíš?",
    step3Note: "Filtry můžeš kdykoli změnit v horní liště.",
    showRaces: "Ukázat závody",
    racesForYou: (n) =>
      n === 1 ? "1 závod pro tebe" : n >= 2 && n <= 4 ? `${n} závody pro tebe` : `${n} závodů pro tebe`,
    disciplines: {
      road: { label: "Silnice", desc: "Gran fonda, silniční závody, časovky" },
      mtb: { label: "MTB", desc: "Maratony, XC, enduro, sjezd" },
      gravel: { label: "Gravel", desc: "Gravelové závody a ultra" },
      cyclocross: { label: "Cyklokros", desc: "Okruhy v blátě a na trávě" },
    },
    levels: {
      amateur: { label: "Hobby & Amatér", desc: "Maratony a závody pro všechny" },
      kids_youth: { label: "Děti a mládež", desc: "Dětské, žákovské a mládežnické kategorie" },
      elite: { label: "Elite", desc: "Licence elite nebo U23" },
      pro: { label: "Profi", desc: "UCI a profesionální závody" },
    },
  },
  en: {
    skip: "Skip",
    back: "Back",
    multiHint: "You can pick more than one.",
    step1Title: "What do you ride?",
    step1Next: "Where do you race?",
    step2Title: "Where do you race?",
    step2Hint: "Pick countries, or leave empty for all of Europe.",
    step2Next: "What level?",
    step3Title: "What level do you race?",
    step3Note: "You can adjust any filter in the top bar anytime.",
    showRaces: "Show races",
    racesForYou: (n) => (n === 1 ? "1 race for you" : `${n} races for you`),
    disciplines: {
      road: { label: "Road", desc: "Gran fondos, road races, time trials" },
      mtb: { label: "MTB", desc: "Marathons, XC, enduro, downhill" },
      gravel: { label: "Gravel", desc: "Gravel races and ultra events" },
      cyclocross: { label: "Cyclocross", desc: "Mud and grass circuits" },
    },
    levels: {
      amateur: { label: "Hobby & Amateur", desc: "Open marathons and amateur races" },
      kids_youth: { label: "Kids & Youth", desc: "Children and junior categories" },
      elite: { label: "Elite", desc: "Elite or U23 licence racing" },
      pro: { label: "Pro", desc: "UCI and professional races" },
    },
  },
  sk: {
    skip: "Preskočiť",
    back: "Späť",
    multiHint: "Môžeš vybrať aj viac možností.",
    step1Title: "Čo jazdíš?",
    step1Next: "Kde pretekáš?",
    step2Title: "Kde pretekáš?",
    step2Hint: "Vyber krajiny alebo nechaj prázdne pre celú Európu.",
    step2Next: "Na akej úrovni?",
    step3Title: "Na akej úrovni jazdíš?",
    step3Note: "Filtre môžeš kedykoľvek zmeniť v hornej lište.",
    showRaces: "Ukázať preteky",
    racesForYou: (n) =>
      n === 1 ? "1 pretek pre teba" : `${n} pretekov pre teba`,
    disciplines: {
      road: { label: "Cesta", desc: "Gran fondá, cestné preteky, časovky" },
      mtb: { label: "MTB", desc: "Maratóny, XC, enduro, zjazd" },
      gravel: { label: "Gravel", desc: "Gravelové preteky a ultra" },
      cyclocross: { label: "Cyklokros", desc: "Okruhy v blate a na tráve" },
    },
    levels: {
      amateur: { label: "Hobby & Amatér", desc: "Maratóny a preteky pre všetkých" },
      kids_youth: { label: "Deti a mládež", desc: "Detské, žiacke a mládežnícke kategórie" },
      elite: { label: "Elite", desc: "Licencia elite alebo U23" },
      pro: { label: "Profi", desc: "UCI a profesionálne preteky" },
    },
  },
  pl: {
    skip: "Pomiń",
    back: "Wstecz",
    multiHint: "Możesz wybrać więcej niż jedną opcję.",
    step1Title: "Na czym jeździsz?",
    step1Next: "Gdzie się ścigasz?",
    step2Title: "Gdzie się ścigasz?",
    step2Hint: "Wybierz kraje lub zostaw puste dla całej Europy.",
    step2Next: "Jaki poziom?",
    step3Title: "Na jakim poziomie startujesz?",
    step3Note: "Filtry możesz w każdej chwili zmienić w górnym pasku.",
    showRaces: "Pokaż wyścigi",
    racesForYou: (n) => (n === 1 ? "1 wyścig dla Ciebie" : `${n} wyścigów dla Ciebie`),
    disciplines: {
      road: { label: "Szosa", desc: "Gran fondo, wyścigi szosowe, czasówki" },
      mtb: { label: "MTB", desc: "Maratony, XC, enduro, zjazd" },
      gravel: { label: "Gravel", desc: "Wyścigi gravelowe i ultra" },
      cyclocross: { label: "Przełaje", desc: "Rundy w błocie i na trawie" },
    },
    levels: {
      amateur: { label: "Hobby & Amator", desc: "Maratony i wyścigi dla wszystkich" },
      kids_youth: { label: "Dzieci i młodzież", desc: "Kategorie dziecięce i młodzieżowe" },
      elite: { label: "Elita", desc: "Licencja elita lub U23" },
      pro: { label: "Pro", desc: "Wyścigi UCI i zawodowe" },
    },
  },
  de: {
    skip: "Überspringen",
    back: "Zurück",
    multiHint: "Mehrfachauswahl möglich.",
    step1Title: "Was fährst du?",
    step1Next: "Wo fährst du?",
    step2Title: "Wo fährst du Rennen?",
    step2Hint: "Wähle Länder oder lass es leer für ganz Europa.",
    step2Next: "Welches Niveau?",
    step3Title: "Auf welchem Niveau fährst du?",
    step3Note: "Du kannst alle Filter jederzeit oben anpassen.",
    showRaces: "Rennen anzeigen",
    racesForYou: (n) => `${n} Rennen für dich`,
    disciplines: {
      road: { label: "Straße", desc: "Gran Fondos, Straßenrennen, Zeitfahren" },
      mtb: { label: "MTB", desc: "Marathons, XC, Enduro, Downhill" },
      gravel: { label: "Gravel", desc: "Gravel-Rennen und Ultra-Events" },
      cyclocross: { label: "Cyclocross", desc: "Rundkurse im Matsch und Gras" },
    },
    levels: {
      amateur: { label: "Hobby & Amateur", desc: "Marathons und Jedermannrennen" },
      kids_youth: { label: "Kinder & Jugend", desc: "Kinder-, Schüler- und Jugendklassen" },
      elite: { label: "Elite", desc: "Elite- oder U23-Lizenz" },
      pro: { label: "Profi", desc: "UCI- und Profirennen" },
    },
  },
};

function toggleIn<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((x) => x !== value) : [...list, value];
}

/**
 * Interactive 3-step first-visit welcome card that sets initial map filters
 * (discipline, country, level/age) with a live matching race count.
 *
 * Non-blocking and hidden on returning visits via `WELCOME_SEEN_BOOT_SCRIPT`
 * before React hydrates.
 */
export function WelcomeCard({
  locale: rawLocale,
  events,
  onApplyFilters,
}: {
  locale: string;
  events: EventListItem[];
  onApplyFilters: (selection: WelcomeFilterSelection) => void;
}) {
  const locale = asLocale(rawLocale);
  const c = COPY[locale];
  const seen = useSyncExternalStore(subscribeWelcome, readWelcomeSeen, () => false);

  const [step, setStep] = useState<Step>(0);
  const [disciplines, setDisciplines] = useState<string[]>([]);
  const [countries, setCountries] = useState<string[]>([]);
  const [levelChoices, setLevelChoices] = useState<LevelChoiceId[]>([]);

  useEffect(() => {
    if (seen) document.documentElement.dataset.welcomeSeen = "1";
  }, [seen]);

  const sortedCountries = useMemo(
    () => sortCountryCodes([...PUBLIC_COUNTRY_CODES], locale),
    [locale],
  );

  const selection = useMemo<WelcomeFilterSelection>(() => {
    const levels: string[] = [];
    const categories: string[] = [];
    for (const ch of levelChoices) {
      if (ch === "kids_youth") {
        categories.push("kids", "youth");
      } else {
        levels.push(ch);
      }
    }
    return { disciplines, country: countries, levels, categories };
  }, [disciplines, countries, levelChoices]);

  const matchCount = useMemo(() => {
    return events.filter((ev) => {
      if (selection.disciplines.length > 0 && !matchesDisciplineFilter(ev.disciplines, selection.disciplines)) {
        return false;
      }
      if (selection.country.length > 0) {
        const cc = ev.location?.countryCode?.toUpperCase();
        if (!cc || !selection.country.includes(cc)) return false;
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
  }, [events, selection]);

  if (seen) return null;

  function dismiss() {
    markWelcomeSeen();
  }

  function finish() {
    if (
      selection.disciplines.length > 0 ||
      selection.country.length > 0 ||
      selection.levels.length > 0 ||
      selection.categories.length > 0
    ) {
      onApplyFilters(selection);
    }
    markWelcomeSeen();
  }

  return (
    <aside
      id="letsrace-welcome"
      aria-labelledby="letsrace-welcome-title"
      className="pointer-events-auto fixed z-40 hidden overflow-hidden rounded-2xl border bg-background/95 shadow-2xl backdrop-blur md:bottom-6 md:right-6 md:block md:w-[30rem]"
    >
      <div className="h-1 w-full bg-amber-400" />
      <div className="p-5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-1.5" aria-hidden="true">
            {([0, 1, 2] as const).map((i) => (
              <span
                key={i}
                className={cn(
                  "h-1.5 w-7 rounded-full transition-colors",
                  i <= step ? "bg-foreground" : "bg-muted",
                )}
              />
            ))}
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={dismiss}
              className="text-xs font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
            >
              {c.skip}
            </button>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={c.skip}
              onClick={dismiss}
              className="text-muted-foreground"
            >
              <X className="size-3.5" />
            </Button>
          </div>
        </div>

        {step === 0 ? (
          <div className="mt-3">
            <h2 id="letsrace-welcome-title" className="text-lg font-bold tracking-tight">
              {c.step1Title}
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">{c.multiHint}</p>
            <div className="mt-3.5 grid grid-cols-2 gap-2.5">
              {DISCIPLINE_OPTIONS.map((opt) => {
                const selected = disciplines.includes(opt.id);
                const t = c.disciplines[opt.id];
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setDisciplines((prev) => toggleIn(prev, opt.id))}
                    className={cn(
                      "flex flex-col overflow-hidden rounded-xl border text-left transition-colors",
                      selected
                        ? "border-foreground bg-accent/70 ring-1 ring-foreground"
                        : "border-border bg-card hover:border-foreground/40",
                    )}
                  >
                    <span className="h-1 w-full" style={{ backgroundColor: opt.color }} />
                    <span className="p-3">
                      <span className="block text-sm font-semibold text-foreground">{t.label}</span>
                      <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">
                        {t.desc}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : step === 1 ? (
          <div className="mt-3">
            <h2 id="letsrace-welcome-title" className="text-lg font-bold tracking-tight">
              {c.step2Title}
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">{c.step2Hint}</p>
            <div className="mt-3.5 flex flex-wrap gap-2">
              {sortedCountries.map((code) => {
                const selected = countries.includes(code);
                return (
                  <button
                    key={code}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setCountries((prev) => toggleIn(prev, code))}
                    className={cn(
                      "inline-flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors",
                      selected
                        ? "border-foreground bg-foreground text-background"
                        : "border-border bg-card text-foreground hover:border-foreground/40",
                    )}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element -- tiny local SVG flag */}
                    <img
                      src={`/flags/${code.toLowerCase()}.svg`}
                      alt=""
                      aria-hidden="true"
                      width={16}
                      height={12}
                      className="h-3 w-4 shrink-0 rounded-[2px] object-cover ring-1 ring-black/10"
                    />
                    {countryDisplayName(code, locale)}
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="mt-3">
            <h2 id="letsrace-welcome-title" className="text-lg font-bold tracking-tight">
              {c.step3Title}
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">{c.multiHint}</p>
            <div className="mt-3.5 grid grid-cols-2 gap-2.5">
              {(["amateur", "kids_youth", "elite", "pro"] as const).map((id) => {
                const selected = levelChoices.includes(id);
                const t = c.levels[id];
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setLevelChoices((prev) => toggleIn(prev, id))}
                    className={cn(
                      "flex flex-col rounded-xl border p-3 text-left transition-colors",
                      selected
                        ? "border-foreground bg-accent/70 ring-1 ring-foreground"
                        : "border-border bg-card hover:border-foreground/40",
                    )}
                  >
                    <span className="text-sm font-semibold text-foreground">{t.label}</span>
                    <span className="mt-0.5 text-xs leading-snug text-muted-foreground">
                      {t.desc}
                    </span>
                  </button>
                );
              })}
            </div>
            <p className="mt-2.5 text-[11px] text-muted-foreground">{c.step3Note}</p>
          </div>
        )}

        <div className="mt-4 flex items-center justify-between gap-3 border-t pt-3.5">
          <div className="flex items-center gap-2">
            {step > 0 ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setStep((s) => (s > 0 ? ((s - 1) as Step) : s))}
              >
                <ArrowLeft className="size-3.5" />
                {c.back}
              </Button>
            ) : null}
            {step < 2 ? (
              <Button
                type="button"
                size="sm"
                onClick={() => setStep((s) => ((s + 1) as Step))}
              >
                {step === 0 ? c.step1Next : c.step2Next}
                <ArrowRight className="size-3.5" />
              </Button>
            ) : (
              <Button type="button" size="sm" onClick={finish}>
                {c.showRaces}
                <ArrowRight className="size-3.5" />
              </Button>
            )}
          </div>

          <span className="inline-flex items-center gap-1.5 text-xs font-semibold tabular-nums text-muted-foreground">
            <Flag className="size-3.5" aria-hidden="true" />
            {c.racesForYou(matchCount)}
          </span>
        </div>
      </div>
    </aside>
  );
}
