"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { addDays, format, startOfWeek } from "date-fns";
import { SectionHeader } from "@/components/shell/section-header";
import { Bell, Check } from "lucide-react";
import { PlanSeason, PlanViewToggle } from "@/components/account/plan-season";
import { TeaserArt } from "@/components/account/teasers/teaser-art";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { loadCatalogue } from "@/lib/load-catalogue";
import type { EventListItem } from "@/lib/events";
import { todayIso } from "@/lib/date-presets";
import { dateFnsLocale } from "@/lib/i18n/dates";
import { asLocale, messagesFor, type Locale } from "@/lib/i18n/messages";
import { teaserMessagesFor, type TeaserKey } from "@/lib/i18n/teasers";
import {
  getGuestPlan,
  getServerGuestPlan,
  setRaceStatus,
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
    syncPoint: "Přihlas se a pošleme ti e-mail, když se závod přesune, zruší nebo se blíží zdražení startovného.",
    savedNote: (n) =>
      n === 1
        ? "1 závod máš zatím uložený jen v tomto prohlížeči."
        : n >= 2 && n <= 4
          ? `${n} závody máš zatím uložené jen v tomto prohlížeči.`
          : `${n} závodů máš zatím uložených jen v tomto prohlížeči.`,
  },
  en: {
    statuses: { maybe: "Maybe", going: "Going", registered: "Entered" },
    syncPoint: "Sign in to get an email if a saved race changes date, is cancelled or is about to cost more.",
    savedNote: (n) =>
      n === 1
        ? "1 race is currently saved only in this browser."
        : `${n} races are currently saved only in this browser.`,
  },
  sk: {
    statuses: { maybe: "Možno", going: "Idem", registered: "Prihlásený" },
    syncPoint: "Prihlás sa a pošleme ti e-mail, ak sa preteky presunú, zrušia alebo sa blíži zvýšenie štartovného.",
    savedNote: (n) =>
      n === 1
        ? "1 pretek máš zatiaľ uložený len v tomto prehliadači."
        : `${n} pretekov máš zatiaľ uložených len v tomto prehliadači.`,
  },
  pl: {
    statuses: { maybe: "Może", going: "Jadę", registered: "Zapisany" },
    syncPoint: "Zaloguj się, a wyślemy Ci e-mail o zmianie terminu, odwołaniu wyścigu lub nadchodzącej podwyżce wpisowego.",
    savedNote: (n) =>
      n === 1
        ? "1 wyścig jest na razie zapisany tylko w tej przeglądarce."
        : `${n} wyścigów jest na razie zapisanych tylko w tej przeglądarce.`,
  },
  de: {
    statuses: { maybe: "Vielleicht", going: "Bin dabei", registered: "Gemeldet" },
    syncPoint: "Melde dich an, um bei Terminänderungen, Absagen oder vor einer Erhöhung des Startgelds eine E-Mail zu erhalten.",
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
 * with a single reminder about account alerts.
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

  const showGuestPlan = kind === "plan" && guestPlan.length > 0;
  const [catalogue, setCatalogue] = useState<Map<string, EventListItem>>();
  useEffect(() => {
    if (!showGuestPlan) return;
    let active = true;
    loadCatalogue().then(events => {
      if (active) setCatalogue(new Map(events.map(event => [event.id, event])));
    }).catch(() => {
      // The local snapshot stays usable offline.
    });
    return () => { active = false; };
  }, [showGuestPlan]);

  if (showGuestPlan) {
    const extra = GUEST_EXTRA[locale];
    const eventsById: Record<string, PlannerEvent> = {};
    for (const item of guestPlan) {
      const race = catalogue?.get(item.eventId);
      eventsById[item.eventId] = {
        id: item.eventId,
        name: race?.name ?? item.name,
        startDate: race?.startDate ?? item.startDate ?? today,
        endDate: race?.endDate ?? null,
        slug: race?.slug ?? item.slug ?? item.eventId,
        level: race?.level ?? null,
        classLabel: race?.classLabel ?? null,
        disciplines: race?.disciplines ?? [],
        place: race?.location?.municipality || race?.location?.name || item.place || null,
        countryCode: race?.location?.countryCode ?? null,
        series: race?.series,
        uciClass: race?.uciClass,
        registrationUrl: race?.registrationUrl ?? null,
        websiteUrl: race?.websiteUrl ?? null,
      };
    }
    const plans = mergeEventPlans({
      eventsById,
      favoriteIds: guestPlan.map((i) => i.eventId),
      attendance: [],
    });
    const past = plans.filter((p) => (p.event.endDate ?? p.event.startDate) < today);
    const notes: Record<string, string> = {};
    const guestStatuses: Record<string, React.ReactNode> = {};
    for (const item of guestPlan) {
      notes[item.eventId] = item.note.trim();
      guestStatuses[item.eventId] = (
        <Select value={item.status} onValueChange={(value) => setRaceStatus(item.eventId, value as GuestRaceStatus)}>
          <SelectTrigger size="sm" aria-label={`${t.planFilterStatus} · ${item.name}`} className="w-28 gap-1 px-2 text-xs sm:w-36 sm:text-sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end">
            {Object.entries(extra.statuses).map(([id, label]) => (
              <SelectItem key={id} value={id}>{label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      );
    }

    return (
      <div className="-m-4 flex min-h-0 flex-1 flex-col md:absolute md:inset-0 md:m-0">
        <SectionHeader title={t.myCalendar} actions={<PlanViewToggle locale={locale} />} />
        <div className="flex min-w-0 flex-1 flex-col md:overflow-y-auto">
          <div className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 border-b border-yellow-200 bg-yellow-100/80 px-4 py-3 sm:grid-cols-[auto_1fr_auto] sm:gap-x-3 md:px-6 dark:border-yellow-800/60 dark:bg-yellow-400/10">
            <Bell className="mt-0.5 hidden size-4 self-start text-yellow-800 sm:row-span-2 sm:block dark:text-yellow-300" aria-hidden />
            <p className="text-xs leading-snug font-medium sm:text-sm">{extra.savedNote(guestPlan.length)}</p>
            <Button size="sm" className="sm:col-start-3 sm:row-span-2 sm:row-start-1" onClick={() => setOpen(true)}>
              {m.cta}
            </Button>
            <p className="col-span-full text-xs leading-relaxed text-pretty text-foreground/75 sm:col-span-1 sm:col-start-2">{extra.syncPoint}</p>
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
            guestStatuses={guestStatuses}
            userId={null}
          />
        </div>

        {open ? (
          <AuthDialog open reason={extra.syncPoint} onClose={() => setOpen(false)} onSuccess={() => setOpen(false)} locale={locale} />
        ) : null}
      </div>
    );
  }

  return (
    <div className="m-auto grid w-full max-w-5xl items-center gap-6 py-2 md:grid-cols-[minmax(0,0.9fr)_minmax(0,1fr)] md:gap-16 lg:gap-24 md:pt-6 md:pb-16">
      <TeaserArt
        kind={kind}
        art={m.art}
        weekdays={weekdays}
        month={format(new Date(), "LLLL", { locale: df })}
      />

      <div className="flex flex-col items-start">
        <span className="text-xs font-semibold tracking-[0.08em] text-brand uppercase">{copy.eyebrow}</span>
        <h1 className="mt-2 text-2xl leading-tight font-semibold tracking-tight text-balance md:text-4xl">
          {copy.title}
        </h1>
        <p className="mt-3 text-sm md:text-base leading-relaxed text-pretty text-muted-foreground">{copy.body}</p>

        <ul className="mt-5 flex flex-col gap-3 md:mt-8">
          {copy.points.map((point) => (
            <li key={point} className="flex items-start gap-3 text-sm">
              <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-brand/10 text-brand">
                <Check className="size-3" strokeWidth={3} aria-hidden />
              </span>
              {point}
            </li>
          ))}
        </ul>

        <div className="mt-6 flex flex-wrap gap-2 md:mt-10">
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
