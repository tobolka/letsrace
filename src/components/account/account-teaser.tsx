"use client";

import { useState, useSyncExternalStore } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { addDays, format, startOfWeek } from "date-fns";
import { Bell, Check } from "lucide-react";
import { PlanSeason, PlanViewToggle } from "@/components/account/plan-season";
import { TeaserArt } from "@/components/account/teasers/teaser-art";
import { Button } from "@/components/ui/button";
import { todayIso } from "@/lib/date-presets";
import { dateFnsLocale } from "@/lib/i18n/dates";
import { asLocale, messagesFor, type Locale } from "@/lib/i18n/messages";
import { teaserMessagesFor, type TeaserKey } from "@/lib/i18n/teasers";
import {
  getGuestPlan,
  getServerGuestPlan,
  subscribeGuestPlan,
  type GuestRaceStatus,
} from "@/lib/guest-plan";
import { mergeEventPlans, type PlannerEvent } from "@/lib/planner";
import { removeLocalSavedRace } from "@/lib/saved-races";

const AuthDialog = dynamic(() =>
  import("@/components/account/auth-dialog").then((m) => ({ default: m.AuthDialog })),
);

/**
 * Which promise a page of the profile makes to somebody who is not signed in.
 * Matches both internal `/account/*` paths and localized public paths
 * (`/cs/muj-plan/doporuceni`, `/cs/muj-plan/jezdci`, etc.).
 */
export function teaserForPath(pathname: string): TeaserKey {
  if (/\/(recommendations|doporuceni|odporucania|rekomendacje|empfehlungen|alerts|upozorneni|upozornenia|powiadomienia|benachrichtigungen)(?:\/|$)/.test(pathname)) {
    return "discover";
  }
  if (/\/(riders|jezdci|jazdci|zawodnicy|fahrer)(?:\/|$)/.test(pathname)) {
    return "riders";
  }
  return "plan";
}

const GUEST_EXTRA: Record<
  Locale,
  {
    statuses: Record<GuestRaceStatus, string>;
    syncPoint: string;
    savedNote: (n: number) => string;
  }
> = {
  cs: {
    statuses: { maybe: "Možná", going: "Jedu", registered: "Přihlášeno" },
    syncPoint: "E-mail při přesunu, zrušení nebo 3 dny před zdražením startovného",
    savedNote: (n) =>
      n === 1
        ? "1 závod máš zatím uložený jen v tomto prohlížeči."
        : n >= 2 && n <= 4
          ? `${n} závody máš zatím uložené jen v tomto prohlížeči.`
          : `${n} závodů máš zatím uložených jen v tomto prohlížeči.`,
  },
  en: {
    statuses: { maybe: "Maybe", going: "Going", registered: "Entered" },
    syncPoint: "Email alerts if a race moves, cancels, or 3 days before fees rise",
    savedNote: (n) =>
      n === 1
        ? "1 race is currently saved only in this browser."
        : `${n} races are currently saved only in this browser.`,
  },
  sk: {
    statuses: { maybe: "Možno", going: "Idem", registered: "Prihlásený" },
    syncPoint: "E-mail pri presune, zrušení alebo 3 dni pred zdražením štartovného",
    savedNote: (n) =>
      n === 1
        ? "1 pretek máš zatiaľ uložený len v tomto prehliadači."
        : `${n} pretekov máš zatiaľ uložených len v tomto prehliadači.`,
  },
  pl: {
    statuses: { maybe: "Może", going: "Jadę", registered: "Zapisany" },
    syncPoint: "Powiadomienie e-mail przy zmianie terminu lub przed wzrostem wpisowego",
    savedNote: (n) =>
      n === 1
        ? "1 wyścig jest na razie zapisany tylko w tej przeglądarce."
        : `${n} wyścigów jest na razie zapisanych tylko w tej przeglądarce.`,
  },
  de: {
    statuses: { maybe: "Vielleicht", going: "Bin dabei", registered: "Gemeldet" },
    syncPoint: "E-Mail-Hinweis bei Terminänderung, Absage oder vor steigendem Startgeld",
    savedNote: (n) =>
      n === 1
        ? "1 Rennen ist bisher nur in diesem Browser gespeichert."
        : `${n} Rennen sind bisher nur in diesem Browser gespeichert.`,
  },
};

/**
 * What a page of the profile is for, shown to somebody who has not signed in.
 * When a guest already saved races in this browser and opens "My plan", renders
 * the real Let's Race `PlanSeason` (upcoming / sheet / calendar / past views)
 * alongside the full free-account value proposition.
 */
export function AccountTeaser({ locale: rawLocale, kind }: { locale: string; kind: TeaserKey }) {
  const locale = asLocale(rawLocale);
  const t = messagesFor(locale);
  const m = teaserMessagesFor(locale);
  const copy = m.teasers[kind];
  const [open, setOpen] = useState(false);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const guestPlan = useSyncExternalStore(subscribeGuestPlan, getGuestPlan, getServerGuestPlan);
  const df = dateFnsLocale(locale);
  const monday = startOfWeek(new Date(), { weekStartsOn: 1 });
  const weekdays = Array.from({ length: 7 }, (_, i) => format(addDays(monday, i), "EEEEE", { locale: df }));

  const today = todayIso();

  if (kind === "plan" && guestPlan.length > 0) {
    const extra = GUEST_EXTRA[locale];
    const eventsById: Record<string, PlannerEvent> = {};
    for (const item of guestPlan) {
      eventsById[item.eventId] = {
        id: item.eventId,
        name: item.name,
        startDate: item.startDate ?? today,
        endDate: null,
        slug: item.slug ?? item.eventId,
        level: null,
        classLabel: null,
        disciplines: [],
        place: item.place ?? null,
        countryCode: null,
        registrationUrl: null,
        websiteUrl: null,
      };
    }
    const plans = mergeEventPlans({
      eventsById,
      favoriteIds: guestPlan.map((i) => i.eventId),
      attendance: [],
    });
    const past = plans.filter((p) => p.event.startDate < today);
    const notes: Record<string, string> = {};
    for (const item of guestPlan) {
      const parts = [extra.statuses[item.status], item.note.trim()].filter(Boolean);
      if (parts.length > 0) notes[item.eventId] = parts.join(" · ");
    }

    return (
      <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">{t.myCalendar}</h1>
            <p className="mt-0.5 text-sm text-muted-foreground">{extra.savedNote(guestPlan.length)}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <PlanViewToggle locale={locale} />
            <Button size="sm" onClick={() => setOpen(true)}>
              <Bell data-icon="inline-start" />
              {m.cta}
            </Button>
          </div>
        </div>

        <PlanSeason
          locale={locale}
          plans={plans}
          past={past}
          members={[]}
          busyWeekdays={[]}
          blocked={{}}
          selected={selectedDay}
          busyId={null}
          onSelectDay={(day) => setSelectedDay((cur) => (cur === day ? null : day))}
          onSetNote={() => setOpen(true)}
          onStatusChange={() => setOpen(true)}
          onDiscard={(eventId) => removeLocalSavedRace(eventId)}
          notes={notes}
          userId={null}
        />

        {/* Full free-account value proposition in native Let's Race style */}
        <section className="rounded-xl border bg-surface/60 p-6 md:p-8">
          <span className="text-xs font-semibold tracking-[0.08em] text-brand uppercase">
            {copy.eyebrow}
          </span>
          <h2 className="mt-2 max-w-2xl text-xl font-semibold tracking-tight text-balance md:text-2xl">
            {copy.title}
          </h2>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-pretty text-muted-foreground">
            {copy.body}
          </p>

          <ul className="mt-5 grid gap-2.5 sm:grid-cols-2">
            {[extra.syncPoint, ...copy.points].map((point) => (
              <li key={point} className="flex items-start gap-2.5 text-sm">
                <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-brand/10 text-brand">
                  <Check className="size-3" strokeWidth={3} aria-hidden />
                </span>
                <span>{point}</span>
              </li>
            ))}
          </ul>

          <div className="mt-6 flex flex-wrap items-center gap-3">
            <Button onClick={() => setOpen(true)}>{m.cta}</Button>
            <Button asChild variant="ghost">
              <Link href={`/${locale}`}>{m.browse}</Link>
            </Button>
          </div>
        </section>

        {open ? (
          <AuthDialog open onClose={() => setOpen(false)} onSuccess={() => setOpen(false)} locale={locale} />
        ) : null}
      </div>
    );
  }

  return (
    <div className="m-auto grid w-full max-w-5xl items-center gap-10 py-4 md:grid-cols-[minmax(0,0.9fr)_minmax(0,1fr)] md:gap-16 lg:gap-24 md:pt-6 md:pb-16">
      <TeaserArt
        kind={kind}
        art={m.art}
        weekdays={weekdays}
        month={format(new Date(), "LLLL", { locale: df })}
      />

      <div className="flex flex-col items-start">
        <span className="text-xs font-semibold tracking-[0.08em] text-brand uppercase">{copy.eyebrow}</span>
        <h1 className="mt-3 text-3xl leading-tight font-semibold tracking-tight text-balance md:text-4xl">
          {copy.title}
        </h1>
        <p className="mt-4 text-base leading-relaxed text-pretty text-muted-foreground">{copy.body}</p>

        <ul className="mt-8 flex flex-col gap-3">
          {copy.points.map((point) => (
            <li key={point} className="flex items-start gap-3 text-sm">
              <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-brand/10 text-brand">
                <Check className="size-3" strokeWidth={3} aria-hidden />
              </span>
              {point}
            </li>
          ))}
        </ul>

        <div className="mt-10 flex flex-wrap gap-3">
          <Button size="lg" onClick={() => setOpen(true)}>
            {m.cta}
          </Button>
          <Button asChild size="lg" variant="ghost">
            <Link href={`/${locale}`}>{m.browse}</Link>
          </Button>
        </div>
      </div>

      {open ? (
        <AuthDialog open onClose={() => setOpen(false)} onSuccess={() => setOpen(false)} locale={locale} />
      ) : null}
    </div>
  );
}
