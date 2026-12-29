"use client";

import { useSyncExternalStore } from "react";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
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
  }
> = {
  cs: {
    none: "Nejedu",
    maybe: "Možná",
    going: "Jedu",
    registered: "Přihlášeno",
    placeholder: "Poznámka: ubytování, odvoz, cílový čas…",
  },
  en: {
    none: "Not going",
    maybe: "Maybe",
    going: "Going",
    registered: "Entered",
    placeholder: "Note: accommodation, transport, target time…",
  },
  sk: {
    none: "Nejdem",
    maybe: "Možno",
    going: "Idem",
    registered: "Prihlásený",
    placeholder: "Poznámka: ubytovanie, odvoz, cieľový čas…",
  },
  pl: {
    none: "Nie jadę",
    maybe: "Może",
    going: "Jadę",
    registered: "Zapisany",
    placeholder: "Notatka: nocleg, dojazd, cel czasowy…",
  },
  de: {
    none: "Nicht dabei",
    maybe: "Vielleicht",
    going: "Bin dabei",
    registered: "Gemeldet",
    placeholder: "Notiz: Unterkunft, Anreise, Zielzeit…",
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
        "rounded-xl border transition-colors",
        showNote
          ? "border-amber-200/80 bg-amber-50/55 dark:border-amber-900/40 dark:bg-amber-950/20"
          : "border-border bg-card",
        compact ? "p-2.5" : "mt-4 p-3",
      )}
    >
      <Tabs value={activeStatus} onValueChange={(v) => void pickStatus(v as CardStatus)}>
        <TabsList className="w-full">
          {STATUSES.map((st) => (
            <TabsTrigger
              key={st}
              value={st}
              className={compact ? "px-1.5 text-xs" : undefined}
            >
              {c[st]}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      {showNote ? (
        <Textarea
          value={note}
          onChange={(e) => setRaceNote(eventId, e.target.value)}
          rows={compact ? 2 : 3}
          maxLength={1000}
          placeholder={c.placeholder}
          aria-label={c.placeholder}
          className={cn(
            "bg-background",
            compact ? "mt-2 min-h-[58px] text-xs" : "mt-2.5 min-h-[76px] text-sm",
          )}
        />
      ) : null}
    </div>
  );
}
