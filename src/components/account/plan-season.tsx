"use client";

import { useState } from "react";
import Link from "next/link";
import { parseAsStringLiteral, useQueryState } from "nuqs";
import { CalendarDays, CalendarOff, History, List, MapPinned, Sheet, Undo2 } from "lucide-react";
import { GuestAgenda, PlanAgenda } from "@/components/account/plan-agenda";
import { PlanMonthView } from "@/components/account/plan-month-view";
import { PlanFeedSubscribe } from "@/components/account/plan-feed-subscribe";
import { MonthToolbar } from "@/components/calendar/month-calendar";
import { PlanRaces } from "@/components/account/plan-races";
import { Button } from "@/components/ui/button";
import { Segmented, SegmentedItem } from "@/components/ui/segmented";
import { formatDayHeading } from "@/lib/i18n/dates";
import { messagesFor } from "@/lib/i18n/messages";
import { todayIso } from "@/lib/date-presets";
import { monthStart } from "@/lib/plan-month";
import {
  type BlockedDay,
  type EventPlan,
  type PlanMemberStatus,
  type PlannerMember,
} from "@/lib/planner";

// What is ahead, what has been, the season as a sheet — a day per row, a
// rider per column (it keeps the `list` value old links use) — and the month.
const VIEWS = ["upcoming", "past", "list", "calendar"] as const;

/**
 * The season, and it is the page's centre of gravity.
 *
 * It was a row of weekend tiles: the right shape for one question — is
 * Saturday free — and the wrong one for the rest. A Wednesday criterium had
 * nowhere to sit, a month with one race looked like a month with five, and
 * picking anything picked a whole weekend.
 *
 * Two views of the same days now. The month is for seeing the shape of a
 * season at a glance. The rows are the shape people already keep this in: a
 * day per line, a rider per column, every day present whether anything is on
 * it or not. Both select a single day, because a day is what a race is on.
 */
export function PlanSeason({
  locale,
  plans,
  past,
  guestStatuses,
  members,
  busyWeekdays,
  blocked,
  selected,
  busyId,
  onSelectDay,
  onSetNote,
  onStatusChange,
  onDiscard,
  notes,
  userId,
}: {
  locale: string;
  /** Every race in the plan, past and future — both views show both. */
  plans: EventPlan[];
  past: EventPlan[];
  guestStatuses?: Record<string, React.ReactNode>;
  members: PlannerMember[];
  busyWeekdays: number[];
  blocked: Record<string, BlockedDay>;
  selected: string | null;
  busyId: string | null;
  onSelectDay: (day: string) => void;
  onSetNote: (day: string, note: string) => Promise<void> | void;
  onStatusChange: (eventId: string, memberId: string, status: PlanMemberStatus) => void;
  onDiscard: (eventId: string) => void;
  /** What each upcoming race is waiting for, by event id. */
  notes?: Record<string, string>;
  /** For the calendar subscription; without it the button is left out. */
  userId?: string | null;
}) {
  const today = todayIso();
  const [view] = useQueryState("view", parseAsStringLiteral(VIEWS).withDefault("upcoming"));
  const upcoming = plans.filter((p) => (p.event.endDate ?? p.event.startDate) >= today);
  const [month, setMonth] = useState(() => monthStart(selected ?? today));

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {view === "list" && guestStatuses ? (
        <GuestAgenda locale={locale} plans={plans} statuses={guestStatuses} notes={notes} />
      ) : view === "list" ? (
        <>
          <PlanAgenda
            locale={locale}
            plans={plans}
            members={members}
            blocked={blocked}
            busyWeekdays={busyWeekdays}
            selected={selected}
            onSelectDay={onSelectDay}
            onSetNote={onSetNote}
          />
          {selected ? (
            <DayBar
              locale={locale}
              day={selected}
              note={blocked[selected]?.note ?? null}
              onSetNote={(note) => onSetNote(selected, note)}
            />
          ) : null}
        </>
      ) : view === "calendar" ? (
        <>
          <MonthToolbar locale={locale} month={month} onMonth={setMonth}>
            {userId ? <PlanFeedSubscribe locale={locale} userId={userId} /> : null}
          </MonthToolbar>
          <PlanMonthView
            locale={locale}
            month={month}
            plans={plans}
            members={members}
            busyWeekdays={busyWeekdays}
            blocked={blocked}
            selectedDay={selected}
            onPickDay={onSelectDay}
            renderDayActions={(day) => (
              <DayBar
                key={day}
                locale={locale}
                day={day}
                note={blocked[day]?.note ?? null}
                onSetNote={(note) => onSetNote(day, note)}
                floating
              />
            )}
            fill
          />
        </>
      ) : (
        <PlanRaces
          guestStatuses={guestStatuses}
          locale={locale}
          // Newest first in the history: the race you just rode is the one you
          // come to mark in.
          upcoming={view === "past" ? [...past].reverse() : upcoming}
          past={view === "past"}
          hasPast={past.length > 0}
          notes={view === "past" && !guestStatuses ? undefined : notes}
          members={members}
          busyId={busyId}
          onStatusChange={onStatusChange}
          onDiscard={onDiscard}
        />
      )}
    </div>
  );
}

/**
 * Actions for the selected day, including days with nothing in the plan yet.
 */
function DayBar({
  locale,
  day,
  note,
  onSetNote,
  floating = false,
}: {
  locale: string;
  day: string;
  note: string | null;
  onSetNote: (note: string) => Promise<void> | void;
  floating?: boolean;
}) {
  const t = messagesFor(locale);
  const mapParams = new URLSearchParams({ dateFrom: day, dateTo: day });
  const [draft, setDraft] = useState(note ?? "");
  const [editing, setEditing] = useState(false);

  return (
    <div className={floating ? "flex w-64 max-w-[calc(100vw-1.5rem)] flex-col gap-1 p-2 text-sm" : "flex flex-wrap items-center gap-2 border-t px-4 py-2 text-sm"}>
      <span className="tabular-nums text-muted-foreground first-letter:uppercase">
        {formatDayHeading(day, locale)}
      </span>
      <Button asChild variant={floating ? "ghost" : "outline"} size="sm" className={floating ? "justify-start" : undefined}>
        <Link href={`/${locale}?${mapParams}`}>
          <MapPinned data-icon="inline-start" aria-hidden />
          {t.planFindRacesOnMap}
        </Link>
      </Button>
      {editing ? (
        <input
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => {
            setEditing(false);
            if (draft.trim() !== (note ?? "")) void onSetNote(draft.trim());
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
            if (e.key === "Escape") {
              setDraft(note ?? "");
              setEditing(false);
            }
          }}
          placeholder={t.weekendTakenNote}
          aria-label={t.weekendTakenNote}
          className="h-8 rounded-md border bg-background px-2 text-sm outline-none focus-visible:border-ring"
        />
      ) : note ? (
        <>
          <span className="flex items-center gap-1 text-muted-foreground">
            <CalendarOff className="size-3.5" aria-hidden />
            {note}
          </span>
          <Button type="button" variant={floating ? "ghost" : "outline"} size="sm" className={floating ? "justify-start" : undefined} onClick={() => void onSetNote("")}>
            <Undo2 data-icon="inline-start" />
            {t.weekendFreeAgain}
          </Button>
        </>
      ) : (
        <Button
          type="button"
          variant={floating ? "ghost" : "outline"}
          className={floating ? "justify-start" : undefined}
          size="sm"
          onClick={() => {
            setDraft("");
            setEditing(true);
          }}
        >
          <CalendarOff data-icon="inline-start" />
          {t.weekendTakenAction}
        </Button>
      )}
    </div>
  );
}

/**
 * The three views of the season, for the page header — the same place the
 * list and the calendar keep their controls. It shares the `view` query
 * parameter with `PlanSeason`, so the two never disagree.
 */
export function PlanViewToggle({ locale }: { locale: string }) {
  const t = messagesFor(locale);
  const [view, setView] = useQueryState("view", parseAsStringLiteral(VIEWS).withDefault("upcoming"));
  return (
    <div className="flex items-center gap-2">
      <Segmented
        size="sm"
        value={view}
        onValueChange={(v) => void setView(v as (typeof VIEWS)[number])}
      >
        <SegmentedItem className="flex-auto" value="upcoming" aria-label={t.planViewUpcoming}>
          <List data-icon="inline-start" />
          <span className="max-sm:sr-only">{t.planViewUpcoming}</span>
        </SegmentedItem>
        <SegmentedItem className="flex-auto" value="list" aria-label={t.planViewList}>
          <Sheet data-icon="inline-start" />
          <span className="max-sm:sr-only">{t.planViewList}</span>
        </SegmentedItem>
        <SegmentedItem className="flex-auto" value="calendar" aria-label={t.planViewCalendar}>
          <CalendarDays data-icon="inline-start" />
          <span className="max-sm:sr-only">{t.planViewCalendar}</span>
        </SegmentedItem>
      </Segmented>
      {/* History is the record, not a way of looking at the season: its own group. */}
      <Segmented
        size="sm"
        value={view}
        onValueChange={(v) => void setView(v as (typeof VIEWS)[number])}
      >
        <SegmentedItem className="flex-auto" value="past" aria-label={t.planViewPast}>
          <History data-icon="inline-start" />
          <span className="max-sm:sr-only">{t.planViewPast}</span>
        </SegmentedItem>
      </Segmented>
    </div>
  );
}
