"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import {
  readRaceNote,
  readRaceStatus,
  setRaceNote,
  setRaceStatus,
  type GuestRaceStatus,
} from "@/lib/guest-plan";
import { getSavedRaces, getServerSavedRaces, saveRace, subscribeSavedRaces } from "@/lib/saved-races";
import { cn } from "@/lib/utils";
import type { Locale } from "@/lib/i18n/messages";

const COPY: Record<
  Locale,
  {
    maybe: string;
    going: string;
    registered: string;
    placeholder: string;
    savedLocally: string;
  }
> = {
  cs: {
    maybe: "Možná",
    going: "Jedu",
    registered: "Přihlášeno",
    placeholder: "Poznámka: ubytování, odvoz, cílový čas…",
    savedLocally: "Uloženo v tomto prohlížeči",
  },
  sk: {
    maybe: "Možno",
    going: "Idem",
    registered: "Prihlásené",
    placeholder: "Poznámka: ubytovanie, odvoz, cieľový čas…",
    savedLocally: "Uložené v tomto prehliadači",
  },
  pl: {
    maybe: "Może",
    going: "Jadę",
    registered: "Zapisany",
    placeholder: "Notatka: nocleg, dojazd, cel czasowy…",
    savedLocally: "Zapisane w tej przeglądarce",
  },
  de: {
    maybe: "Vielleicht",
    going: "Bin dabei",
    registered: "Angemeldet",
    placeholder: "Notiz: Unterkunft, Anreise, Zielzeit…",
    savedLocally: "In diesem Browser gespeichert",
  },
  en: {
    maybe: "Maybe",
    going: "Going",
    registered: "Entered",
    placeholder: "Note: hotel, travel, target time…",
    savedLocally: "Saved in this browser",
  },
};

const STATUSES: GuestRaceStatus[] = ["maybe", "going", "registered"];

export function RacePlanNoteCard({
  eventId,
  raceName,
  slug,
  startDate,
  place,
  locale,
}: {
  eventId: string;
  raceName: string;
  slug: string;
  startDate: string;
  place?: string | null;
  locale: Locale;
}) {
  const c = COPY[locale] ?? COPY.en;
  const { authed, ids } = useSyncExternalStore(subscribeSavedRaces, getSavedRaces, getServerSavedRaces);
  const inPlan = ids.has(eventId);
  const [status, setStatus] = useState<GuestRaceStatus | null>(null);
  const [note, setNote] = useState("");
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
    setStatus(readRaceStatus(eventId));
    setNote(readRaceNote(eventId));
  }, [eventId]);

  const activeStatus = status ?? (inPlan ? "going" : null);

  async function pickStatus(next: GuestRaceStatus) {
    setStatus(next);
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

  function handleNoteChange(value: string) {
    setNote(value);
    setRaceNote(eventId, value);
  }

  if (!mounted) return null;

  return (
    <div className="mt-5 rounded-xl border border-amber-200/80 bg-amber-50/70 p-3.5 dark:border-amber-900/50 dark:bg-amber-950/20">
      <div className="grid grid-cols-3 gap-1 rounded-lg border border-border/80 bg-background p-1">
        {STATUSES.map((st) => {
          const active = activeStatus === st;
          return (
            <button
              key={st}
              type="button"
              aria-pressed={active}
              onClick={() => void pickStatus(st)}
              className={cn(
                "rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
                active
                  ? "bg-foreground text-background shadow-xs"
                  : "text-foreground/80 hover:bg-muted/70 hover:text-foreground",
              )}
            >
              {c[st]}
            </button>
          );
        })}
      </div>

      <textarea
        value={note}
        onChange={(e) => handleNoteChange(e.target.value)}
        placeholder={c.placeholder}
        rows={2}
        maxLength={1000}
        className="mt-2.5 w-full resize-y rounded-lg border border-border/80 bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
      />

      {authed === false && (inPlan || note.trim().length > 0) ? (
        <p className="mt-1.5 text-xs text-muted-foreground">{c.savedLocally}</p>
      ) : null}
    </div>
  );
}
