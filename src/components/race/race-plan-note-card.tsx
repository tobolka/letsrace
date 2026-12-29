"use client";

import { useSyncExternalStore } from "react";
import {
  readRaceNote,
  readRaceStatus,
  setRaceNote,
  setRaceStatus,
  subscribeGuestPlan,
  type GuestRaceStatus,
} from "@/lib/guest-plan";
import {
  getSavedRaces,
  getServerSavedRaces,
  removeLocalSavedRace,
  saveRace,
  subscribeSavedRaces,
} from "@/lib/saved-races";
import { cn } from "@/lib/utils";
import type { Locale } from "@/lib/i18n/messages";

type CardStatus = "none" | GuestRaceStatus;

const COPY: Record<
  Locale,
  {
    none: string;
    maybe: string;
    going: string;
    registered: string;
    placeholder: string;
    savedLocal: string;
    savedAccount: string;
  }
> = {
  cs: {
    none: "Nejedu",
    maybe: "Možná",
    going: "Jedu",
    registered: "Přihlášeno",
    placeholder: "Poznámka: ubytování, odvoz, cílový čas…",
    savedLocal: "Uloženo v tomto prohlížeči",
    savedAccount: "Poznámka uložena v tomto prohlížeči",
  },
  en: {
    none: "Not going",
    maybe: "Maybe",
    going: "Going",
    registered: "Entered",
    placeholder: "Note: accommodation, transport, target time…",
    savedLocal: "Saved in this browser",
    savedAccount: "Note saved in this browser",
  },
  sk: {
    none: "Nejdem",
    maybe: "Možno",
    going: "Idem",
    registered: "Prihlásený",
    placeholder: "Poznámka: ubytovanie, odvoz, cieľový čas…",
    savedLocal: "Uložené v tomto prehliadači",
    savedAccount: "Poznámka uložená v tomto prehliadači",
  },
  pl: {
    none: "Nie jadę",
    maybe: "Może",
    going: "Jadę",
    registered: "Zapisany",
    placeholder: "Notatka: nocleg, dojazd, cel czasowy…",
    savedLocal: "Zapisano w tej przeglądarce",
    savedAccount: "Notatka zapisana w tej przeglądarce",
  },
  de: {
    none: "Nicht dabei",
    maybe: "Vielleicht",
    going: "Bin dabei",
    registered: "Gemeldet",
    placeholder: "Notiz: Unterkunft, Anreise, Zielzeit…",
    savedLocal: "In diesem Browser gespeichert",
    savedAccount: "Notiz in diesem Browser gespeichert",
  },
};

const STATUSES: CardStatus[] = ["none", "maybe", "going", "registered"];

export function RacePlanNoteCard({
  eventId,
  raceName,
  slug,
  startDate,
  place,
  locale,
  onlyWhenSaved = false,
  compact = false,
}: {
  eventId: string;
  raceName: string;
  slug: string;
  startDate: string;
  place?: string | null;
  locale: Locale;
  /** On the map card: stay hidden until the race is added to the plan. */
  onlyWhenSaved?: boolean;
  compact?: boolean;
}) {
  const c = COPY[locale] ?? COPY.en;
  const { authed, ids } = useSyncExternalStore(subscribeSavedRaces, getSavedRaces, getServerSavedRaces);
  const inPlan = ids.has(eventId);
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
  const status = useSyncExternalStore(
    subscribeGuestPlan,
    () => readRaceStatus(eventId),
    () => null,
  );
  const note = useSyncExternalStore(
    subscribeGuestPlan,
    () => readRaceNote(eventId),
    () => "",
  );

  if (!mounted) return null;
  if (onlyWhenSaved && !inPlan) return null;

  const activeStatus: CardStatus = inPlan ? (status ?? "going") : (status ?? "none");
  const showNote = activeStatus !== "none" || note.trim().length > 0;

  async function pickStatus(next: CardStatus) {
    if (next === "none") {
      setRaceStatus(eventId, null);
      if (inPlan && !authed) {
        removeLocalSavedRace(eventId);
      }
      return;
    }
    setRaceStatus(eventId, next);
    if (!inPlan) {
      await saveRace({
        eventId,
        name: raceName,
        slug,
        startDate,
        place: place ?? undefined,
        status: next,
        locale,
      });
    }
  }

  return (
    <div
      className={cn(
        "rounded-xl border border-amber-200/80 bg-amber-50/70 dark:border-amber-900/50 dark:bg-amber-950/20",
        compact ? "p-2.5" : "mt-5 p-3.5",
      )}
    >
      <div className="grid grid-cols-4 gap-1 rounded-lg border border-border/80 bg-background p-1">
        {STATUSES.map((st) => {
          const active = activeStatus === st;
          return (
            <button
              key={st}
              type="button"
              aria-pressed={active}
              onClick={() => void pickStatus(st)}
              className={cn(
                "truncate rounded-md font-medium transition-colors",
                compact ? "px-1.5 py-1 text-xs" : "px-2.5 py-1.5 text-sm",
                active
                  ? "bg-foreground text-background shadow-xs"
                  : "text-foreground/75 hover:bg-muted hover:text-foreground",
              )}
            >
              {c[st]}
            </button>
          );
        })}
      </div>

      {showNote ? (
        <>
          <textarea
            value={note}
            onChange={(e) => setRaceNote(eventId, e.target.value)}
            rows={compact ? 2 : 3}
            maxLength={1000}
            placeholder={c.placeholder}
            aria-label={c.placeholder}
            className={cn(
              "w-full resize-y rounded-lg border border-border/80 bg-background text-foreground placeholder:text-muted-foreground focus:border-foreground focus:outline-none",
              compact ? "mt-2 px-2.5 py-1.5 text-xs" : "mt-2.5 px-3 py-2 text-sm",
            )}
          />
          <p className="mt-1.5 text-[11px] text-muted-foreground">
            {authed ? c.savedAccount : c.savedLocal}
          </p>
        </>
      ) : null}
    </div>
  );
}
