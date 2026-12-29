"use client";

import { toast } from "sonner";
import { useState, useSyncExternalStore } from "react";
import { AlertDialog } from "@/components/ui/alert-dialog";
import { PlanDiscardContent } from "@/components/account/plan-discard-button";
import { Segmented, SegmentedItem } from "@/components/ui/segmented";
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
import { messagesFor, type Locale } from "@/lib/i18n/messages";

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
  const [confirmId, setConfirmId] = useState<string | null>(null);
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

  const activeStatus: CardStatus = inPlan ? (status ?? "going") : "none";
  const showNote = activeStatus !== "none" || note.trim().length > 0;

  async function pickStatus(next: CardStatus) {
    if (next === "none") {
      if (inPlan && authed) {
        const { createBrowserSupabase } = await import("@/lib/supabase/browser");
        const { removeFromPlan } = await import("@/lib/planner-db");
        const supabase = createBrowserSupabase();
        const { data } = await supabase.auth.getUser();
        if (!data.user || !(await removeFromPlan({ supabase, userId: data.user.id, eventId }))) {
          toast.error(messagesFor(locale).saveFailed);
          return;
        }
      }
      setRaceStatus(eventId, null);
      if (inPlan) removeLocalSavedRace(eventId);
      return;
    }
    if (!inPlan) {
      const result = await saveRace({
        eventId,
        name: raceName,
        slug,
        startDate,
        place: place ?? undefined,
        status: next,
        locale,
      });
      if (result !== "saved") return;
    }
    setRaceStatus(eventId, next);
  }

  return (
    <div className="@container">
      <Segmented
        className="w-full max-@[19rem]:grid max-@[19rem]:h-auto max-@[19rem]:grid-cols-2"
        value={activeStatus}
        aria-label={messagesFor(locale).planFilterStatus}
        onValueChange={(v) => {
          if (v === "none" && authed && inPlan) setConfirmId(eventId);
          else void pickStatus(v as CardStatus);
        }}
      >
        {STATUSES.map((st) => (
          <SegmentedItem
            key={st}
            value={st}
            className="flex-auto px-1 text-xs max-@[19rem]:min-h-9 @[28rem]:text-sm"
          >
            {c[st]}
          </SegmentedItem>
        ))}
      </Segmented>

      {confirmId === eventId && authed ? (
        <AlertDialog open onOpenChange={(open) => { if (!open) setConfirmId(null); }}>
          <PlanDiscardContent locale={locale} eventName={raceName} onConfirm={() => void pickStatus("none")} />
        </AlertDialog>
      ) : null}
      {showNote ? (
        <Textarea
          value={note}
          onChange={(e) => setRaceNote(eventId, e.target.value)}
          rows={compact ? 1 : 2}
          maxLength={1000}
          placeholder={c.placeholder}
          aria-label={c.placeholder}
          className={cn(
            "bg-background",
            compact ? "mt-2 min-h-10" : "mt-2 min-h-16",
          )}
        />
      ) : null}
    </div>
  );
}
