"use client";

import Link from "next/link";
import { EventRowBody } from "@/components/explore/event-row-body";
import { ExternalLink } from "lucide-react";
import { PlanDiscardButton } from "@/components/account/plan-discard-button";
import { PlanStatusToggle } from "@/components/account/plan-status-toggle";
import { memberLabel } from "@/components/account/race-plan-controls";
import { Button } from "@/components/ui/button";
import { planRaceDates } from "@/lib/i18n/dates";
import { messagesFor } from "@/lib/i18n/messages";
import { eventMapPath } from "@/lib/event-url";
import { disciplineColor } from "@/lib/map-visuals";
import type { EventPlan, PlanMemberStatus, PlannerMember } from "@/lib/planner";
import { disciplineLabel } from "@/lib/i18n/taxonomy";
import { cn } from "@/lib/utils";
import { riderLines } from "@/components/race/rider-category-line";

/**
 * One race in the plan, on one row, on every screen.
 *
 * There were two of these — a table for desktop whose paid column had to be
 * scrolled sideways to reach, and a stack of cards for phones, each with a
 * header, a body and a footer for a race that is three facts and three
 * switches. They said the same thing twice and drifted apart every time either
 * changed.
 *
 * The shape is the one the map list settled on: name, then the details under
 * it in a quieter size, with the discipline as a coloured edge rather than a
 * dot that reads like an unread badge. What is different here is the right
 * side, because this is the screen where you actually mark the family in.
 */
export function PlanRow({
  locale,
  plan,
  members,
  busy,
  muted,
  note,
  guestStatus,
  showDate = true,
  onStatusChange,
  onDiscard,
}: {
  locale: string;
  plan: EventPlan;
  members: PlannerMember[];
  busy?: boolean;
  muted?: boolean;
  /** False under a date heading that already says which day this is. */
  showDate?: boolean;
  /** What this race is waiting for, when it is being shown as a job. */
  note?: string;
  guestStatus?: React.ReactNode;
  onStatusChange: (memberId: string, status: PlanMemberStatus) => void;
  onDiscard: () => void;
}) {
  const t = messagesFor(locale);
  const disc =
    disciplineLabel(plan.event.disciplines[0] ?? "", locale);
  const meta = [
    showDate ? planRaceDates(plan.event, locale, "short") : null,
    [plan.event.place, plan.event.countryCode].filter(Boolean).join(" · "),
    disc,
  ]
    .filter(Boolean)
    .join(" · ");
  // Which category each rider starts in and what it costs, under the race's name.
  const riders = members.flatMap((m) => (m.birthYear ? [{ id: m.id, name: m.name, birthYear: m.birthYear, isSelf: m.isSelf, gender: m.gender ?? null }] : []));
  const categoryLines = plan.event.riderFacts && riders.length
    ? riderLines(riders, { ...plan.event.riderFacts, startDate: plan.event.startDate, disciplines: plan.event.disciplines }, locale)
    : [];
  const href = eventMapPath(locale, {
    slug: plan.event.slug,
    startDate: plan.event.startDate,
    endDate: plan.event.endDate,
  });

  const actions = (
    <>
      {guestStatus}
      {!guestStatus && plan.event.registrationUrl ? (
        <Button asChild variant="ghost" size="icon-sm" aria-label={t.register}>
          <a href={plan.event.registrationUrl} target="_blank" rel="noopener noreferrer">
            <ExternalLink />
          </a>
        </Button>
      ) : null}
      <PlanDiscardButton
        locale={locale}
        eventName={plan.event.name}
        disabled={busy}
        iconOnly
        onConfirm={onDiscard}
      />
    </>
  );

  if (guestStatus) {
    const { event } = plan;
    return (
      <div className="flex items-center gap-2 pr-2 md:pr-4">
        <Link href={href} prefetch={false} data-keyboard-item className="race-row-link min-w-0 flex-1 pr-1! max-md:[&_.race-row-name]:line-clamp-2">
          <EventRowBody
            compact
            event={{
              ...event,
              location: { municipality: event.place, name: null, countryCode: event.countryCode },
            }}
            locale={locale}
            factsLabel={note}
          />
        </Link>
        <div className="flex shrink-0 items-center gap-1">{actions}</div>
      </div>
    );
  }

  return (
    <div
      className={cn(
        // A row of columns on a wide screen, the same columns as the heading
        // above; on a phone the name takes a line and the riders wrap under it.
        "relative flex flex-wrap items-center gap-x-4 gap-y-2 py-3 pl-4 pr-2 md:grid md:gap-x-3 md:pl-6 md:pr-4",
        "md:[grid-template-columns:var(--plan-cols)]",
        muted && "opacity-70",
      )}
    >
      <span
        aria-hidden
        className="absolute inset-y-3 left-0 w-[3px] rounded-full md:left-2"
        style={{ background: disciplineColor(plan.event.disciplines) }}
      />
      <div className="flex min-w-0 flex-1 basis-56 items-start gap-1 md:basis-auto">
        <div className="min-w-0 flex-1">
          <Link
            href={href}
            data-keyboard-item
            className="block text-sm font-medium leading-snug wrap-anywhere hover:underline"
          >
            {plan.event.name}
          </Link>
          <span className="mt-0.5 block truncate text-xs leading-snug text-muted-foreground">
            {note ? <span className="font-medium text-foreground">{note} · </span> : null}
            {meta}
          </span>
          {categoryLines.map((line) => (
            <span key={line.id} className="mt-0.5 block text-xs leading-snug" data-rider-categories>
              <span className="font-medium text-sky-700 dark:text-sky-300">{line.name}</span>{" "}
              <span className="text-muted-foreground">{line.categories}</span>
              {line.fee ? <span className="text-muted-foreground"> · {line.fee}</span> : null}
            </span>
          ))}
        </div>
        <div className="flex shrink-0 items-center sm:hidden">{actions}</div>
      </div>

      {members.map((m) => (
        <div key={m.id} className="flex w-full min-w-0 items-center gap-1.5 md:w-auto">
          {/* The heading names the rider on a wide screen; on a phone there is none. */}
          <span className="w-14 shrink-0 truncate text-xs text-muted-foreground md:hidden">{memberLabel(m, t)}</span>
          <PlanStatusToggle
            locale={locale}
            value={plan.memberStatus[m.id] ?? "none"}
            disabled={busy}
            memberName={memberLabel(m, t)}
            eventName={plan.event.name}
            onChange={(next) => onStatusChange(m.id, next)}
          />
        </div>
      ))}
      <div className="hidden shrink-0 items-center justify-end sm:flex">{actions}</div>
    </div>
  );
}

/** The column template the heading and every row share: race, one per rider, actions. */
export function planColumns(memberCount: number): string {
  if (!memberCount) return "minmax(0,1fr) auto";
  return `minmax(0,1fr) repeat(${memberCount}, minmax(9rem,11rem)) 5rem`;
}
